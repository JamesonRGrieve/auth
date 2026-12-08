// SPDX-License-Identifier: AGPL-3.0-or-later
// Public entry point for @zephyrex/auth.
//
// Curated barrel of the package's primary surface. Consumers may import the
// common components, hooks, and helpers from the package root, e.g.
// `import { Login, hasSession } from '@zephyrex/auth'`. Less-common modules
// (mfa, oauth2, the server middleware, the NavMenu types) remain available via
// their subpath exports (`@zephyrex/auth/oauth2/OAuth`, `@zephyrex/auth/auth.middleware`, …)
// and are intentionally NOT re-exported here, to keep the server middleware out of the
// client-facing root. The signed-in user's account and team pages are the app's.

// Primary auth UI components (default exports re-bound to named exports).
export { default as AuthCard, ResponseMessage } from './AuthCard';
export { default as ErrorPage } from './ErrorPage';
export { default as Identify } from './Identify';
export { default as Login } from './Login';
export { MfaChallenge } from './mfa/MfaChallenge';
export { passwordLogin, completeMfaLogin, isMfaChallenge } from './mfa/mfaApi';
export type { MfaChallenge as MfaLoginChallenge, LoginAnswer } from './mfa/mfaApi';
export { SecondFactor } from './mfa/SecondFactor';
export { default as LdapSignIn, LDAP_PAGE, LdapSignInLink } from './directory/LdapSignIn';
export { LDAP_ENDPOINT, ldapLogin, ldapProblem, listDirectories } from './directory/ldapApi';
export type { Directory } from './directory/ldapApi';
export { default as RadiusSignIn, MAX_RADIUS_ROUNDS, RADIUS_PAGE, RadiusSignInLink } from './radius/RadiusSignIn';
export { answerRadiusChallenge, listRadiusServers, RADIUS_ENDPOINT, radiusLogin, radiusProblem } from './radius/radiusApi';
export type { RadiusChallenge, RadiusServer, RadiusStep } from './radius/radiusApi';
export { default as SamlSignIn, SAML_DONE_SUFFIX, SAML_PAGE, SamlDone, SamlSignInLink } from './saml/SamlSignIn';
export {
  listIdentityProviders,
  readSamlReturn,
  SAML_ENDPOINT,
  SAML_MFA_PARAM,
  SAML_NONCE_KEY,
  SAML_NONCE_TTL_MS,
  SAML_STATE_PARAM,
  startSamlSignIn,
} from './saml/samlApi';
export type { IdentityProvider, SamlReturn } from './saml/samlApi';
// Signing the same account in again when the server asks for a recent sign-in (a step-up).
export { StepUpCancelledError, StepUpProvider, useStepUp } from './stepUp/StepUp';
export type { StepUp, StepUpMethods } from './stepUp/StepUp';
export { AccountSwitchedError, isStepUpRefusal, reauthenticate, STEP_UP_REQUIRED } from './stepUp/reauthenticate';
export type { NamedProvider, SignInMethods, StepUpCredential, StepUpRefusal } from './stepUp/reauthenticate';
// Passkeys and security keys: signing in here, registering them in @zephyrex/webauthn-consumer.
export { PasskeySignIn } from './webauthn/PasskeySignIn';
export { ceremonyProblem, CreationCeremonySchema, createPasskey, passkeysSupported } from './webauthn/webauthnApi';
export type { CreationOptions, CredentialJson } from './webauthn/webauthnApi';
export { default as Logout } from './Logout';
export { default as Register } from './Register';
export { PasswordRules } from './PasswordRules';
export { default as AuthRouter } from './Router';
// Whole-segment route matching, shared with the server middleware; imports nothing.
export { underRoute } from './routes';

// Context and hooks.
export { AuthenticationContext } from './AuthenticationContext';
export { AuthServerProvider, useAuthServer } from './AuthServerContext';
export {
  CSRF_COOKIE,
  CSRF_HEADER,
  SESSION_CHANGED_EVENT,
  SESSION_COOKIE,
  SESSION_CREDENTIALS,
  csrfHeaders,
  hasSession,
} from './lib/session';
export { etagOf } from './lib/version';
export type { Versioned } from './lib/version';
export { useAuthentication } from './useAuthentication';

// Helpers.
export * from './utils';
export { getGravatarUrl } from './gravatar';

// Public types.
export type { AuthenticationConfig, SignInAlternative } from './Router';
export type { AuthCardProps } from './AuthCard';
export type { ErrorPageProps } from './ErrorPage';
export type { IdentifyProps } from './Identify';
export type { LoginProps } from './Login';
export type { LogoutProps } from './Logout';
export type { RegisterProps } from './Register';
export type { PasswordRulesProps } from './PasswordRules';
