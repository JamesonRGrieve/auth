// SPDX-License-Identifier: AGPL-3.0-or-later
// Signing in again for an action that needs a recent sign-in (the server's step-up, 401
// `step_up_required`). The server call is behind `reauthenticate` alone. From server 192b673b the
// password or passkey is proven again inside the current session (/v1/user/reauthenticate and
// /v1/webauthn/reauthenticate): the same session is renewed, and the session names the account, so
// no other account can sign in. An older server answers those routes 404, and then it is a fresh
// sign-in at /v1/user/authorize for the account already signed in: that leaves the old session row
// in place, and since that server does not check who signs in, the account is checked after every
// way in there, and a different account is signed out at once.
import { setCookie } from 'cookies-next/client';
import { z } from 'zod';
import { AuthApiError, authRequest, authSend } from '../lib/api';
import { notifySessionChanged } from '../lib/session';
import { isMfaChallenge, type MfaChallenge, passwordLogin, reauthenticateWithPassword } from '../mfa/mfaApi';
import { beginSignIn } from '../oauth2/signIn';
import { cookieDomainOptions } from '../publicEnv';
import { reauthenticateWithPasskey, signInWithPasskey } from '../webauthn/webauthnApi';

/** The `detail.code` of the server's step-up refusal. */
export const STEP_UP_REQUIRED = 'step_up_required';

/** An identity provider the account signs in through: its id for the server, its name for people. */
export interface NamedProvider {
  id: string;
  name: string;
}

/** How the account can sign in again, as the server names it in the refusal (server 192b673b). */
export interface SignInMethods {
  password: boolean;
  passkey: boolean;
  oauth: readonly NamedProvider[];
  saml: readonly NamedProvider[];
}

/** The step-up refusal as zephyrex's clients throw it (StepUpRequiredError), read by its shape. */
export type StepUpRefusal = Error & {
  code: typeof STEP_UP_REQUIRED;
  maxAgeSeconds: number;
  /** The account's own ways in, once the server names them; the app's are offered until then. */
  signInMethods?: SignInMethods | undefined;
};

/**
 * Whether `error` asks for a recent sign-in. Recognised by its code, so either client's error counts.
 * Generic, as zephyrex's `isStepUpRequired` and `isAbortError` are, so a catch clause's variable goes
 * in as it is, with no cast.
 */
export function isStepUpRefusal<E>(error: E): error is E & StepUpRefusal {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === STEP_UP_REQUIRED &&
    'maxAgeSeconds' in error &&
    typeof error.maxAgeSeconds === 'number'
  );
}

/** The account signed in: who a step-up must sign in as again. */
const AccountSchema = z.object({ id: z.string(), email: z.string() });
export type Account = z.infer<typeof AccountSchema>;

const CurrentUserSchema = z.object({ user: AccountSchema }).transform(({ user }) => user);

const USER_ENDPOINT = '/v1/user';
const LOGOUT_ENDPOINT = '/v1/user/logout';
const UNAUTHORIZED = 401;
const NOT_FOUND = 404;

/** The account this browser is signed in as now. */
export async function signedInAccount(authServer: string): Promise<Account> {
  return authRequest(`${authServer}${USER_ENDPOINT}`, CurrentUserSchema);
}

/** Someone signed in as another account than the one that asked: they have been signed out. */
export class AccountSwitchedError extends Error {
  constructor() {
    super('You signed in as a different account, so you have been signed out. Sign in to your own account to carry on.');
    this.name = 'AccountSwitchedError';
  }
}

/** Ends whatever session the browser now holds (an ended one already counts) and tells the shell. */
async function signOut(authServer: string): Promise<void> {
  try {
    await authSend(`${authServer}${LOGOUT_ENDPOINT}`, { method: 'POST', body: {} });
  } catch (error) {
    if (!(error instanceof AuthApiError && error.status === UNAUTHORIZED)) {
      throw error;
    }
  } finally {
    notifySessionChanged();
  }
}

/**
 * Checks the browser is still signed in as the account `accountId` after signing in again; if not,
 * signs the other account out and throws AccountSwitchedError.
 */
