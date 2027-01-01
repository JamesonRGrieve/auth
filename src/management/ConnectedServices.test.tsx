// SPDX-License-Identifier: AGPL-3.0-or-later
import { render, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthServerProvider } from '../AuthServerContext';
import type { Identity } from '../oauth2/link';
import { PENDING_OAUTH_KEY } from '../oauth2/pending';
import { ConnectedServices } from './ConnectedServices';

const SERVER = 'https://app.example.com/api';
const OAUTH = `${SERVER}/v1/auth/oauth`;
const HTTP_OK = 200;
const HTTP_NO_CONTENT = 204;
const HTTP_PRECONDITION_FAILED = 412;
const HTTP_SERVER_ERROR = 500;
const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize?state=s1';
const LINKED_AT = '2026-10-03T09:00:00.000001';
const SIGNED_IN_AT = '2026-10-03T09:30:00.000002';
const PAUSED_AT = '2026-10-03T10:00:00.000003';
const DISCONNECT_GOOGLE = 'Disconnect Google ada@example.com';
const PAUSE_GOOGLE = 'Pause Google ada@example.com';
const CONNECT_GOOGLE = 'Connect Google';

const json = (body: object, status = HTTP_OK): Response => new Response(JSON.stringify(body), { status });

const renderServices = (): ReturnType<typeof render> =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <AuthServerProvider baseUrl={SERVER}>
        <ConnectedServices />
      </AuthServerProvider>
    </SWRConfig>,
  );

const googleIdentity = (updatedAt: string | null): Identity => ({
  id: 'i1',
  provider_instance_id: 'pi-google',
  provider: 'google',
  email: 'ada@example.com',
  paused: false,
  created_at: LINKED_AT,
  updated_at: updatedAt,
});

const homeIdentity: Identity = {
  id: 'i2',
  provider_instance_id: 'pi-google',
  provider: 'google',
  email: 'ada@home.example',
  paused: true,
  created_at: LINKED_AT,
  updated_at: null,
};

/** The version the server holds the identity at, as If-Match must name it. */
const versionOf = (identity: Identity | undefined): string => `"${identity?.updated_at ?? identity?.created_at ?? ''}"`;

const refused = (current: Identity | undefined): Response =>
  json({ detail: 'The record was changed since it was read', current }, HTTP_PRECONDITION_FAILED);

