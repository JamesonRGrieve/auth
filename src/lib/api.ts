// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from 'zod';
import { csrfHeaders, SESSION_CREDENTIALS } from './session';
import { etagOf, type Versioned } from './version';

const NO_CONTENT = 204;

export type AuthApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type AuthApiJson = string | number | boolean | null | AuthApiJson[] | { [key: string]: AuthApiJson | undefined };

interface AuthApiInitBase {
  body?: AuthApiJson;
  /** An explicit Authorization, e.g. Basic credentials for a password login; it overrides the session cookie. */
  authorization?: string;
}

/**
 * A read, a create or an action; or a change to an existing row, which names the row as the caller
 * last read it (`seen`) and is sent only if the server's row is still that version (If-Match).
 */
export type AuthApiInit =
  | (AuthApiInitBase & { method?: 'GET' | 'POST' })
  | (AuthApiInitBase & { method: 'PUT' | 'PATCH' | 'DELETE'; seen: Versioned });

/**
 * A non-2xx answer from the auth server; `detail` is the server's message when it sent one,
 * `failed` names the rules a refused value broke (e.g. the password policy's), when it listed them,
 * and `code` is the refusal's machine name, when the server gave one (e.g. `registration_closed`).
 */
export class AuthApiError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
    readonly failed: readonly string[] = [],
    readonly code: string | null = null,
  ) {
    super(detail);
    this.name = 'AuthApiError';
  }
}

/**
 * Why a sign-in that would make a new account was refused (server-framework 5cd9ba4a): sign-up is
 * closed, or open only to someone with an invitation for an address the method vouches for. Every
 * such sign-in (an identity provider, the magic link, LDAP and the rest) answers one 403
 * `{code, message, method}`.
 */
export type AdmissionRefusal = 'registration_closed' | 'invitation_required';

const ADMISSION_REFUSALS: ReadonlySet<string> = new Set<AdmissionRefusal>(['registration_closed', 'invitation_required']);
const HTTP_FORBIDDEN = 403;

const isAdmissionRefusal = (code: string | null): code is AdmissionRefusal => code !== null && ADMISSION_REFUSALS.has(code);

/** The admission refusal `error` is, or null for any other error. */
export function admissionRefusal<E>(error: E): AdmissionRefusal | null {
  return error instanceof AuthApiError && error.status === HTTP_FORBIDDEN && isAdmissionRefusal(error.code)
    ? error.code
    : null;
}

/** What to tell someone whose sign-in may not make an account because sign-up is closed. */
export const REGISTRATION_CLOSED_PROBLEM = 'Sign-up is closed, so a new account can’t be made right now.';

/** What to tell someone whose sign-in may not make an account because sign-up is by invitation. */
export const INVITATION_REQUIRED_PROBLEM =
  'This app is by invitation. Sign in with the address your invitation was sent to, or ask the team to invite you.';

/** What to tell someone whose sign-in may not make an account, by the refusal. */
export function admissionProblem(refusal: AdmissionRefusal): string {
  return refusal === 'registration_closed' ? REGISTRATION_CLOSED_PROBLEM : INVITATION_REQUIRED_PROBLEM;
}

const PRECONDITION_FAILED = 412;

/** The row changed on the server since the caller read it (412), so the change was refused. */
export class AuthStaleWriteError extends AuthApiError {
  constructor(detail: string) {
    super(PRECONDITION_FAILED, detail);
    this.name = 'AuthStaleWriteError';
  }
}

// `detail` is a message, or a message with the rules a value broke, or a refusal's code.
const ErrorBodySchema = z.object({
  detail: z.union([
    z.string(),
    z.object({ message: z.string(), failed: z.array(z.string()).optional(), code: z.string().optional() }),
  ]),
});

interface ErrorDetail {
  detail: string;
  failed: string[];
  code: string | null;
}

const errorDetail = async (response: Response): Promise<ErrorDetail> => {
  try {
    const parsed = ErrorBodySchema.safeParse(await response.clone().json());
    if (parsed.success) {
      const { detail } = parsed.data;
      return typeof detail === 'string'
        ? { detail, failed: [], code: null }
        : { detail: detail.message, failed: detail.failed ?? [], code: detail.code ?? null };
    }
  } catch {
    // Not JSON: fall back to the raw text below.
  }
  const text = await response.text();
  return { detail: text === '' ? response.statusText : text, failed: [], code: null };
};

const send = async (url: string, init: AuthApiInit): Promise<Response> => {
  const { method = 'GET', body, authorization } = init;
  const response = await fetch(url, {
    method,
    credentials: SESSION_CREDENTIALS,
    headers: {
      'Content-Type': 'application/json',
      ...csrfHeaders(method),
      ...(authorization === undefined ? {} : { Authorization: authorization }),
      ...('seen' in init ? { 'If-Match': etagOf(init.seen) } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const { detail, failed, code } = await errorDetail(response);
    throw response.status === PRECONDITION_FAILED
      ? new AuthStaleWriteError(detail)
      : new AuthApiError(response.status, detail, failed, code);
  }
  return response;
};

/** Call the auth server as the signed-in user and validate the answer against `schema`. */
export async function authRequest<T>(url: string, schema: z.ZodType<T>, init: AuthApiInit = {}): Promise<T> {
  const response = await send(url, init);
  return schema.parse(response.status === NO_CONTENT ? undefined : await response.json());
}

/** How many rows to ask for per page when walking a list route. */
export const LIST_PAGE_SIZE = 100;

const ListPageSchema = z.looseObject({ pagination: z.object({ has_more: z.boolean() }).optional() });

/**
 * Every row of a paginated list route (`{ <key>: [...], pagination: { has_more } }`), walking
 * `offset`/`limit` pages until the server says there are no more. Each page decides whether
 * there is a next, so they are fetched one after another.
 */
export async function authList<T>(url: string, key: string, itemSchema: z.ZodType<T>, offset = 0): Promise<T[]> {
  const separator = url.includes('?') ? '&' : '?';
  const page = await authRequest(`${url}${separator}offset=${offset}&limit=${LIST_PAGE_SIZE}`, ListPageSchema);
  const items = z.array(itemSchema).parse(new Map(Object.entries(page)).get(key));
  if (page.pagination?.has_more !== true || items.length === 0) {
    return items;
  }
  return [...items, ...(await authList(url, key, itemSchema, offset + LIST_PAGE_SIZE))];
}

/** Call the auth server as the signed-in user when the answer carries nothing the caller reads. */
export async function authSend(url: string, init: AuthApiInit = {}): Promise<void> {
  await send(url, init);
}
