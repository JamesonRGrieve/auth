// SPDX-License-Identifier: AGPL-3.0-or-later
// Signing in with a username and password a RADIUS server checks: the server's radius_consumer
// extension (/v1/auth/radius). The RADIUS server may answer with a challenge (a one-time code, or
// another question in its reply message) before it accepts, and the account may still owe its own
// second factor. The session arrives as cookies, exactly as from a password login.
import { z } from 'zod';
import { AuthApiError, authRequest } from '../lib/api';
import { type Choice, ChoiceSchema, listChoices } from '../lib/choices';
import type { MfaChallenge } from '../mfa/mfaApi';

export const RADIUS_ENDPOINT = '/v1/auth/radius';

export type RadiusServer = Choice;

/**
 * The RADIUS servers people can sign in through. None when the server doesn't run
 * radius_consumer (its route answers 404) or enables no server: the sign-in is then not offered.
 */
export async function listRadiusServers(authServer: string): Promise<RadiusServer[]> {
  return listChoices(
    `${authServer}${RADIUS_ENDPOINT}/servers`,
    z.object({ servers: z.array(ChoiceSchema) }).transform(({ servers }) => servers),
  );
}

/** What login and each challenge answer: every field optional, as the server declares them. */
const RadiusAnswerSchema = z.object({
  mfa_required: z.boolean().optional(),
  challenge_token: z.string().nullish(),
  methods: z.array(z.object({ id: z.string(), method_type: z.string() })).nullish(),
  radius_challenge: z.boolean().optional(),
  radius_challenge_token: z.string().nullish(),
  reply_message: z.string().nullish(),
});

/** A RADIUS server's question: its token (single use) and what it says, as plain text. */
export interface RadiusChallenge {
  token: string;
  prompt: string;
}

/** Where a step left the sign-in: signed in, a RADIUS challenge to answer, or a second factor. */
export type RadiusStep =
  { kind: 'signed-in' } | { kind: 'radius'; challenge: RadiusChallenge } | { kind: 'mfa'; challenge: MfaChallenge };

const BROKEN_STEP = 'The server asked for another step but sent nothing to answer it with. Start again.';

function stepOf(answer: z.infer<typeof RadiusAnswerSchema>): RadiusStep {
  if (answer.radius_challenge === true) {
    if (typeof answer.radius_challenge_token !== 'string' || answer.radius_challenge_token === '') {
      throw new Error(BROKEN_STEP);
    }
    return {
      kind: 'radius',
      challenge: { token: answer.radius_challenge_token, prompt: answer.reply_message ?? '' },
    };
  }
  if (answer.mfa_required === true) {
    if (typeof answer.challenge_token !== 'string' || answer.challenge_token === '') {
      throw new Error(BROKEN_STEP);
    }
    return {
      kind: 'mfa',
      challenge: { mfa_required: true, challenge_token: answer.challenge_token, methods: answer.methods ?? [] },
    };
  }
  return { kind: 'signed-in' };
}

/** Step one: the username and password, checked by the chosen RADIUS server. */
export async function radiusLogin(
  authServer: string,
  serverId: string,
  username: string,
  password: string,
): Promise<RadiusStep> {
  return stepOf(
    await authRequest(`${authServer}${RADIUS_ENDPOINT}/login`, RadiusAnswerSchema, {
      method: 'POST',
      body: { server_id: serverId, username, password },
    }),
  );
}

/** Answer the RADIUS server's challenge. Its token is spent either way: a refusal starts over. */
export async function answerRadiusChallenge(authServer: string, token: string, response: string): Promise<RadiusStep> {
  return stepOf(
    await authRequest(`${authServer}${RADIUS_ENDPOINT}/challenge`, RadiusAnswerSchema, {
      method: 'POST',
      body: { radius_challenge_token: token, response: response.trim() },
    }),
  );
}

const UNAUTHORIZED = 401;
const TOO_MANY = 429;
const BAD_GATEWAY = 502;
const UNAVAILABLE = 503;

/** Why a RADIUS sign-in step failed, in plain words. */
export function radiusProblem(error: Error): string {
  if (error instanceof AuthApiError) {
    if (error.status === UNAUTHORIZED) {
      return 'That did not work. Check what you entered, then start again.';
    }
    if (error.status === TOO_MANY) {
      return 'Too many attempts. Wait a minute, then try again.';
    }
    if (error.status === BAD_GATEWAY || error.status === UNAVAILABLE) {
      return 'The sign-in server could not be reached. Try again shortly.';
    }
    return error.detail;
  }
  return error.message;
}
