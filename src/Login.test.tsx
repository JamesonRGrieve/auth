// SPDX-License-Identifier: AGPL-3.0-or-later
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { deleteCookie, getCookie, setCookie } from 'cookies-next/client';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { TEST_AUTH_SERVER as SERVER, testAuthConfig } from '../tests/fixtures/authConfig';
import { AuthenticationContext } from './AuthenticationContext';
import Login, { identifyPath, type LoginProps } from './Login';
import type { AuthenticationConfig } from './Router';

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation.js', () => ({ useRouter: () => ({ replace }) }));

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;

const renderLogin = (config: AuthenticationConfig = testAuthConfig): ReturnType<typeof render> =>
  render(
    <AuthenticationContext value={config}>
      <Login />
    </AuthenticationContext>,
  );

const reply = (...bodies: [number, object][]): ReturnType<typeof vi.fn> => {
  const fetchMock = vi.fn();
  for (const [status, body] of bodies) {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  }
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('Login', () => {
  const realLocation = window.location;

  beforeEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { href: '', protocol: 'https:', hostname: 'app.example.com' },
    });
    // The identify step remembers the address before sending someone here.
    setCookie('email', 'ada@example.com');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    deleteCookie('href');
    deleteCookie('invitation');
    deleteCookie('email');
    replace.mockClear();
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  });

  it('signs in straight away when the account has no second factor, storing no token itself', async () => {
    reply([HTTP_OK, { token: 'jwt-1' }]);
    const user = userEvent.setup();
    const view = renderLogin();
    await user.type(view.getByLabelText('Password'), 'pw');
    await user.click(view.getByRole('button', { name: 'Sign in' }));
    await vi.waitFor(() => {
      expect(window.location.href).toBe('/user/manage');
    });
    // The server sets the HttpOnly session cookie; the page keeps nothing script-readable.
    expect(document.cookie).not.toContain('jwt-1');
  });

  it('asks for the second factor, then signs in with the code', async () => {
    const fetchMock = reply(
      [HTTP_OK, { mfa_required: true, challenge_token: 'c1', methods: [{ id: 'm1', method_type: 'totp' }] }],
      [HTTP_OK, { token: 'jwt-2' }],
    );
    const user = userEvent.setup();
    const view = renderLogin();
    await user.type(view.getByLabelText('Password'), 'pw');
    await user.click(view.getByRole('button', { name: 'Sign in' }));

    await user.type(await view.findByLabelText('Authenticator or recovery code'), '123456');
    expect(window.location.href).toBe('');
    await user.click(view.getByRole('button', { name: 'Verify' }));

    await vi.waitFor(() => {
      expect(window.location.href).toBe('/user/manage');
    });
    expect(document.cookie).not.toContain('jwt-2');
    expect(fetchMock).toHaveBeenLastCalledWith(
      `${SERVER}/v1/user/authorize/mfa`,
      expect.objectContaining({ method: 'POST', body: '{"challenge_token":"c1","code":"123456"}' }),
    );
  });

  it.each([
    ['returns to the page the sign-in interrupted', '/chat/42?tab=files', '/chat/42?tab=files'],
    ['never leaves the site for a crafted return path', '//evil.example', '/user/manage'],
  ])('%s', async (_case, href, destination) => {
    setCookie('href', href);
    reply([HTTP_OK, { token: 'jwt-1' }]);
    const user = userEvent.setup();
    const view = renderLogin();
    await user.type(view.getByLabelText('Password'), 'pw');
    await user.click(view.getByRole('button', { name: 'Sign in' }));
    await vi.waitFor(() => {
      expect(window.location.href).toBe(destination);
    });
  });

  it('takes an invited user to the account page, with the code kept for it to answer the invitation', async () => {
    setCookie('invitation', 'inv-1');
    reply([HTTP_OK, { token: 'jwt-1' }]);
    const user = userEvent.setup();
    const view = renderLogin();
    await user.type(view.getByLabelText('Password'), 'pw');
    await user.click(view.getByRole('button', { name: 'Sign in' }));
    await vi.waitFor(() => {
      expect(window.location.href).toBe('/user/manage');
    });
    // The account page answers by this code and forgets it once it is answered or can't be used.
    expect(getCookie('invitation')).toBe('inv-1');
  });

  it('emails a sign-in link instead of asking for a password in magic-link mode', async () => {
    setCookie('email', 'ada@example.com');
    const fetchMock = reply([HTTP_OK, { status: 'accepted' }]);
    const user = userEvent.setup();
    const view = renderLogin({ ...testAuthConfig, authModes: { basic: false, magical: true, passkey: false } });
    expect(view.queryByLabelText('Password')).toBeNull();
    await user.click(view.getByRole('button', { name: 'Email me a sign-in link' }));
    expect(await view.findByRole('status')).toHaveTextContent('If ada@example.com has an account');
    expect(fetchMock).toHaveBeenCalledWith(
      `${SERVER}/v1/auth/magic-link/request`,
      expect.objectContaining({ method: 'POST', body: '{"email":"ada@example.com"}' }),
    );
    deleteCookie('email');
  });

  it('keeps the challenge open after a wrong code', async () => {
    reply(
      [HTTP_OK, { mfa_required: true, challenge_token: 'c1', methods: [] }],
      [HTTP_UNAUTHORIZED, { detail: 'Invalid MFA code' }],
    );
    const user = userEvent.setup();
    const view = renderLogin();
    await user.type(view.getByLabelText('Password'), 'pw');
    await user.click(view.getByRole('button', { name: 'Sign in' }));
    await user.type(await view.findByLabelText('Authenticator or recovery code'), '000000');
    await user.click(view.getByRole('button', { name: 'Verify' }));
    expect(await view.findByRole('alert')).toHaveTextContent('Invalid MFA code');
    expect(view.getByLabelText('Authenticator or recovery code')).toBeInTheDocument();
  });

  it('allows one attempt at a time', async () => {
    let answer: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn(
      async () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    const view = renderLogin();
    await user.type(view.getByLabelText('Password'), 'pw');
    await user.click(view.getByRole('button', { name: 'Sign in' }));
    expect(view.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    answer?.(new Response('{"detail":"Invalid credentials"}', { status: HTTP_UNAUTHORIZED }));
    expect(await view.findByText('Invalid credentials')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows the server’s reason for a refused password', async () => {
    reply([HTTP_UNAUTHORIZED, { detail: 'Invalid credentials' }]);
    const user = userEvent.setup();
    const view = renderLogin();
    await user.type(view.getByLabelText('Password'), 'wrong');
    await user.click(view.getByRole('button', { name: 'Sign in' }));
    expect(await view.findByRole('alert')).toHaveTextContent('Invalid credentials');
    const password = view.getByLabelText('Password');
    expect(password).toHaveAttribute('aria-invalid', 'true');
    expect(password).toHaveAccessibleDescription('Invalid credentials');
  });

  it('describes the password by the reCAPTCHA prompt without marking it wrong', async () => {
    const user = userEvent.setup();
    const view = renderLogin({ ...testAuthConfig, recaptchaSiteKey: 'site-key' });
    await user.type(view.getByLabelText('Password'), 'pw');
    await user.click(view.getByRole('button', { name: 'Sign in' }));
    const password = view.getByLabelText('Password');
    expect(password).toHaveAccessibleDescription('Please complete the reCAPTCHA.');
    expect(password).toHaveAttribute('aria-invalid', 'false');
  });

  it('sends someone who came straight here back to the identify step', async () => {
    deleteCookie('email');
    const view = renderLogin({ ...testAuthConfig, authModes: { basic: false, magical: false, passkey: false } });
    expect(await view.findByRole('status')).toHaveTextContent('Taking you to the start of sign-in');
    expect(view.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(replace).toHaveBeenCalledWith(identifyPath(testAuthConfig));
  });

  it('stays for a passkey, which needs no address', () => {
    deleteCookie('email');
    renderLogin({ ...testAuthConfig, authModes: { basic: true, magical: false, passkey: true } });
    expect(replace).not.toHaveBeenCalled();
  });

  it('keeps the optional login endpoint override', () => {
    expectTypeOf<LoginProps>().toEqualTypeOf<{ userLoginEndpoint?: string }>();
  });
});
