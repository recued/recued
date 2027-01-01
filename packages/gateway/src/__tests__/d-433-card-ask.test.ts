/** D-433 — the card: one approval for everything a chat message asks for, of any kind. It says what each change does, is
 *  answered for all of them or "One by one", and a yes covers only what it showed. And since a change on a card can have
 *  two approvals at once (the card's, and its own once its line is answered alone), their answers wait for each other. */
import { describe, expect, it, vi } from 'vitest';
import { qualifyWorkEntityId, RECUED_BUILTIN_SOURCE_ID, type Checkpoint } from '@recued/contracts';
import type { Answer } from '@recued/notification';
import type { CheckpointStore } from '@recued/storage';

import {
  buildGatheredPreflightAsk, buildPreflightAsk, createGatheredPreflightAnswerHandler, createPreflightAnswerHandler,
  isCardAsk, isHeldBatchAsk, preflightAskHolds, type GatheredHoldAsk, type PreflightResumer,
} from '../preflight-reconciliation.js';

/** A task kept in Recued, by the id a call names it with. */
const PLUMBER = qualifyWorkEntityId({ kind: 'task', source_id: RECUED_BUILTIN_SOURCE_ID('task'), local_id: 'a1' });
const LABELS = { id: { [PLUMBER]: 'Call the plumber' } };
const hold = (n: number, tool: string, args: Record<string, unknown>, name = 'Change a task'): GatheredHoldAsk => ({
  checkpoint: {
    checkpoint_id: `cp-${String(n)}`, run_id: `run-${String(n)}`, step_state: {}, created_at: n,
    raw_op: { tier1_tool: tool, op_id: tool, catalog_slug: 'recued:tier1', operation: tool, connection_name: '', op_args: args,
      risk_tier: 'write', execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-a', turn_id: 't', user_id: 'owner' } },
    preflight_context: { tool_slug: tool, risk_tier: 'write', value_labels: LABELS, kind_grant: {
      channel: 'chat', actor: 'user_self', channel_session_id: 'chat:chat-a', ingredient_slug: 'recued:tier1',
      operation_id: `${tool}:x`, risk_tier: 'write', name, ttl_ms: 3_600_000, max_uses: 100 } },
  } as unknown as Checkpoint,
  context: { raw_op: { op_id: tool }, tool_slug: tool, risk_tier: 'write' },
  item: { summary: tool, args_preview: args },
});
const task = (n: number, title: string) => hold(n, 'work.create', { kind: 'task', title }, 'Add a task');
const tick = (n: number) => hold(n, 'work.update', { kind: 'task', id: PLUMBER, done: true });
const note = (n: number, body = 'Ran 6 km') => hold(n, 'work.create', { kind: 'note', body }, 'Add a note');
const MIXED = { card: { mixed: true } } as const;
const ids = (ask: { options: ReadonlyArray<{ id: string }> }) => ask.options.map((option) => option.id);

describe('D-433 — what the card says', () => {
  it('names each change by what it does, with all it writes, and asks for all of them or one by one', () => {
    const ask = buildGatheredPreflightAsk([task(1, 'Buy shoes'), tick(2), note(3)], MIXED);
    expect([ask.message.title, ask.message.plain!.title]).toEqual(['Approve: 3 changes', 'Approve: 3 changes']);
    const lines = ['  1. Add a task: Buy shoes', '  2. Tick a task off: Call the plumber', '  3. Add a note: Details: Ran 6 km'];
    expect(ask.message.plain!.text.split('\n').slice(0, 4)).toEqual(['The AI in your chat wants to make 3 changes:', ...lines]);
    expect(ask.message.plain!.text).toContain('These change your data in Recued, so they wait for your yes.');
    expect(ask.message.plain!.text.trimEnd().endsWith('“One by one” asks you about each of them on its own.\n\nYes to all 3?')).toBe(true);
    // The app's text says the same of each.
    expect(ask.message.text.split('\n')[0]).toBe('The AI in your chat wants to make 3 changes.');
    for (const line of lines) expect(ask.message.text).toContain(line);
    expect(ask.options).toEqual([
      { id: 'approve', label: 'Yes to all' }, { id: 'deny', label: 'No to all' }, { id: 'one_by_one', label: 'One by one' }]);
    for (const wrong of ['times', 'Technical', 'Allow in this chat', 'share', 'work.create']) {
      expect(ask.message.text + ask.message.plain!.text).not.toContain(wrong);
    }
  });

  it('is one approval of each change\'s own, and is told from a held batch', () => {
    const members = [task(1, 'Buy shoes'), note(2)];
    const { handler } = buildGatheredPreflightAsk(members, MIXED);
    const ask = { handler_kind: handler.kind, handler_payload: handler.payload };
    expect(handler.payload.members).toEqual(members.map((m) => buildPreflightAsk({ checkpoint: m.checkpoint, context: m.context }).handler.payload));
    expect(preflightAskHolds(ask).map((held) => held.checkpoint_id)).toEqual(['cp-1', 'cp-2']);
    expect([isCardAsk(ask), isHeldBatchAsk(ask)]).toEqual([true, false]);
    const round = buildGatheredPreflightAsk([task(1, 'a'), task(2, 'b')]).handler;
    expect(isCardAsk({ handler_kind: round.kind, handler_payload: round.payload })).toBe(false);
  });

  it('of one kind it reads as before and keeps "Allow in this chat"; of several it offers nothing that stands', () => {
    const same = buildGatheredPreflightAsk([task(1, 'Buy shoes'), task(2, 'Book a physio')], { card: { mixed: false } });
    expect(same.message.plain!.title).toBe('Approve: Add 2 tasks');
    expect(same.options.map((option) => option.label)).toEqual(['Yes to all', 'Allow in this chat', 'No to all', 'One by one']);
    expect(ids(buildGatheredPreflightAsk([task(1, 'Buy shoes'), note(2)], MIXED))).not.toContain('allow_kind');
  });

  it('says that some change data outside Recued when only some do', () => {
    const at = Date.parse('2027-01-12T10:00:00Z');
    const event = (calendar_id?: string) => hold(2, 'calendar.create',
      { summary: 'Run', start_at: at, end_at: at + 3_600_000, ...(calendar_id !== undefined ? { calendar_id } : {}) }, 'Add a calendar event');
    const says = (...members: GatheredHoldAsk[]) => buildGatheredPreflightAsk(members, MIXED).message;
    const some = says(task(1, 'Buy shoes'), event('google-work'));
    expect(some.plain!.text).toContain('Some of these change data outside Recued, so they wait for your yes.');
    expect(some.text.split('\n')[1]).toBe('Some of these write actions change data outside Recued, so Recued held them for you.');
    expect(says(task(1, 'Buy shoes'), event()).plain!.text).toContain('These change your data in Recued');
  });

  it('offers no yes where the message has no room for every change', () => {
    const long = (n: number) => hold(n, 'work.create', Object.fromEntries([['kind', 'task'],
      ...Array.from({ length: 8 }, (_, i) => [`field_${String(i)}`, `${String(n)}${String(i)} ${'word '.repeat(60)}`])]), 'Add a task');
    const many = Array.from({ length: 9 }, (_, i) => long(i + 1));
    expect(ids(buildGatheredPreflightAsk(many, MIXED))).toEqual(['one_by_one']);
    // The control: two of them fit.
    expect(ids(buildGatheredPreflightAsk(many.slice(0, 2), MIXED))).toEqual(['approve', 'deny', 'one_by_one']);
  });

  it('with one change it is that change\'s own approval', () => {
    const only = task(1, 'Buy shoes');
    expect(buildGatheredPreflightAsk([only], { card: { mixed: false } }))
      .toEqual(buildPreflightAsk({ checkpoint: only.checkpoint, context: only.context }));
  });
});

/** The holds of three changes, and what became of each. */
const holds = () => {
  const members = [task(1, 'Buy shoes'), tick(2), note(3)];
  const open = new Map(members.map((m) => [m.checkpoint.checkpoint_id, m.checkpoint]));
  const did: string[] = [];
  const gates = new Map<string, Promise<void>>();
  const step = (word: string) => async (cp: Checkpoint): Promise<void> => {
    did.push(`${word} ${cp.checkpoint_id} starts`);
    await gates.get(cp.checkpoint_id);
    did.push(`${word} ${cp.checkpoint_id} ends`);
  };
  const deps = {
    checkpointStore: {
      get: async (id: string) => open.get(id) ?? null, delete: async (id: string) => { open.delete(id); },
    } as unknown as CheckpointStore,
    resumer: { resumeRun: step('yes'), denyRun: step('no') } as unknown as PreflightResumer,
    holdEach: vi.fn(async () => undefined),
  };
  const card = buildGatheredPreflightAsk(members, MIXED).handler.payload;
  const own = (n: number) => buildPreflightAsk({ checkpoint: members[n - 1]!.checkpoint, context: members[n - 1]!.context }).handler.payload;
  /** Keep the answer to change `n` running until the returned function is called. */
  const slow = (n: number): (() => void) => {
    let go = (): void => undefined;
    gates.set(`cp-${String(n)}`, new Promise((resolve) => { go = resolve; }));
    return go;
  };
  return {
    deps, card, own, slow, did, open,
    // Two handlers, as the server registers them: one for a card, one for a change's own approval.
    onCard: createGatheredPreflightAnswerHandler(deps), onOwn: createPreflightAnswerHandler(deps),
  };
};
const says = (option: string): Answer => ({ option, answered_at: 5 }) as Answer;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('D-433 — how the card is answered', () => {
  it('yes to all makes each change once, in order; no to all makes none', async () => {
    const yes = holds();
    await yes.onCard(yes.card, says('approve'));
    expect(yes.did.filter((line) => line.endsWith('starts'))).toEqual(['yes cp-1 starts', 'yes cp-2 starts', 'yes cp-3 starts']);
    const no = holds();
    await no.onCard(no.card, says('deny'));
    expect(no.did.filter((line) => line.endsWith('starts'))).toEqual(['no cp-1 starts', 'no cp-2 starts', 'no cp-3 starts']);
    expect([yes.open.size, no.open.size]).toEqual([0, 0]);
  });

  it('"One by one" answers none of them, and hands each on for an approval that is sent', async () => {
    const { deps, card, onCard, did, open } = holds();
    await onCard(card, says('one_by_one'));
    expect(deps.holdEach).toHaveBeenCalledExactlyOnceWith(card.members, { sent: true });
    expect([did, open.size]).toEqual([[], 3]);
    const { holdEach: _absent, ...without } = deps;
    await expect(createGatheredPreflightAnswerHandler(without)(card, says('one_by_one'))).rejects.toThrow('One by one');
    expect(did).toEqual([]);
  });

  it('a change answered alone is passed over by the card\'s answer', async () => {
    const { card, own, onCard, onOwn, did } = holds();
    await onOwn(own(2), says('deny'));
    await onCard(card, says('approve'));
    expect(did.filter((line) => line.endsWith('starts'))).toEqual(['no cp-2 starts', 'yes cp-1 starts', 'yes cp-3 starts']);
  });
});

describe('D-433 — two answers to one change', () => {
  it('⛔ a no that comes while a yes is making the change does nothing to it', async () => {
    const { card, own, onCard, onOwn, did, slow } = holds();
    const finish = slow(1);
    const yes = onCard(card, says('approve'));
    await settle();
    const no = onOwn(own(1), says('deny'));
    await settle();
    expect(did).toEqual(['yes cp-1 starts']);
    finish();
    await Promise.all([yes, no]);
    expect(did.some((line) => line.startsWith('no'))).toBe(false);
  });

  it('⛔ nor does a yes that comes while a no is being recorded', async () => {
    const { card, own, onCard, onOwn, did, slow } = holds();
    const finish = slow(2);
    const no = onOwn(own(2), says('deny'));
    await settle();
    const yes = onCard(card, says('approve'));
    await settle();
    finish();
    await Promise.all([yes, no]);
    expect(did.filter((line) => line.includes('cp-2'))).toEqual(['no cp-2 starts', 'no cp-2 ends']);
  });

  it('⛔ and one change\'s answer never waits for another\'s', async () => {
    const { own, onOwn, did, slow } = holds();
    const finish = slow(1);
    const first = onOwn(own(1), says('approve'));
    await onOwn(own(3), says('approve'));
    expect(did).toEqual(['yes cp-1 starts', 'yes cp-3 starts', 'yes cp-3 ends']);
    finish();
    await first;
  });

  it('an answer that failed leaves the change open to the next one', async () => {
    const { deps, own, did } = holds();
    let tries = 0;
    const onOwn = createPreflightAnswerHandler({ ...deps, resumer: { ...deps.resumer, resumeRun: async () => {
      tries += 1;
      if (tries === 1) throw new Error('the server was busy');
    } } as unknown as PreflightResumer });
    const [first, second] = await Promise.allSettled([onOwn(own(1), says('approve')), onOwn(own(1), says('approve'))]);
    expect([first.status, second.status, tries, did]).toEqual(['rejected', 'fulfilled', 2, []]);
  });
});
