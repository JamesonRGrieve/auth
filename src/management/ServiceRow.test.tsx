// SPDX-License-Identifier: AGPL-3.0-or-later
import { render, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, type Mock, vi } from 'vitest';
import type { Identity, LinkProvider } from '../oauth2/link';
import { type Account, accountName, type Service, ServiceRow, spoken } from './ServiceRow';

const GOOGLE: LinkProvider = { name: 'google', provider: 'google', friendly_name: 'Google' };
const WORK: Identity = { id: 'i1', provider_instance_id: 'pi-google', provider: 'google', email: 'ada@work.example' };
const HOME: Identity = { ...WORK, id: 'i2', email: null, display_name: 'Ada', paused: true };

interface Handlers {
  onConnect: Mock<(provider: LinkProvider) => void>;
  onDisconnect: Mock<(account: Account) => void>;
  onPause: Mock<(account: Account, paused: boolean) => void>;
}

const handlers = (): Handlers => ({
  onConnect: vi.fn<(provider: LinkProvider) => void>(),
  onDisconnect: vi.fn<(account: Account) => void>(),
  onPause: vi.fn<(account: Account, paused: boolean) => void>(),
});

const renderRow = (service: Service, on = handlers(), pausingId: string | null = null): ReturnType<typeof render> =>
  render(
    <ul>
      <ServiceRow service={service} connecting={false} pausingId={pausingId} {...on} />
    </ul>,
  );

describe('ServiceRow', () => {
  it('offers to connect a provider with no account linked', async () => {
    const user = userEvent.setup();
    const on = handlers();
    const view = renderRow({ provider: GOOGLE, accounts: [] }, on);
    expect(view.getByText('Not connected')).toBeInTheDocument();
    expect(view.queryByRole('list', { name: 'Google accounts' })).not.toBeInTheDocument();
    await user.click(view.getByRole('button', { name: 'Connect Google' }));
    expect(on.onConnect).toHaveBeenCalledWith(GOOGLE);
  });

  it('lists each account with its own pause or resume and disconnect', async () => {
    const user = userEvent.setup();
    const on = handlers();
    const view = renderRow({ provider: GOOGLE, accounts: [WORK, HOME] }, on);
    const accounts = view.getByRole('list', { name: 'Google accounts' });
    expect(within(accounts).getAllByRole('listitem')).toHaveLength(2);
    expect(within(accounts).getByText('(paused)')).toBeInTheDocument();
    await user.click(view.getByRole('button', { name: 'Pause Google ada@work.example' }));
    expect(on.onPause).toHaveBeenCalledWith({ provider: GOOGLE, identity: WORK }, true);
    await user.click(view.getByRole('button', { name: 'Resume Google Ada' }));
    expect(on.onPause).toHaveBeenLastCalledWith({ provider: GOOGLE, identity: HOME }, false);
    await user.click(view.getByRole('button', { name: 'Disconnect Google Ada' }));
    expect(on.onDisconnect).toHaveBeenCalledWith({ provider: GOOGLE, identity: HOME });
    await user.click(view.getByRole('button', { name: 'Connect another Google account' }));
    expect(on.onConnect).toHaveBeenCalledWith(GOOGLE);
  });

  it('holds an account’s pause button while its pause is on its way', () => {
    const view = renderRow({ provider: GOOGLE, accounts: [WORK, HOME] }, handlers(), WORK.id);
    expect(view.getByRole('button', { name: 'Pause Google ada@work.example' })).toBeDisabled();
    expect(view.getByRole('button', { name: 'Resume Google Ada' })).toBeEnabled();
  });

  it('names an account by its address, else its name, else by the provider alone', () => {
    expect(accountName(WORK)).toBe('ada@work.example');
    expect(accountName(HOME)).toBe('Ada');
    expect(spoken({ provider: GOOGLE, identity: { ...WORK, email: null } })).toBe('Google');
  });
});
