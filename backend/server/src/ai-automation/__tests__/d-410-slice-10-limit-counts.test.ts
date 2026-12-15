/** D-410 slice 10, part 1, step 3 — what an automation's limits count, from its log (§4, §5): what its cells let go,
 *  ranked 2 or more, outside rehearsal, in the last hour and day; its busiest hour and day of the 30 days before; and
 *  its replies to one person in the last hour, in any of their cases. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { ActionRank, GridDecision } from '@recued/contracts';
import { createAiAutomationStore, type AiAutomationNotifyState } from '../ai-automation-store.js';
import { ensureChatSchema } from '../../storage/chat-store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-07T12:00:00Z');
const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const decided = (action_rank: ActionRank, action: 'run' | 'ask', rehearsal = false): GridDecision => ({
  automation_id: 'dsh_desk', incident_rank: 'routine', action_rank, term: null, preset: 'hands_off', cell: 'auto', action,
  ...(rehearsal ? { rehearsal: true as const } : {}), pieces: [],
});

const setup = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  let clock = NOW;
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock);
  const caseOf = async (dish_id: string, sender: string, thread: string) =>
    (await store.claim({ thread_key: `${dish_id}:${thread}`, dish_id, sender, slug: 'work', thread_id: thread })).case;
  let n = 0;
  /** One entry of the automation's log, decided `ago` before now; a held call's under its hold. */
  const act = (
    held: { readonly case_id: string; readonly dish_id: string }, ago: number, grid: GridDecision, tool_name = 'case.reply',
    hold_run_id?: string,
  ) => {
    n += 1;
    clock = NOW - ago;
    expect(store.logAction({
      case_id: held.case_id, dish_id: held.dish_id, session_id: 's-1', turn_id: `t-${String(n)}`, tool_name,
      grid: { ...grid, automation_id: held.dish_id }, args_hash: `h-${String(n)}`,
      ...(hold_run_id !== undefined ? { hold_run_id } : {}),
    })).not.toBeNull();
    clock = NOW;
  };
  return { store, caseOf, act };
};

