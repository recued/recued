/** D-145 engine-wiring slice 3b.3 — mail-send uncertain delivery mapping. */

import { describe, expect, it } from 'vitest';

import { createKernelAdapter } from '../kernel.js';
import { IngredientError, type ResolvedCall } from '../types.js';

const mkMailSendCall = (): ResolvedCall => ({
  slug: 'mail-send',
  risk_tier: 'write',
  input: {
    sender_mail_instance: 'work',
    to: ['ada@example.com'],
    subject: 'Hello',
    body: 'Body',
  },
  output: {},
  manifest_version: 1,
} as ResolvedCall & { manifest_version: number });

describe('createKernelAdapter mail-send D-145 slice 3b.3', () => {
  it('normalizes MAIL_SEND_NETWORK_FAILED into ACTION_DELIVERY_UNCERTAIN', async () => {
    const original = new IngredientError(
      'MAIL_SEND_NETWORK_FAILED',
      'provider accepted unknown outcome',
      { provider: 'gmail' },
    );
    const adapter = createKernelAdapter({
      mailSend: async () => {
        throw original;
      },
    });

    await expect(adapter(mkMailSendCall())).rejects.toBeInstanceOf(IngredientError);
    try {
      await adapter(mkMailSendCall());
      throw new Error('expected mail-send to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(IngredientError);
      expect(err).not.toBe(original);
      const ingredientError = err as IngredientError;
      expect(ingredientError.code).toBe('ACTION_DELIVERY_UNCERTAIN');
      expect(ingredientError.message).toBe(original.message);
      expect(ingredientError.details?.mail_send_code).toBe('MAIL_SEND_NETWORK_FAILED');
      expect(ingredientError.details?.slug).toBe('mail-send');
      expect(ingredientError.details?.provider).toBe('gmail');
    }
  });

  it('⛔ a network failure the mail account PROVED sent nothing stays that failure: nobody is asked whether it went through', async () => {
    // What a mail server that is switched off gives (2026-12-25): the owner got "Did it go through?" beside the error.
    const original = new IngredientError(
      'MAIL_SEND_NETWORK_FAILED',
      'The outgoing mail server could not be reached, so this email was not sent.',
      { slug: 'work', not_sent: true },
    );
    const adapter = createKernelAdapter({ mailSend: async () => { throw original; } });
    await expect(adapter(mkMailSendCall())).rejects.toBe(original);

    // Only a proof says so. Anything else that is there in its place is not one.
    for (const not_sent of [false, 'true', 1, null]) {
      const unsure = createKernelAdapter({ mailSend: async () => {
        throw new IngredientError('MAIL_SEND_NETWORK_FAILED', 'the line went dead', { not_sent } as Record<string, unknown>);
      } });
      await expect(unsure(mkMailSendCall())).rejects.toMatchObject({ code: 'ACTION_DELIVERY_UNCERTAIN' });
    }
  });

  it('propagates confirmed mail-send IngredientError codes unchanged', async () => {
    const original = new IngredientError(
      'MAIL_SEND_AUTH_FAILED',
      'auth expired',
      { slug: 'mail-send' },
    );
    const adapter = createKernelAdapter({
      mailSend: async () => {
        throw original;
      },
    });

    await expect(adapter(mkMailSendCall())).rejects.toBe(original);
  });

  it('propagates non-IngredientError throws unchanged', async () => {
    const original = new Error('plain transport wrapper failed');
    const adapter = createKernelAdapter({
      mailSend: async () => {
        throw original;
      },
    });

    await expect(adapter(mkMailSendCall())).rejects.toBe(original);
  });
});
