'use client';
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button } from '@jgrieve/forms/components/ui/button';
import { Input } from '@jgrieve/forms/components/ui/input';
import { Label } from '@jgrieve/forms/components/ui/label';
import Link from 'next/link.js';
import { type ReactNode, type SyntheticEvent, useId, useState } from 'react';
import AuthCard from '../AuthCard';
import { signedInDestination } from '../lib/afterSignIn';
import { useChoices } from '../hooks/useChoices';
import { SecondFactor } from '../mfa/SecondFactor';
import type { MfaChallenge } from '../mfa/mfaApi';
import { useAuthentication } from '../useAuthentication';
import {
  answerRadiusChallenge,
  listRadiusServers,
  RADIUS_ENDPOINT,
  type RadiusChallenge,
  type RadiusServer,
  type RadiusStep,
  radiusLogin,
  radiusProblem,
} from './radiusApi';

/** Where RADIUS sign-in is mounted under `authPath` unless the config says otherwise. */
export const RADIUS_PAGE = { path: '/radius', heading: 'Sign in' } as const;

/** How many challenges in a row the page answers before it asks to start again. */
export const MAX_RADIUS_ROUNDS = 5;

const FAILED = 'Signing in failed.';
const TOO_MANY_ROUNDS = 'The sign-in server kept asking for more. Start again.';

/** The server's RADIUS servers: undefined while they load, empty when there are none to offer. */
export function useRadiusServers(): RadiusServer[] | undefined {
  const { authServer } = useAuthentication();
  return useChoices(`${authServer}${RADIUS_ENDPOINT}/servers`, async () => listRadiusServers(authServer));
}

function ServerLink(): ReactNode {
  const authConfig = useAuthentication();
  const servers = useRadiusServers();
  if (servers === undefined || servers.length === 0) {
    return null;
  }
  const only = servers.length === 1 ? servers[0] : undefined;
  return (
    <Link
      href={`${authConfig.authPath}${(authConfig.radius ?? RADIUS_PAGE).path}`}
      className='text-sm text-center underline'
    >
      {only === undefined ? 'Sign in with your organisation’s account' : `Sign in with ${only.name}`}
    </Link>
  );
}

/**
 * The welcome page's link to RADIUS sign-in, where the app turns it on (`authModes.radius`): shown
 * only once the server lists at least one RADIUS server, so a server without radius_consumer, or
 * with none enabled, shows nothing.
 */
export function RadiusSignInLink(): ReactNode {
  return useAuthentication().authModes.radius === true ? <ServerLink /> : null;
}

/** A RADIUS server's question and the field that answers it; its reply message is shown as text. */
function ChallengeForm({
  challenge,
  pending,
  onAnswer,
}: {
  challenge: RadiusChallenge;
  pending: boolean;
  onAnswer: (response: string) => void;
}): ReactNode {
  const id = useId();
  const [response, setResponse] = useState('');
  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (response.trim() !== '') {
      onAnswer(response);
    }
  };
  return (
    <form className='grid gap-4' onSubmit={submit} aria-label='Answer the sign-in server' noValidate>
      {/* Rendered as text, never as markup: the reply message comes from the RADIUS server. */}
      <p className='whitespace-pre-line text-sm'>
        {challenge.prompt === '' ? 'Enter the code you were sent.' : challenge.prompt}
      </p>
      <div className='grid gap-2'>
        <Label htmlFor={id}>Code</Label>
        <Input id={id} autoComplete='one-time-code' value={response} onChange={(event) => setResponse(event.target.value)} />
      </div>
      <Button type='submit' disabled={pending || response.trim() === ''}>
        Continue
      </Button>
    </form>
  );
}

/**
 * Signing in with a username and password a RADIUS server checks (the server's radius_consumer):
 * the RADIUS server's own challenges, at most MAX_RADIUS_ROUNDS of them, then the account's second
 * factor if it owes one, then wherever a sign-in lands. The password is never kept once tried.
 */
