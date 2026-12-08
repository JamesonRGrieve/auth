'use client';
// SPDX-License-Identifier: AGPL-3.0-or-later

import { notFound } from 'next/navigation.js';
import type { ReactNode } from 'react';
import { useAuthServer } from './AuthServerContext';
import { AuthenticationContext } from './AuthenticationContext';
import ErrorPage, { type ErrorPageProps } from './ErrorPage';
import User, { type IdentifyProps } from './Identify';
import Login, { type LoginProps } from './Login';
import Logout, { type LogoutProps } from './Logout';
import MagicLink, { type MagicLinkProps } from './MagicLink';
import Register, { type RegisterProps } from './Register';
import LdapSignIn, { LDAP_PAGE } from './directory/LdapSignIn';
import deepMerge from './lib/objects';
import Close, { type CloseProps } from './oauth2/Close';
import RadiusSignIn, { RADIUS_PAGE } from './radius/RadiusSignIn';
import SamlSignIn, { SAML_DONE_SUFFIX, SAML_PAGE, SamlDone } from './saml/SamlSignIn';

export { useAuthentication } from './useAuthentication';

type RouterPageProps = {
  path: string;
  heading?: string | undefined;
};

/** Another way to sign in, linked from the welcome page: an app page under `authPath`. */
export interface SignInAlternative {
  label: string;
  /** Relative to `authPath`, e.g. `/pair`. */
  path: string;
}

export type AuthenticationConfig = {
  identify: RouterPageProps & { props?: IdentifyProps };
  login: RouterPageProps & { props?: LoginProps };
  /** Where signing in lands: the app's own account page, mounted there through `additionalPages`. */
  manage: RouterPageProps;
  register: RouterPageProps & { props?: RegisterProps };
  close: RouterPageProps & { props?: CloseProps };
  /** Where sign-in links land; point the server's MAGIC_LINK_BASE_URL at `<app><authPath><path>`. */
  magic: RouterPageProps & { props?: MagicLinkProps };
  /** Directory (LDAP) sign-in, offered when `authModes.ldap` is on; `/ldap` when unset. */
  ldap?: RouterPageProps | undefined;
  /** RADIUS sign-in, offered when `authModes.radius` is on; `/radius` when unset. */
  radius?: RouterPageProps | undefined;
  /**
   * SAML sign-in, offered when `authModes.saml` is on; `/saml` when unset. The server sends the
   * browser back to `<path>/done` on the app's own origin.
   */
  saml?: RouterPageProps | undefined;
  logout: RouterPageProps & { props?: LogoutProps };
  error: RouterPageProps & { props?: ErrorPageProps };
  authModes: {
    basic: boolean;
    magical: boolean;
    /** Passkey sign-in (the server's webauthn_consumer), offered where the browser supports it. */
    passkey: boolean;
    /**
     * Directory sign-in (the server's ldap_consumer). Linked from the welcome page only while the
     * server names at least one directory, so a server without the extension shows nothing. Off
     * when unset.
     */
    ldap?: boolean | undefined;
    /**
     * RADIUS sign-in (the server's radius_consumer). Linked from the welcome page only while the
     * server lists at least one RADIUS server, so a server without the extension shows nothing. Off
     * when unset.
     */
    radius?: boolean | undefined;
    /**
     * SAML sign-in (the server's saml_consumer): one welcome-page button per identity provider the
     * server lists, so a server without the extension shows nothing. Off when unset.
     */
    saml?: boolean | undefined;
  };
  /**
   * Other ways to sign in that the app mounts through `additionalPages` (e.g. pairing with a
   * signed-in device), each linked from the welcome page.
   */
  signInAlternatives: readonly SignInAlternative[];
  /**
   * Identity providers offered for sign-in (the server's oauth_consumer names, e.g. `google`).
   * None means no OAuth sign-in; with no email mode either, the welcome page offers only these.
   */
  oauthProviders: readonly string[];
  /**
   * What each provider's button calls it, by name, when its own name means nothing to the people
   * signing in (an `authentik` instance shown as the organisation that runs it).
   */
  oauthLabels?: Readonly<Record<string, string>> | undefined;
  authServer: string;
  appName: string;
  /** Where these pages are mounted on the app's origin, e.g. `/user`. */
  authPath: string;
  /**
   * Where a sign-in that interrupted no page lands, e.g. the app's main page; the account page
   * when unset. Never the auth pages' welcome, which would ask a signed-in user to sign in.
   */
  home?: string | undefined;
  recaptchaSiteKey?: string | undefined;
  /**
   * Whether new accounts can be made here (the server's REGISTRATION_MODE). Off, the welcome page
   * offers sign-in only and tells a new address it has no account. On when unset.
   */
  signupOpen?: boolean | undefined;
  /**
   * The app's waitlist page (an app path such as `/waitlist`, not under `authPath`). With sign-up
   * closed, the welcome page links to it, and tells a new address to join it.
   */
  waitlistPath?: string | undefined;
};

