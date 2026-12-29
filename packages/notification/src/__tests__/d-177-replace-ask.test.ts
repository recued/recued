/** D-177 N.10 (2026-12-27) — `replaceAsk`: a newer ask takes the place of one still open, or the answer that came first
 *  stands and the caller hears so at once. */
import { createInMemoryCollection } from '@recued/storage';
import { describe, expect, it } from 'vitest';

import { closedUnansweredWords, createAskStore, createEmailChannel, createNotificationBlock, createNotificationSettingsStore, type Channel,
  type ChannelClose, type NotificationSettings, type PendingAsk } from '../index.js';

const OPTIONS = [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }];
const soon = async <T>(work: Promise<T>): Promise<T | 'still waiting'> =>
  Promise.race([work, new Promise<'still waiting'>((resolve) => { setTimeout(() => resolve('still waiting'), 500); })]);

const setup = () => {
  const store = createAskStore(createInMemoryCollection<PendingAsk>());
  const closes: Array<[string, string | undefined, ChannelClose | undefined]> = [];
  const ui: Channel = { name: 'ui', capability: 'inline', owns_llm_egress: true, deliverNotify: async () => {}, deliverAsk: async () => {},
    closeAsk: async (ask_id, note, close) => { closes.push([ask_id, note, close]); } };
  let seq = 0;
  const block = createNotificationBlock({ askStore: store, channels: [ui], mintAskId: () => `ask-${(seq += 1)}`, now: () => 1_000,
    settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()) });
  const raise = () => block.ask({ text: 'Send it?' }, OPTIONS, { kind: 'test.kind', payload: {} });
  return { store, closes, ui, block, raise, status: async (ask_id: string) => (await store.get(ask_id))?.status,
    yes: (ask_id: string) => block.submitAnswer({ ask_id, option: 'approve', via: 'ui' }) };
};

describe('NotificationBlock.replaceAsk', () => {
  it('withdraws the old ask once the newer one is raised, and its messages say why', async () => {
    const s = setup();
    await s.raise();
    const seen: unknown[] = [];
    expect(await s.block.replaceAsk('ask-1', async () => {
      await s.raise();
      seen.push(await s.status('ask-1'), [...s.closes]);
      return true;
    }, { note: 'See the one below.' })).toBe('replaced');
    // While the newer one was raised, the old one was still open and unmarked: never a moment with neither.
    expect(seen).toEqual(['open', []]);
    // Handled with no answer: withdrawn.
    expect(await s.status('ask-1')).toBe('handled');
    expect(await s.store.get('ask-1')).toMatchObject({ replaced: true });
    expect((await s.store.get('ask-1'))?.answer).toBeUndefined();
    expect(await s.status('ask-2')).toBe('open');
    expect(s.closes).toEqual([['ask-1', 'See the one below.', { unanswered: true }]]);
  });

  it('an answer given meanwhile finds it closed, and is not recorded', async () => {
    const s = setup();
    await s.raise();
    let answer: Promise<unknown> | undefined;
    await s.block.replaceAsk('ask-1', async () => { answer = s.yes('ask-1'); await s.raise(); return true; });
    expect(await soon(answer!)).toBe('closed');
    expect((await s.store.get('ask-1'))?.answer).toBeUndefined();
  });

  it.each<[string, () => Promise<boolean>, string]>([
    ['raises nothing', async () => false, 'kept'],
    ['fails', async () => { throw new Error('no newer ask'); }, 'no newer ask'],
  ])('leaves the old ask open and answerable when the caller %s', async (_what, take, outcome) => {
    const s = setup();
    await s.raise();
    expect(await s.block.replaceAsk('ask-1', take).catch((error: Error) => error.message)).toBe(outcome);
    expect(await s.status('ask-1')).toBe('open');
    expect(s.closes).toEqual([]);
    expect(await soon(s.yes('ask-1'))).toBe('answered');
  });

  it('an answer that came first stands: the caller hears it at once, while what the answer started still runs', async () => {
    const s = setup();
    let finish!: () => void;
    const work = new Promise<void>((resolve) => { finish = resolve; });
    const replaced: string[] = [];
    // What the answer starts comes back for the same ask, and waits for the outcome.
    s.block.registerAskHandler('test.kind', async () => {
      replaced.push(await s.block.replaceAsk('ask-1', async () => { replaced.push('raised'); return true; }));
      await work;
    });
    await s.raise();
    const answer = s.yes('ask-1');
    expect(await soon(s.block.replaceAsk('ask-1', async () => { replaced.push('raised'); return true; }))).toBe('not_open');
    finish();
    expect(await soon(answer)).toBe('answered');
    expect(replaced).toEqual(['not_open']);
  });

  it('one that was already waiting for its turn hears of the answer too', async () => {
    const s = setup();
    let finish!: () => void;
    const work = new Promise<void>((resolve) => { finish = resolve; });
    s.block.registerAskHandler('test.kind', () => work);
    await s.raise();
    // The first one holds the ask; the answer comes next, and the second one after it.
    let raised!: (value: boolean) => void;
    const first = s.block.replaceAsk('ask-1', () => new Promise<boolean>((resolve) => { raised = resolve; }));
    while (raised === undefined) await new Promise((resolve) => { setImmediate(resolve); });
    const answer = s.yes('ask-1');
    await new Promise((resolve) => { setImmediate(resolve); });
    const second = s.block.replaceAsk('ask-1', async () => true);
    raised(false);
    expect(await soon(first)).toBe('kept');
    expect(await soon(second)).toBe('not_open');
    finish();
    expect(await soon(answer)).toBe('answered');
  });

  it('raises nothing for an ask that is withdrawn, answered or unknown', async () => {
    const s = setup();
    await s.raise();
    await s.raise();
    await s.block.cancelAsk('ask-1');
    await s.yes('ask-2');
    let raised = 0;
    for (const ask_id of ['ask-1', 'ask-2', 'ask-9']) {
      expect(await soon(s.block.replaceAsk(ask_id, async () => { raised += 1; return true; }))).toBe('not_open');
    }
    expect(raised).toBe(0);
  });
});

