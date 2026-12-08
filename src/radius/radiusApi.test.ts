// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, type Mock, vi } from 'vitest';
import { z } from 'zod';
import { TEST_AUTH_SERVER as SERVER } from '../../tests/fixtures/authConfig';
import { AuthApiError } from '../lib/api';
import { answerRadiusChallenge, listRadiusServers, RADIUS_ENDPOINT, radiusLogin, radiusProblem } from './radiusApi';

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY = 429;
const HTTP_SERVER_ERROR = 500;
const HTTP_BAD_GATEWAY = 502;
const HTTP_UNAVAILABLE = 503;
const BROKEN = 'sent nothing to answer it with';

const answer = (status: number, body: object): Mock<typeof fetch> => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

/** Every body these requests carry: string fields only. */
const SentBodySchema = z.record(z.string(), z.string());

/** Where the one request went, and the body it carried. */
const sent = (fetchMock: Mock<typeof fetch>): { url: string; body: Record<string, string> } => {
  // Each test answers one request with a mock of its own.
  const call = fetchMock.mock.lastCall;
  if (call === undefined) {
    throw new Error('No request was sent');
  }
  const [input, init] = call;
  return {
    url: input instanceof Request ? input.url : input.toString(),
    body: SentBodySchema.parse(JSON.parse(typeof init?.body === 'string' ? init.body : '{}')),
  };
};

describe('radiusApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists the RADIUS servers, and reads a 404 as no RADIUS sign-in', async () => {
    answer(HTTP_OK, { servers: [{ id: 'r1', name: 'Campus' }] });
    await expect(listRadiusServers(SERVER)).resolves.toEqual([{ id: 'r1', name: 'Campus' }]);
    answer(HTTP_NOT_FOUND, { detail: 'Not Found' });
    await expect(listRadiusServers(SERVER)).resolves.toEqual([]);
    answer(HTTP_SERVER_ERROR, { detail: 'boom' });
    await expect(listRadiusServers(SERVER)).rejects.toBeInstanceOf(AuthApiError);
  });

  it('posts the chosen server, username and password, and reads a plain answer as signed in', async () => {
    const fetchMock = answer(HTTP_OK, { mfa_required: false });
    await expect(radiusLogin(SERVER, 'r1', 'ada', 'pw')).resolves.toEqual({ kind: 'signed-in' });
    expect(sent(fetchMock)).toEqual({
      url: `${SERVER}${RADIUS_ENDPOINT}/login`,
      body: { server_id: 'r1', username: 'ada', password: 'pw' },
    });
  });

  it('turns a RADIUS challenge into its token and what the server said', async () => {
    answer(HTTP_OK, { radius_challenge: true, radius_challenge_token: 't1', reply_message: 'Enter the code' });
    await expect(radiusLogin(SERVER, 'r1', 'ada', 'pw')).resolves.toEqual({
      kind: 'radius',
      challenge: { token: 't1', prompt: 'Enter the code' },
    });
  });

  it('asks a RADIUS challenge with nothing said as an empty prompt', async () => {
    answer(HTTP_OK, { radius_challenge: true, radius_challenge_token: 't1', reply_message: null });
    await expect(radiusLogin(SERVER, 'r1', 'ada', 'pw')).resolves.toEqual({
      kind: 'radius',
      challenge: { token: 't1', prompt: '' },
    });
  });

  it('turns an owed second factor into a challenge, with no methods when none are named', async () => {
    answer(HTTP_OK, { mfa_required: true, challenge_token: 'c1' });
    await expect(radiusLogin(SERVER, 'r1', 'ada', 'pw')).resolves.toEqual({
      kind: 'mfa',
      challenge: { mfa_required: true, challenge_token: 'c1', methods: [] },
    });
  });

  it('refuses a further step that came without its token', async () => {
    answer(HTTP_OK, { radius_challenge: true, radius_challenge_token: '' });
    await expect(radiusLogin(SERVER, 'r1', 'ada', 'pw')).rejects.toThrow(BROKEN);
    answer(HTTP_OK, { mfa_required: true, challenge_token: null });
    await expect(radiusLogin(SERVER, 'r1', 'ada', 'pw')).rejects.toThrow(BROKEN);
  });

  it('answers a challenge with its token and the trimmed response', async () => {
    const fetchMock = answer(HTTP_OK, {});
    await expect(answerRadiusChallenge(SERVER, 't1', ' 123456 ')).resolves.toEqual({ kind: 'signed-in' });
    expect(sent(fetchMock)).toEqual({
      url: `${SERVER}${RADIUS_ENDPOINT}/challenge`,
      body: { radius_challenge_token: 't1', response: '123456' },
    });
  });

  it('words each refusal plainly, and any other as the server did', () => {
    expect(radiusProblem(new AuthApiError(HTTP_UNAUTHORIZED, 'x'))).toBe(
      'That did not work. Check what you entered, then start again.',
    );
    expect(radiusProblem(new AuthApiError(HTTP_TOO_MANY, 'x'))).toBe('Too many attempts. Wait a minute, then try again.');
    const unreachable = 'The sign-in server could not be reached. Try again shortly.';
    expect(radiusProblem(new AuthApiError(HTTP_BAD_GATEWAY, 'x'))).toBe(unreachable);
    expect(radiusProblem(new AuthApiError(HTTP_UNAVAILABLE, 'x'))).toBe(unreachable);
    expect(radiusProblem(new AuthApiError(HTTP_FORBIDDEN, 'This account is locked'))).toBe('This account is locked');
    expect(radiusProblem(new Error('offline'))).toBe('offline');
  });
});
