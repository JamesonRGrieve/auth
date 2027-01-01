'use client';
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Button } from '@jgrieve/forms/components/ui/button';
import { type ReactElement, useState } from 'react';
import useSWR from 'swr';
import { useAuthServer } from '../AuthServerContext';
import { Alert, AlertDescription } from '../components/ui/alert';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { AuthStaleWriteError } from '../lib/api';
import {
  beginLink,
  type Identity,
  identities,
  type LinkProvider,
  linkableProviders,
  setPaused,
  unlink,
} from '../oauth2/link';
import { type Account, accountName, type Service, ServiceRow, spoken } from './ServiceRow';

/** What pausing does, said once under the accounts. */
const PAUSE_NOTE =
  'A paused account stays connected and you can still sign in with it, but nothing may use it, your agents included, until you resume it. A token already handed out stays good at the provider until it expires.';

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
