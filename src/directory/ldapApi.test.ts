// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_AUTH_SERVER as SERVER } from '../../tests/fixtures/authConfig';
import { AuthApiError } from '../lib/api';
import { ldapLogin, ldapProblem, listDirectories } from './ldapApi';

const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_SERVER_ERROR = 500;

const answer = (status: number, body: object): void => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
};

describe('ldapApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the full session answer as signed in', async () => {
    answer(HTTP_OK, {
      token: 't',
      session_key: 'k',
      user: { id: 'u1' },
      teams: [],
      preferences: {},
      mfa_required: false,
      challenge_token: null,
    });
    await expect(ldapLogin(SERVER, 'd1', 'ada', 'pw')).resolves.toBeNull();
  });

  it('turns an owed second factor into a challenge with no methods', async () => {
    answer(HTTP_OK, { mfa_required: true, challenge_token: 'c1' });
    await expect(ldapLogin(SERVER, 'd1', 'ada', 'pw')).resolves.toEqual({
      mfa_required: true,
      challenge_token: 'c1',
      methods: [],
    });
  });

  it('refuses an owed second factor that came without its challenge', async () => {
    answer(HTTP_OK, { mfa_required: true, challenge_token: null });
    await expect(ldapLogin(SERVER, 'd1', 'ada', 'pw')).rejects.toThrow('the second step could not start');
  });

  it('reads a 404 directory list as no directory sign-in, and passes other failures on', async () => {
    answer(HTTP_NOT_FOUND, { detail: 'Not Found' });
    await expect(listDirectories(SERVER)).resolves.toEqual([]);
    answer(HTTP_SERVER_ERROR, { detail: 'boom' });
    await expect(listDirectories(SERVER)).rejects.toBeInstanceOf(AuthApiError);
  });

  it('words a refusal it has no plain wording for as the server did', () => {
    expect(ldapProblem(new AuthApiError(HTTP_FORBIDDEN, 'This account is linked to another directory'))).toBe(
      'This account is linked to another directory',
    );
  });
});
