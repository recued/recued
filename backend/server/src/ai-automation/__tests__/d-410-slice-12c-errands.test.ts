/** D-410 slice 12c, the server's part — errands at work (§7.5, ruling 30): the automation that takes errands opens a case
 *  on each pending bill's and renewal's commitment, once per commitment; at its time the case asks the owner, in the
 *  commitment's own words; Keep it and Paid mark the commitment done as the owner's own close does; each open case
 *  follows its commitment; and a timer waits while its errands are off. The store is the real one; the commitments and
 *  the owner's asks are recorded. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_ERRAND_ASK_KIND, aiAutomationErrandKey, type Commitment, type CommitmentLifecycleState,
} from '@recued/contracts';
import { aiAutomationSenderKey, createAiAutomationStore } from '../ai-automation-store.js';
import {
  AI_AUTOMATION_ERRAND_HELD_RECHECK_MS, AI_AUTOMATION_ERRAND_OFF_RECHECK_MS, createAiAutomationErrands, errandCommitmentOf,
  workEntityErrandCommitments, type ErrandCommitment, type ErrandDish, type ErrandSourceEmail,
} from '../errands.js';
import { mailThreadLinkKey } from '../../storage/mail-work-store.js';
import { ensureChatSchema } from '../../storage/chat-store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';
import { aiAutomationErrandsInputs } from '../../serve/compose-ai-automation.js';
import type { WorkEntityStore } from '../../storage/work-entity-store.js';
import type { WorkEntityCrudRpcDeps } from '../../work-entity-crud-handler.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const NOW = Date.parse('2026-12-10T08:00:00Z');
/** A renewal on 20 December: asked on the 13th at 9:00 UTC. A bill due on the 15th: asked on the 16th. */
const RENEWAL_ASK = Date.UTC(2026, 11, 13, 9);
const RENEWS = Date.UTC(2026, 11, 20, 9);
const BILL_ASK = Date.UTC(2026, 11, 16, 9);
const SETTINGS = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool' };
const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const commitment = (
  id: string, kind: 'bill' | 'renewal', due_on: string, more: Partial<ErrandCommitment> = {},
): ErrandCommitment => ({
  commitment_id: id, kind, due_on, state: 'pending', thing_id: `thg_${id}`,
  statement: kind === 'bill' ? 'Pay Thames Water invoice 4471 (84.20 GBP)' : 'Decide whether to keep Netflix Premium (15.99 GBP) before it renews',
  ...more,
});

type Started = { readonly started: true } | { readonly started: false; readonly because: string };
const setup = (opts: {
  readonly dishes?: ErrandDish[]; readonly emails?: Map<string, ErrandSourceEmail | 'broken'>;
  readonly cancelTurn?: (case_id: string) => Promise<Started>;
} = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  let clock = NOW;
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock);
  const dishes: ErrandDish[] = opts.dishes ?? [
    { dish_id: 'dsh_plain', recipe_id: 'front-desk', ai_automation: SETTINGS },
    { dish_id: 'dsh_desk', recipe_id: 'front-desk', ai_automation: { ...SETTINGS, handles_errands: true } },
    { dish_id: 'dsh_second', recipe_id: 'front-desk', ai_automation: { ...SETTINGS, handles_errands: true } },
  ];
  const kept = new Map<string, ErrandCommitment>();
  let unreadable = false;
  let fulfilFails = false;
  const fulfilled: string[] = [];
  const asks: Array<{ ask_id: string; message: unknown; options: unknown; meta: { kind: string; payload: Record<string, unknown> }; extras: unknown }> = [];
  const cancelled: Array<{ ask_id: string; note: string }> = [];
  const notices: Array<{ dish_id: string; case_id: string; message: { title: string; text: string } }> = [];
  let asksFail = false;
  let kicks = 0;
  const errands = createAiAutomationErrands({
    store,
    dishes: () => dishes,
    dishById: (dish_id) => dishes.find((dish) => dish.dish_id === dish_id),
    commitments: {
      open: async () => { if (unreadable) throw new Error('locked'); return [...kept.values()].filter((one) => one.state === 'pending'); },
      get: async (id) => { if (unreadable) throw new Error('locked'); return kept.get(id) ?? null; },
      fulfil: async (id) => {
        if (fulfilFails) throw new Error('A change is waiting for source confirmation.');
        fulfilled.push(id);
        const one = kept.get(id);
        if (one !== undefined) kept.set(id, { ...one, state: 'fulfilled' });
      },
    },
    ...(opts.emails !== undefined ? {
      sourceEmail: async (thing_id: string) => {
        const email = opts.emails!.get(thing_id);
        if (email === 'broken') throw new Error('the vault is locked');
        return email ?? null;
      },
    } : {}),
    ...(opts.cancelTurn !== undefined ? { cancelTurn: opts.cancelTurn } : {}),
    ownerTimeZone: () => 'UTC',
    ask: async (message, options, meta, extras) => {
      if (asksFail) throw new Error('the asks cannot be reached');
      const ask_id = `ask_${String(asks.length + 1)}`;
      asks.push({ ask_id, message, options, meta, extras });
      return { ask_id };
    },
    cancelAsk: async (ask_id, options) => { cancelled.push({ ask_id, note: options.note }); },
    notice: async (notice) => { notices.push(notice); },
    timersChanged: () => { kicks += 1; },
    now: () => clock,
  });
  const at = (when: number): void => { clock = when; };
  const caseOf = (id: string) => store.errandCaseOf(aiAutomationErrandKey(id));
  const timer = async (id: string) => errands.timer(caseOf(id)!);
  const answer = async (id: string, option: string, asked?: number) => {
    const held = caseOf(id)!;
    if (held.life.playbook !== 'errand') throw new Error('not an errand');
    await errands.answer({ case_id: held.case_id, commitment_key: held.life.commitment_key, kind: held.life.kind,
      asked: asked ?? held.life.asks }, option);
  };
  return {
    db, store, errands, kept, fulfilled, asks, cancelled, notices, dishes, at, caseOf, timer, answer,
    kicks: () => kicks,
    set unreadable(value: boolean) { unreadable = value; },
    set fulfilFails(value: boolean) { fulfilFails = value; },
    set asksFail(value: boolean) { asksFail = value; },
  };
};

