// SPDX-License-Identifier: AGPL-3.0-or-later
// The public lists a signed-out sign-in offers a choice from (an LDAP server's directories, the
// RADIUS servers), each `{ id, name }`. A list's route exists only while the server runs its
// extension, so a 404 is an empty list: the sign-in is then not offered at all.
// No React here: the API modules import this, and the package root reaches server components. The
// hook that reads a list for a page is hooks/useChoices.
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
