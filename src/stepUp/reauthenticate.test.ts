// SPDX-License-Identifier: AGPL-3.0-or-later
import { getCookie } from 'cookies-next/client';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { TEST_AUTH_SERVER as SERVER } from '../../tests/fixtures/authConfig';
import { FakeCredential, fakeBrowser } from '../../tests/fixtures/webauthn';
import { AuthApiError } from '../lib/api';
import { SESSION_CHANGED_EVENT } from '../lib/session';
import {
  AccountSwitchedError,
  isStepUpRefusal,
  reauthenticate,
  STEP_UP_RETURN_KEY,
  STEP_UP_RETURN_TTL_MS,
  startProviderStepUp,
  takeStepUpReturn,
} from './reauthenticate';

const ME = { id: 'u1', email: 'me@example.com' };
const SOMEONE_ELSE = { id: 'u2', email: 'other@example.com' };
const NOW = 1_800_000_000_000;
const AUTHORIZE = `${SERVER}/v1/user/authorize`;
const REAUTHENTICATE = `${SERVER}/v1/user/reauthenticate`;
const PASSKEY_OPTIONS = `${SERVER}/v1/webauthn/reauthenticate/options`;
const PASSKEY_VERIFY = `${SERVER}/v1/webauthn/reauthenticate/verify`;
const REQUEST_OPTIONS = { challenge: 'Y2hhbGxlbmdl', rpId: 'example.com', userVerification: 'required' };
const ASSERTION = { id: 'a2V5', rawId: 'a2V5', type: 'public-key' };
const CURRENT_USER = `${SERVER}/v1/user`;
const LOGOUT = `${SERVER}/v1/user/logout`;
const CHALLENGE = { mfa_required: true, challenge_token: 'c1', methods: [{ id: 'm1', method_type: 'totp' }] };

const json = (body: object, status = 200): Response => new Response(JSON.stringify(body), { status });

/** The address a fetch was asked for, however it was named. */
const urlOf = (input: RequestInfo | URL): string => (input instanceof Request ? input.url : input.toString());