describe('D-410 slice 12c — the sweep opens a case on each pending bill and renewal, once', () => {
  it('under the first automation that takes errands, with a model; none for a bill whose ask had passed', async () => {
    const w = setup();
    w.kept.set('wen_bill', commitment('wen_bill', 'bill', '2026-12-15'));
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    w.kept.set('wen_old', commitment('wen_old', 'bill', '2026-12-01'));
    w.kept.set('wen_done', commitment('wen_done', 'bill', '2026-12-18', { state: 'fulfilled' }));
    await w.errands.sweep();
    expect(w.caseOf('wen_bill')).toMatchObject({ dish_id: 'dsh_desk', thread_key: expect.stringMatching(/^errand:case_/u),
      life: { playbook: 'errand', kind: 'bill', state: 'noted', next_at: BILL_ASK } });
    expect(w.caseOf('wen_sub')).toMatchObject({ dish_id: 'dsh_desk', life: { kind: 'renewal', next_at: RENEWAL_ASK } });
    expect(w.caseOf('wen_sub')!.timer_at).toBe(RENEWAL_ASK);
    expect(w.caseOf('wen_old')).toBeNull();
    expect(w.caseOf('wen_done')).toBeNull();
    expect(w.kicks()).toBe(1);
    // A second sweep opens nothing more.
    await w.errands.sweep();
    expect(w.store.openErrandCases()).toHaveLength(2);
    expect(w.kicks()).toBe(1);
  });

  it('nobody takes errands without the setting, a model, or with the automation off', async () => {
    for (const dishes of [
      [{ dish_id: 'dsh_desk', recipe_id: 'front-desk', ai_automation: SETTINGS }],
      [{ dish_id: 'dsh_desk', recipe_id: 'front-desk', ai_automation: { ...SETTINGS, model_source_id: undefined, handles_errands: true } }],
      [{ dish_id: 'dsh_desk', recipe_id: 'front-desk', enabled: false, ai_automation: { ...SETTINGS, handles_errands: true } }],
      [{ dish_id: 'dsh_desk', recipe_id: 'front-desk', ai_automation: { ...SETTINGS, switched_over: false, handles_errands: true } }],
    ] as ErrandDish[][]) {
      const w = setup({ dishes });
      w.kept.set('wen_bill', commitment('wen_bill', 'bill', '2026-12-15'));
      await w.errands.sweep();
      expect(w.caseOf('wen_bill')).toBeNull();
    }
  });

  it('a commitment has one case, ever: one that closed is not opened again', async () => {
    const w = setup();
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    const first = w.caseOf('wen_sub')!;
    w.at(RENEWAL_ASK);
    await w.timer('wen_sub');
    // Answered Keep it, but marking it done failed: the commitment stays pending, and no second case asks again.
    w.fulfilFails = true;
    await w.answer('wen_sub', 'keep');
    await w.errands.sweep();
    expect(w.caseOf('wen_sub')!.case_id).toBe(first.case_id);
    expect(w.store.openErrandCases()).toHaveLength(0);
    expect(w.asks).toHaveLength(1);
  });

  it('commitments that cannot be read open nothing, and leave the open cases as they are', async () => {
    const w = setup();
    w.kept.set('wen_bill', commitment('wen_bill', 'bill', '2026-12-15'));
    w.unreadable = true;
    await w.errands.sweep();
    expect(w.caseOf('wen_bill')).toBeNull();
  });
});

