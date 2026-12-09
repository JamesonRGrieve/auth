'use client';
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button } from '@jgrieve/forms/components/ui/button';
import Link from 'next/link.js';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import AuthCard from '../AuthCard';
import type { AuthenticationConfig } from '../Router';
import { signedInDestination } from '../lib/afterSignIn';
import { useChoices } from '../hooks/useChoices';
import { SecondFactor } from '../mfa/SecondFactor';
import { useAuthentication } from '../useAuthentication';
import {
  type IdentityProvider,
  listIdentityProviders,
  readSamlReturn,
  SAML_ENDPOINT,
  type SamlReturn,
  startSamlSignIn,
} from './samlApi';

/** Where SAML sign-in is mounted under `authPath` unless the config says otherwise. */
export const SAML_PAGE = { path: '/saml', heading: 'Sign in with your organisation' } as const;
/** Where the server sends the browser back to, under the SAML page. */
export const SAML_DONE_SUFFIX = '/done';

const samlPath = (authConfig: AuthenticationConfig): string => (authConfig.saml ?? SAML_PAGE).path;

/** The server's identity providers: undefined while they load, empty when there are none to offer. */
export function useIdentityProviders(): IdentityProvider[] | undefined {
  const { authServer } = useAuthentication();
  return useChoices(`${authServer}${SAML_ENDPOINT}`, async () => listIdentityProviders(authServer));
}

/** One button per identity provider, each starting a sign-in there from this tab. */
function ProviderButtons({ providers }: { providers: IdentityProvider[] }): ReactNode {
  const authConfig = useAuthentication();
  const start = (idp: IdentityProvider): void => {
    // The app's own origin only: the server sends the browser nowhere else.
    const done = new URL(`${authConfig.authPath}${samlPath(authConfig)}${SAML_DONE_SUFFIX}`, window.location.origin);
    window.location.href = startSamlSignIn(authConfig.authServer, idp, done);
  };
  return providers.map((idp) => (
    <Button key={idp.id} type='button' variant='outline' onClick={() => start(idp)}>
      Sign in with {idp.name}
    </Button>
  ));
}

function ProviderLinks(): ReactNode {
  const providers = useIdentityProviders();
  return providers === undefined || providers.length === 0 ? null : <ProviderButtons providers={providers} />;
}

/**
 * The welcome page's SAML sign-in buttons, where the app turns them on (`authModes.saml`): one per
 * identity provider the server lists, so a server without saml_consumer, or with none, shows nothing.
 */
export function SamlSignInLink(): ReactNode {
  return useAuthentication().authModes.saml === true ? <ProviderLinks /> : null;
}

/** The SAML sign-in page: the identity providers to choose from. */
export default function SamlSignIn(): ReactNode {
  const authConfig = useAuthentication();
  const providers = useIdentityProviders();
  const heading = authConfig.saml?.heading ?? SAML_PAGE.heading;
  if (providers?.length === 0) {
    return (
      <AuthCard title={heading} description='This sign-in is not available here.' showBackButton>
        <p className='text-sm text-muted-foreground'>Go back and sign in another way.</p>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title={heading}
      description='You will sign in on your organisation’s page, then come back here.'
      showBackButton
    >
      <div className='grid gap-2'>{providers === undefined ? null : <ProviderButtons providers={providers} />}</div>
    </AuthCard>
  );
}

const REFUSED: Record<'not-started' | 'expired' | 'malformed', string> = {
  'not-started': 'This sign-in was not started from this window.',
  'expired': 'This sign-in took too long.',
  'malformed': 'The sign-in came back incomplete.',
};

/**
 * Where the server sends the browser after the identity provider: finishes a sign-in this tab
 * started (its nonce), with the second factor first when the account owes one. The challenge is
 * taken out of the address at once. Anything else asks to sign in again and finishes nothing.
 */
export function SamlDone(): ReactNode {
  const authConfig = useAuthentication();
  const [outcome, setOutcome] = useState<SamlReturn | null>(null);
  // Read once: the nonce is spent on reading, and a second read would refuse the sign-in.
  const read = useRef(false);
  const finish = (): void => {
    window.location.href = signedInDestination(authConfig);
  };
  useEffect(() => {
    if (read.current) {
      return;
    }
    read.current = true;
    const { search, hash, pathname } = window.location;
    // Neither the nonce nor the challenge stays in the address bar or the history.
    // The DOM types History.state as any; it is kept as it is, for Next's router keeps its own state there.
    // type-coverage:ignore-next-line
    window.history.replaceState(window.history.state, '', pathname);
    const found = readSamlReturn(search, hash);
    setOutcome(found);
    if (found.kind === 'signed-in') {
      window.location.href = signedInDestination(authConfig);
    }
  }, [authConfig]);

  const again = `${authConfig.authPath}${samlPath(authConfig)}`;
  if (outcome?.kind === 'mfa') {
    return (
      <AuthCard title='Two-factor authentication' description='One more step to sign in.'>
        <SecondFactor
          challenge={{ mfa_required: true, challenge_token: outcome.challengeToken, methods: [] }}
          onSignedIn={finish}
          onStartOver={() => {
            window.location.href = again;
          }}
        />
      </AuthCard>
    );
  }
  if (outcome?.kind === 'refused') {
    return (
      <AuthCard title='Sign in again' description={REFUSED[outcome.reason]}>
        <Link href={again} className='text-sm underline'>
          Sign in again
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title='Signing you in' description=''>
      <p role='status' className='text-center text-sm text-muted-foreground'>
        Finishing your sign-in…
      </p>
    </AuthCard>
  );
}