/** A fetch that answers each URL from its own queue, and records what was asked. */
function server(answers: Record<string, Response[]>): Mock<typeof fetch> {
  const queues = new Map(Object.entries(answers));
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = urlOf(input);
    const next = queues.get(url)?.shift();
    return next === undefined ? Promise.reject(new Error(`Nothing answers ${url}`)) : Promise.resolve(next);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

class Refusal extends Error {
  readonly code = 'step_up_required';
  readonly maxAgeSeconds = 900;
}

describe('isStepUpRefusal', () => {
  it('knows the step-up refusal by its code, and nothing else', () => {
    expect(isStepUpRefusal(new Refusal('Sign in again'))).toBe(true);
    expect(isStepUpRefusal(new AuthApiError(401, 'Signed out'))).toBe(false);
    expect(isStepUpRefusal(new Error('step_up_required'))).toBe(false);
    expect(isStepUpRefusal({ code: 'step_up_required', maxAgeSeconds: 900 })).toBe(false);
  });

  it('narrows a catch clause’s variable as it is, with no cast', () => {
    let maxAgeSeconds: number | null = null;
    try {
      throw new Refusal('Sign in again');
    } catch (error) {
      // Strict tsc: the catch variable is unknown, and the guard alone makes its fields readable.
      if (isStepUpRefusal(error)) {
        maxAgeSeconds = error.maxAgeSeconds;
      }
    }
    expect(maxAgeSeconds).toBe(900);
  });
});

describe('reauthenticate', () => {
  let sessionChanges = 0;
  const counted = (): void => {
    sessionChanges += 1;
  };

  beforeEach(() => {
    sessionChanges = 0;
    window.addEventListener(SESSION_CHANGED_EVENT, counted);
  });

  afterEach(() => {
    window.removeEventListener(SESSION_CHANGED_EVENT, counted);
    vi.unstubAllGlobals();
  });

  it('renews the session with its password: no account named, since the session names it', async () => {
    const fetchMock = server({ [REAUTHENTICATE]: [json({ token: 't' })] });
    await expect(reauthenticate(SERVER, ME, { kind: 'password', password: 'secret' })).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.body).toBe('{"password":"secret"}');
    expect(new Headers(init?.headers).get('Authorization')).toBeNull();
  });

  it('hands back the second factor’s challenge for the same session', async () => {
    const fetchMock = server({ [REAUTHENTICATE]: [json(CHALLENGE)] });
    await expect(reauthenticate(SERVER, ME, { kind: 'password', password: 'secret' })).resolves.toEqual(CHALLENGE);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('renews the session with a passkey of the account’s own', async () => {
    const browser = fakeBrowser(new FakeCredential(ASSERTION));
    try {
      const fetchMock = server({
        [PASSKEY_OPTIONS]: [json({ ceremony_id: 'c1', public_key: REQUEST_OPTIONS })],
        [PASSKEY_VERIFY]: [json({ token: 't' })],
      });
      await expect(reauthenticate(SERVER, ME, { kind: 'passkey' })).resolves.toBeNull();
      expect(fetchMock.mock.calls.map(([input]) => urlOf(input))).toEqual([PASSKEY_OPTIONS, PASSKEY_VERIFY]);
    } finally {
      browser.restore();
    }
  });

  it('passes on a refused password unchanged, leaving the session as it was', async () => {
    server({
      [REAUTHENTICATE]: [json({ detail: { code: 'reauthentication_failed', message: 'Invalid credentials' } }, 401)],
    });
    await expect(reauthenticate(SERVER, ME, { kind: 'password', password: 'wrong' })).rejects.toMatchObject({
      status: 401,
      detail: 'Invalid credentials',
    });
    expect(sessionChanges).toBe(0);
  });

  describe('on a server older than 192b673b (no reauthenticate routes)', () => {
    const missing = (): Response => json({ detail: 'Not Found' }, 404);

    it('signs the same account in again with its password, sending its own email, never one typed', async () => {
      const fetchMock = server({
        [REAUTHENTICATE]: [missing()],
        [AUTHORIZE]: [json({ token: 't' })],
        [CURRENT_USER]: [json({ user: ME })],
      });
      await expect(reauthenticate(SERVER, ME, { kind: 'password', password: 'secret' })).resolves.toBeNull();
      const sent = new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get('Authorization');
      expect(atob((sent ?? '').replace('Basic ', ''))).toBe('me@example.com:secret');
    });

    it('hands back the second factor’s challenge, checking the account only once that is answered', async () => {
      const fetchMock = server({ [REAUTHENTICATE]: [missing()], [AUTHORIZE]: [json(CHALLENGE)] });
      await expect(reauthenticate(SERVER, ME, { kind: 'password', password: 'secret' })).resolves.toEqual(CHALLENGE);
      expect(fetchMock.mock.calls.map(([input]) => urlOf(input))).toEqual([REAUTHENTICATE, AUTHORIZE]);
    });

    it('signs in with the account’s passkey, the browser asked only once', async () => {
      const browser = fakeBrowser(new FakeCredential(ASSERTION));
      try {
        const fetchMock = server({
          [PASSKEY_OPTIONS]: [missing()],
          [`${SERVER}/v1/webauthn/authenticate/options`]: [json({ ceremony_id: 'c1', public_key: REQUEST_OPTIONS })],
          [`${SERVER}/v1/webauthn/authenticate/verify`]: [json({ token: 't' })],
          [CURRENT_USER]: [json({ user: ME })],
        });
        await expect(reauthenticate(SERVER, ME, { kind: 'passkey' })).resolves.toBeNull();
        expect(fetchMock.mock.calls[1]?.[1]?.body).toBe('{"email":"me@example.com"}');
        expect(browser.get).toHaveBeenCalledOnce();
      } finally {
        browser.restore();
      }
    });

    it('signs out at once when a different account came back, and says so', async () => {
      const fetchMock = server({
        [REAUTHENTICATE]: [missing()],
        [AUTHORIZE]: [json({ token: 't' })],
        [CURRENT_USER]: [json({ user: SOMEONE_ELSE })],
        [LOGOUT]: [new Response(null, { status: 204 })],
      });
      await expect(reauthenticate(SERVER, ME, { kind: 'password', password: 'secret' })).rejects.toBeInstanceOf(
        AccountSwitchedError,
      );
      expect(fetchMock).toHaveBeenLastCalledWith(LOGOUT, expect.objectContaining({ method: 'POST' }));
      expect(sessionChanges).toBe(1);
    });
  });
});

describe('a step-up through an identity provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('remembers whom it was for and the page to come back to, then goes to the provider', async () => {
    server({
      [`${SERVER}/v1/auth/oauth/authorize`]: [json({ authorize_url: 'https://idp.example.com/auth?x=1', state: 's1' })],
    });
    await expect(startProviderStepUp(SERVER, 'google', ME, '/user/manage?tab=keys', NOW)).resolves.toBe(
      'https://idp.example.com/auth?x=1',
    );
    expect(getCookie('href')).toBe('/user/manage?tab=keys');
    expect(takeStepUpReturn(NOW + 1)).toBe('u1');
    // Taken once: a reload finds nothing.
    expect(takeStepUpReturn(NOW + 2)).toBeNull();
  });

  it('forgets a return that came back too late, or that is not one it wrote', () => {
    sessionStorage.setItem(STEP_UP_RETURN_KEY, JSON.stringify({ accountId: 'u1', at: NOW }));
    expect(takeStepUpReturn(NOW + STEP_UP_RETURN_TTL_MS + 1)).toBeNull();
    sessionStorage.setItem(STEP_UP_RETURN_KEY, 'not json');
    expect(takeStepUpReturn(NOW)).toBeNull();
  });
});
