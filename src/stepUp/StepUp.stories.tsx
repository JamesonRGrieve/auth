// SPDX-License-Identifier: AGPL-3.0-or-later
import { Button } from '@jgrieve/forms/components/ui/button';
import type { Meta, StoryObj } from '@storybook/react';
import { useState } from 'react';
import { StepUpProvider, useStepUp } from './StepUp';

/** What the server answers when an action needs a more recent sign-in. */
class StepUpRequired extends Error {
  readonly code = 'step_up_required';
  readonly maxAgeSeconds = 900;
}

/** A save the server refuses until the user has signed in again: pressing it opens the step-up. */
function SaveButton(): React.JSX.Element {
  const { guard } = useStepUp();
  const [outcome, setOutcome] = useState('');
  return (
    <div className='grid gap-2'>
      <Button
        type='button'
        onClick={() => {
          void (async (): Promise<void> => {
            try {
              await guard(async () => Promise.reject(new StepUpRequired('To save this, sign in again')));
              setOutcome('Saved');
            } catch (error) {
              setOutcome(error instanceof Error ? error.message : 'Not saved');
            }
          })();
        }}
      >
        Save
      </Button>
      <output className='text-sm'>{outcome}</output>
    </div>
  );
}

const meta: Meta<typeof StepUpProvider> = {
  title: 'Auth/StepUp/StepUpProvider',
  component: StepUpProvider,
  parameters: { layout: 'centered', nextjs: { appDirectory: true } },
  args: { children: <SaveButton /> },
};
export default meta;

type Story = StoryObj<typeof StepUpProvider>;

// Pressing Save opens "Sign in again". It names the account from GET /v1/user, which stories have no
// server for, so the dialog shows its form and that problem; closing it says nothing was saved.

export const Password: Story = {
  args: { methods: { password: true, passkey: false, oauthProviders: [] } },
};

export const PasswordOrProvider: Story = {
  args: { methods: { password: true, passkey: false, oauthProviders: ['Google'] } },
};

export const NoWayHere: Story = {
  args: { methods: { password: false, passkey: false, oauthProviders: [] } },
};
