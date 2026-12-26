import { describe, expect, it, vi } from 'vitest';

import { readWebhookMessages } from '../webhook-messages.js';

const at = (iso: string): number => Date.parse(iso);
const card = (last_delivery_at: number | null) => ({ health: { last_delivery_at } }) as never;
const message = (delivery_id: string, received_at: number) => ({ delivery_id, ingress_id: 'whi_1', received_at });
const first = message('one', at('2026-12-22T09:00:00Z'));
const second = message('two', at('2026-12-22T09:05:00Z'));

const callers = (deliveries: unknown[], listed: () => Promise<unknown> = async () => ({ ingresses: ['read again'] })) => ({
  runDeliveryList: vi.fn(async () => ({ deliveries, next_cursor: null })) as never,
  runList: vi.fn(listed) as never,
});

describe('opening a webhook\'s messages', () => {
  // "Last delivery: none" stood over a list with the message in it, until Refresh.
  it('⛔ reads the card again when a message came in after it was read, the first one or a later one', async () => {
    for (const known of [null, first.received_at]) {
      const calls = callers([second, first]);
      const { messages, listed } = await readWebhookMessages(calls, 'whi_1', card(known));
      expect(messages.deliveries).toHaveLength(2);
      expect(listed).toEqual({ ingresses: ['read again'] });
      expect(calls.runList).toHaveBeenCalledTimes(1);
    }
  });

  it('leaves a card that knows of them all as it is', async () => {
    const calls = callers([second, first]);
    expect((await readWebhookMessages(calls, 'whi_1', card(second.received_at))).listed).toBeNull();
    expect((await readWebhookMessages(callers([]), 'whi_1', card(null))).listed).toBeNull();
    expect(calls.runList).not.toHaveBeenCalled();
  });

  it('older messages, asked for a page at a time, say nothing about the last one', async () => {
    const calls = callers([first]);
    const cursor = { before_received_at: second.received_at, after_delivery_id: 'two' } as never;
    expect((await readWebhookMessages(calls, 'whi_1', card(null), cursor)).listed).toBeNull();
    expect(calls.runDeliveryList).toHaveBeenCalledWith({ ingress_id: 'whi_1', limit: 10, cursor });
    expect(calls.runList).not.toHaveBeenCalled();
  });

  it('shows the messages all the same where the card can\'t be read again', async () => {
    const calls = callers([first], async () => { throw new Error('gone'); });
    const { messages, listed } = await readWebhookMessages(calls, 'whi_1', card(null));
    expect(messages.deliveries).toEqual([first]);
    expect(listed).toBeNull();
  });
});
