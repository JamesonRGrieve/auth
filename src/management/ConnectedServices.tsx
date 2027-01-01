'use client';
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Button } from '@jgrieve/forms/components/ui/button';
import { type ReactElement, useState } from 'react';
import { LuPause as Pause, LuPlay as Resume, LuPlus as Plus, LuUnlink as Unlink } from 'react-icons/lu';
import useSWR from 'swr';
import { useAuthServer } from '../AuthServerContext';
import { Alert, AlertDescription } from '../components/ui/alert';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { AuthStaleWriteError } from '../lib/api';
import { oauth2ProviderDisplay } from '../oauth2/OAuthProviders';
import {
  beginLink,
  type Identity,
  identities,
  type LinkProvider,
  linkableProviders,
  setPaused,
  unlink,
} from '../oauth2/link';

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

/** What pausing does, said once under the accounts. */
const PAUSE_NOTE =
  'A paused account stays connected and you can still sign in with it, but nothing may use it, your agents included, until you resume it. A token already handed out stays good at the provider until it expires.';

/** A provider with every account the user has linked at it, in the order the server lists them. */
interface Service {
  provider: LinkProvider;
  accounts: Identity[];
}

/** One of the user's accounts at a provider, for the rows, the dialog and the messages. */
interface Account {
  provider: LinkProvider;
  identity: Identity;
}

/** How an account reads: the address or name the provider gave, or nothing when it gave neither. */
const accountName = ({ email, display_name: name }: Identity): string => email ?? name ?? '';

/** The account as a screen reader hears it on its buttons: "Google ada@example.com". */
const spoken = ({ provider, identity }: Account): string => {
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

function ServiceRow({ service, onConnect, connecting, onDisconnect, onPause, pausingId }: ServiceRowProps): ReactElement {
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

/** What went wrong with a write to `account`, as the user reads it. */
const writeProblem = (error: Error | undefined, { provider, identity }: Account, redo: string, fallback: string): string => {
  const who = accountName(identity);
  const what = who === '' ? `Your ${provider.friendly_name} account` : `Your ${provider.friendly_name} account ${who}`;
  if (error instanceof AuthStaleWriteError) {
    return `${what} changed since this page loaded. It has been refreshed: ${redo} it again to confirm.`;
  }
  return error?.message ?? fallback;
};

/**
 * The identity providers the signed-in user can link (oauth_consumer), with every account they have
 * linked at each: several at one provider are allowed, and an agent can be given any of them. Connecting
 * leaves for the provider; the auth pages' close route finishes the link when the provider sends the
 * browser back. Each account can be paused (nothing may use it) and resumed, or disconnected.
 */
export const ConnectedServices = (): ReactElement | null => {
  const authServer = useAuthServer();
  const providers = useSWR<LinkProvider[], Error>([authServer, 'oauth-providers'], async () =>
    linkableProviders(authServer),
  );
  const linked = useSWR<Identity[], Error>([authServer, 'oauth-identities'], async () => identities(authServer));
  const [problem, setProblem] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<Account | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [pausingId, setPausingId] = useState<string | null>(null);
  const loadError = providers.error ?? linked.error;
  const shownProblem =
    problem ?? (loadError === undefined ? null : `Connected services could not be loaded: ${loadError.message}`);
  const services: Service[] = (providers.data ?? []).map((provider) => ({
    provider,
    accounts: (linked.data ?? []).filter((identity) => identity.provider === provider.provider),
  }));

  const connect = (provider: LinkProvider): void => {
    setConnecting(true);
    void (async (): Promise<void> => {
      try {
        const authorizeUrl = await beginLink(authServer, provider.name, window.sessionStorage);
        window.location.assign(authorizeUrl);
      } catch (error) {
        setProblem(error instanceof Error ? error.message : `${provider.friendly_name} could not be connected.`);
        setConnecting(false);
      }
    })();
  };

  // An account that changed since the page loaded (a sign-in with it) is shown as it is now, and the
  // user asks again: nothing is unlinked, paused or resumed on a stale view.
  const disconnect = (account: Account): void => {
    void (async (): Promise<void> => {
      try {
        await unlink(authServer, account.identity);
        setProblem(null);
      } catch (error) {
        setProblem(
          writeProblem(
            error instanceof Error ? error : undefined,
            account,
            'disconnect',
            `${account.provider.friendly_name} could not be disconnected.`,
          ),
        );
      }
      setDisconnecting(null);
      await linked.mutate();
    })();
  };

  const pause = (account: Account, paused: boolean): void => {
    setPausingId(account.identity.id);
    void (async (): Promise<void> => {
      try {
        await setPaused(authServer, account.identity, paused);
        setProblem(null);
      } catch (error) {
        const verb = paused ? 'pause' : 'resume';
        setProblem(
          writeProblem(
            error instanceof Error ? error : undefined,
            account,
            verb,
            `${account.provider.friendly_name} could not be ${verb}d.`,
          ),
        );
      }
      await linked.mutate();
      setPausingId(null);
    })();
  };
  const disconnectingName = disconnecting === null ? '' : spoken(disconnecting);
  const anyLinked = services.some(({ accounts }) => accounts.length > 0);
  // Nothing to connect and nothing connected: the section has nothing to say.
  if (providers.data?.length === 0 && services.length === 0 && shownProblem === null) {
    return null;
  }

  return (
    <>
      {shownProblem !== null && (
        <Alert variant='destructive'>
          <AlertDescription>{shownProblem}</AlertDescription>
        </Alert>
      )}
      <ul aria-label='Connected services' className='grid gap-4'>
        {services.map((service) => (
          <ServiceRow
            key={service.provider.name}
            service={service}
            onConnect={connect}
            connecting={connecting}
            onDisconnect={setDisconnecting}
            onPause={pause}
            pausingId={pausingId}
          />
        ))}
      </ul>
      {anyLinked && <p className='text-xs text-muted-foreground'>{PAUSE_NOTE}</p>}
      <Dialog open={disconnecting !== null} onOpenChange={(open) => setDisconnecting(open ? disconnecting : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect {disconnectingName}</DialogTitle>
            <DialogDescription>
              Are you sure you want to disconnect your {disconnectingName} account? Your agents will no longer be able to use
              it, and an agent it was connected to is refused at {disconnecting?.provider.friendly_name ?? ''} until that
              connection is removed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant='outline' onClick={() => setDisconnecting(null)}>
              Cancel
            </Button>
            <Button
              variant='destructive'
              onClick={() => {
                if (disconnecting !== null) {
                  disconnect(disconnecting);
                }
              }}
            >
              Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
