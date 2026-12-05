// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { underRoute } from './routes';

describe('underRoute', () => {
  it('covers the route itself and the pages under it', () => {
    expect(underRoute('/team', '/team')).toBe(true);
    expect(underRoute('/team/1', '/team')).toBe(true);
  });

  it('treats a trailing slash on the route as the same route', () => {
    expect(underRoute('/team', '/team/')).toBe(true);
    expect(underRoute('/team/1', '/team//')).toBe(true);
  });

  it('never covers a sibling that only shares the letters', () => {
    expect(underRoute('/teams-public', '/team')).toBe(false);
    expect(underRoute('/teamwork/1', '/team/')).toBe(false);
  });

  it('covers everything under the root route', () => {
    expect(underRoute('/anything', '/')).toBe(true);
    expect(underRoute('/', '')).toBe(true);
  });
});
