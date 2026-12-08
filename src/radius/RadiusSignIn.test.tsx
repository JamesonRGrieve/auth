// SPDX-License-Identifier: AGPL-3.0-or-later
import { render } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_AUTH_SERVER as SERVER, testAuthConfig } from '../../tests/fixtures/authConfig';
import { AuthenticationContext } from '../AuthenticationContext';
import type { AuthenticationConfig } from '../Router';
import { SESSION_CHANGED_EVENT } from '../lib/session';
import RadiusSignIn, { MAX_RADIUS_ROUNDS, RadiusSignInLink } from './RadiusSignIn';

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_BAD_GATEWAY = 502;

const ONE = { servers: [{ id: 'r1', name: 'Campus' }] };
const withRadius: AuthenticationConfig = { ...testAuthConfig, authModes: { ...testAuthConfig.authModes, radius: true } };
const challenge = (token: string, message: string | null = 'Enter the code from your token'): object => ({
  radius_challenge: true,
  radius_challenge_token: token,
  reply_message: message,
});

const reply = (...bodies: [number, object][]): ReturnType<typeof vi.fn> => {
  const fetchMock = vi.fn();
  for (const [status, body] of bodies) {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  }
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const show = (page: ReactNode, config: AuthenticationConfig = withRadius): ReturnType<typeof render> =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <AuthenticationContext value={config}>{page}</AuthenticationContext>
    </SWRConfig>,
  );

