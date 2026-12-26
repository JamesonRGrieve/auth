// SPDX-License-Identifier: AGPL-3.0-or-later
import { deleteCookie, getCookie, setCookie } from 'cookies-next/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signedInDestination } from './afterSignIn';

const CONFIG = { authPath: '/user', manage: { path: '/manage' } };

describe('signedInDestination', () => {
  afterEach(() => {
    deleteCookie('invitation');
    deleteCookie('href');
  });

  it('sends a user with a pending invite link to the account page and leaves the code for it to answer', () => {
    setCookie('invitation', 'inv-1');
    setCookie('href', '/chat');
    expect(signedInDestination(CONFIG)).toBe('/user/manage');
    // The account page reads the code from this cookie and clears it once answered.
    expect(getCookie('invitation')).toBe('inv-1');
    deleteCookie('invitation');
    expect(signedInDestination(CONFIG)).toBe('/chat');
  });

  it('returns to the interrupted page on this site, else the account page', () => {
    expect(signedInDestination(CONFIG)).toBe('/user/manage');
    setCookie('href', '/team/1?tab=users');
    expect(signedInDestination(CONFIG)).toBe('/team/1?tab=users');
    setCookie('href', 'https://evil.example/');
    expect(signedInDestination(CONFIG)).toBe('/user/manage');
  });

  it("lands on the app's home when it names one", () => {
    expect(signedInDestination({ ...CONFIG, home: '/polycule' })).toBe('/polycule');
    setCookie('href', '/chat');
    expect(signedInDestination({ ...CONFIG, home: '/polycule' })).toBe('/chat');
  });

  it('tells the shell the session changed, once per sign-in', () => {
    const heard = vi.fn();
    window.addEventListener('zephyrex:session-changed', heard);
    signedInDestination(CONFIG);
    window.removeEventListener('zephyrex:session-changed', heard);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