export default function RadiusSignIn(): ReactNode {
  const authConfig = useAuthentication();
  const ids = { server: useId(), username: useId(), password: useId() };
  const servers = useRadiusServers();
  const heading = authConfig.radius?.heading ?? RADIUS_PAGE.heading;
  const [chosen, setChosen] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [radius, setRadius] = useState<{ challenge: RadiusChallenge; round: number } | null>(null);
  const [mfa, setMfa] = useState<MfaChallenge | null>(null);
  // Out of rounds or refused mid-way: the only way on is from the start.
  const [stuck, setStuck] = useState(false);
  const serverId = chosen === '' ? (servers?.at(0)?.id ?? '') : chosen;

  const finish = (): void => {
    window.location.href = signedInDestination(authConfig);
  };
  const startAgain = (): void => {
    setRadius(null);
    setMfa(null);
    setStuck(false);
    setProblem(null);
  };
  const follow = (step: RadiusStep, round: number): void => {
    if (step.kind === 'signed-in') {
      finish();
    } else if (step.kind === 'mfa') {
      setRadius(null);
      setMfa(step.challenge);
    } else if (round > MAX_RADIUS_ROUNDS) {
      setRadius(null);
      setStuck(true);
      setProblem(TOO_MANY_ROUNDS);
    } else {
      setRadius({ challenge: step.challenge, round });
    }
  };
  const attempt = (work: () => Promise<void>, afterwards: () => void): void => {
    setPending(true);
    setProblem(null);
    void (async (): Promise<void> => {
      try {
        await work();
      } catch (error) {
        setProblem(error instanceof Error ? radiusProblem(error) : FAILED);
        afterwards();
      } finally {
        setPending(false);
      }
    })();
  };

  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (serverId === '' || username.trim() === '' || password === '') {
      setProblem('Enter your username and password.');
      return;
    }
    const tried = password;
    setPassword('');
    attempt(
      async () => follow(await radiusLogin(authConfig.authServer, serverId, username.trim(), tried), 1),
      () => undefined,
    );
  };
  const answer = (current: { challenge: RadiusChallenge; round: number }, response: string): void => {
    attempt(
      async () =>
        follow(await answerRadiusChallenge(authConfig.authServer, current.challenge.token, response), current.round + 1),
      () => {
        // The challenge was spent on the refusal: there is nothing left to answer.
        setRadius(null);
        setStuck(true);
      },
    );
  };

  if (mfa !== null) {
    return (
      <AuthCard title='Two-factor authentication' description='One more step to sign in.' showBackButton>
        <SecondFactor challenge={mfa} onSignedIn={finish} onStartOver={startAgain} />
      </AuthCard>
    );
  }

  if (servers?.length === 0) {
    return (
      <AuthCard title={heading} description='This sign-in is not available here.' showBackButton>
        <p className='text-sm text-muted-foreground'>Go back and sign in another way.</p>
      </AuthCard>
    );
  }

  const problemLine =
    problem === null ? null : (
      <p role='alert' className='text-sm text-destructive'>
        {problem}
      </p>
    );

  if (radius !== null) {
    return (
      <AuthCard title={heading} description='The sign-in server needs one more answer.' showBackButton>
        <ChallengeForm
          key={radius.challenge.token}
          challenge={radius.challenge}
          pending={pending}
          onAnswer={(response) => answer(radius, response)}
        />
        {problemLine}
      </AuthCard>
    );
  }

  if (stuck) {
    return (
      <AuthCard title={heading} description='This sign-in did not finish.' showBackButton>
        {problemLine}
        <Button type='button' onClick={startAgain}>
          Start again
        </Button>
      </AuthCard>
    );
  }

  const several = servers !== undefined && servers.length > 1;
  return (
    <AuthCard title={heading} description='Use the username and password your organisation gave you.' showBackButton>
      <form className='grid gap-4' onSubmit={submit} aria-label='Sign in' noValidate>
        {several && (
          <div className='grid gap-2'>
            <Label htmlFor={ids.server}>Server</Label>
            <select
              id={ids.server}
              value={serverId}
              onChange={(event) => setChosen(event.target.value)}
              className='h-9 rounded-md border bg-background px-3 text-sm'
            >
              {servers.map((server) => (
                <option key={server.id} value={server.id}>
                  {server.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className='grid gap-2'>
          <Label htmlFor={ids.username}>Username</Label>
          <Input
            id={ids.username}
            autoComplete='username'
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>
        <div className='grid gap-2'>
          <Label htmlFor={ids.password}>Password</Label>
          <Input
            id={ids.password}
            type='password'
            autoComplete='current-password'
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        <Button type='submit' disabled={pending || servers === undefined}>
          Sign in
        </Button>
        {problemLine}
      </form>
    </AuthCard>
  );
}
