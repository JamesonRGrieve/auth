// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import { TEST_AUTH_SERVER as SERVER } from '../../tests/fixtures/authConfig';
import { readSamlReturn, SAML_NONCE_KEY, SAML_NONCE_TTL_MS, startSamlSignIn } from './samlApi';

const DONE = new URL('https://app.example.com/user/saml/done');
const IDP = { id: 'idp 1', name: 'Head Office' };
const NOW = 1_800_000_000_000;

/** Start a sign-in and give back the state the server would return with. */
const started = (): string => {
  const login = new URL(startSamlSignIn(SERVER, IDP, DONE, NOW));
  const returnTo = new URL(login.searchParams.get('return_to') ?? '');
  return returnTo.search;
};

describe('startSamlSignIn', () => {
  afterEach(() => {
    sessionStorage.clear();
  });

  it('sends the browser to the server’s login route, coming back to the app’s own page with a nonce', () => {
    const login = new URL(startSamlSignIn(SERVER, IDP, DONE, NOW));
    expect(`${login.origin}${login.pathname}`).toBe(`${SERVER}/v1/auth/saml/idp/idp%201/login`);
    const returnTo = new URL(login.searchParams.get('return_to') ?? '');
    expect(`${returnTo.origin}${returnTo.pathname}`).toBe('https://app.example.com/user/saml/done');
    const nonce = returnTo.searchParams.get('state');
    expect(nonce).toMatch(/^[\da-f-]{36}$/);
    expect(sessionStorage.getItem(SAML_NONCE_KEY)).toBe(JSON.stringify({ nonce, at: NOW }));
  });
});

describe('readSamlReturn', () => {
  afterEach(() => {
    sessionStorage.clear();
  });

  it('reads a return with no fragment as signed in, and spends the nonce', () => {
    const search = started();
    expect(readSamlReturn(search, '', NOW + 1)).toEqual({ kind: 'signed-in' });
    expect(sessionStorage.getItem(SAML_NONCE_KEY)).toBeNull();
    // A reload, or the same address again, finishes nothing.
    expect(readSamlReturn(search, '', NOW + 2)).toEqual({ kind: 'refused', reason: 'not-started' });
  });

  it('reads the second factor’s challenge from the fragment', () => {
    expect(readSamlReturn(started(), '#saml_mfa_challenge=c1', NOW + 1)).toEqual({ kind: 'mfa', challengeToken: 'c1' });
  });

  it.each([
    ['an empty challenge', '#saml_mfa_challenge='],
    ['a fragment that names no challenge', '#something=else'],
    ['a fragment that is not parameters', '#%%%'],
  ])('reads %s as malformed', (_case, hash) => {
    expect(readSamlReturn(started(), hash, NOW + 1)).toEqual({ kind: 'refused', reason: 'malformed' });
  });

  it('refuses a return this tab did not start, or whose nonce does not match', () => {
    expect(readSamlReturn('?state=whatever', '', NOW)).toEqual({ kind: 'refused', reason: 'not-started' });
    started();
    expect(readSamlReturn('?state=another', '', NOW + 1)).toEqual({ kind: 'refused', reason: 'not-started' });
    sessionStorage.setItem(SAML_NONCE_KEY, 'not json');
    expect(readSamlReturn('?state=x', '', NOW)).toEqual({ kind: 'refused', reason: 'not-started' });
  });

  it('refuses a sign-in started too long ago', () => {
    expect(readSamlReturn(started(), '', NOW + SAML_NONCE_TTL_MS + 1)).toEqual({ kind: 'refused', reason: 'expired' });
  });
});
