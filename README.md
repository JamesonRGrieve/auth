# @zephyrex/auth

Authentication UI for Next.js apps on the Zephyrex server: identify, login, register, MFA, OAuth2 provider buttons, and account/team management pages.

## Install

```bash
pnpm add @zephyrex/auth react react-dom next zod
```

`react`, `react-dom`, `next` and `zod` are peer dependencies. Components are styled with Tailwind CSS 4 utility classes and ship no stylesheet, so add the package (and `@jgrieve/forms`, which it builds on) to your Tailwind sources:

```css
@import 'tailwindcss';
@source '../node_modules/@zephyrex/auth/dist';
@source '../node_modules/@jgrieve/forms/dist';
```

## Usage

```tsx
import { AuthRouter, AuthServerProvider, useUser } from '@zephyrex/auth';

// Every hook and page calls the API through the provider's base: '' or '/api' when the app
// proxies the API on its own origin (required: sessions are HttpOnly same-origin cookies).
<AuthServerProvider baseUrl='/api'>{children}</AuthServerProvider>;
```

Guard pages in Next middleware with `createAuthMiddleware` from `@zephyrex/auth/auth.middleware`:

```ts
const guard = createAuthMiddleware({
  authPath: '/user',
  // Where the Next server reaches the API: fixed configuration, never the request's Host, because
  // the session check sends the user's cookie there.
  apiBase: 'http://localhost:1996',
  privateRoutes: ['/chat'],
});
```

The router config's `authModes` picks how users sign in:

- `basic`: a password.
- `magical`: a link emailed to them. It cannot be combined with `basic`.
- `passkey`: a passkey, through the server's `webauthn_consumer`, offered where the browser supports
  it.
- `ldap`: a directory's username and password, through the server's `ldap_consumer`. Off by default.
  Turned on, the welcome page links to the directory sign-in page (`/ldap` under `authPath`, or the
  config's `ldap.path`) only once the server's public `/v1/auth/ldap/directories` lists at least one
  directory: a server without the extension, or with no directory, shows no link. The list is read
  once per page.
- `radius`: a username and password a RADIUS server checks, through the server's `radius_consumer`.
  Off by default. Turned on, the welcome page links to the RADIUS sign-in page (`/radius` under
  `authPath`, or the config's `radius.path`) only once the server's public `/v1/auth/radius/servers`
  lists at least one server. The page answers the RADIUS server's own challenges (a one-time code,
  or another question in its reply message), at most five in a row, then the account's second factor
  if it has one.
- `saml`: an organisation's identity provider, through the server's `saml_consumer`. Off by
  default. Turned on, the welcome page shows one button per identity provider the server's public
  `/v1/auth/saml/idp` lists, and none when it lists none. The browser signs in on the provider's
  page and comes back to `<path>/done` (`/saml/done` under `authPath`, or the config's
  `saml.path`). That page finishes only a sign-in this tab started; an account with a second factor
  answers it there. The server sends the browser back only to an origin it trusts, so set the
  server's `APP_URI` to the app's origin, or add the origin to `APP_CORS_ALLOWED_ORIGINS` (`*` is
  ignored). Otherwise the server answers the login redirect with a 400, which shows on the server's
  page, not in the app.

The defaults are `{ basic: true, magical: false, passkey: false }`, and `ldap`, `radius` and `saml`
are off when unset.
Whatever the modes, a second-factor challenge that offers a security key can be answered with one
where the browser supports it.

For OAuth sign-in, list the providers in the router config (`oauthProviders: ['google']`) and allow
`<app>/user/close/<provider>` as a redirect URI on the server.

Some server actions need a recent sign-in: issuing an API key, consenting to an account merge, and
turning off or deleting a verified second factor. Wrap such a call in `useStepUp().guard`. On the
server's `step_up_required` refusal it opens a dialog that proves the password or a passkey again
inside the current session (`/v1/user/reauthenticate`, `/v1/webauthn/reauthenticate`; the second
factor follows when the account has one) and sends the call once more, exactly once. A server
without those routes answers 404, and the dialog signs the same account in again at
`/v1/user/authorize` instead. The dialog offers exactly the ways in the refusal's `signInMethods`
names; without them, the ways the app lets people sign in, given to `StepUpProvider`
(`{ password, passkey, oauthProviders }`). `StepUpProvider` must be mounted inside
`AuthServerProvider`; zephyrex's `ZephyrexApp` mounts it. An account that signs in only through an
OAuth provider leaves the page and comes back, and is asked to do the action once more. A SAML
provider, or no way in on this device at all (a paired device, say), gets a plain instruction to
sign out and sign in again. `guard` rejects with `StepUpCancelledError` when the dialog is closed or
the server still refuses, and with `AccountSwitchedError` when, on an older server, a different
account signed in (it is signed out).

The root export carries the primary components, hooks and helpers. Less common modules are importable by path, e.g. `@zephyrex/auth/oauth2/OAuth` or `@zephyrex/auth/auth.middleware`. The account page the router lands on after sign-in (`manage.path`) is the app's own, mounted through the router's `additionalPages`.

The package is ESM, compiled for bundlers (Next.js, Vite).

## Migration

- **`SignInMethods`** (the step-up refusal's `signInMethods`): `oauth` and `saml` were lists of
  provider ids (`string[]`); they are now lists of `NamedProvider` (`{ id, name }`), as the server
  sends them. Read `provider.id` where you used the string, and show `provider.name` to people.
  `NamedProvider` is exported from the root.

## Development

`pnpm install` warns of an unmet peer, `ajv@^8.12.0`, for `@hookform/resolvers`. That optional peer
serves its ajv resolver, which this package never imports (only the zod resolver), so the warning is
expected and harmless. Don't add ajv back to quiet it.

## License

AGPL-3.0-or-later