describe('an email reply to a request that closed with no answer', () => {
  const byEmail = async () => {
    const store = createAskStore(createInMemoryCollection<PendingAsk>());
    const settingsStore = createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>());
    await settingsStore.setChannelMode('email', { notification: true, approval: true });
    const sent: Array<{ subject: string; body_text: string }> = [];
    let seq = 0;
    const block = createNotificationBlock({ askStore: store, mintAskId: () => `ask-${(seq += 1)}`, now: () => 1_000,
      channels: [setup().ui, createEmailChannel({ sendEmail: async (email) => { sent.push(email); } })], settingsStore });
    const raise = () => block.ask({ title: 'Send an email?', text: 'To Ann.' }, OPTIONS, { kind: 'test.kind', payload: {} });
    /** As the reply path does it: the answer first, then what a closed one is told. */
    const reply = async (ask_id: string) => {
      const outcome = await block.submitAnswer({ ask_id, option: 'approve', via: 'email' });
      if (outcome === 'closed') await block.recordLateAskReply(ask_id, 'email', 'approve');
      return outcome;
    };
    return { store, block, sent, raise, reply };
  };

  it('is told once, under its subject, that the newer one asks for this too', async () => {
    const s = await byEmail();
    await s.raise();
    await s.block.replaceAsk('ask-1', async () => { await s.raise(); return true; });
    expect(s.sent.map((email) => email.subject)).toEqual(['Send an email? [#ask-1]', 'Send an email? [#ask-2]']);
    expect(await s.reply('ask-1')).toBe('closed');
    // The same reply seen in a second mailbox.
    expect(await s.reply('ask-1')).toBe('closed');
    expect(s.sent.slice(2)).toEqual([{ subject: 'Re: Send an email? [#ask-1]', body_text: closedUnansweredWords({ replaced: true }) }]);
    // The newer one is untouched by it.
    expect((await s.store.get('ask-2'))?.status).toBe('open');
    expect(await s.reply('ask-2')).not.toBe('closed');
  });

  it('is told so of one that was withdrawn, and nothing of one that another answer had settled', async () => {
    const s = await byEmail();
    await s.raise();
    await s.block.cancelAsk('ask-1');
    expect(await s.reply('ask-1')).toBe('closed');
    expect(s.sent.at(-1)).toEqual({ subject: 'Re: Send an email? [#ask-1]', body_text: closedUnansweredWords({}) });
    await s.raise();
    expect(await s.reply('ask-2')).not.toBe('closed');
    const before = s.sent.length;
    expect(await s.reply('ask-2')).toBe('closed');
    expect(s.sent).toHaveLength(before);
  });

  it('fits what Telegram shows beside a press', () => {
    for (const ask of [{ replaced: true as const }, {}]) expect(closedUnansweredWords(ask).length).toBeLessThanOrEqual(200);
  });
});
