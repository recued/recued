import { describe, expect, it } from 'vitest';
import { NEWER_SERVER_COPY } from '../../shell/rpc-error-copy.js';
import { emailSetupChoices, type EmailSetupOptions } from '../email-automation-choices.js';

const setup = (limits: boolean, notes: EmailSetupOptions['notes']): EmailSetupOptions => ({
  recipes: async () => ({ recipes: [] }), mailboxes: async () => [], models: async () => [], notes,
  dishes: async () => ({ dishes: [], ...(limits && { automation_limits: { booking_days: true } }) }),
}) as Partial<EmailSetupOptions> as EmailSetupOptions;
const refuses = async (): Promise<never> => { throw new Error('Unknown field: for_setup.'); };

describe('what the email setup reads first', () => {
  it('says to update a server that does not know the setup, and gives any other refusal as it is', async () => {
    await expect(emailSetupChoices(setup(false, refuses), 'support', undefined)).rejects.toThrow(NEWER_SERVER_COPY);
    await expect(emailSetupChoices(setup(true, refuses), 'support', undefined)).rejects.toThrow('Unknown field: for_setup.');
  });
});
