// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Meta, StoryObj } from '@storybook/react';
import { withChoices } from '../../tests/fixtures/choices';
import { LDAP_ENDPOINT } from './ldapApi';
import LdapSignIn from './LdapSignIn';

const DIRECTORIES = `${LDAP_ENDPOINT}/directories`;

const meta: Meta<typeof LdapSignIn> = {
  title: 'Auth/Directory/LdapSignIn',
  component: LdapSignIn,
  parameters: { layout: 'centered', nextjs: { appDirectory: true } },
};
export default meta;

type Story = StoryObj<typeof LdapSignIn>;

// Signing in posts to the server's ldap_consumer, which stories don't have; an owed second factor
// continues to the SecondFactor step (see Auth/MFA).

export const OneDirectory: Story = {
  decorators: [withChoices({ ldap: true }, DIRECTORIES, [{ id: 'd1', name: 'Head office' }])],
};

export const ChoosesADirectory: Story = {
  decorators: [
    withChoices({ ldap: true }, DIRECTORIES, [
      { id: 'd1', name: 'Head office' },
      { id: 'd2', name: 'Research' },
    ]),
  ],
};

export const NotAvailable: Story = {
  decorators: [withChoices({ ldap: true }, DIRECTORIES, [])],
};
