// SPDX-License-Identifier: AGPL-3.0-or-later
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, type Mock, vi } from 'vitest';
import { TEST_AUTH_SERVER as SERVER } from '../../tests/fixtures/authConfig';
import { AuthServerProvider } from '../AuthServerContext';
import { type StepUpMethods, StepUpProvider, useStepUp } from './StepUp';
import { STEP_UP_RETURN_KEY } from './reauthenticate';

const ME = { id: 'u1', email: 'me@example.com' };
const AUTHORIZE = `${SERVER}/v1/user/authorize`;
const AUTHORIZE_MFA = `${SERVER}/v1/user/authorize/mfa`;
const CURRENT_USER = `${SERVER}/v1/user`;
const LOGOUT = `${SERVER}/v1/user/logout`;
const PASSWORD = 'Password';
const SIGN_IN_AGAIN = { name: 'Sign in again' };
const SAVE = { name: 'Save' };
const SAVED = 'saved';
const PASSWORD_ONLY: StepUpMethods = { password: true, passkey: false, oauthProviders: [] };

const json = (body: object, status = 200): Response => new Response(JSON.stringify(body), { status });

function server(answers: Record<string, Response[]>): Mock<typeof fetch> {
  const queues = new Map(Object.entries(answers));
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = input instanceof Request ? input.url : input.toString();
    const next = queues.get(url)?.shift();
    return next === undefined ? Promise.reject(new Error(`Nothing answers ${url}`)) : Promise.resolve(next);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

class Refusal extends Error {
  readonly code = 'step_up_required';
  readonly maxAgeSeconds = 900;
}
const refusal = (): Refusal => new Refusal('To issue an API key, sign in again');

/** A button that runs `action` through the step-up and shows how it ended. */
function Action({ action, label = 'Save' }: { action: () => Promise<string>; label?: string }): React.JSX.Element {
  const { guard } = useStepUp();
  const [outcome, setOutcome] = useState('');
  return (
    <div>
      <button
        type='button'
        onClick={() => {
          guard(action)
            .then(setOutcome)
            .catch((error: Error) => setOutcome(`${error.name}: ${error.message}`));
        }}
      >
        {label}
      </button>
      <output aria-label={`${label} outcome`}>{outcome}</output>
    </div>
  );
}

const show = (ui: React.ReactNode, methods: StepUpMethods = PASSWORD_ONLY): ReturnType<typeof render> =>
  render(
    <AuthServerProvider baseUrl={SERVER}>
      <StepUpProvider methods={methods}>{ui}</StepUpProvider>
    </AuthServerProvider>,
  );

describe('StepUpProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('signs the same account in again and sends the action once more', async () => {
    server({ [CURRENT_USER]: [json({ user: ME }), json({ user: ME })], [AUTHORIZE]: [json({ token: 't' })] });
    const action = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValueOnce(SAVED);
    const user = userEvent.setup();
    const view = show(<Action action={action} />);
    await user.click(view.getByRole('button', SAVE));
    expect(await view.findByText('Signed in as me@example.com')).toBeInTheDocument();
    expect(view.getByRole('dialog')).toHaveTextContent('To issue an API key, sign in again');
    await user.type(view.getByLabelText(PASSWORD), 'secret');
    await user.click(view.getByRole('button', SIGN_IN_AGAIN));
    await vi.waitFor(() => {
      expect(view.getByRole('status', { name: 'Save outcome' })).toHaveTextContent(SAVED);
    });
    expect(action).toHaveBeenCalledTimes(2);
    expect(view.queryByRole('dialog')).toBeNull();
  });

  it('asks again on a wrong password, with the field cleared', async () => {
    server({ [CURRENT_USER]: [json({ user: ME })], [AUTHORIZE]: [json({ detail: 'Invalid credentials' }, 401)] });
    const user = userEvent.setup();
    const view = show(<Action action={vi.fn().mockRejectedValue(refusal())} />);
    await user.click(view.getByRole('button', SAVE));
    await view.findByText('Signed in as me@example.com');
    await user.type(view.getByLabelText(PASSWORD), 'wrong');
    await user.click(view.getByRole('button', SIGN_IN_AGAIN));
    expect(await view.findByRole('alert')).toHaveTextContent('That password is not right. Try again.');
    expect(view.getByLabelText(PASSWORD)).toHaveValue('');
    expect(view.getByLabelText(PASSWORD)).toHaveAttribute('autocomplete', 'current-password');
  });

  it('sends nothing again when the dialog is closed', async () => {
    server({ [CURRENT_USER]: [json({ user: ME })] });
    const action = vi.fn().mockRejectedValue(refusal());
    const user = userEvent.setup();
    const view = show(<Action action={action} />);
    await user.click(view.getByRole('button', SAVE));
    await view.findByRole('dialog');
    await user.keyboard('{Escape}');
    await vi.waitFor(() => {
      expect(view.getByRole('status', { name: 'Save outcome' })).toHaveTextContent(
        'StepUpCancelledError: Not saved: you didn’t sign in again.',
      );
    });
    expect(action).toHaveBeenCalledOnce();
  });

  it('retries exactly once: a second refusal is not sent a third time', async () => {
    server({ [CURRENT_USER]: [json({ user: ME }), json({ user: ME })], [AUTHORIZE]: [json({ token: 't' })] });
    const action = vi.fn().mockRejectedValue(refusal());
    const user = userEvent.setup();
    const view = show(<Action action={action} />);
    await user.click(view.getByRole('button', SAVE));
    await view.findByText('Signed in as me@example.com');
    await user.type(view.getByLabelText(PASSWORD), 'secret');
    await user.click(view.getByRole('button', SIGN_IN_AGAIN));
    await vi.waitFor(() => {
      expect(view.getByRole('status', { name: 'Save outcome' })).toHaveTextContent('the server still asks');
    });
    expect(action).toHaveBeenCalledTimes(2);
  });

  it('asks for the second factor when the account has one, then sends the action again', async () => {
    const fetchMock = server({
      [CURRENT_USER]: [json({ user: ME }), json({ user: ME })],
      [AUTHORIZE]: [json({ mfa_required: true, challenge_token: 'c1', methods: [{ id: 'm1', method_type: 'totp' }] })],
      [AUTHORIZE_MFA]: [json({ token: 't' })],
    });
    const action = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValueOnce(SAVED);
    const user = userEvent.setup();
    const view = show(<Action action={action} />);
    await user.click(view.getByRole('button', SAVE));
    await view.findByText('Signed in as me@example.com');
    await user.type(view.getByLabelText(PASSWORD), 'secret');
    await user.click(view.getByRole('button', SIGN_IN_AGAIN));
    await user.type(await view.findByLabelText('Authenticator or recovery code'), '123456');
    await user.click(view.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() => {
      expect(view.getByRole('status', { name: 'Save outcome' })).toHaveTextContent(SAVED);
    });
    expect(fetchMock).toHaveBeenCalledWith(
      AUTHORIZE_MFA,
      expect.objectContaining({ body: '{"challenge_token":"c1","code":"123456"}' }),
    );
  });

  it('signs out a different account that signed in, and sends nothing', async () => {
    const fetchMock = server({
      [CURRENT_USER]: [json({ user: ME }), json({ user: { id: 'u2', email: 'other@example.com' } })],
      [AUTHORIZE]: [json({ token: 't' })],
      [LOGOUT]: [new Response(null, { status: 204 })],
    });
    const action = vi.fn().mockRejectedValue(refusal());
    const user = userEvent.setup();
    const view = show(<Action action={action} />);
    await user.click(view.getByRole('button', SAVE));
    await view.findByText('Signed in as me@example.com');
    await user.type(view.getByLabelText(PASSWORD), 'secret');
    await user.click(view.getByRole('button', SIGN_IN_AGAIN));
    await vi.waitFor(() => {
      expect(view.getByRole('status', { name: 'Save outcome' })).toHaveTextContent('AccountSwitchedError');
    });
    expect(fetchMock).toHaveBeenCalledWith(LOGOUT, expect.objectContaining({ method: 'POST' }));
    expect(action).toHaveBeenCalledOnce();
  });

  it('signs in once for every action refused meanwhile', async () => {
    const fetchMock = server({
      [CURRENT_USER]: [json({ user: ME }), json({ user: ME })],
      [AUTHORIZE]: [json({ token: 't' })],
    });
    const first = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValueOnce('first saved');
    const second = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValueOnce('second saved');
    const user = userEvent.setup();
    const view = show(
      <>
        <Action action={first} label='First' />
        <Action action={second} label='Second' />
      </>,
    );
    await user.click(view.getByRole('button', { name: 'First' }));
    await view.findByText('Signed in as me@example.com');
    // The dialog is modal; a second refusal arrives while it is open.
    view.getByRole('button', { name: 'Second', hidden: true }).click();
    await user.type(view.getByLabelText(PASSWORD), 'secret');
    await user.click(view.getByRole('button', SIGN_IN_AGAIN));
    await vi.waitFor(() => {
      expect(view.getByRole('status', { name: 'Second outcome', hidden: true })).toHaveTextContent('second saved');
    });
    expect(view.getByRole('status', { name: 'First outcome', hidden: true })).toHaveTextContent('first saved');
    expect(fetchMock.mock.calls.filter(([url]) => url === AUTHORIZE)).toHaveLength(1);
  });

  it('offers each identity provider, saying the page will be left', async () => {
    server({ [CURRENT_USER]: [json({ user: ME })] });
    const user = userEvent.setup();
    const view = show(<Action action={vi.fn().mockRejectedValue(refusal())} />, {
      password: false,
      passkey: false,
      oauthProviders: ['google'],
    });
    await user.click(view.getByRole('button', SAVE));
    expect(await view.findByRole('button', { name: 'Sign in again with google' })).toBeInTheDocument();
    expect(view.getByRole('dialog')).toHaveTextContent('Anything typed here is lost');
    expect(view.queryByLabelText(PASSWORD)).toBeNull();
  });

  it('offers the account’s own ways in when the server names them', async () => {
    server({ [CURRENT_USER]: [json({ user: ME })] });
    const named = Object.assign(refusal(), {
      signInMethods: { password: false, passkey: false, oauth: [], saml: ['Head Office'] },
    });
    const user = userEvent.setup();
    const view = show(<Action action={vi.fn().mockRejectedValue(named)} />);
    await user.click(view.getByRole('button', SAVE));
    expect(await view.findByRole('dialog')).toHaveTextContent('Sign out, sign in again through it');
    expect(view.queryByLabelText(PASSWORD)).toBeNull();
  });

  it('says so once on the page a provider step-up came back to', async () => {
    sessionStorage.setItem(STEP_UP_RETURN_KEY, JSON.stringify({ accountId: 'u1', at: Date.now() }));
    server({ [CURRENT_USER]: [json({ user: ME })] });
    const view = show(<p>page</p>);
    expect(await view.findByText('You are signed in again: do that once more.')).toBeInTheDocument();
    expect(sessionStorage.getItem(STEP_UP_RETURN_KEY)).toBeNull();
  });
});
