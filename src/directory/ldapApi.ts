// SPDX-License-Identifier: AGPL-3.0-or-later
// Signing in with directory credentials: the server's ldap_consumer extension (/v1/auth/ldap).
// The session arrives as cookies, exactly as from a password login, or a second factor is owed.
import { z } from 'zod';
import { AuthApiError, authRequest } from '../lib/api';
import { type Choice, ChoiceSchema, listChoices } from '../lib/choices';
import type { MfaChallenge } from '../mfa/mfaApi';

export const LDAP_ENDPOINT = '/v1/auth/ldap';

export type Directory = Choice;

/**
 * The directories people can sign in with. None when the server doesn't run ldap_consumer (its
 * route answers 404) or names no directory: the sign-in is then not offered at all.
 */
export async function listDirectories(authServer: string): Promise<Directory[]> {
  return listChoices(
    `${authServer}${LDAP_ENDPOINT}/directories`,
    z.object({ directories: z.array(ChoiceSchema) }).transform(({ directories }) => directories),
  );
}

/**
 * What the login answers, every field optional as the server declares it: the session (its cookies
 * are already set), or a second factor owed. Unlike a password login's challenge it names no
 * methods, so the second step offers a code.
 */
const LdapAnswerSchema = z.object({
  mfa_required: z.boolean().optional(),
  challenge_token: z.string().nullish(),
  methods: z.array(z.object({ id: z.string(), method_type: z.string() })).optional(),
});

/** Signed in (null), or the second factor's challenge. */
export async function ldapLogin(
  authServer: string,
  directoryId: string,
  username: string,
  password: string,
): Promise<MfaChallenge | null> {
  const answer = await authRequest(`${authServer}${LDAP_ENDPOINT}/login`, LdapAnswerSchema, {
    method: 'POST',
    body: { directory_id: directoryId, username, password },
  });
  if (answer.mfa_required !== true) {
    return null;
  }
  if (typeof answer.challenge_token !== 'string' || answer.challenge_token === '') {
    throw new Error('The directory accepted you, but the second step could not start. Try again.');
  }
  return { mfa_required: true, challenge_token: answer.challenge_token, methods: answer.methods ?? [] };
}

const UNAUTHORIZED = 401;
const TOO_MANY = 429;

/** Why a directory sign-in failed, in plain words. */
export function ldapProblem(error: Error): string {
  if (error instanceof AuthApiError) {
    if (error.status === UNAUTHORIZED) {
      return 'That username and password did not work with this directory.';
    }
    if (error.status === TOO_MANY) {
      return 'Too many attempts. Wait a minute, then try again.';
    }
    return error.detail;
  }
  return error.message;
}
