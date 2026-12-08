// SPDX-License-Identifier: AGPL-3.0-or-later
import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { testAuthConfig } from '../tests/fixtures/authConfig';
import { AuthenticationContext } from './AuthenticationContext';
import Logout, { type LogoutProps } from './Logout';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation.js', () => ({ useRouter: () => router }));

/** zephyrex's SESSION_CHANGED_EVENT: the shell reads the session again when it hears it. */
const SESSION_CHANGED = 'zephyrex:session-changed';
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_SERVER_ERROR = 500;

describe('Logout (surface)', () => {
  it('is the default export and takes an optional redirectTo', () => {
    expectTypeOf(Logout).toBeFunction();
    expectTypeOf<LogoutProps>().toExtend<{ redirectTo?: string }>();
    expectTypeOf(Logout).parameter(0).toExtend<LogoutProps>();
  });
});

describe('Logout', () => {
  const heard = vi.fn();

  beforeEach(() => {
    window.addEventListener(SESSION_CHANGED, heard);
  });

  afterEach(() => {
    window.removeEventListener(SESSION_CHANGED, heard);
    heard.mockClear();
    router.replace.mockClear();
    router.refresh.mockClear();
    vi.unstubAllGlobals();
  });

  const signOutAnswering = (status: number): ReturnType<typeof render> => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Promise.resolve(new Response(status === HTTP_OK ? '{}' : '{"detail":"Server unavailable"}', { status })),
      ),
    );
    return render(
      <AuthenticationContext value={testAuthConfig}>
        <Logout redirectTo='/bye' />
      </AuthenticationContext>,
    );
  };

  it('tells the shell the session ended before it leaves', async () => {
    signOutAnswering(HTTP_OK);
    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith('/bye');
    });
    expect(heard).toHaveBeenCalledTimes(1);
    const [heardAt = Number.POSITIVE_INFINITY] = heard.mock.invocationCallOrder;
    const [leftAt = 0] = router.replace.mock.invocationCallOrder;
    expect(heardAt).toBeLessThan(leftAt);
  });

  it('tells the shell too when the session had already ended', async () => {
    signOutAnswering(HTTP_UNAUTHORIZED);
    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith('/bye');
    });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('says nothing to the shell when signing out failed, and stays', async () => {
    const view = signOutAnswering(HTTP_SERVER_ERROR);
    expect(await view.findByRole('alert')).toHaveTextContent('Signing out failed: Server unavailable');
    expect(heard).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