describe('what its limits count (§4, §5)', () => {
  it('what its cells let go in the last hour and day, ranked 2 or more, outside rehearsal, and its own only', async () => {
    const { store, caseOf, act } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    act(ana, 10 * MINUTE, decided(4, 'run'));
    act(ana, 2 * HOUR, decided(3, 'run'), 'crm.update');
    // None of these: a draft, an ask, rehearsal's, and another automation's.
    act(ana, 5 * MINUTE, decided(1, 'run'), 'draft.write');
    act(ana, 5 * MINUTE, decided(4, 'ask'));
    act(ana, 5 * MINUTE, decided(4, 'run', true));
    const other = await caseOf('dsh_other', 'ana@shop.example', 'th-9');
    act(other, 5 * MINUTE, decided(4, 'run'));
    expect(store.limitCounts('dsh_desk', ana.sender_key, NOW))
      .toEqual({ hour: 1, day: 2, busiest_hour: 1, busiest_day: 0, person_hour: 1 });
  });

  it('an invoice dispute excludes the earlier work on its case from historical peaks', async () => {
    const { store, act } = setup();
    const a = (await store.openGettingPaidCase({
      dish_id: 'dsh_desk', invoice_key: 'invoice-book:inv_12', sender: 'ana@shop.example', slug: 'work', due_on: '2026-12-05',
    }))!.case;
    act(a, 2 * DAY + MINUTE, decided(4, 'run'));
    expect(store.limitCounts(a.dish_id, a.sender_key, NOW)).toMatchObject({ busiest_day: 1, busiest_hour: 1 });
    store.step(a.case_id, { kind: 'message', at: NOW, authenticated: true, read: { disputes: true } });
    expect(store.limitCounts(a.dish_id, a.sender_key, NOW)).toMatchObject({ busiest_day: 0, busiest_hour: 0 });
  });

  it('a correction leaves usage intact but neither day can raise a future hourly or daily limit', async () => {
    const { store, caseOf, act } = setup();
    const a = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    const b = await caseOf('dsh_desk', 'bo@shop.example', 'th-2');
    const counts = () => store.limitCounts(a.dish_id, a.sender_key, NOW);
    act(a, 3 * DAY + MINUTE, decided(4, 'run'));
    act(a, 2 * DAY + MINUTE, decided(4, 'run'));
    const id = store.logOf(a.dish_id, 1)[0]!.action.action_id;
    for (const ago of [2 * DAY + 3 * HOUR, 2 * HOUR, MINUTE]) {
      for (let n = 0; n < 3; n++) act(b, ago, decided(4, 'run'));
    }
    act(a, 0, decided(4, 'ask'));
    expect(store.wrongCall(a.dish_id, store.logOf(a.dish_id, 1)[0]!.action.action_id)).toBeNull();
    expect(counts()).toMatchObject({ hour: 3, day: 6, busiest_day: 4, busiest_hour: 3 });
    expect(store.wrongCall(a.dish_id, id)).toEqual({ corrected_at: NOW, ended: 0 });
    expect(counts()).toMatchObject({ hour: 3, day: 6, busiest_day: 1, busiest_hour: 1 });
  });

  it('part 2 — what went because nobody stopped it, which it did on its own; never what the owner approved', async () => {
    const { store, caseOf, act } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    /** The `n`th entry logged, settled. */
    const settled = (n: number, outcome: 'went' | 'approved') => {
      const logged = store.logOf('dsh_desk', 100).find(({ action }) => action.args_hash === `h-${String(n)}`);
      expect(store.settleAction(logged!.action.action_id, outcome)).toBe(true);
    };
    act(ana, 10 * MINUTE, decided(4, 'ask'));
    settled(1, 'went');
    act(ana, 3 * HOUR, decided(3, 'ask'), 'crm.update');
    settled(2, 'went');
    // None of these: an ask the owner approved, and one still waiting for its answer.
    act(ana, 5 * MINUTE, decided(4, 'ask'));
    settled(3, 'approved');
    act(ana, 5 * MINUTE, decided(4, 'ask'));
    expect(store.limitCounts('dsh_desk', ana.sender_key, NOW))
      .toEqual({ hour: 1, day: 2, busiest_hour: 1, busiest_day: 0, person_hour: 1 });
  });

  it('part 2, step 2 — a Notify first item counts from when it is kept: one waiting or going is told apart as not done '
    + 'yet, one that went is done; one stopped, withdrawn, asking instead or ended counts no more', async () => {
    const { store, caseOf, act } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    const bo = await caseOf('dsh_desk', 'bo@mail.example', 'th-2');
    let items = 0;
    /** A call held for its time, kept as an item in `state`. */
    const item = (held: { readonly case_id: string }, state: AiAutomationNotifyState = 'waiting'): string => {
      items += 1;
      const hold_run_id = `run-${String(items)}`;
      expect(store.keepNotifyItem({
        hold_run_id, dish_id: 'dsh_desk', case_id: held.case_id, checkpoint_id: `cp-${String(items)}`, wait_ms: 10 * MINUTE,
      })).toBe(true);
      if (state !== 'waiting') expect(store.moveNotifyItem(hold_run_id, ['waiting'], state, null)).toBe(true);
      return hold_run_id;
    };
    const notifyFirst = (rank: ActionRank): GridDecision => ({
      ...decided(rank, 'ask'), cell: 'notify_first', notify_first: { timing: 'short_wait', wait_minutes: 10 },
    });
    act(ana, 5 * MINUTE, notifyFirst(4), 'case.reply', item(ana));
    act(ana, 6 * MINUTE, notifyFirst(4), 'case.reply', item(ana, 'going'));
    act(ana, 7 * MINUTE, notifyFirst(4), 'case.reply', item(ana, 'went'));
    act(bo, 8 * MINUTE, notifyFirst(4), 'case.reply', item(bo));
    act(ana, 2 * HOUR, notifyFirst(3), 'crm.update', item(ana));
    for (const state of ['asking', 'asked', 'stopping', 'stopped', 'withdrawing', 'withdrawn', 'ended'] as const) {
      act(ana, 9 * MINUTE, notifyFirst(4), 'case.reply', item(ana, state));
    }
    expect(store.limitCounts('dsh_desk', ana.sender_key, NOW)).toEqual({
      hour: 4, day: 5, busiest_hour: 1, busiest_day: 0, person_hour: 3,
      waiting: { hour: 3, day: 4, person_hour: 2 },
    });
    // Nothing waiting, nothing told apart.
    expect(store.limitCounts('dsh_other', ana.sender_key, NOW))
      .toEqual({ hour: 0, day: 0, busiest_hour: 0, busiest_day: 0, person_hour: 0 });
  });

  it('the busiest hour and day of the 30 days before the last 24 hours, each counted back from now', async () => {
    const { store, caseOf, act } = setup();
    const ana = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    // Two days ago: three within one hour, two in another, so five that day.
    for (let i = 0; i < 3; i += 1) act(ana, 2 * DAY + 10 * MINUTE + i * MINUTE, decided(4, 'run'));
    for (let i = 0; i < 2; i += 1) act(ana, 2 * DAY + 3 * HOUR + i * MINUTE, decided(4, 'run'));
    // On the 30th day back, one; on the 32nd, six, which no limit follows any more.
    act(ana, 29 * DAY + HOUR, decided(4, 'run'));
    for (let i = 0; i < 6; i += 1) act(ana, 31 * DAY + HOUR + i * MINUTE, decided(4, 'run'));
    expect(store.limitCounts('dsh_desk', ana.sender_key, NOW))
      .toEqual({ hour: 0, day: 0, busiest_hour: 3, busiest_day: 5, person_hour: 0 });
  });

  it('a person\'s replies in the last hour, in any of their cases, and their replies only', async () => {
    const { store, caseOf, act } = setup();
    const first = await caseOf('dsh_desk', 'ana@shop.example', 'th-1');
    const second = await caseOf('dsh_desk', 'Ana@Shop.Example', 'th-2');
    const bo = await caseOf('dsh_desk', 'bo@mail.example', 'th-3');
    expect(second.sender_key).toBe(first.sender_key);
    act(first, 5 * MINUTE, decided(4, 'run'));
    act(second, 20 * MINUTE, decided(4, 'run'));
    act(second, 30 * MINUTE, decided(3, 'run'), 'crm.update');
    act(bo, 5 * MINUTE, decided(4, 'run'));
    act(first, 61 * MINUTE, decided(4, 'run'));
    expect(store.limitCounts('dsh_desk', first.sender_key, NOW)).toMatchObject({ hour: 4, person_hour: 2 });
    expect(store.limitCounts('dsh_desk', bo.sender_key, NOW)).toMatchObject({ hour: 4, person_hour: 1 });
  });
});
