// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { TEST_AUTH_SERVER as SERVER } from '../../tests/fixtures/authConfig';
import { AuthApiError } from './api';
import { ChoiceSchema, listChoices } from './choices';

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_SERVER_ERROR = 500;
const LIST_URL = `${SERVER}/v1/auth/example/choices`;
const LIST = z.object({ choices: z.array(ChoiceSchema) }).transform(({ choices }) => choices);

const answer = (status: number, body: object): void => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
};

describe('listChoices', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the list out of the answer', async () => {
    answer(HTTP_OK, { choices: [{ id: 'c1', name: 'Head office' }] });
    await expect(listChoices(LIST_URL, LIST)).resolves.toEqual([{ id: 'c1', name: 'Head office' }]);
  });

  it('reads a 404 as nothing to offer: the server does not run the extension', async () => {
    answer(HTTP_NOT_FOUND, { detail: 'Not Found' });
    await expect(listChoices(LIST_URL, LIST)).resolves.toEqual([]);
  });

  it('passes any other failure on', async () => {
    answer(HTTP_SERVER_ERROR, { detail: 'boom' });
    await expect(listChoices(LIST_URL, LIST)).rejects.toBeInstanceOf(AuthApiError);
  });

  it('passes on an unreachable server', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(listChoices(LIST_URL, LIST)).rejects.toThrow();
  });
});
