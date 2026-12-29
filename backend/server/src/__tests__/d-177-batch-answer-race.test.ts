/** D-177 N.10 (2026-12-27) — an answer, a newcomer to the same approval and what the answer started, over the real
 *  notification block. Until then an approved run that needed a second approval waited for itself, and a yes pressed as
 *  another change was added waited for that change, which waited for it: from then on no approval of this kind came
 *  through until the server restarted. */
import type { Checkpoint } from '@recued/contracts';
import { createPreflightAnswerHandler } from '@recued/gateway';
import {
  closedUnansweredWords, createAskStore, createNotificationBlock, createNotificationSettingsStore, type Channel, type PendingAsk,
} from '@recued/notification';
import { createBatchAskStore, createCheckpointStore, createInMemoryCollection } from '@recued/storage';
import { describe, expect, it } from 'vitest';

import { createAnswerInTheApp } from '../answer-in-the-app.js';
import { BATCH_REPLACED_NOTE, createBatchApprovalCoordinator, type BatchHoldRegistration } from '../batch-approval.js';

const gate = () => {
  let open!: () => void;
  const passed = new Promise<void>((resolve) => { open = resolve; });
  return { open, passed };
};
/** What `work` came to, or that it still waits: nothing here takes a second by itself. */
const soon = async <T>(work: Promise<T>): Promise<T | 'still waiting'> =>
  Promise.race([work, new Promise<'still waiting'>((resolve) => { setTimeout(() => resolve('still waiting'), 1_000); })]);

type Stores = ReturnType<typeof newStores>;
const newStores = () => ({ asks: createAskStore(createInMemoryCollection<PendingAsk>()),
  batches: createBatchAskStore(createInMemoryCollection()), checkpoints: createCheckpointStore(createInMemoryCollection<Checkpoint>()) });

