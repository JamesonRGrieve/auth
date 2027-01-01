// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Meta, StoryObj } from '@storybook/react';
import { fn } from 'storybook/test';
import { ServiceRow } from './ServiceRow';

const GOOGLE = { name: 'google', provider: 'google', friendly_name: 'Google' };

const meta: Meta<typeof ServiceRow> = {
  title: 'Auth/Management/ServiceRow',
  component: ServiceRow,
  parameters: { layout: 'padded' },
  decorators: [
    (Story) => (
      <ul className='grid gap-4'>
        <Story />
      </ul>
    ),
  ],
  args: { connecting: false, pausingId: null, onConnect: fn(), onDisconnect: fn(), onPause: fn() },
};
export default meta;

type Story = StoryObj<typeof ServiceRow>;

/** A provider with nothing linked: connect one. */
export const NotConnected: Story = { args: { service: { provider: GOOGLE, accounts: [] } } };

/** Two accounts at one provider, the second paused. */
export const SeveralAccounts: Story = {
  args: {
    service: {
      provider: GOOGLE,
      accounts: [
        { id: 'i1', provider_instance_id: 'pi-google', provider: 'google', email: 'ada@work.example' },
        { id: 'i2', provider_instance_id: 'pi-google', provider: 'google', email: 'ada@home.example', paused: true },
      ],
    },
  },
};
