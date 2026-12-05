// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether `pathname` is `route` or a page under it, on whole path segments: '/team' and '/team/'
 * both cover '/team' and '/team/1', never '/teams-public'. A plain prefix test would leave '/team'
 * open under a '/team/' entry and guard a sibling that only shares the letters.
 *
 * It imports nothing, so client code (sidebars, nav) can share it with the server middleware
 * (`@zephyrex/auth/routes`) without pulling the middleware into its bundle.
 */
export function underRoute(pathname: string, route: string): boolean {
  const base = route.replace(/\/+$/, '');
  return base === '' || pathname === base || pathname.startsWith(`${base}/`);
}