// `authServer` comes from the app's AuthServerProvider, its single configured API base.
const pageConfigDefaults: Omit<AuthenticationConfig, 'authServer'> = {
  identify: {
    path: '/',
    heading: 'Welcome',
  },
  login: {
    path: '/login',
    heading: 'Sign in',
  },
  manage: {
    path: '/manage',
    heading: 'Your account',
  },
  register: {
    path: '/register',
    heading: 'Create your account',
  },
  close: {
    path: '/close',
    heading: '',
  },
  magic: {
    path: '/magic',
    heading: '',
  },
  logout: {
    path: '/logout',
    heading: '',
  },
  error: {
    path: '/error',
    heading: 'Error',
  },
  appName: '',
  authPath: '/user',
  authModes: {
    basic: true,
    magical: false,
    passkey: false,
  },
  oauthProviders: [],
  signInAlternatives: [],
};

export default function AuthRouter({
  params,
  corePagesConfig = pageConfigDefaults,
  additionalPages = {},
}: {
  params: { slug?: string[] };
  corePagesConfig?: Partial<AuthenticationConfig>;
  /** The app's own pages under `authPath`, by path (the account page, an extension's pages). */
  additionalPages?: { [key: string]: ReactNode };
}): ReactNode {
  // Merge configs - ensure deep merge works with partial config
  const authServer = useAuthServer();
  const mergedConfig = deepMerge({ ...pageConfigDefaults, authServer }, corePagesConfig) as AuthenticationConfig;

  const pages = new Map<string, ReactNode>()
    .set(mergedConfig.identify.path, <User {...mergedConfig.identify.props} />)
    .set(mergedConfig.login.path, <Login {...mergedConfig.login.props} />)
    .set(mergedConfig.register.path, <Register {...mergedConfig.register.props} />)
    .set(mergedConfig.close.path, <Close {...mergedConfig.close.props} />)
    .set(mergedConfig.magic.path, <MagicLink {...mergedConfig.magic.props} />)
    .set((mergedConfig.ldap ?? LDAP_PAGE).path, <LdapSignIn />)
    .set((mergedConfig.radius ?? RADIUS_PAGE).path, <RadiusSignIn />)
    .set((mergedConfig.saml ?? SAML_PAGE).path, <SamlSignIn />)
    .set(`${(mergedConfig.saml ?? SAML_PAGE).path}${SAML_DONE_SUFFIX}`, <SamlDone />)
    .set(mergedConfig.logout.path, <Logout {...mergedConfig.logout.props} />)
    .set(mergedConfig.error.path, <ErrorPage {...mergedConfig.error.props} />);
  for (const [pagePath, page] of Object.entries(additionalPages)) {
    pages.set(pagePath, page);
  }

  // Determine current path from slug
  let path = '/';

  // Safely handle slug arrays, ensuring we don't directly access properties
  // that might be undefined or pending promises
  if ('slug' in params) {
    const slug = params.slug;
    if (Array.isArray(slug) && slug.length > 0) {
      path = `/${slug.join('/')}`;
    }
  }

  // Special handling for register path
  if (path === '/register' || path.endsWith('/register')) {
    path = mergedConfig.register.path;
  }

  // The OAuth close page also serves every sub-path under it (provider callbacks).
  const pageKey = path.startsWith(mergedConfig.close.path) ? mergedConfig.close.path : path;
  if (!pages.has(pageKey)) {
    return notFound();
  }
  return <AuthenticationContext.Provider value={mergedConfig}>{pages.get(pageKey)}</AuthenticationContext.Provider>;
}
