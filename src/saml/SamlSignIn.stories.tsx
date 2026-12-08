// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Meta, StoryObj } from '@storybook/react';
import { withChoices } from '../../tests/fixtures/choices';
import { SAML_ENDPOINT } from './samlApi';
import SamlSignIn from './SamlSignIn';

const meta: Meta<typeof SamlSignIn> = {
  title: 'Auth/Saml/SamlSignIn',
  component: SamlSignIn,
  parameters: { layout: 'centered', nextjs: { appDirectory: true } },
};
export default meta;

type Story = StoryObj<typeof SamlSignIn>;

// Each button leaves for the identity provider through the server's saml_consumer; the return lands
// on SamlDone, which needs the provider's answer in the address.

export const OneProvider: Story = {
  decorators: [withChoices({ saml: true }, SAML_ENDPOINT, [{ id: 'idp1', name: 'Head office' }])],
};

export const SeveralProviders: Story = {
  decorators: [
    withChoices({ saml: true }, SAML_ENDPOINT, [
      { id: 'idp1', name: 'Head office' },
      { id: 'idp2', name: 'Partner university' },
    ]),
  ],
};

export const NotAvailable: Story = {
  decorators: [withChoices({ saml: true }, SAML_ENDPOINT, [])],
};