const signIn = async (user: UserEvent, view: ReturnType<typeof render>): Promise<void> => {
  await vi.waitFor(() => {
    expect(view.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });
  await user.type(view.getByLabelText('Username'), 'ada');
  await user.type(view.getByLabelText('Password'), 'pw');
  await user.click(view.getByRole('button', { name: 'Sign in' }));
};

const answerWith = async (user: UserEvent, view: ReturnType<typeof render>, code: string): Promise<void> => {
  // A new challenge brings a fresh, empty field; the last one keeps its answer until then.
  await vi.waitFor(() => {
    expect(view.getByLabelText('Code')).toHaveValue('');
  });
  await user.type(view.getByLabelText('Code'), code);
  await user.click(view.getByRole('button', { name: 'Continue' }));
};

describe('RadiusSignIn', () => {
  const realLocation = window.location;
  let sessionChanges = 0;
  const counted = (): void => {
    sessionChanges += 1;
  };

  beforeEach(() => {
    sessionChanges = 0;
    window.addEventListener(SESSION_CHANGED_EVENT, counted);
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { href: '', protocol: 'https:', hostname: 'app.example.com' },
    });
  });

  afterEach(() => {
    window.removeEventListener(SESSION_CHANGED_EVENT, counted);
    vi.unstubAllGlobals();
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  });

  it('answers the RADIUS challenge, showing its message as text, then signs in once', async () => {
    const fetchMock = reply(
      [HTTP_OK, ONE],
      [HTTP_OK, challenge('rc1', '<b>Enter</b> the code\nfrom your token')],
      [HTTP_OK, { token: 'jwt-1' }],
    );
    const user = userEvent.setup();
    const view = show(<RadiusSignIn />);
    expect(view.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
    await signIn(user, view);

    // The server's words, markup and all, as plain text.
    expect(await view.findByText(/<b>Enter<\/b> the code/)).toBeInTheDocument();
    expect(view.container.querySelector('b')).toBeNull();
    expect(view.getByLabelText('Code')).toHaveAttribute('autocomplete', 'one-time-code');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `${SERVER}/v1/auth/radius/login`,
      expect.objectContaining({ method: 'POST', body: '{"server_id":"r1","username":"ada","password":"pw"}' }),
    );
    await answerWith(user, view, ' 123456 ');

    await vi.waitFor(() => {
      expect(window.location.href).toBe('/user/manage');
    });
    expect(sessionChanges).toBe(1);
    expect(fetchMock).toHaveBeenLastCalledWith(
      `${SERVER}/v1/auth/radius/challenge`,
      expect.objectContaining({ body: '{"radius_challenge_token":"rc1","response":"123456"}' }),
    );
  });

  it(`answers at most ${String(MAX_RADIUS_ROUNDS)} challenges, then asks to start again`, async () => {
    const rounds = Array.from({ length: MAX_RADIUS_ROUNDS + 1 }, (_, n): [number, object] => [
      HTTP_OK,
      challenge(`rc${String(n)}`),
    ]);
    const fetchMock = reply([HTTP_OK, ONE], ...rounds);
    const user = userEvent.setup();
    const view = show(<RadiusSignIn />);
    await signIn(user, view);
    // One challenge after another: each answer waits for the one before it.
    await Array.from({ length: MAX_RADIUS_ROUNDS }).reduce<Promise<void>>(async (before) => {
      await before;
      await answerWith(user, view, '1');
    }, Promise.resolve());

    expect(await view.findByRole('alert')).toHaveTextContent('The sign-in server kept asking for more. Start again.');
    // The servers, the login and one answer per challenge shown: nothing more is sent.
    expect(fetchMock).toHaveBeenCalledTimes(MAX_RADIUS_ROUNDS + 2);
    expect(view.queryByLabelText('Code')).toBeNull();
    await user.click(view.getByRole('button', { name: 'Start again' }));
    expect(view.getByLabelText('Password')).toHaveValue('');
    expect(sessionChanges).toBe(0);
  });

  it('starts again after a refused answer, since the challenge is spent', async () => {
    reply([HTTP_OK, ONE], [HTTP_OK, challenge('rc1', null)], [HTTP_UNAUTHORIZED, { detail: 'Invalid credentials' }]);
    const user = userEvent.setup();
    const view = show(<RadiusSignIn />);
    await signIn(user, view);
    expect(await view.findByText('Enter the code you were sent.')).toBeInTheDocument();
    await answerWith(user, view, '000000');

    expect(await view.findByRole('alert')).toHaveTextContent('That did not work. Check what you entered, then start again.');
    await user.click(view.getByRole('button', { name: 'Start again' }));
    expect(view.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(sessionChanges).toBe(0);
  });

  it('asks for the account’s own second factor after the RADIUS server accepts', async () => {
    reply(
      [HTTP_OK, ONE],
      [HTTP_OK, { mfa_required: true, challenge_token: 'c1', methods: null }],
      [HTTP_OK, { token: 'jwt-2' }],
    );
    const user = userEvent.setup();
    const view = show(<RadiusSignIn />);
    await signIn(user, view);
    await user.type(await view.findByLabelText('Authenticator or recovery code'), '123456');
    await user.click(view.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() => {
      expect(window.location.href).toBe('/user/manage');
    });
    expect(sessionChanges).toBe(1);
  });

  it('says the sign-in server is unreachable on a 502, and keeps no password', async () => {
    reply([HTTP_OK, ONE], [HTTP_BAD_GATEWAY, { detail: 'RADIUS server did not answer' }]);
    const user = userEvent.setup();
    const view = show(<RadiusSignIn />);
    await signIn(user, view);
    expect(await view.findByRole('alert')).toHaveTextContent('The sign-in server could not be reached. Try again shortly.');
    expect(view.getByLabelText('Password')).toHaveValue('');
    expect(sessionChanges).toBe(0);
  });
});

describe('RadiusSignInLink', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('names the only server once the server lists it', async () => {
    reply([HTTP_OK, ONE]);
    const view = show(<RadiusSignInLink />);
    expect(await view.findByRole('link', { name: 'Sign in with Campus' })).toHaveAttribute('href', '/user/radius');
  });

  it('shows nothing when the server runs no radius_consumer', async () => {
    const fetchMock = reply([HTTP_NOT_FOUND, { detail: 'Not Found' }]);
    const view = show(<RadiusSignInLink />);
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledOnce();
    });
    expect(view.queryByRole('link')).toBeNull();
  });

  it('asks the server nothing unless the app turns RADIUS sign-in on', () => {
    const fetchMock = reply();
    const view = show(<RadiusSignInLink />, testAuthConfig);
    expect(view.container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
