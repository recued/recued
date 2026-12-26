/** D-410 §15.5 (2026-12-17; the owner kept D-336, "Name only") — the line a messenger's ask carries when more of its
 *  kind wait in Approvals (`askMessengerLine`). The host words it; the block puts it on each messenger's copy of the
 *  ask, in every text that messenger may show, before the answer link, and nowhere else. */

import { createInMemoryCollection } from '@recued/storage';
import { describe, expect, it, vi } from 'vitest';
import {
  createAskStore,
  createNotificationBlock,
  createNotificationSettingsStore,
  createUiChannel,
  type AskOption,
  type Channel,
  type ChannelCapability,
  type ChannelName,
  type NotificationMessage,
  type NotificationSettings,
  type PendingAsk,
} from '../index.js';

const message: NotificationMessage = {
  title: 'Approve: Reply to an email',
  text: 'Your AI automation wants to reply to an email.\n\nTechnical: tool case.reply.\n\nApprove?',
  plain: { title: 'Approve: Reply to an email', text: 'Your AI automation wants to reply to an email.\n\nApprove?' },
  chat: { title: 'Reply to an email?', text: 'Reply to Ana: Yes, we deliver on Fridays.' },
};
const options: readonly AskOption[] = [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }];
const handlerRef = { kind: 'gateway.preflight', payload: { checkpoint_id: 'checkpoint-1' } };
const LINE = '2 more like this wait in Approvals.';

interface Recorded extends Channel {
  delivered: NotificationMessage[];
}
const recorder = (name: ChannelName, capability: ChannelCapability): Recorded => {
  const delivered: NotificationMessage[] = [];
  return {
    name, capability, delivered,
    deliverNotify: async () => {},
    deliverAsk: async (_ask_id: string, msg: NotificationMessage) => { delivered.push(msg); },
    closeAsk: async () => {},
  } as unknown as Recorded;
};
const uiRecorder = (): { channel: Channel; delivered: NotificationMessage[] } => {
  const delivered: NotificationMessage[] = [];
  const ui = createUiChannel({ busSink: () => {} });
  return {
    delivered,
    channel: { ...ui, deliverAsk: async (ask_id: string, msg: NotificationMessage, ...rest: unknown[]) => {
      delivered.push(msg);
      await (ui.deliverAsk as (...args: unknown[]) => Promise<void>)(ask_id, msg, ...rest);
    } } as Channel,
  };
};

const buildBlock = async (
  channels: readonly Channel[],
  hooks: { askMessengerLine?: (ask_id: string) => Promise<string | undefined>; askAnswerLink?: (ask_id: string) => string } = {},
) => {
  const settingsStore = createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>());
  for (const channel of channels) {
    if (channel.name === 'ui') continue;
    await settingsStore.setChannelMode(channel.name as never, { notification: true, approval: true });
  }
  return createNotificationBlock({
    askStore: createAskStore(createInMemoryCollection<PendingAsk>()),
    channels,
    settingsStore,
    now: () => 1000,
    mintAskId: () => 'ask-42',
    ...hooks,
  });
};

describe('D-410 §15.5 — the line a messenger\'s ask carries when more of its kind wait', () => {
  it('reaches each messenger in its text, plain and chat words, before the answer link; never the app or an email', async () => {
    const ui = uiRecorder();
    const slack = recorder('slack', 'inline');
    const telegram = recorder('telegram', 'inline');
    const email = recorder('email', 'landing-page');
    const askMessengerLine = vi.fn(async (_ask_id: string): Promise<string | undefined> => LINE);
    const block = await buildBlock([ui.channel, slack, telegram, email], {
      askMessengerLine, askAnswerLink: (ask_id) => `https://desk.example/ask/${ask_id}`,
    });

    await block.ask(message, options, handlerRef);

    // Asked once for the delivery, of the ask as minted and already stored.
    expect(askMessengerLine.mock.calls).toEqual([['ask-42']]);
    for (const messenger of [slack, telegram]) {
      expect(messenger.delivered).toHaveLength(1);
      const [sent] = messenger.delivered;
      expect(sent!.text).toBe(`${message.text}\n\n${LINE}\n\nOpen to review or edit: https://desk.example/ask/ask-42`);
      expect(sent!.plain).toEqual({ ...message.plain, text: `${message.plain!.text}\n\n${LINE}` });
      expect(sent!.chat).toEqual({ ...message.chat, text: `${message.chat!.text}\n\n${LINE}` });
    }
    // The app's card offers the selection itself, and an email's page answers it: neither carries the line. (The app
    // is an `inline` channel too, so it keeps the answer link it always had.)
    expect(ui.delivered).toEqual([{ ...message, text: `${message.text}\n\nOpen to review or edit: https://desk.example/ask/ask-42` }]);
    expect(email.delivered).toEqual([message]);
  });

  it('leaves the ask as it was when the host has no line, an empty one, or fails', async () => {
    for (const askMessengerLine of [
      async (): Promise<string | undefined> => undefined,
      async (): Promise<string | undefined> => '  ',
      async (): Promise<string | undefined> => { throw new Error('the kind could not be read'); },
    ]) {
      const slack = recorder('slack', 'inline');
      const block = await buildBlock([createUiChannel({ busSink: () => {} }), slack], { askMessengerLine });
      await block.ask(message, options, handlerRef);
      expect(slack.delivered).toEqual([message]);
    }
  });

  it('asks nothing when no target is a messenger, and changes nothing with no host', async () => {
    const askMessengerLine = vi.fn(async (): Promise<string | undefined> => LINE);
    const email = recorder('email', 'landing-page');
    const ui = uiRecorder();
    const block = await buildBlock([ui.channel, email], { askMessengerLine });
    await block.ask(message, options, handlerRef);
    expect(askMessengerLine).not.toHaveBeenCalled();
    expect(email.delivered).toEqual([message]);
    expect(ui.delivered).toEqual([message]);

    const slack = recorder('slack', 'inline');
    const without = await buildBlock([createUiChannel({ busSink: () => {} }), slack]);
    await without.ask(message, options, handlerRef);
    expect(slack.delivered).toEqual([message]);
  });

  it('a message with no plain or chat words gets the line in its text alone', async () => {
    const slack = recorder('slack', 'inline');
    const block = await buildBlock([createUiChannel({ busSink: () => {} }), slack], { askMessengerLine: async () => LINE });
    const bare: NotificationMessage = { title: 'Approve booking', text: 'Approve the pending reservation?' };
    await block.ask(bare, options, handlerRef);
    expect(slack.delivered).toEqual([{ ...bare, text: `${bare.text}\n\n${LINE}` }]);
  });
});