describe('D-410 slice 12c — at its time the case asks the owner, in the commitment\'s own words', () => {
  it('a renewal asks Keep it or Cancel it, its question gone stale on its day; Keep it marks it done', async () => {
    const w = setup();
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    w.at(RENEWAL_ASK - 1);
    expect(await w.timer('wen_sub')).toBe('settled');
    expect(w.asks).toEqual([]);
    w.at(RENEWAL_ASK);
    await w.timer('wen_sub');
    const held = w.caseOf('wen_sub')!;
    expect(w.asks).toEqual([{
      ask_id: 'ask_1',
      message: { title: 'Keep it, or cancel it?',
        text: 'Decide whether to keep Netflix Premium (15.99 GBP) before it renews on 20 December 2026.' },
      options: [{ id: 'keep', label: 'Keep it' }, { id: 'cancel', label: 'Cancel it' }],
      meta: { kind: AI_AUTOMATION_ERRAND_ASK_KIND,
        payload: { case_id: held.case_id, commitment_key: 'commitment:wen_sub', kind: 'renewal', asked: 1 } },
      extras: { expires_at: RENEWS },
    }]);
    expect(w.store.errandAskOf(held.case_id)).toBe('ask_1');
    // Waiting on the owner's answer: no timer.
    expect(held.timer_at).toBeUndefined();
    await w.answer('wen_sub', 'keep');
    expect(w.fulfilled).toEqual(['wen_sub']);
    expect(w.caseOf('wen_sub')!.life).toMatchObject({ state: 'kept', closed: true });
    expect(w.store.errandAskOf(held.case_id)).toBeNull();
    expect(w.cancelled).toEqual([]);
    // The commitment done, the sweep finds the case closed already: nothing more.
    await w.errands.sweep();
    expect(w.caseOf('wen_sub')!.life).toMatchObject({ state: 'kept' });
  });

  it('a bill asks whether it was paid; Not yet asks again a week later, and an answer to the earlier ask moves nothing', async () => {
    const w = setup();
    w.kept.set('wen_bill', commitment('wen_bill', 'bill', '2026-12-15'));
    await w.errands.sweep();
    w.at(BILL_ASK);
    await w.timer('wen_bill');
    expect(w.asks[0]).toMatchObject({
      message: { title: 'Did you pay this bill?', text: 'Pay Thames Water invoice 4471 (84.20 GBP): it was due 15 December 2026.' },
      options: [{ id: 'paid', label: 'Paid' }, { id: 'not_yet', label: 'Not yet' }], extras: undefined,
    });
    w.at(BILL_ASK + HOUR);
    await w.answer('wen_bill', 'not_yet');
    expect(w.caseOf('wen_bill')!.life).toMatchObject({ state: 'unpaid', next_at: BILL_ASK + HOUR + WEEK });
    expect(w.fulfilled).toEqual([]);
    w.at(BILL_ASK + HOUR + WEEK);
    await w.timer('wen_bill');
    expect(w.asks).toHaveLength(2);
    expect(w.asks[1]!.meta.payload).toMatchObject({ asked: 2 });
    // The first ask, answered late: not the case's own, so nothing moves.
    await w.answer('wen_bill', 'paid', 1);
    expect(w.fulfilled).toEqual([]);
    expect(w.caseOf('wen_bill')!.life).toMatchObject({ state: 'asked', asks: 2 });
    await w.answer('wen_bill', 'paid', 2);
    expect(w.fulfilled).toEqual(['wen_bill']);
    expect(w.caseOf('wen_bill')!.life).toMatchObject({ state: 'paid', closed: true });
  });

  it('Cancel it starts its turn, which reads how to cancel; one that cannot start leaves it to the owner, told why', async () => {
    const started: string[] = [];
    let answer: Started = { started: true };
    const w = setup({ cancelTurn: async (case_id) => { started.push(case_id); return answer; } });
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    w.at(RENEWAL_ASK);
    await w.timer('wen_sub');
    await w.answer('wen_sub', 'cancel');
    const case_id = w.caseOf('wen_sub')!.case_id;
    expect(started).toEqual([case_id]);
    expect(w.notices).toEqual([]);
    // Another renewal, whose email Recued could not read.
    answer = { started: false, because: 'Recued could not read the email it came in' };
    w.kept.set('wen_two', commitment('wen_two', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    await w.timer('wen_two');
    await w.answer('wen_two', 'cancel');
    expect(w.notices).toEqual([{ dish_id: 'dsh_desk', case_id: w.caseOf('wen_two')!.case_id, message: {
      title: 'AI automation: an errand needs you',
      text: '"Decide whether to keep Netflix Premium (15.99 GBP) before it renews" needs you: Recued could not read the email'
        + ' it came in: cancel it yourself, as its company says.' } }]);
    // Keep it and Paid start no turn.
    w.kept.set('wen_three', commitment('wen_three', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    await w.timer('wen_three');
    await w.answer('wen_three', 'keep');
    expect(started).toHaveLength(2);
  });

  it('Cancel it waits for the company\'s confirmation, and marks nothing done', async () => {
    const w = setup();
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    w.at(RENEWAL_ASK);
    await w.timer('wen_sub');
    await w.answer('wen_sub', 'cancel');
    expect(w.caseOf('wen_sub')!.life).toMatchObject({ state: 'cancelling', closed: false });
    expect(w.fulfilled).toEqual([]);
    // With no turn to read how to cancel, the owner is told to cancel it themselves.
    expect(w.notices.map((notice) => notice.message.text)).toEqual(['"Decide whether to keep Netflix Premium (15.99 GBP) before'
      + ' it renews" needs you: Recued cannot read its email for how to cancel: cancel it yourself, as its company says.']);
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20', { state: 'cancelled', confirmed_cancelled: true }));
    await w.errands.sweep();
    expect(w.caseOf('wen_sub')!.life).toMatchObject({ state: 'cancelled', closed: true });
  });

  it('marking it done failing tells the owner, and the answer stands', async () => {
    const w = setup();
    w.kept.set('wen_bill', commitment('wen_bill', 'bill', '2026-12-15'));
    await w.errands.sweep();
    w.at(BILL_ASK);
    await w.timer('wen_bill');
    w.fulfilFails = true;
    await w.answer('wen_bill', 'paid');
    expect(w.caseOf('wen_bill')!.life).toMatchObject({ state: 'paid', closed: true });
    expect(w.notices).toEqual([{ dish_id: 'dsh_desk', case_id: w.caseOf('wen_bill')!.case_id, message: {
      title: 'AI automation: an errand needs you',
      text: '"Pay Thames Water invoice 4471 (84.20 GBP)" needs you: Recued could not mark it done in your commitments: mark it'
        + ' there.' } }]);
  });

  it('an ask that did not go is asked again by the next sweep', async () => {
    const w = setup();
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    w.at(RENEWAL_ASK);
    w.asksFail = true;
    await w.timer('wen_sub');
    expect(w.caseOf('wen_sub')!.life).toMatchObject({ state: 'asked', asks: 1 });
    expect(w.asks).toEqual([]);
    w.asksFail = false;
    await w.errands.sweep();
    expect(w.asks).toHaveLength(1);
    expect(w.asks[0]!.meta.payload).toMatchObject({ asked: 1 });
    await w.errands.sweep();
    expect(w.asks).toHaveLength(1);
  });
});

describe('D-410 slice 12c — each open case follows its commitment', () => {
  const asked = async (kind: 'bill' | 'renewal') => {
    const w = setup();
    const id = kind === 'bill' ? 'wen_bill' : 'wen_sub';
    w.kept.set(id, commitment(id, kind, kind === 'bill' ? '2026-12-15' : '2026-12-20'));
    await w.errands.sweep();
    w.at(kind === 'bill' ? BILL_ASK : RENEWAL_ASK);
    await w.timer(id);
    return { w, id, case_id: w.caseOf(id)!.case_id };
  };

  it('done elsewhere closes it and withdraws its ask: a bill as paid, a renewal as closed', async () => {
    for (const kind of ['bill', 'renewal'] as const) {
      const { w, id, case_id } = await asked(kind);
      w.kept.set(id, { ...w.kept.get(id)!, state: 'fulfilled' });
      await w.errands.sweep();
      expect(w.caseOf(id)!.life).toMatchObject({ state: kind === 'bill' ? 'paid' : 'ended', closed: true });
      expect(w.cancelled).toEqual([{ ask_id: 'ask_1', note: expect.stringContaining('Withdrawn: it was marked done.') }]);
      expect(w.store.errandAskOf(case_id)).toBeNull();
    }
  });

  it('cancelled closes it as cancelled only on its mail fact\'s word; deleted closes it', async () => {
    let { w, id } = await asked('renewal');
    w.kept.set(id, { ...w.kept.get(id)!, state: 'cancelled' });
    await w.errands.sweep();
    expect(w.caseOf(id)!.life).toMatchObject({ state: 'ended', closed: true });
    ({ w, id } = await asked('renewal'));
    w.kept.set(id, { ...w.kept.get(id)!, state: 'cancelled', confirmed_cancelled: true });
    await w.errands.sweep();
    expect(w.caseOf(id)!.life).toMatchObject({ state: 'cancelled', closed: true });
    ({ w, id } = await asked('bill'));
    w.kept.delete(id);
    await w.errands.sweep();
    expect(w.caseOf(id)!.life).toMatchObject({ state: 'ended', closed: true });
    expect(w.cancelled).toHaveLength(1);
  });

  it('its date coming while the owner was cancelling it tells them it may have renewed', async () => {
    const { w, id, case_id } = await asked('renewal');
    await w.answer(id, 'cancel');
    w.at(RENEWS);
    w.kept.set(id, { ...w.kept.get(id)!, state: 'expired' });
    await w.errands.sweep();
    expect(w.caseOf(id)!.life).toMatchObject({ state: 'lapsed', closed: true });
    // First, with no turn to read how to cancel, Cancel it told the owner to cancel it themselves; then its date came.
    expect(w.notices.map((notice) => notice.message.text)).toEqual([
      expect.stringContaining('cancel it yourself, as its company says'),
      expect.stringContaining('its date came with no confirmation that it was cancelled: it may have renewed'),
    ]);
    expect(w.notices.at(-1)).toMatchObject({ dish_id: 'dsh_desk', case_id });
  });

  it('its date moved moves its ask', async () => {
    const w = setup();
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-27'));
    await w.errands.sweep();
    expect(w.caseOf('wen_sub')!.life).toMatchObject({ next_at: RENEWAL_ASK + WEEK, due_at: RENEWS + WEEK });
    expect(w.caseOf('wen_sub')!.timer_at).toBe(RENEWAL_ASK + WEEK);
  });
});

describe('D-410 slice 12c — held', () => {
  it('its errands turned off: its timer waits and nothing is asked; on again, it asks', async () => {
    const w = setup();
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    w.dishes[1] = { ...w.dishes[1]!, ai_automation: SETTINGS };
    w.at(RENEWAL_ASK);
    expect(await w.timer('wen_sub')).toBe('held');
    expect(w.asks).toEqual([]);
    expect(w.caseOf('wen_sub')!.timer_at).toBe(RENEWAL_ASK + AI_AUTOMATION_ERRAND_OFF_RECHECK_MS);
    w.dishes[1] = { ...w.dishes[1]!, ai_automation: { ...SETTINGS, handles_errands: true } };
    expect(await w.timer('wen_sub')).toBe('settled');
    expect(w.asks).toHaveLength(1);
  });

  it('a commitment that cannot be read: its timer waits, deciding nothing', async () => {
    const w = setup();
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    w.at(RENEWAL_ASK);
    w.unreadable = true;
    expect(await w.timer('wen_sub')).toBe('held');
    expect(w.caseOf('wen_sub')!.life).toMatchObject({ state: 'noted' });
    expect(w.caseOf('wen_sub')!.timer_at).toBe(RENEWAL_ASK + AI_AUTOMATION_ERRAND_HELD_RECHECK_MS);
  });

  it('a dish deleted takes its errand cases and their asks with it (D-403)', async () => {
    const w = setup();
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    w.at(RENEWAL_ASK);
    await w.timer('wen_sub');
    const case_id = w.caseOf('wen_sub')!.case_id;
    expect(w.store.errandAskOf(case_id)).toBe('ask_1');
    // Deleted by the dish's own delete, not only by the cascade from its case: a driver without foreign keys keeps none.
    w.db.pragma('foreign_keys = OFF');
    w.store.forgetDish('dsh_desk');
    expect(w.caseOf('wen_sub')).toBeNull();
    expect(w.store.errandAskOf(case_id)).toBeNull();
  });

  it('taken over, its ask is withdrawn, saying why', async () => {
    const w = setup();
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    w.at(RENEWAL_ASK);
    await w.timer('wen_sub');
    await w.errands.withdraw(w.caseOf('wen_sub')!.case_id, 'you took the case over');
    expect(w.cancelled).toEqual([{ ask_id: 'ask_1', note: expect.stringContaining('Withdrawn: you took the case over.') }]);
  });
});

describe('D-410 slice 12c — the commitments an errand reads', () => {
  const row = (more: Partial<Commitment> = {}): Commitment => ({
    id: 'wen_1', direction: 'outbound', statement: 'Pay Thames Water', promised_at: NOW, promised_for_at: Date.UTC(2026, 11, 15),
    lifecycle_state: 'pending', due_status: 'not_due', expiry_policy: 'escalate_overdue', created_at: NOW, updated_at: NOW,
    state_changed_at: NOW, lifecycle_changed_at: NOW, due_status_changed_at: NOW, derivation: 'mail_extracted',
    blocks_task_ids: [], blocks_project_ids: [], source_id: 'local', sync_state: 'live',
    source_extension_blob: { kind: 'mail_fact', fact_type: 'bill', thing_id: 'thg_1', authored_by_recipe_id: 'track-bill-from-mail' },
    ...more,
  } as Commitment);

  it('a bill\'s or a renewal\'s, from its mail fact, on the day its pack read; none other', () => {
    expect(errandCommitmentOf(row())).toEqual({ commitment_id: 'wen_1', kind: 'bill', statement: 'Pay Thames Water',
      due_on: '2026-12-15', state: 'pending', thing_id: 'thg_1' });
    expect(errandCommitmentOf(row({ source_extension_blob: { kind: 'mail_fact', fact_type: 'subscription', thing_id: 'thg_2' } })))
      .toMatchObject({ kind: 'renewal' });
    for (const other of [
      row({ source_extension_blob: { kind: 'mail_fact', fact_type: 'order', thing_id: 'thg_3' } }),
      row({ source_extension_blob: { kind: 'crm', fact_type: 'bill' } }),
      row({ source_extension_blob: undefined }),
      row({ promised_for_at: undefined }),
      row({ deleted_at: NOW } as Partial<Commitment>),
      row({ sync_state: 'tombstoned' } as Partial<Commitment>),
    ]) {
      expect(errandCommitmentOf(other)).toBeNull();
    }
  });

  it('a renewal cancelled is confirmed only when its mail fact says the subscription was', () => {
    const renewal = (state: CommitmentLifecycleState) =>
      row({ lifecycle_state: state, source_extension_blob: { kind: 'mail_fact', fact_type: 'subscription', thing_id: 'thg_2' } });
    expect(errandCommitmentOf(renewal('cancelled'), (thing_id) => thing_id === 'thg_2')).toMatchObject({ confirmed_cancelled: true });
    expect(errandCommitmentOf(renewal('cancelled'), () => false)).not.toHaveProperty('confirmed_cancelled');
    expect(errandCommitmentOf(renewal('pending'), () => true)).not.toHaveProperty('confirmed_cancelled');
    expect(errandCommitmentOf(row({ lifecycle_state: 'cancelled' }), () => true)).not.toHaveProperty('confirmed_cancelled');
  });

  it('reads every page of pending ones, one as it stands, and closes one as the owner\'s close does', async () => {
    const rows = Array.from({ length: 501 }, (_, n) => row({ id: `wen_${String(n)}`, lifecycle_state: n === 3 ? 'fulfilled' : 'pending' }));
    const closed: string[] = [];
    const read = workEntityErrandCommitments({
      work: {
        listCommitments: (query) => rows.slice(query?.offset ?? 0, (query?.offset ?? 0) + (query?.limit ?? 50)),
        readCommitment: (id) => rows.find((one) => one.id === id) ?? null,
      },
      close: async (id) => { closed.push(id); },
      thingState: (thing_id) => (thing_id === 'thg_2' ? 'cancelled' : undefined),
    });
    const open = await read.open();
    expect(open).toHaveLength(500);
    expect(open.map((one) => one.commitment_id)).not.toContain('wen_3');
    expect(open.map((one) => one.commitment_id)).toContain('wen_500');
    expect(await read.get('wen_3')).toMatchObject({ state: 'fulfilled' });
    expect(await read.get('wen_x')).toBeNull();
    await read.fulfil('wen_7');
    expect(closed).toEqual(['wen_7']);
  });

  it('as `recued serve` composes them: Keep it and Paid close through the owner\'s own close, a cancellation is confirmed by its mail fact', async () => {
    const pending = row({ id: 'wen_1' });
    const cancelled = row({ id: 'wen_2', lifecycle_state: 'cancelled',
      source_extension_blob: { kind: 'mail_fact', fact_type: 'subscription', thing_id: 'thg_2' } });
    const calls: unknown[][] = [];
    const work = {
      listCommitments: () => [pending, cancelled],
      readCommitment: (id: string) => [pending, cancelled].find((one) => one.id === id) ?? null,
      getSource: () => ({ top_tier_kind: 'commitment', write_capable: true, sync_posture: 'local_only' }),
    } as unknown as WorkEntityStore;
    const dispatchers = {
      ownerCommitmentFulfill: async ({ id }: { id: string }) => {
        calls.push(['the owner\'s close', id]);
        return { commitment: { ...pending, lifecycle_state: 'fulfilled' } };
      },
      commitmentFulfill: async ({ id }: { id: string }) => { calls.push(['a recipe\'s close', id]); return { commitment: pending }; },
    } as unknown as WorkEntityCrudRpcDeps['dispatchers'];
    const block = { ask: async () => ({ ask_id: 'ask_1' }), cancelAsk: async () => undefined, registerAskHandler: () => undefined };
    const facts = {
      getThing: (thing_id: string) => (thing_id === 'thg_2' ? { variables: { state: 'cancelled' } } : null),
      // Oldest first, as the store keeps them.
      factsForThing: (thing_id: string) => (thing_id === 'thg_1'
        ? [{ email: { slug: 'work', record_id: 'bill-1' } }, { email: { slug: 'work', record_id: 'bill-2' } }] : []),
    };
    const inputs = aiAutomationErrandsInputs({ work, dispatchers, facts: facts as never, block: block as never });
    await inputs.errands!.commitments.fulfil('wen_1');
    expect(calls).toEqual([['the owner\'s close', 'wen_1']]);
    expect(await inputs.errands!.commitments.get('wen_2')).toMatchObject({ kind: 'renewal', state: 'cancelled', confirmed_cancelled: true });
    expect((await inputs.errands!.commitments.open()).map((one) => one.commitment_id)).toEqual(['wen_1']);
    // D-410 slice 12c, its third part — the emails its mail fact was read from, newest first: the company's.
    expect(inputs.errands!.emailsOf!('thg_1')).toEqual([{ slug: 'work', record_id: 'bill-2' }, { slug: 'work', record_id: 'bill-1' }]);
    expect(inputs.errands!.emailsOf!('thg_9')).toEqual([]);
    // Without the store, its dispatchers or the asks: nothing.
    expect(aiAutomationErrandsInputs({ work: undefined, dispatchers, facts: undefined, block: block as never })).toEqual({});
    expect(aiAutomationErrandsInputs({ work, dispatchers: undefined, facts: undefined, block: block as never })).toEqual({});
    expect(aiAutomationErrandsInputs({ work, dispatchers, facts: undefined, block: undefined })).toEqual({});
  });
});

describe('D-410 slice 12c, its third part — the case learns its company\'s email, and takes its thread', () => {
  const WATER = 'billing@thameswater.example';
  const BILL: ErrandSourceEmail = { slug: 'work', record_id: 'bill-1', sender: WATER, thread_id: 'th-bill' };
  const KEY = mailThreadLinkKey({ slug: 'work', thread_id: 'th-bill', seed_record_id: 'bill-1' });
  const world = (emails = new Map<string, ErrandSourceEmail | 'broken'>([['thg_wen_bill', BILL]])) => {
    const w = setup({ emails });
    w.kept.set('wen_bill', commitment('wen_bill', 'bill', '2026-12-15'));
    return w;
  };
  /** A closed case of an automation's own, holding the bill's thread: the bill's email, worked when it arrived. */
  const heldBy = async (w: ReturnType<typeof setup>, dish_id: string, close: boolean) => {
    const held = await w.store.openOutreachCase({ dish_id, thread_key: KEY, sender: WATER, slug: 'work', thread_id: 'th-bill',
      watch_id: 'w-1', sent_at: NOW - DAY });
    if (close) w.store.endOutreach(held.case.case_id, false);
    return held.case.case_id;
  };

  it('a thread nobody holds: the case takes it, with its company as its sender', async () => {
    const w = world();
    await w.errands.sweep();
    const held = w.caseOf('wen_bill')!;
    expect(held.thread_key).toBe(KEY);
    expect(await w.store.details(held.case_id)).toMatchObject({ sender: WATER, slug: 'work', thread_id: 'th-bill',
      source_mail: { slug: 'work', record_id: 'bill-1' } });
    expect(w.store.caseByThread(KEY)!.case_id).toBe(held.case_id);
    // Its company is its sender now: its other cases and its floors read it as that sender's.
    expect(held.sender_key).toBe(aiAutomationSenderKey(WATER));
    // Learned once: the next sweep writes nothing again.
    const at = held.updated_at;
    w.at(NOW + HOUR);
    await w.errands.sweep();
    expect(w.caseOf('wen_bill')!.updated_at).toBe(at);
  });

  it('a thread a closed case of its own automation holds: that case gives it up, and keeps its history', async () => {
    const w = world();
    const was = await heldBy(w, 'dsh_desk', true);
    await w.errands.sweep();
    expect(w.caseOf('wen_bill')!.thread_key).toBe(KEY);
    expect(w.store.caseById(was)).toMatchObject({ thread_key: `superseded:${was}`, life: { playbook: 'outreach', closed: true } });
  });

  it('one an open case holds, or another automation\'s, is left: the case learns its company, and tries again', async () => {
    const w = world();
    const open = await heldBy(w, 'dsh_desk', false);
    await w.errands.sweep();
    const held = w.caseOf('wen_bill')!;
    expect(held.thread_key).toMatch(/^errand:/u);
    expect(await w.store.details(held.case_id)).toMatchObject({ sender: WATER });
    expect(w.store.caseById(open)!.thread_key).toBe(KEY);
    // Once that case closes, the next sweep takes the thread.
    w.store.endOutreach(open, false);
    await w.errands.sweep();
    expect(w.caseOf('wen_bill')!.thread_key).toBe(KEY);
    const other = world();
    const theirs = await heldBy(other, 'dsh_second', true);
    await other.errands.sweep();
    expect(other.caseOf('wen_bill')!.thread_key).toMatch(/^errand:/u);
    expect(other.store.caseById(theirs)!.thread_key).toBe(KEY);
  });

  it('an email that cannot be read leaves the case as it is', async () => {
    for (const emails of [new Map<string, ErrandSourceEmail | 'broken'>(), new Map([['thg_wen_bill', 'broken' as const]])]) {
      const w = world(emails);
      await w.errands.sweep();
      const held = w.caseOf('wen_bill')!;
      expect(held.thread_key).toMatch(/^errand:/u);
      expect(await w.store.details(held.case_id)).toMatchObject({ sender: '' });
    }
  });

  it('gives the service the errand\'s own words and day, for its turn', async () => {
    const w = world();
    await w.errands.sweep();
    expect(await w.errands.factsOf(w.caseOf('wen_bill')!.case_id))
      .toEqual({ kind: 'bill', statement: 'Pay Thames Water invoice 4471 (84.20 GBP)', due_on: '2026-12-15' });
    expect(await w.errands.factsOf('case_none')).toBeUndefined();
  });

  it('and what the owner answered its ask, as its case holds it: none before they answer', async () => {
    const w = setup();
    w.kept.set('wen_bill', commitment('wen_bill', 'bill', '2026-12-15'));
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    await w.errands.sweep();
    const decided = async (id: string) => (await w.errands.factsOf(w.caseOf(id)!.case_id))?.decided;
    expect(await decided('wen_sub')).toBeUndefined();
    w.at(RENEWAL_ASK);
    await w.timer('wen_sub');
    expect(w.caseOf('wen_sub')!.life).toMatchObject({ state: 'asked' });
    expect(await decided('wen_sub')).toBeUndefined();
    await w.answer('wen_sub', 'cancel');
    expect(w.caseOf('wen_sub')!.life).toMatchObject({ state: 'cancelling' });
    expect(await decided('wen_sub')).toBe('cancel');
    w.at(BILL_ASK);
    await w.timer('wen_bill');
    await w.answer('wen_bill', 'not_yet');
    expect(w.caseOf('wen_bill')!.life).toMatchObject({ state: 'unpaid' });
    expect(await decided('wen_bill')).toBe('not_yet');
    // Its company's confirmation closes it cancelled: still the owner's choice.
    w.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20', { state: 'cancelled', confirmed_cancelled: true }));
    await w.errands.sweep();
    expect(w.caseOf('wen_sub')!.life).toMatchObject({ state: 'cancelled', closed: true });
    expect(await decided('wen_sub')).toBe('cancel');
    // Kept, and paid, close it too.
    const w2 = setup();
    w2.kept.set('wen_sub', commitment('wen_sub', 'renewal', '2026-12-20'));
    w2.kept.set('wen_bill', commitment('wen_bill', 'bill', '2026-12-15'));
    await w2.errands.sweep();
    w2.at(RENEWAL_ASK);
    await w2.timer('wen_sub');
    await w2.answer('wen_sub', 'keep');
    w2.at(BILL_ASK);
    await w2.timer('wen_bill');
    await w2.answer('wen_bill', 'paid');
    const decided2 = async (id: string) => (await w2.errands.factsOf(w2.caseOf(id)!.case_id))?.decided;
    expect([w2.caseOf('wen_sub')!.life.state, w2.caseOf('wen_bill')!.life.state]).toEqual(['kept', 'paid']);
    expect([await decided2('wen_sub'), await decided2('wen_bill')]).toEqual(['keep', 'paid']);
  });
});

describe('D-410 slice 12c, its fourth part — the digest counts each errand\'s end once (§8)', () => {
  it('a bill paid, a renewal kept, a subscription its company confirmed cancelled; none whose date came, or closed elsewhere', async () => {
    const w = setup();
    w.kept.set('wen_bill', commitment('wen_bill', 'bill', '2026-12-15'));
    w.kept.set('wen_keep', commitment('wen_keep', 'renewal', '2026-12-20'));
    w.kept.set('wen_cancel', commitment('wen_cancel', 'renewal', '2026-12-20'));
    w.kept.set('wen_lapse', commitment('wen_lapse', 'renewal', '2026-12-20'));
    w.kept.set('wen_else', commitment('wen_else', 'bill', '2026-12-15'));
    await w.errands.sweep();
    w.at(RENEWAL_ASK);
    for (const id of ['wen_keep', 'wen_cancel', 'wen_lapse']) await w.timer(id);
    await w.answer('wen_keep', 'keep');
    await w.answer('wen_cancel', 'cancel');
    w.kept.set('wen_cancel', { ...w.kept.get('wen_cancel')!, state: 'cancelled', confirmed_cancelled: true });
    // Closed in the owner's commitments, which proves nothing of its own.
    w.kept.set('wen_else', { ...w.kept.get('wen_else')!, state: 'cancelled' });
    w.at(BILL_ASK);
    await w.timer('wen_bill');
    await w.answer('wen_bill', 'paid');
    w.at(RENEWS);
    w.kept.set('wen_lapse', { ...w.kept.get('wen_lapse')!, state: 'expired' });
    await w.errands.sweep();
    const counts = () => w.store.digestCounts('dsh_desk', NOW, RENEWS + DAY);
    expect(counts()).toMatchObject({ errands_paid: 1, errands_kept: 1, errands_cancelled: 1 });
    expect(w.caseOf('wen_lapse')!.life).toMatchObject({ state: 'lapsed', closed: true });
    expect(w.caseOf('wen_else')!.life).toMatchObject({ state: 'ended', closed: true });
    // Once closed, nothing more counts it: a later sweep, or its commitment closing again.
    await w.errands.sweep();
    expect(counts()).toMatchObject({ errands_paid: 1, errands_kept: 1, errands_cancelled: 1 });
    // Outside the span, none.
    expect(w.store.digestCounts('dsh_desk', RENEWS + DAY, RENEWS + 2 * DAY))
      .toMatchObject({ errands_paid: 0, errands_kept: 0, errands_cancelled: 0 });
  });
});

