// SPDX-License-Identifier: AGPL-3.0-or-later
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_AUTH_SERVER as SERVER, testAuthConfig } from '../../tests/fixtures/authConfig';
import { AuthenticationContext } from '../AuthenticationContext';
import type { AuthenticationConfig } from '../Router';
import { SESSION_CHANGED_EVENT } from '../lib/session';
import { SamlDone, SamlSignInLink } from './SamlSignIn';
import { SAML_NONCE_KEY } from './samlApi';

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const DONE_PATH = '/user/saml/done';
const NOT_STARTED = 'This sign-in was not started from this window.';
const INCOMPLETE = 'The sign-in came back incomplete.';
const NONCE = '6f1c2d4e-0000-4000-8000-000000000001';
const LISTED = { identity_providers: [{ id: 'idp1', name: 'Head Office', login_url: '/ignored' }] };
const withSaml: AuthenticationConfig = { ...testAuthConfig, authModes: { ...testAuthConfig.authModes, saml: true } };

const show = (page: ReactNode, config: AuthenticationConfig = withSaml): ReturnType<typeof render> =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <AuthenticationContext value={config}>{page}</AuthenticationContext>
    </SWRConfig>,
  );

const reply = (...bodies: [number, object][]): ReturnType<typeof vi.fn> => {
  const fetchMock = vi.fn();
  for (const [status, body] of bodies) {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  }
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('SamlDone', () => {
  const realLocation = window.location;
  const replaceState = vi.fn();
  let sessionChanges = 0;
  const counted = (): void => {
    sessionChanges += 1;
  };

  /** Arrive at the done page as the server sends the browser there. */
  const arrive = (search: string, hash: string): void => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        href: `https://app.example.com${DONE_PATH}${search}${hash}`,
        pathname: DONE_PATH,
        search,
        hash,
        protocol: 'https:',
        hostname: 'app.example.com',
      },
    });
  };
  const startedHere = (): void => {
    sessionStorage.setItem(SAML_NONCE_KEY, JSON.stringify({ nonce: NONCE, at: Date.now() }));
  };

  beforeEach(() => {
    sessionChanges = 0;
    window.addEventListener(SESSION_CHANGED_EVENT, counted);
    vi.spyOn(window.history, 'replaceState').mockImplementation(replaceState);
  });

  afterEach(() => {
    window.removeEventListener(SESSION_CHANGED_EVENT, counted);
    vi.restoreAllMocks();
    replaceState.mockClear();
    vi.unstubAllGlobals();
    sessionStorage.clear();
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  });

  it('finishes a sign-in this tab started, telling the shell once, and clears the address', async () => {
    startedHere();
    arrive(`?state=${NONCE}`, '');
    show(<SamlDone />);
    await vi.waitFor(() => {
      expect(window.location.href).toBe('/user/manage');
    });
    expect(sessionChanges).toBe(1);
    expect(replaceState).toHaveBeenCalledWith(null, '', DONE_PATH);
  });

  it('takes the challenge out of the address at once, then asks for the second factor', async () => {
    const fetchMock = reply([HTTP_OK, { token: 'jwt-1' }]);
    startedHere();
    arrive(`?state=${NONCE}`, '#saml_mfa_challenge=c1');
    const user = userEvent.setup();
    const view = show(<SamlDone />);
    await user.type(await view.findByLabelText('Authenticator or recovery code'), '123456');
    expect(replaceState).toHaveBeenCalledWith(null, '', DONE_PATH);
    expect(sessionChanges).toBe(0);
    await user.click(view.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() => {
      expect(window.location.href).toBe('/user/manage');
    });
    expect(sessionChanges).toBe(1);
    expect(fetchMock).toHaveBeenLastCalledWith(
      `${SERVER}/v1/user/authorize/mfa`,
      expect.objectContaining({ body: '{"challenge_token":"c1","code":"123456"}' }),
    );
  });

  it('finishes nothing on a bare visit to the page', async () => {
    arrive('', '');
    const view = show(<SamlDone />);
    expect(await view.findByText(NOT_STARTED)).toBeInTheDocument();
    expect(sessionChanges).toBe(0);
  });

  it.each([
    ['another tab’s nonce', '?state=someone-else', '', NOT_STARTED],
    ['an empty challenge', `?state=${NONCE}`, '#saml_mfa_challenge=', INCOMPLETE],
    ['a malformed fragment', `?state=${NONCE}`, '#%%%', INCOMPLETE],
  ])('finishes nothing after %s, and offers to sign in again', async (_case, search, hash, reason) => {
    startedHere();
    arrive(search, hash);
    const view = show(<SamlDone />);
    expect(await view.findByText(reason)).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/user/saml');
    expect(window.location.href).toContain(DONE_PATH);
    expect(sessionChanges).toBe(0);
  });
});

describe('SamlSignInLink', () => {
  const realLocation = window.location;

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  });

  it('starts at the server with a return to the app’s own origin, never the listed address', async () => {
    reply([HTTP_OK, LISTED]);
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { href: 'https://app.example.com/user', origin: 'https://app.example.com' },
    });
    const user = userEvent.setup();
    const view = show(<SamlSignInLink />);
    await user.click(await view.findByRole('button', { name: 'Sign in with Head Office' }));

    const login = new URL(window.location.href);
    expect(`${login.origin}${login.pathname}`).toBe(`${SERVER}/v1/auth/saml/idp/idp1/login`);
    const returnTo = new URL(login.searchParams.get('return_to') ?? '');
    expect(`${returnTo.origin}${returnTo.pathname}`).toBe(`https://app.example.com${DONE_PATH}`);
    expect(sessionStorage.getItem(SAML_NONCE_KEY)).toContain(returnTo.searchParams.get('state') ?? 'missing');
  });

  it('shows nothing when the server runs no saml_consumer', async () => {
    const fetchMock = reply([HTTP_NOT_FOUND, { detail: 'Not Found' }]);
    const view = show(<SamlSignInLink />);
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledOnce();
    });
    expect(view.queryByRole('button')).toBeNull();
  });

  it('asks the server nothing unless the app turns SAML sign-in on', () => {
    const fetchMock = reply();
    const view = show(<SamlSignInLink />, testAuthConfig);
    expect(view.container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
