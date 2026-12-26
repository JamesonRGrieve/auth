// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AuthenticationConfig } from '../Router';
import { cookieText } from './cookies';
import { safeRedirectPath } from './redirect';
import { notifySessionChanged } from './session';

/**
 * Set by the auth middleware from an invite link; read, answered and cleared on the account page
 * (client-framework's useInvitationLink), so it is left in place here.
 */
const INVITATION_COOKIE = 'invitation';
/** Set by the auth middleware: the page a sign-in interrupted. */
const RETURN_COOKIE = 'href';

/**
 * Where a user goes once signed in, whichever way they signed in. A pending invite link goes to
 * the account page, which answers it by the link's code and then forgets it. The code is the only
 * way to an invitation for an account that hasn't proved the invited email, so it isn't cleared
 * here: that lost it before the account page could read it (2026-12-26). Otherwise the page the
 * sign-in interrupted, else the app's home (the account page when it names none). The server has already set the HttpOnly
 * session cookie, so there is nothing to store; the shell is told the session changed.
 */
export function signedInDestination({
  authPath,
  manage,
  home,
}: Pick<AuthenticationConfig, 'authPath' | 'manage' | 'home'>): string {
  notifySessionChanged();
  if (cookieText(INVITATION_COOKIE) !== '') {
    return `${authPath}${manage.path}`;
  }
  return safeRedirectPath(cookieText(RETURN_COOKIE), home ?? `${authPath}${manage.path}`);
}
