// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Decorator } from '@storybook/react';
import { SWRConfig } from 'swr';
import { AuthenticationContext } from '../../src/AuthenticationContext';
import type { AuthenticationConfig } from '../../src/Router';
import type { Choice } from '../../src/lib/choices';
import { TEST_AUTH_SERVER, testAuthConfig } from './authConfig';

/**
 * A story's decorator: the sign-in page with `modes` on, and the server's list at `endpoint` already
 * read as `choices`, so the story fetches nothing (the lists are read once, never revalidated).
 */
export const withChoices =
  (modes: Partial<AuthenticationConfig['authModes']>, endpoint: string, choices: Choice[]): Decorator =>
  (Story) => (
    <AuthenticationContext value={{ ...testAuthConfig, authModes: { ...testAuthConfig.authModes, ...modes } }}>
      <SWRConfig value={{ provider: () => new Map(), fallback: { [`${TEST_AUTH_SERVER}${endpoint}`]: choices } }}>
        <Story />
      </SWRConfig>
    </AuthenticationContext>
  );
