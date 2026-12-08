// SPDX-License-Identifier: AGPL-3.0-or-later
// Signing in through a SAML identity provider: the server's saml_consumer extension
// (/v1/auth/saml/idp). The browser goes to the server, which sends it on to the IdP; the IdP posts
// back to the server, which sets the session cookie and sends the browser to `return_to`. An account
// with a second factor gets no cookie yet: `return_to` then carries the challenge in its fragment.
import { z } from 'zod';
import { listChoices } from '../lib/choices';

export const SAML_ENDPOINT = '/v1/auth/saml/idp';

const IdentityProviderSchema = z.object({ id: z.string(), name: z.string() });
export type IdentityProvider = z.infer<typeof IdentityProviderSchema>;

/**
 * The identity providers people can sign in through. None when the server doesn't run
 * saml_consumer (its route answers 404) or lists none: the sign-in is then not offered.
 */
export async function listIdentityProviders(authServer: string): Promise<IdentityProvider[]> {
  return listChoices(
    `${authServer}${SAML_ENDPOINT}`,
    z.object({ identity_providers: z.array(IdentityProviderSchema) }).transform(({ identity_providers: found }) => found),
  );
}

/** Where this tab keeps the proof that it started a SAML sign-in, and for how long it counts. */
export const SAML_NONCE_KEY = 'zephyrex:saml-sign-in';
export const SAML_NONCE_TTL_MS = 600_000; // ten minutes
/** The query parameter `return_to` carries the nonce in. */
export const SAML_STATE_PARAM = 'state';
/** The fragment parameter the server adds when a second factor is owed. */
export const SAML_MFA_PARAM = 'saml_mfa_challenge';

const StartedSchema = z.object({ nonce: z.string().min(1), at: z.number() });

/**
 * The address that starts a sign-in with `idp`: the server's login route, told to come back to
 * `donePage` (an absolute URL on the app's own origin) with this tab's nonce, which is kept in
 * sessionStorage for SamlDone to check. Built here, never taken from the server's listing.
 */
export function startSamlSignIn(authServer: string, idp: IdentityProvider, donePage: URL, now: number = Date.now()): string {
  const nonce = crypto.randomUUID();
  sessionStorage.setItem(SAML_NONCE_KEY, JSON.stringify({ nonce, at: now }));
  const returnTo = new URL(donePage);
  returnTo.search = new URLSearchParams({ [SAML_STATE_PARAM]: nonce }).toString();
  returnTo.hash = '';
  const login = new URL(`${authServer}${SAML_ENDPOINT}/${encodeURIComponent(idp.id)}/login`);
  login.searchParams.set('return_to', returnTo.toString());
  return login.toString();
}

/** How a return to SamlDone reads: signed in, a second factor owed, or not one this tab started. */
export type SamlReturn =
  | { kind: 'signed-in' }
  | { kind: 'mfa'; challengeToken: string }
  | { kind: 'refused'; reason: 'not-started' | 'expired' | 'malformed' };

/**
 * Read a return to SamlDone from its `search` and `hash`, spending this tab's nonce (once only, so a
 * reload or a copied link reads as not started). A hash that names no challenge reads as malformed.
 */
export function readSamlReturn(search: string, hash: string, now: number = Date.now()): SamlReturn {
  const stored = sessionStorage.getItem(SAML_NONCE_KEY);
  sessionStorage.removeItem(SAML_NONCE_KEY);
  let started: z.infer<typeof StartedSchema> | null;
  try {
    const parsed = StartedSchema.safeParse(JSON.parse(stored ?? 'null'));
    started = parsed.success ? parsed.data : null;
  } catch {
    started = null;
  }
  const state = new URLSearchParams(search).get(SAML_STATE_PARAM);
  if (started === null || state === null || state !== started.nonce) {
    return { kind: 'refused', reason: 'not-started' };
  }
  if (now - started.at > SAML_NONCE_TTL_MS) {
    return { kind: 'refused', reason: 'expired' };
  }
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash;
  if (fragment === '') {
    return { kind: 'signed-in' };
  }
  const token = new URLSearchParams(fragment).get(SAML_MFA_PARAM);
  return token === null || token.trim() === ''
    ? { kind: 'refused', reason: 'malformed' }
    : { kind: 'mfa', challengeToken: token };
}
