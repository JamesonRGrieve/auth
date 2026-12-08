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
import LdapSignIn, { LdapSignInLink } from './LdapSignIn';

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY = 429;

const ONE = { directories: [{ id: 'd1', name: 'Head Office' }] };
const TWO = {
  directories: [
    { id: 'd1', name: 'Head Office' },
    { id: 'd2', name: 'Workshop' },
  ],
};
const withLdap: AuthenticationConfig = { ...testAuthConfig, authModes: { ...testAuthConfig.authModes, ldap: true } };

const reply = (...bodies: [number, object][]): ReturnType<typeof vi.fn> => {
  const fetchMock = vi.fn();
  for (const [status, body] of bodies) {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  }
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const show = (page: ReactNode, config: AuthenticationConfig = withLdap): ReturnType<typeof render> =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <AuthenticationContext value={config}>{page}</AuthenticationContext>
    </SWRConfig>,
  );

describe('LdapSignIn', () => {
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

  it('signs in with the only directory, tells the shell once, and keeps no password', async () => {
    const fetchMock = reply([HTTP_OK, ONE], [HTTP_OK, { token: 'jwt-1', mfa_required: false }]);
    const user = userEvent.setup();
    const view = show(<LdapSignIn />);
    // One directory: nothing to choose.
    await vi.waitFor(() => {
      expect(view.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    });
    expect(view.queryByLabelText('Directory')).toBeNull();
    const password = view.getByLabelText('Password');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    await user.type(view.getByLabelText('Username'), ' ada ');
    await user.type(password, 'pw');
    await user.click(view.getByRole('button', { name: 'Sign in' }));

    await vi.waitFor(() => {
      expect(window.location.href).toBe('/user/manage');
    });
    expect(sessionChanges).toBe(1);
    expect(fetchMock).toHaveBeenLastCalledWith(
      `${SERVER}/v1/auth/ldap/login`,
      expect.objectContaining({ method: 'POST', body: '{"directory_id":"d1","username":"ada","password":"pw"}' }),
    );
    expect(password).toHaveValue('');
  });

  it('names the chosen directory, then asks for the second factor the server owes', async () => {
    const fetchMock = reply(
      [HTTP_OK, TWO],
      // The directory login's challenge names no methods.
      [HTTP_OK, { mfa_required: true, challenge_token: 'c1' }],
      [HTTP_OK, { token: 'jwt-2' }],
    );
    const user = userEvent.setup();
    const view = show(<LdapSignIn />);
    await user.selectOptions(await view.findByLabelText('Directory'), 'Workshop');
    await user.type(view.getByLabelText('Username'), 'ada');
    await user.type(view.getByLabelText('Password'), 'pw');
    await user.click(view.getByRole('button', { name: 'Sign in' }));

    await user.type(await view.findByLabelText('Authenticator or recovery code'), '123456');
    expect(sessionChanges).toBe(0);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `${SERVER}/v1/auth/ldap/login`,
      expect.objectContaining({ body: '{"directory_id":"d2","username":"ada","password":"pw"}' }),
    );
    await user.click(view.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() => {
      expect(window.location.href).toBe('/user/manage');
    });
    expect(sessionChanges).toBe(1);
  });

  it.each([
    [HTTP_UNAUTHORIZED, { detail: 'Invalid credentials' }, 'That username and password did not work with this directory.'],
    [HTTP_TOO_MANY, { detail: 'Rate limit exceeded' }, 'Too many attempts. Wait a minute, then try again.'],
  ])('says why a %i failed, clears the password, and tells the shell nothing', async (status, body, message) => {
    reply([HTTP_OK, ONE], [status, body]);
    const user = userEvent.setup();
    const view = show(<LdapSignIn />);
    await vi.waitFor(() => {
      expect(view.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    });
    await user.type(view.getByLabelText('Username'), 'ada');
    await user.type(view.getByLabelText('Password'), 'wrong');
    await user.click(view.getByRole('button', { name: 'Sign in' }));

    expect(await view.findByRole('alert')).toHaveTextContent(message);
    expect(view.getByLabelText('Password')).toHaveValue('');
    expect(window.location.href).toBe('');
    expect(sessionChanges).toBe(0);
  });

  it('says it is not available when the server runs no directory sign-in', async () => {
    reply([HTTP_NOT_FOUND, { detail: 'Not Found' }]);
    const view = show(<LdapSignIn />);
    expect(await view.findByText('Directory sign-in is not available here.')).toBeInTheDocument();
    expect(view.queryByLabelText('Password')).toBeNull();
  });
});

describe('LdapSignInLink', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('names the only directory once the server lists it', async () => {
    const fetchMock = reply([HTTP_OK, ONE]);
    const view = show(<LdapSignInLink />);
    expect(await view.findByRole('link', { name: 'Sign in with Head Office' })).toHaveAttribute('href', '/user/ldap');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    ['the server runs no ldap_consumer', HTTP_NOT_FOUND, { detail: 'Not Found' }],
    ['the server names no directory', HTTP_OK, { directories: [] }],
  ])('shows nothing when %s', async (_case, status, body) => {
    const fetchMock = reply([status, body]);
    const view = show(<LdapSignInLink />);
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledOnce();
    });
    expect(view.queryByRole('link')).toBeNull();
  });

  it('asks the server nothing unless the app turns directory sign-in on', () => {
    const fetchMock = reply();
    const view = show(<LdapSignInLink />, testAuthConfig);
    expect(view.container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