/** A server with a messenger that can be held up. */
const server = async (stores: Stores = newStores(), from = 0, options: { readonly stopsBeforeWithdrawing?: true } = {}) => {
  const ran: string[] = [], refused: string[] = [], said: string[] = [];
  const slow: { send?: ReturnType<typeof gate>; close?: ReturnType<typeof gate> } = {};
  let clock = Date.parse('2026-12-27T14:00:00.000Z') + from * 60_000, asks = from;
  let onTheWay = gate();
  const telegram: Channel = { name: 'telegram', capability: 'inline', owns_llm_egress: false, deliverNotify: async () => {},
    deliverAsk: async (ask_id) => { onTheWay.open(); await slow.send?.passed; said.push(`sent ${ask_id}`); },
    closeAsk: async (ask_id, note) => { await slow.close?.passed; said.push(`closed ${ask_id}: ${note ?? ''}`); } };
  const app: Channel = { name: 'ui', capability: 'inline', owns_llm_egress: true,
    deliverNotify: async () => {}, deliverAsk: async () => {}, closeAsk: async () => {} };
  const settings = createNotificationSettingsStore(createInMemoryCollection());
  await settings.setChannelMode('telegram', { notification: true, approval: true });
  /** What an answer waits for before it counts, and what a run does once it is approved. */
  const during: { check?: Promise<void>; run?: (run_id: string) => Promise<void> } = {};
  const block = createNotificationBlock({ askStore: stores.asks, settingsStore: settings, channels: [app, telegram],
    now: () => (clock += 1_000), mintAskId: () => `ask-${(asks += 1)}`, refuseAnswer: async () => { await during.check; return undefined; } });
  const resumer = {
    resumeRun: async (checkpoint: Checkpoint) => { ran.push(checkpoint.run_id); await during.run?.(checkpoint.run_id); },
    denyRun: async (checkpoint: Checkpoint) => { refused.push(checkpoint.run_id); },
  };
  const approvals = createBatchApprovalCoordinator({ batchAskStore: stores.batches, checkpointStore: stores.checkpoints, resumer,
    notifier: block, listUnresolvedAsks: () => block.listUnresolvedAsks(), cancelAsk: (ask_id) => block.cancelAsk(ask_id),
    replaceAsk: async (ask_id, take) => options.stopsBeforeWithdrawing === true ? (await take() ? 'replaced' : 'kept')
      : block.replaceAsk(ask_id, take, { note: BATCH_REPLACED_NOTE }), now: () => clock });
  block.registerAskHandler('gateway.preflight', createPreflightAnswerHandler({ checkpointStore: stores.checkpoints, resumer,
    batchApprovals: approvals.hooks }));
  return { block, ran, refused, said, during,
    hold: async (index: number, chat = 'chat-1') => {
      const checkpoint: Checkpoint = { checkpoint_id: `checkpoint-${index}`, run_id: `run-${index}`, recipe_id: 'recipe-1',
        gated_step_id: 'send', step_state: {}, created_at: clock };
      await stores.checkpoints.write(checkpoint);
      return approvals.registerHold({ run_id: checkpoint.run_id, correlation_id: `corr-${chat}`, channel_session_id: chat,
        source: { channel: 'chat', actor: 'user_self', chat_session_id: chat, user_id: 'user-1', turn_id: `turn-${chat}` },
        ingredient_slug: 'mail.send', operation_id: 'mail.send', connection_name: 'gmail', risk_tier: 'write',
        authorization_provenance: { pre_lift_approval: 'ask' }, recipe_id: 'recipe-1', recipe_hash: 'hash', arg_shape_hash: 'shape',
        canonical_payload_hash: `payload-${index}`, args_preview: { to: `person-${index}@example.test` }, checkpoint,
        ask_context: { tool_slug: 'mail.send', risk_tier: 'write', authorization_provenance: { pre_lift_approval: 'ask' } },
      } satisfies BatchHoldRegistration);
    },
    tap: (ask_id: string, option = 'approve') => block.submitAnswer({ ask_id, option, via: 'telegram', press: 'confirmed' }),
    open: async () => (await stores.asks.listByStatus('open')).map((ask) => ask.ask_id),
    asked: async (ask_id: string) => [...(await stores.asks.get(ask_id))!.message.text.matchAll(/person-\d/gu)].map(([who]) => who),
    /** The messenger takes its time until the returned function is called. */
    holdUp: (what: 'send' | 'close') => { const held = gate(); slow[what] = held; return () => { slow[what] = undefined; held.open(); }; },
    /** The next message has left for the messenger. */
    sending: () => { onTheWay = gate(); return onTheWay.passed; },
  };
};

