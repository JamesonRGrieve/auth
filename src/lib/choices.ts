// SPDX-License-Identifier: AGPL-3.0-or-later
// The public lists a signed-out sign-in offers a choice from (an LDAP server's directories, the
// RADIUS servers), each `{ id, name }`. A list's route exists only while the server runs its
// extension, so a 404 is an empty list: the sign-in is then not offered at all.
import useSWR from 'swr';
import { z } from 'zod';
import { AuthApiError, authRequest } from './api';

export const ChoiceSchema = z.object({ id: z.string(), name: z.string() });
export type Choice = z.infer<typeof ChoiceSchema>;

const NOT_FOUND = 404;

/** The list at `url`, read out of its answer by `schema`; empty when the route is not there. */
export async function listChoices(url: string, schema: z.ZodType<Choice[]>): Promise<Choice[]> {
  try {
    return await authRequest(url, schema);
  } catch (error) {
    if (error instanceof AuthApiError && error.status === NOT_FOUND) {
      return [];
    }
    throw error;
  }
}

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
