// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Meta, StoryObj } from '@storybook/react';
import { withChoices } from '../../tests/fixtures/choices';
import RadiusSignIn from './RadiusSignIn';
import { RADIUS_ENDPOINT } from './radiusApi';

const SERVERS = `${RADIUS_ENDPOINT}/servers`;

const meta: Meta<typeof RadiusSignIn> = {
  title: 'Auth/Radius/RadiusSignIn',
  component: RadiusSignIn,
  parameters: { layout: 'centered', nextjs: { appDirectory: true } },
};
export default meta;

type Story = StoryObj<typeof RadiusSignIn>;

// Signing in posts to the server's radius_consumer, which stories don't have; a RADIUS challenge or
// an owed second factor follows from its answer.

export const OneServer: Story = {
  decorators: [withChoices({ radius: true }, SERVERS, [{ id: 'r1', name: 'Campus' }])],
};

export const ChoosesAServer: Story = {
  decorators: [
    withChoices({ radius: true }, SERVERS, [
      { id: 'r1', name: 'Campus' },
      { id: 'r2', name: 'Field office' },
    ]),
  ],
};

export const NotAvailable: Story = {
  decorators: [withChoices({ radius: true }, SERVERS, [])],
};
