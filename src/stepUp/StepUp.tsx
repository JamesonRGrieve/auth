'use client';
// SPDX-License-Identifier: AGPL-3.0-or-later
// The step-up: an action the server refuses for want of a recent sign-in opens a dialog that signs
// the same account in again without leaving the page, then sends the action once more.
import { Button } from '@jgrieve/forms/components/ui/button';
import { Input } from '@jgrieve/forms/components/ui/input';
import { Label } from '@jgrieve/forms/components/ui/label';
import {
  createContext,
  type ReactNode,
  type SyntheticEvent,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAuthServer } from '../AuthServerContext';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { AuthApiError } from '../lib/api';
import { MfaChallenge } from '../mfa/MfaChallenge';
import { answerMfaChallenge, type MfaChallenge as Challenge } from '../mfa/mfaApi';
import { answerWithSecurityKey, ceremonyProblem, passkeysSupported } from '../webauthn/webauthnApi';
import {
  type Account,
  AccountSwitchedError,
  confirmAccount,
  isStepUpRefusal,
  type NamedProvider,
  type SignInMethods,
  type StepUpCredential,
  reauthenticate,
  signedInAccount,
  startProviderStepUp,
  type StepUpRefusal,
  takeStepUpReturn,
} from './reauthenticate';

/** The ways the app lets people sign in, offered for signing in again (until the server names the account's own). */
export interface StepUpMethods {
  password: boolean;
  passkey: boolean;
  /** Identity providers (oauth_consumer), for an account with no password: these leave the page and come back. */
  oauthProviders: readonly string[];
}

/** The user closed the step-up, or signing in again did not satisfy the server: the action was not sent again. */
export class StepUpCancelledError extends Error {
  constructor(message = 'Not saved: you didn’t sign in again.') {
    super(message);
    this.name = 'StepUpCancelledError';
  }
}

export interface StepUp {
  /**
   * Runs `action`. When the server asks for a recent sign-in, signs the user in again in a dialog and
   * runs `action` once more, exactly once. Rejects with StepUpCancelledError when they close it or the
   * server still refuses, AccountSwitchedError when another account signed in (now signed out), and
   * with the action's own error otherwise.
   */
  guard: <T>(action: () => Promise<T>) => Promise<T>;
}

const StepUpContext = createContext<StepUp | null>(null);

/** The step-up of the nearest StepUpProvider. Throws outside one, so a missing provider is loud. */
export function useStepUp(): StepUp {
  const stepUp = useContext(StepUpContext);
  if (stepUp === null) {
    throw new Error('useStepUp must be used within a StepUpProvider');
  }
  return stepUp;
}

const UNAUTHORIZED = 401;
const TOO_MANY = 429;
const SIGN_IN_FAILED = 'Signing in again failed.';

/** Why a sign-in attempt was refused, in plain words. */
function signInProblem(error: Error): string {
  if (error instanceof AccountSwitchedError) {
    return error.message;
  }
  if (error instanceof AuthApiError && error.status === UNAUTHORIZED) {
    return 'That password is not right. Try again.';
  }
  if (error instanceof AuthApiError && error.status === TOO_MANY) {
    return 'Too many tries. Wait a few minutes, then try again.';
  }
  return error.message;
}

interface Asking {
  refusal: StepUpRefusal;
  done: () => void;
  cancel: (error: Error) => void;
}

/** The app's ways in, in the server's shape, for a server that does not name the account's own. */
const fromApp = (methods: StepUpMethods): SignInMethods => ({
  password: methods.password,
  passkey: methods.passkey,
  oauth: methods.oauthProviders.map((id) => ({ id, name: id })),
  saml: [],
});

/** Said when nothing here can sign the account in again: on a device paired from another one, say. */
export const NO_WAY_HERE =
  'This device can’t sign you in again: your account has no password or passkey it can use here. Sign out, sign in on this device again, then do this once more.';

/** For an account that signs in through an organisation's SAML provider, which can't sign it in again from here yet. */
const samlNote = (providers: readonly NamedProvider[]): string =>
  `Your account signs in through ${providers.map(({ name }) => name).join(', ')}, which can’t sign you in again from here. To use it, sign out, sign in through it, then do this once more.`;

