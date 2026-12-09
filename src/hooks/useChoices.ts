// SPDX-License-Identifier: AGPL-3.0-or-later
// The hook half of lib/choices, apart from it: lib/choices is imported by the LDAP, RADIUS and SAML
// API modules, which the package root re-exports, so a server component that imports the package
// loads it. Under React's server condition swr has no default export, and `next build` refused the
// whole import there. Only the 'use client' sign-in pages import this hook.
import useSWR from 'swr';
import type { Choice } from '../lib/choices';

/**
 * `read`'s list for the page's life: undefined while it loads, empty when there is nothing to offer
 * (an unreachable server or a refusal included, rather than a button that cannot work). Keyed by
 * `url`, so a welcome link and its sign-in page share one request.
 */
export function useChoices(url: string, read: () => Promise<Choice[]>): Choice[] | undefined {
  const { data, error } = useSWR<Choice[], Error>(url, read, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    shouldRetryOnError: false,
  });
  return error === undefined ? data : [];
}