export async function confirmAccount(authServer: string, accountId: Account['id']): Promise<void> {
  const now = await signedInAccount(authServer);
  if (now.id !== accountId) {
    await signOut(authServer);
    throw new AccountSwitchedError();
  }
}

/** A credential the dialog collects: the account's password, or one of its passkeys. */
export type StepUpCredential = { kind: 'password'; password: string } | { kind: 'passkey' };

/** Whether a server older than 192b673b answered: it has no reauthenticate routes. */
const routeMissing = <E>(error: E): boolean => error instanceof AuthApiError && error.status === NOT_FOUND;

/** Proves `credential` again inside the current session: null once renewed, or the second factor's challenge. */
async function renewSession(authServer: string, credential: StepUpCredential): Promise<MfaChallenge | null> {
  if (credential.kind === 'passkey') {
    await reauthenticateWithPasskey(authServer);
    return null;
  }
  const answer = await reauthenticateWithPassword(authServer, credential.password);
  return isMfaChallenge(answer) ? answer : null;
}

/** An older server's way: a fresh sign-in as `expected`, checked to be that account. */
async function signInAgain(
  authServer: string,
  expected: Account,
  credential: StepUpCredential,
): Promise<MfaChallenge | null> {
  if (credential.kind === 'passkey') {
    await signInWithPasskey(authServer, expected.email);
  } else {
    const answer = await passwordLogin(authServer, expected.email, credential.password);
    if (isMfaChallenge(answer)) {
      return answer;
    }
  }
  await confirmAccount(authServer, expected.id);
  return null;
}

/**
 * Signs `expected` in again with `credential`: null once the browser's session has a fresh sign-in,
 * or the second factor's challenge when the account has one (answer it, then call `confirmAccount`).
 * The current session is renewed where the server can (192b673b); an older one gets a fresh sign-in
 * with the signed-in account's own email, never one typed.
 */
export async function reauthenticate(
  authServer: string,
  expected: Account,
  credential: StepUpCredential,
): Promise<MfaChallenge | null> {
  try {
    return await renewSession(authServer, credential);
  } catch (error) {
    if (!routeMissing(error)) {
      throw error;
    }
  }
  return signInAgain(authServer, expected, credential);
}

/** Where a step-up through an identity provider is remembered until the browser comes back. */
export const STEP_UP_RETURN_KEY = 'zephyrex:step-up-return';
/** How long such a return counts: a provider round trip, not a later visit. */
export const STEP_UP_RETURN_TTL_MS = 600_000; // ten minutes
/** The cookie the sign-in pages read for where to go once signed in (set by the auth middleware too). */
const RETURN_COOKIE = 'href';

const ReturnSchema = z.object({ accountId: z.string(), at: z.number() });

/**
 * Starts signing in again through identity provider `provider`, for an account with no password:
 * the browser comes back to `returnPath` (a path on this site), where `takeStepUpReturn` finds it.
 * Resolves to the address to send the browser to. Nothing is retried after: the page reloads.
 */
export async function startProviderStepUp(
  authServer: string,
  provider: string,
  expected: Account,
  returnPath: string,
  now: number = Date.now(),
): Promise<string> {
  sessionStorage.setItem(STEP_UP_RETURN_KEY, JSON.stringify({ accountId: expected.id, at: now }));
  setCookie(RETURN_COOKIE, returnPath, { ...cookieDomainOptions(), path: '/' });
  return beginSignIn(authServer, provider, sessionStorage);
}

/** The step-up this tab sent through a provider, once: the account it was for, or null. */
export function takeStepUpReturn(now: number = Date.now()): Account['id'] | null {
  const stored = sessionStorage.getItem(STEP_UP_RETURN_KEY);
  sessionStorage.removeItem(STEP_UP_RETURN_KEY);
  if (stored === null) {
    return null;
  }
  try {
    const parsed = ReturnSchema.safeParse(JSON.parse(stored));
    return parsed.success && now - parsed.data.at <= STEP_UP_RETURN_TTL_MS ? parsed.data.accountId : null;
  } catch {
    return null;
  }
}