describe('ConnectedServices', () => {
  const realLocation = window.location;
  const assign = vi.fn();
  let linked: Identity[] = [];
  const pauses: string[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === `${OAUTH}/providers`) {
      return Promise.resolve(
        json({
          providers: [
            { name: 'google', provider: 'google', friendly_name: 'Google', kind: 'oidc' },
            { name: 'github', provider: 'github', friendly_name: 'GitHub', kind: 'oauth2' },
          ],
        }),
      );
    }
    if (url.startsWith(`${OAUTH}/identity?`)) {
      return Promise.resolve(json({ o_auth_identities: linked }));
    }
    if (url === `${OAUTH}/link/authorize`) {
      return Promise.resolve(json({ authorize_url: AUTHORIZE_URL, state: 's1' }));
    }
    const match = /\/identity\/(?<id>[^/]+)(?<paused>\/paused)?$/u.exec(url);
    const current = linked.find(({ id }) => id === match?.groups?.['id']);
    // Like the server, write only at the identity's current version.
    if (current !== undefined && new Headers(init?.headers).get('If-Match') !== versionOf(current)) {
      return Promise.resolve(refused(current));
    }
    if (current !== undefined && match?.groups?.['paused'] !== undefined && init?.method === 'PUT') {
      const paused = init.body === JSON.stringify({ paused: true });
      pauses.push(`${current.id} ${String(paused)}`);
      linked = linked.map((identity) => (identity === current ? { ...identity, paused, updated_at: PAUSED_AT } : identity));
      return Promise.resolve(json({ ...current, paused }));
    }
    if (current !== undefined && init?.method === 'DELETE') {
      linked = linked.filter((identity) => identity !== current);
      return Promise.resolve(new Response(null, { status: HTTP_NO_CONTENT }));
    }
    return Promise.resolve(new Response('{"detail":"unexpected"}', { status: HTTP_SERVER_ERROR }));
  });

  beforeEach(() => {
    linked = [googleIdentity(null)];
    pauses.length = 0;
    sessionStorage.clear();
    vi.stubGlobal('fetch', fetchMock);
    assign.mockReset();
    Object.defineProperty(window, 'location', { configurable: true, value: { assign } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockClear();
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  });

  it('lists the configured services with what is linked', async () => {
    const view = renderServices();
    const list = await view.findByRole('list', { name: 'Connected services' });
    expect(await within(list).findByText('Connected as ada@example.com')).toBeInTheDocument();
    expect(within(list).getByText('GitHub', { selector: 'p' })).toBeInTheDocument();
    expect(within(list).getByText('Not connected')).toBeInTheDocument();
  });

  it('lists every account at a provider, a paused one marked, and offers to connect another', async () => {
    linked = [googleIdentity(null), homeIdentity];
    const view = renderServices();
    const accounts = await view.findByRole('list', { name: 'Google accounts' });
    expect(within(accounts).getAllByRole('listitem')).toHaveLength(2);
    expect(within(accounts).getByText('(paused)')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Resume Google ada@home.example' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Disconnect Google ada@home.example' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Connect another Google account' })).toBeInTheDocument();
    expect(view.getByText(/nothing may use it, your agents included/u)).toBeInTheDocument();
  });

  it('leaves for the provider to connect, remembering the link', async () => {
    const user = userEvent.setup();
    const view = renderServices();
    await user.click(await view.findByRole('button', { name: 'Connect GitHub' }));
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith(AUTHORIZE_URL);
    });
    expect(JSON.parse(sessionStorage.getItem(PENDING_OAUTH_KEY) ?? '')).toEqual({
      kind: 'link',
      provider: 'github',
      state: 's1',
    });
  });

  it('disconnects after confirming', async () => {
    const user = userEvent.setup();
    const view = renderServices();
    await user.click(await view.findByRole('button', { name: DISCONNECT_GOOGLE }));
    await user.click(await view.findByRole('button', { name: 'Disconnect' }));
    expect(await view.findByRole('button', { name: CONNECT_GOOGLE })).toBeInTheDocument();
  });

  it('shows an identity that changed since the page loaded, and unlinks it only when asked again', async () => {
    const user = userEvent.setup();
    const view = renderServices();
    const disconnect = await view.findByRole('button', { name: DISCONNECT_GOOGLE });
    linked = [googleIdentity(SIGNED_IN_AT)];
    await user.click(disconnect);
    await user.click(await view.findByRole('button', { name: 'Disconnect' }));
    expect(await view.findByText(/changed since this page loaded/u)).toBeInTheDocument();
    expect(linked).toHaveLength(1);

    await user.click(view.getByRole('button', { name: DISCONNECT_GOOGLE }));
    await user.click(await view.findByRole('button', { name: 'Disconnect' }));
    expect(await view.findByRole('button', { name: CONNECT_GOOGLE })).toBeInTheDocument();
    expect(linked).toHaveLength(0);
  });

  it('pauses an account at the version it was loaded at, then resumes it', async () => {
    const user = userEvent.setup();
    const view = renderServices();
    await user.click(await view.findByRole('button', { name: PAUSE_GOOGLE }));
    const resume = await view.findByRole('button', { name: 'Resume Google ada@example.com' });
    expect(view.getByText('(paused)')).toBeInTheDocument();
    await user.click(resume);
    expect(await view.findByRole('button', { name: PAUSE_GOOGLE })).toBeInTheDocument();
    expect(pauses).toEqual(['i1 true', 'i1 false']);
  });

  it('pauses nothing on a stale view, and shows the account as it is now', async () => {
    const user = userEvent.setup();
    const view = renderServices();
    const pause = await view.findByRole('button', { name: PAUSE_GOOGLE });
    linked = [googleIdentity(SIGNED_IN_AT)];
    await user.click(pause);
    expect(
      await view.findByText(/changed since this page loaded\. It has been refreshed: pause it again/u),
    ).toBeInTheDocument();
    expect(pauses).toEqual([]);
  });
});
