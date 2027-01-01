'use client';
// SPDX-License-Identifier: AGPL-3.0-or-later
// One identity provider on the connected services page, with every account the user linked at it:
// each can be paused or resumed and disconnected, and another can be connected.
import { Button } from '@jgrieve/forms/components/ui/button';
import type { ReactElement } from 'react';
import { LuPause as Pause, LuPlay as Resume, LuPlus as Plus, LuUnlink as Unlink } from 'react-icons/lu';
import { oauth2ProviderDisplay } from '../oauth2/OAuthProviders';
import type { Identity, LinkProvider } from '../oauth2/link';

const providerDescriptions: ReadonlyMap<string, string> = new Map([
  [
    'google',
    'Connect your Google account to enable AI interactions with Gmail and Google Calendar. This allows agents to read and send emails, manage your calendar events, and help organize your digital life.',
  ],
  [
    'microsoft',
    'Link your Microsoft account to enable AI management of Outlook emails and calendar. Your agents can help schedule meetings, respond to emails, and keep your calendar organized.',
  ],
  [
    'github',
    'Connect to GitHub to enable AI assistance with repository management. Agents can help analyze codebases, create pull requests, review code changes, and manage issues.',
  ],
]);

const DEFAULT_DESCRIPTION = 'Connect this service to enable AI integration.';

/** A provider with every account the user has linked at it, in the order the server lists them. */
export interface Service {
  provider: LinkProvider;
  accounts: Identity[];
}

/** One of the user's accounts at a provider, for the rows, the dialog and the messages. */
export interface Account {
  provider: LinkProvider;
  identity: Identity;
}

/** How an account reads: the address or name the provider gave, or nothing when it gave neither. */
export const accountName = ({ email, display_name: name }: Identity): string => email ?? name ?? '';

/** The account as a screen reader hears it on its buttons: "Google ada@example.com". */
export const spoken = ({ provider, identity }: Account): string => {
  const who = accountName(identity);
  return who === '' ? provider.friendly_name : `${provider.friendly_name} ${who}`;
};

interface AccountRowProps {
  account: Account;
  onDisconnect: (account: Account) => void;
  onPause: (account: Account, paused: boolean) => void;
  /** A pause or resume of this account is on its way. */
  pausing: boolean;
}

function AccountRow({ account, onDisconnect, onPause, pausing }: AccountRowProps): ReactElement {
  const { identity } = account;
  const who = accountName(identity);
  const paused = identity.paused === true;
  const label = spoken(account);
  return (
    <li className='flex flex-wrap items-center justify-between gap-2'>
      <p className='text-sm text-muted-foreground'>
        {who === '' ? 'Connected' : `Connected as ${who}`}
        {paused && <span className='font-medium'> (paused)</span>}
      </p>
      <div className='flex gap-2'>
        <Button variant='outline' size='sm' disabled={pausing} onClick={() => onPause(account, !paused)}>
          {paused ? <Resume className='h-4 w-4' aria-hidden /> : <Pause className='h-4 w-4' aria-hidden />}
          {paused ? 'Resume' : 'Pause'}
          <span className='sr-only'> {label}</span>
        </Button>
        <Button variant='outline' size='sm' onClick={() => onDisconnect(account)}>
          <Unlink className='h-4 w-4' aria-hidden />
          Disconnect<span className='sr-only'> {label}</span>
        </Button>
      </div>
    </li>
  );
}

interface ServiceRowProps {
  service: Service;
  onConnect: (provider: LinkProvider) => void;
  /** A link is being started; connecting again would open a second round trip. */
  connecting: boolean;
  onDisconnect: (account: Account) => void;
  onPause: (account: Account, paused: boolean) => void;
  /** The account whose pause or resume is on its way, if any. */
  pausingId: string | null;
}

export function ServiceRow({
  service,
  onConnect,
  connecting,
  onDisconnect,
  onPause,
  pausingId,
}: ServiceRowProps): ReactElement {
  const { provider, accounts } = service;
  const name = provider.friendly_name;
  const none = accounts.length === 0;
  return (
    <li className='flex flex-col space-y-4 rounded-lg border p-4'>
      <div className='flex items-center justify-between gap-2'>
        <div className='flex items-center space-x-4'>
          <span aria-hidden>{oauth2ProviderDisplay(provider.provider).icon}</span>
          <div>
            <p className='font-medium'>{name}</p>
            {none && <p className='text-sm text-muted-foreground'>Not connected</p>}
          </div>
        </div>
        <Button variant='outline' disabled={connecting} onClick={() => onConnect(provider)}>
          <Plus className='h-4 w-4' aria-hidden />
          {none ? (
            <>
              Connect<span className='sr-only'> {name}</span>
            </>
          ) : (
            <>
              Connect another<span className='sr-only'> {name} account</span>
            </>
          )}
        </Button>
      </div>
      {!none && (
        <ul aria-label={`${name} accounts`} className='grid gap-2'>
          {accounts.map((identity) => (
            <AccountRow
              key={identity.id}
              account={{ provider, identity }}
              onDisconnect={onDisconnect}
              onPause={onPause}
              pausing={pausingId === identity.id}
            />
          ))}
        </ul>
      )}
      <p className='text-sm text-muted-foreground'>{providerDescriptions.get(provider.provider) ?? DEFAULT_DESCRIPTION}</p>
    </li>
  );
}