/** One sign-in again for every action waiting on it. */
function StepUpDialog({ asking, methods: appMethods }: { asking: Asking; methods: StepUpMethods }): ReactNode {
  // Exactly the account's own ways in when the server names them; until then, every way the app offers.
  const methods = asking.refusal.signInMethods ?? fromApp(appMethods);
  const passkeyHere = methods.passkey && passkeysSupported();
  const nothingHere = !methods.password && !passkeyHere && methods.oauth.length === 0;
  const authServer = useAuthServer();
  const passwordId = useId();
  const [account, setAccount] = useState<Account | null>(null);
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const live = { current: true };
    void (async (): Promise<void> => {
      try {
        const found = await signedInAccount(authServer);
        if (live.current) {
          setAccount(found);
        }
      } catch (error) {
        if (live.current) {
          setProblem(error instanceof Error ? error.message : 'Your account could not be read.');
        }
      }
    })();
    return () => {
      live.current = false;
    };
  }, [authServer]);

  const attempt = async (credential: StepUpCredential): Promise<void> => {
    if (account === null) {
      return;
    }
    setBusy(true);
    try {
      const owed = await reauthenticate(authServer, account, credential);
      if (owed === null) {
        asking.done();
      } else {
        setChallenge(owed);
      }
      setProblem(null);
    } catch (error) {
      if (error instanceof AccountSwitchedError) {
        asking.cancel(error);
        return;
      }
      if (!(error instanceof Error)) {
        setProblem(SIGN_IN_FAILED);
        return;
      }
      setProblem(credential.kind === 'passkey' ? ceremonyProblem(error) : signInProblem(error));
    } finally {
      // Never kept: typed again for each try.
      setPassword('');
      setBusy(false);
    }
  };

  /** After the second factor: the same account, or signed out. */
  const secondFactorDone = async (problemFound: string | null): Promise<string | null> => {
    if (problemFound !== null || account === null) {
      return problemFound;
    }
    try {
      await confirmAccount(authServer, account.id);
      asking.done();
      return null;
    } catch (error) {
      if (error instanceof AccountSwitchedError) {
        asking.cancel(error);
        return null;
      }
      return error instanceof Error ? signInProblem(error) : SIGN_IN_FAILED;
    }
  };

  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (password.length === 0) {
      setProblem('Enter your password.');
      return;
    }
    void attempt({ kind: 'password', password });
  };

  const viaProvider = async (provider: NamedProvider['id']): Promise<void> => {
    if (account === null) {
      return;
    }
    setBusy(true);
    try {
      window.location.assign(
        await startProviderStepUp(authServer, provider, account, `${window.location.pathname}${window.location.search}`),
      );
    } catch (error) {
      setProblem(error instanceof Error ? signInProblem(error) : SIGN_IN_FAILED);
      setBusy(false);
    }
  };

  const usesSecurityKey =
    challenge?.methods.some(({ method_type: type }) => type === 'webauthn') === true && passkeysSupported();

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          asking.cancel(new StepUpCancelledError());
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Sign in again</DialogTitle>
          <DialogDescription>{asking.refusal.message}</DialogDescription>
        </DialogHeader>
        {account !== null && <p className='text-sm'>Signed in as {account.email}</p>}
        {challenge === null && nothingHere && methods.saml.length === 0 && <p className='text-sm'>{NO_WAY_HERE}</p>}
        {challenge === null && methods.saml.length > 0 && <p className='text-sm'>{samlNote(methods.saml)}</p>}
        {challenge === null ? (
          <div className='grid gap-3'>
            {passkeyHere && (
              <Button
                type='button'
                variant='outline'
                disabled={busy || account === null}
                onClick={() => void attempt({ kind: 'passkey' })}
              >
                Use a passkey
              </Button>
            )}
            {methods.password && (
              <form onSubmit={submit} aria-label='Sign in again with your password' className='grid gap-2'>
                <Label htmlFor={passwordId}>Password</Label>
                <Input
                  id={passwordId}
                  type='password'
                  autoComplete='current-password'
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <Button type='submit' disabled={busy || account === null}>
                  Sign in again
                </Button>
              </form>
            )}
            {methods.oauth.length > 0 && (
              <div className='grid gap-2'>
                <p className='text-sm text-muted-foreground'>
                  Signing in with a provider leaves this page and brings you back. Anything typed here is lost: do the action
                  again once you are back.
                </p>
                {methods.oauth.map((provider) => (
                  <Button
                    key={provider.id}
                    type='button'
                    variant='outline'
                    disabled={busy || account === null}
                    onClick={() => void viaProvider(provider.id)}
                  >
                    Sign in again with {provider.name}
                  </Button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <MfaChallenge
            onSubmit={async (code) =>
              secondFactorDone(await answerMfaChallenge(authServer, challenge.challenge_token, code))
            }
            onStartOver={() => setChallenge(null)}
            {...(usesSecurityKey
              ? {
                  onSecurityKey: async (): Promise<string | null> => {
                    try {
                      await answerWithSecurityKey(authServer, challenge.challenge_token);
                      return await secondFactorDone(null);
                    } catch (error) {
                      return error instanceof Error ? ceremonyProblem(error) : 'The security key could not be used.';
                    }
                  },
                }
              : {})}
          />
        )}
        {problem !== null && (
          <p role='alert' className='text-sm text-destructive'>
            {problem}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What a return from a provider step-up found, said once on the page it came back to. */
function useProviderReturn(): [string | null, () => void] {
  const authServer = useAuthServer();
  const [notice, setNotice] = useState<string | null>(null);
  const read = useRef(false);
  useEffect(() => {
    if (read.current) {
      return;
    }
    read.current = true;
    const accountId = takeStepUpReturn();
    if (accountId === null) {
      return;
    }
    void (async (): Promise<void> => {
      try {
        await confirmAccount(authServer, accountId);
        setNotice('You are signed in again: do that once more.');
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Signing in again could not be checked.');
      }
    })();
  }, [authServer]);
  return [notice, () => setNotice(null)];
}

/**
 * Makes `useStepUp` available below it and shows its dialog. Mount it once, inside AuthServerProvider,
 * with the ways the app lets people sign in.
 */
export function StepUpProvider({ methods, children }: { methods: StepUpMethods; children: ReactNode }): ReactNode {
  const [asking, setAsking] = useState<Asking | null>(null);
  const waiting = useRef<Promise<void> | null>(null);
  const [notice, dismiss] = useProviderReturn();

  /** One dialog for every action refused meanwhile: they all wait on the same sign-in. */
  const signInAgain = useCallback(async (refusal: StepUpRefusal): Promise<void> => {
    waiting.current ??= new Promise<void>((resolve, reject) => {
      const settle = (): void => {
        waiting.current = null;
        setAsking(null);
      };
      setAsking({
        refusal,
        done: () => {
          settle();
          resolve();
        },
        cancel: (error) => {
          settle();
          reject(error);
        },
      });
    });
    await waiting.current;
  }, []);

  const stepUp = useMemo<StepUp>(
    () => ({
      guard: async <T,>(action: () => Promise<T>): Promise<T> => {
        try {
          return await action();
        } catch (error) {
          if (!isStepUpRefusal(error)) {
            throw error;
          }
          await signInAgain(error);
        }
        try {
          return await action();
        } catch (error) {
          if (isStepUpRefusal(error)) {
            throw new StepUpCancelledError('Not saved: the server still asks for a more recent sign-in.');
          }
          throw error;
        }
      },
    }),
    [signInAgain],
  );

  return (
    <StepUpContext value={stepUp}>
      {notice !== null && (
        <div role='status' className='flex items-center justify-between gap-2 border-b bg-muted px-4 py-2 text-sm'>
          <span>{notice}</span>
          <Button type='button' size='sm' variant='ghost' onClick={dismiss}>
            Dismiss
          </Button>
        </div>
      )}
      {children}
      {asking !== null && <StepUpDialog asking={asking} methods={methods} />}
    </StepUpContext>
  );
}
