'use client';
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button } from '@jgrieve/forms/components/ui/button';
import { Input } from '@jgrieve/forms/components/ui/input';
import { Label } from '@jgrieve/forms/components/ui/label';
import Link from 'next/link.js';
import { type ReactNode, type SyntheticEvent, useId, useState } from 'react';
import AuthCard from '../AuthCard';
import { useChoices } from '../hooks/useChoices';
import { signedInDestination } from '../lib/afterSignIn';
import { SecondFactor } from '../mfa/SecondFactor';
import type { MfaChallenge } from '../mfa/mfaApi';
import { useAuthentication } from '../useAuthentication';
import { type Directory, LDAP_ENDPOINT, ldapLogin, ldapProblem, listDirectories } from './ldapApi';

/** Where directory sign-in is mounted under `authPath` unless the config says otherwise. */
export const LDAP_PAGE = { path: '/ldap', heading: 'Sign in with your directory' } as const;

/**
 * The server's directories: undefined while they load, empty when there are none to offer (an
 * unreachable server or a refusal included, rather than a button that cannot work). Read once for
 * the page's life and shared by the welcome link and the sign-in page.
 */
export function useDirectories(): Directory[] | undefined {
  const { authServer } = useAuthentication();
  return useChoices(`${authServer}${LDAP_ENDPOINT}/directories`, async () => listDirectories(authServer));
}

function DirectoryLink(): ReactNode {
  const authConfig = useAuthentication();
  const directories = useDirectories();
  if (directories === undefined || directories.length === 0) {
    return null;
  }
  const only = directories.length === 1 ? directories[0] : undefined;
  return (
    <Link href={`${authConfig.authPath}${(authConfig.ldap ?? LDAP_PAGE).path}`} className='text-sm text-center underline'>
      {only === undefined ? 'Sign in with your directory account' : `Sign in with ${only.name}`}
    </Link>
  );
}

/**
 * The welcome page's link to directory sign-in, where the app turns it on (`authModes.ldap`): shown
 * only once the server has named at least one directory, so a server without ldap_consumer, or with
 * no directory, shows nothing.
 */
export function LdapSignInLink(): ReactNode {
  return useAuthentication().authModes.ldap === true ? <DirectoryLink /> : null;
}

/**
 * Signing in with a directory's username and password (the server's ldap_consumer): the session,
 * or the account's second factor, then wherever a sign-in lands. The password is never kept once a
 * sign-in has been tried.
 */
export default function LdapSignIn(): ReactNode {
  const authConfig = useAuthentication();
  const ids = { directory: useId(), username: useId(), password: useId() };
  const directories = useDirectories();
  const [chosen, setChosen] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);
  const finish = (): void => {
    window.location.href = signedInDestination(authConfig);
  };
  const heading = authConfig.ldap?.heading ?? LDAP_PAGE.heading;
  const directoryId = chosen === '' ? (directories?.at(0)?.id ?? '') : chosen;

  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (directoryId === '' || username.trim() === '' || password === '') {
      setProblem('Enter your directory username and password.');
      return;
    }
    setPending(true);
    setProblem(null);
    void (async (): Promise<void> => {
      try {
        const owed = await ldapLogin(authConfig.authServer, directoryId, username.trim(), password);
        if (owed === null) {
          finish();
        } else {
          setChallenge(owed);
        }
      } catch (error) {
        setProblem(error instanceof Error ? ldapProblem(error) : 'Signing in with the directory failed.');
      } finally {
        setPassword('');
        setPending(false);
      }
    })();
  };

  if (challenge !== null) {
    return (
      <AuthCard title='Two-factor authentication' description='One more step to sign in.' showBackButton>
        <SecondFactor
          challenge={challenge}
          onSignedIn={finish}
          onStartOver={() => {
            setChallenge(null);
          }}
        />
      </AuthCard>
    );
  }

  if (directories?.length === 0) {
    return (
      <AuthCard title={heading} description='Directory sign-in is not available here.' showBackButton>
        <p className='text-sm text-muted-foreground'>Go back and sign in another way.</p>
      </AuthCard>
    );
  }

  const several = directories !== undefined && directories.length > 1;
  return (
    <AuthCard title={heading} description='Use the username and password of your organisation’s directory.' showBackButton>
      <form className='grid gap-4' onSubmit={submit} aria-label='Sign in with your directory' noValidate>
        {several && (
          <div className='grid gap-2'>
            <Label htmlFor={ids.directory}>Directory</Label>
            <select
              id={ids.directory}
              value={directoryId}
              onChange={(event) => setChosen(event.target.value)}
              className='h-9 rounded-md border bg-background px-3 text-sm'
            >
              {directories.map((directory) => (
                <option key={directory.id} value={directory.id}>
                  {directory.name}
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
        <Button type='submit' disabled={pending || directories === undefined}>
          Sign in
        </Button>
        {problem !== null && (
          <p role='alert' className='text-sm text-destructive'>
            {problem}
          </p>
        )}
      </form>
    </AuthCard>
  );
}