describe('an answer and another change for the same approval', () => {
  it.each([['yes', 'approve', 'ran'], ['no', 'deny', 'refused']] as const)(
    'a %s given first settles what its message showed, and the change that came after asks on its own, at once', async (_word, option, where) => {
      const s = await server();
      await s.hold(1);
      const messengerAnswers = s.holdUp('close');
      const answer = s.tap('ask-1', option);
      const later = s.hold(2);
      // While the first message is still being marked as answered.
      expect(await soon(later)).toMatchObject({ kind: 'registered', ask_id: 'ask-2' });
      messengerAnswers();
      expect(await soon(answer)).toBe('answered');
      expect(s[where]).toEqual(['run-1']);
      expect(await s.open()).toEqual(['ask-2']);
      expect(await s.asked('ask-2')).toEqual(['person-2']);
      // The one after that joins the approval that is open, never the one that was answered.
      expect(await soon(s.hold(3))).toMatchObject({ kind: 'registered', ask_id: 'ask-3' });
      expect(await s.open()).toEqual(['ask-3']);
      expect(await s.asked('ask-3')).toEqual(['person-2', 'person-3']);
      expect(await soon(s.tap('ask-3'))).toBe('answered');
      expect([...s.ran, ...s.refused].sort()).toEqual(['run-1', 'run-2', 'run-3']);
    });

  it('a yes on the earlier message while the new one is on its way runs nothing: the new one asks for both', async () => {
    const s = await server();
    await s.hold(1);
    const messengerSends = s.holdUp('send'), left = s.sending();
    const later = s.hold(2);
    await left;
    const answer = s.tap('ask-1');
    messengerSends();
    expect(await soon(answer)).toBe('closed');
    expect(await soon(later)).toMatchObject({ kind: 'registered', ask_id: 'ask-2' });
    expect(s.ran).toEqual([]);
    expect(s.said).toEqual(['sent ask-1', 'sent ask-2', `closed ask-1: ${BATCH_REPLACED_NOTE}`]);
    expect(await s.asked('ask-2')).toEqual(['person-1', 'person-2']);
    expect(await soon(s.tap('ask-2'))).toBe('answered');
    expect(s.ran).toEqual(['run-1', 'run-2']);
  });

  it('an answer on the earlier message once the new one is out changes nothing, before the new one is answered and after', async () => {
    const s = await server();
    await s.hold(1);
    await s.hold(2);
    expect(await soon(s.tap('ask-1'))).toBe('closed');
    expect(await soon(s.tap('ask-1', 'deny'))).toBe('closed');
    expect([s.ran, s.refused]).toEqual([[], []]);
    expect(await s.asked('ask-2')).toEqual(['person-1', 'person-2']);
    expect(await soon(s.tap('ask-2'))).toBe('answered');
    expect(await soon(s.tap('ask-1', 'deny'))).toBe('closed');
    expect([s.ran, s.refused]).toEqual([['run-1', 'run-2'], []]);
  });

  it('two changes that come at the same moment both end up on the one approval that is open', async () => {
    const s = await server();
    await s.hold(1);
    await soon(Promise.all([s.hold(2), s.hold(3)]));
    expect(await s.open()).toEqual(['ask-3']);
    expect(await s.asked('ask-3')).toEqual(['person-1', 'person-2', 'person-3']);
    expect(await soon(s.tap('ask-3'))).toBe('answered');
    expect(s.ran).toEqual(['run-1', 'run-2', 'run-3']);
  });
});

describe('an answer given in the app or in the Bridge', () => {
  const replaced = closedUnansweredWords({ replaced: true });

  it('is told when it changed nothing: while the new approval is on its way, and once it is out', async () => {
    const s = await server(), answer = createAnswerInTheApp(s.block);
    await s.hold(1);
    const messengerSends = s.holdUp('send'), left = s.sending();
    const later = s.hold(2);
    await left;
    const early = answer('ask-1', 'approve');
    messengerSends();
    await soon(later);
    expect(await soon(early)).toBe(replaced);
    expect(await soon(answer('ask-1', 'deny'))).toBe(replaced);
    expect([s.ran, s.refused]).toEqual([[], []]);
    // What it is sent to is there, and asks for both.
    expect(await s.open()).toEqual(['ask-2']);
    expect(await s.asked('ask-2')).toEqual(['person-1', 'person-2']);
  });

  it('is told nothing when it counted, when another one came first, and when there was nothing to answer', async () => {
    const s = await server(), answer = createAnswerInTheApp(s.block);
    await s.hold(1);
    expect(await soon(answer('ask-1', 'approve'))).toBeUndefined();
    expect(s.ran).toEqual(['run-1']);
    expect(await soon(answer('ask-1', 'deny'))).toBeUndefined();
    expect(await soon(answer('no-such-ask', 'approve'))).toBeUndefined();
    expect(s.refused).toEqual([]);
  });

  it('is told that a request withdrawn meanwhile is no longer open; a reminder has its own words', async () => {
    const s = await server(), answer = createAnswerInTheApp(s.block);
    await s.hold(1);
    await s.block.cancelAsk('ask-1');
    expect(await soon(answer('ask-1', 'approve'))).toBe(closedUnansweredWords({}));
    const reminder = { status: 'handled', delivery_group_id: 'group-1' } as unknown as PendingAsk;
    expect(await createAnswerInTheApp({ submitAnswer: async () => 'closed', getAsk: async () => reminder })('ask-9', 'done')).toBeUndefined();
  });
});

describe('an answer that is still being checked', () => {
  it('holds up what joins its own approval, and nobody else', async () => {
    const s = await server(), checked = gate();
    await s.hold(1);
    s.during.check = checked.passed;
    const answer = s.tap('ask-1');
    const joins = s.hold(2);
    // Long enough for it to be waiting for the first approval.
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(await soon(s.hold(3, 'chat-2'))).toMatchObject({ kind: 'registered', ask_id: 'ask-2' });
    checked.open();
    expect(await soon(answer)).toBe('answered');
    expect(await soon(joins)).toMatchObject({ kind: 'registered', ask_id: 'ask-3' });
    expect(s.ran).toEqual(['run-1']);
    expect(await s.open()).toEqual(['ask-2', 'ask-3']);
  });
});

describe('what a yes started', () => {
  it.each([['one change', 1], ['two changes', 2]])('for %s may need an approval of its own: it comes, and its yes runs too', async (_what, changes) => {
    const s = await server();
    s.during.run = async (run_id) => { if (run_id === 'run-1') await s.hold(9); };
    for (let index = 1; index <= changes; index += 1) await s.hold(index);
    expect(await soon(s.tap(`ask-${changes}`))).toBe('answered');
    expect(await s.open()).toEqual([`ask-${changes + 1}`]);
    expect(await s.asked(`ask-${changes + 1}`)).toEqual(['person-9']);
    expect(await soon(s.tap(`ask-${changes + 1}`))).toBe('answered');
    expect(s.ran).toEqual(['run-1', ...(changes === 2 ? ['run-2'] : []), 'run-9']);
  });

  it('may take long: another run gets its approval, its yes and its run meanwhile', async () => {
    const s = await server(), done = gate();
    s.during.run = async (run_id) => { if (run_id === 'run-1') await done.passed; };
    await s.hold(1);
    const first = s.tap('ask-1');
    expect(await soon(s.hold(2, 'chat-2'))).toMatchObject({ kind: 'registered', ask_id: 'ask-2' });
    expect(await soon(s.tap('ask-2'))).toBe('answered');
    expect(s.ran).toEqual(['run-1', 'run-2']);
    done.open();
    expect(await soon(first)).toBe('answered');
  });

  it('is its own run alone: an approval of another run stays open meanwhile, and is answered later', async () => {
    const s = await server();
    await s.hold(1);
    expect(await soon(s.hold(2, 'chat-2'))).toMatchObject({ kind: 'registered', ask_id: 'ask-2' });
    expect(await soon(s.tap('ask-2'))).toBe('answered');
    expect(s.ran).toEqual(['run-2']);
    expect(await s.open()).toEqual(['ask-1']);
    expect(await soon(s.tap('ask-1'))).toBe('answered');
    expect(s.ran).toEqual(['run-2', 'run-1']);
  });
});

describe('after a restart', () => {
  // What 26.12.26 left when the two waited for each other: the yes kept, nothing run, and the newer approval open.
  it('a yes that never ran stays without effect, and the newer approval still asks for both, once each', async () => {
    const stores = newStores();
    const before = await server(stores, 0, { stopsBeforeWithdrawing: true });
    await before.hold(1);
    await before.hold(2);
    await stores.asks.recordAnswer('ask-1', { option: 'approve', answered_at: Date.parse('2026-12-27T14:10:00.000Z') }, 'telegram');
    const s = await server(stores, 20);
    expect(await soon(s.block.recoverPendingAsks())).toBeUndefined();
    expect(s.ran).toEqual([]);
    expect(await s.open()).toEqual(['ask-2']);
    expect(await s.asked('ask-2')).toEqual(['person-1', 'person-2']);
    expect(await soon(s.tap('ask-2'))).toBe('answered');
    expect(s.ran).toEqual(['run-1', 'run-2']);
  });
});
