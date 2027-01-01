/** D-419 §5.5, §5.11 — what a goal's automations are at now, from the shapes their stores keep. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_INVOICE_ASK_KIND, AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND,
  type Checkpoint, type Dish, type GoalAutomationLink, type PromptSchedule, type RecipeDefinition, type WorkflowStall,
} from '@recued/contracts';
import { PREFLIGHT_GATHERED_HANDLER_KIND, PREFLIGHT_HANDLER_KIND } from '@recued/gateway';
import type { PendingAsk } from '@recued/notification';

import { createGoalFacts, type GoalAutomationStart, type GoalFactsDeps } from '../goal-facts.js';

const dish = (over: Partial<Dish> = {}): Dish => ({ dish_id: 'dsh_remind', recipe_id: 'remind-clients', publisher_id: 'recued-core', name: '', is_default: true,
  config_overlay: {}, enabled: true, created_at: 1, ...over });
const link = (over: Partial<GoalAutomationLink> = {}): GoalAutomationLink =>
  ({ ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' }, since: 1, ...over });
const recipes: Record<string, string> = { 'remind-clients': 'Remind clients', 'pay-the-bill': 'Pay the bill' };
const ask = (over: Partial<PendingAsk>): PendingAsk => ({ ask_id: 'ask_1', message: { title: 'Approve: Pay the bill', text: 'Why it asks' },
  options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }], handler_kind: PREFLIGHT_HANDLER_KIND,
  handler_payload: { checkpoint_id: 'cp_1', run_id: 'run_1' }, fanout_channels: [], status: 'open', created_at: 100, ...over });
/** What starts a dish, each named by its place unless the test names it. */
type Start = Omit<GoalAutomationStart, 'trigger'> & Partial<Pick<GoalAutomationStart, 'trigger'>>;
const facts = (over: Partial<GoalFactsDeps> & { list?: Dish[]; starts?: Record<string, Start[]>; open?: PendingAsk[] } = {}) => {
  const { list = [dish()], starts = {}, open = [], ...deps } = over;
  return createGoalFacts({
    dishes: { list: () => list, get: (id) => list.find((one) => one.dish_id === id) ?? null },
    recipeOf: (id) => (recipes[id] === undefined ? null : { metadata: { name: recipes[id] } } as unknown as RecipeDefinition),
    startsNow: () => (id) => (starts[id] ?? []).map((one, place) => ({ trigger: { kind: 'event_trigger', trigger_id: `trg_${String(place)}` }, ...one })),
    asks: { listOpen: async () => open, get: async (id) => open.find((one) => one.ask_id === id) ?? null }, ...deps,
  });
};
const now = async (deps: Parameters<typeof facts>[0] = {}, one = link()) => (await facts(deps).now()).of(one);

describe('D-419 — is it on, and does it work', () => {
  it('is on by its own switch, and by what starts it', async () => {
    expect(await now()).toMatchObject({ key: 'dish:dsh_remind', name: 'Remind clients', on: true, stuck: [], waiting: [] });
    expect((await now({ list: [dish({ enabled: false })] })).on).toBe(false);
    expect((await now({ starts: { dsh_remind: [{ on: false }, { on: true }] } })).on).toBe(true);
    expect((await now({ starts: { dsh_remind: [{ on: false }] } })).on).toBe(false);
    expect(await now({ list: [] })).toEqual({ key: 'dish:dsh_remind', on: false, stuck: [], waiting: [] });
  });

  it('says why its runs fail while it is on, and why it is off when Recued stopped it', async () => {
    expect(await now({ starts: { dsh_remind: [{ on: true }, { on: true, failed: 'The mailbox  refused\nthe login' }] } }))
      .toMatchObject({ on: true, failing: 'The mailbox refused the login' });
    expect(await now({ starts: { dsh_remind: [{ on: false, failed: 'The mailbox refused the login' }] } }))
      .toMatchObject({ on: false, stopped: 'Its last run failed: The mailbox refused the login' });
    // Two starts, one stopped: it is still on, and what stopped the other is said.
    expect(await now({ starts: { dsh_remind: [{ on: true }, { on: false, failed: 'No' }] } })).toMatchObject({ on: true, failing: 'No' });
    // ⛔ Switched off by the owner's own switch: an old failure is not why.
    const off = await now({ list: [dish({ enabled: false })], starts: { dsh_remind: [{ on: false, failed: 'No' }] } });
    expect([off.on, off.stopped, off.failing]).toEqual([false, undefined, undefined]);
  });

  it('reads an AI automation\'s own pause as off, with the reason when it is Recued\'s', async () => {
    const paused = (why?: object) => dish({ ai_automation: { switched_over: true, grid: {}, paused: true, ...(why ? { paused_why: why } : {}) } as never });
    const own = await now({ list: [paused()] });
    expect([own.on, own.stopped]).toEqual([false, undefined]);
    expect((await now({ list: [paused({ cause: 'payout_differs', payout_id: 'p', at: 1 })] })).stopped).toContain('Recued paused it');
  });

  it('reads a scheduled prompt: a one-off that ran is done, a refusal of the owner\'s is no failure, and one deleted has no name', async () => {
    const prompt = (over: Partial<PromptSchedule>) => ({ schedule_id: 'ps_1', title: 'Weekly numbers', enabled: true, mode: 'recurring', last_run_at: null, ...over }) as PromptSchedule;
    const read = (over: Partial<PromptSchedule>) => now({ prompts: () => ({ list: async () => [], get: async () => prompt(over) }) }, link({ ref: { kind: 'prompt', schedule_id: 'ps_1' } }));
    expect(await read({ last_run_at: 50 })).toMatchObject({ key: 'prompt:ps_1', name: 'Weekly numbers', on: true, moved_at: 50 });
    expect((await read({ enabled: false, mode: 'one_shot', last_run_at: 50 })).on).toBe(true);
    expect((await read({ enabled: false })).on).toBe(false);
    expect((await read({ last_outcome: { status: 'failed', reason: 'tool_failed' } })).failing).toBe('Something it tried reported an error.');
    expect((await read({ last_outcome: { status: 'failed', reason: 'turn_failed' } })).failing).toBe('Its run could not finish.');
    expect((await read({ last_outcome: { status: 'interrupted', reason: 'outcome_unknown' } })).failing).toBe('Its run was cut short, so check what was done.');
    // ⛔ LIVE, 2026-12-24: it gave its answer after one of its searches had failed, and its goal was woken for a failure.
    expect((await read({ last_outcome: { status: 'needs_attention', reason: 'tool_failed' } })).failing).toBeUndefined();
    expect((await read({ last_outcome: { status: 'needs_attention', reason: 'approval_declined' } })).failing).toBeUndefined();
    expect((await read({ last_outcome: { status: 'needs_approval', reason: 'action_held' } })).failing).toBeUndefined();
    const gone = await now({ prompts: () => ({ list: async () => [], get: async () => { throw new Error('not_found'); } }) }, link({ ref: { kind: 'prompt', schedule_id: 'ps_1' } }));
    expect(gone).toEqual({ key: 'prompt:ps_1', on: false, stuck: [], waiting: [] });
  });
});

describe('D-419 — what it left stuck', () => {
  const stall = (over: Partial<WorkflowStall> = {}): WorkflowStall => ({ at: 5, reason: 'nobody_answered', chain_id: 'run_9', recipe_id: 'pay-the-bill', dish_id: 'dsh_remind', ...over });
  it('takes its own workflows, and in a group only those it left stuck', async () => {
    const stalled = () => [
      { workflow_id: 'w1', container: 'dish:dsh_remind', title: 'INV-12', stall: stall() },
      { workflow_id: 'w2', container: 'dish:dsh_other', stall: stall() },
      { workflow_id: 'w3', container: 'group:g1', stall: stall({ reason: 'failed' }) },
      { workflow_id: 'w4', container: 'group:g1', stall: stall({ dish_id: 'dsh_other' }) },
    ];
    expect((await now({ stalled })).stuck).toEqual([{ id: 'w1', text: 'INV-12: Nobody answered in time for Pay the bill' }]);
    expect((await now({ stalled, list: [dish({ group_id: 'g1' })] })).stuck.map((one) => [one.id, one.failed])).toEqual([['w1', undefined], ['w3', true]]);
  });
});

describe('D-419 — what waits for the owner in it', () => {
  const cp = (over: Partial<Checkpoint> = {}) => async (): Promise<Checkpoint> => ({ checkpoint_id: 'cp_1', run_id: 'run_1', ...over }) as Checkpoint;
  const inCase = { channel: 'reactive', actor: 'system', event_kind: 'mail', source_recipe: 'r', ai_automation: { automation_id: 'dsh_mail', case_id: 'case_1', incident_rank: 'normal', grid: { preset: 'balanced' } } };
  const cases = { get: (id: string) => (id === 'case_1' ? { dish_id: 'dsh_mail', playbook: 'getting_paid' as const, name: 'INV-12, Acme' } : null),
    count: () => ({ open: 2, last_at: 70 }), kinds: () => ['getting_paid' as const] };
  const ai = dish({ dish_id: 'dsh_mail', recipe_id: 'pay-the-bill', ai_automation: { switched_over: true, grid: {} } as never });
  const mail = link({ ref: { kind: 'dish', dish_id: 'dsh_mail' } });

  it('ties a run\'s approval to the automation that started the run, not to a run by hand', async () => {
    const runOf = async (id: string) => ({ dish_id: id === 'run_1' ? 'dsh_remind' : 'dsh:eph:remind-clients:1' });
    const open = [ask({}), ask({ ask_id: 'ask_2', created_at: 50, handler_payload: { checkpoint_id: 'cp_2', run_id: 'run_2' } })];
    expect((await now({ open, runOf })).waiting).toEqual([{ id: 'run_1', ask_id: 'ask_1', text: 'Pay the bill', since: 100, automation: 'dish:dsh_remind', targets: [] }]);
  });

  it('ties an AI automation\'s held call, and its own question, to the case each is in', async () => {
    const open = [
      ask({ ask_id: 'ask_h', message: { title: 'Approve: Reply to an email', text: 't' } }),
      ask({ ask_id: 'ask_i', created_at: 90, handler_kind: AI_AUTOMATION_INVOICE_ASK_KIND, handler_payload: { case_id: 'case_1', action_id: 'a' },
        message: { title: 'Send a payment reminder for invoice INV-12?', text: 't' } }),
      // ⛔ Not waiting for a yes: a notice of a call that goes unless it is stopped, and a reminder's own ask.
      ask({ ask_id: 'ask_n', handler_kind: AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, handler_payload: { hold_run_id: 'run_1', case_id: 'case_1' } }),
      ask({ ask_id: 'ask_r', delivery_group_id: 'g', handler_payload: { case_id: 'case_1' } }),
    ];
    const deps = { open, cases, list: [ai], checkpointOf: cp({ raw_op: { execution_source: inCase } } as never) };
    expect((await now(deps, mail)).waiting).toEqual([
      { id: 'ask:ask_i', ask_id: 'ask_i', text: 'Send a payment reminder for invoice INV-12?: INV-12, Acme', since: 90, automation: 'dish:dsh_mail', playbook: 'getting_paid' },
      { id: 'run_1', ask_id: 'ask_h', text: 'Reply to an email: INV-12, Acme', since: 100, automation: 'dish:dsh_mail', playbook: 'getting_paid', targets: [] },
    ]);
    // Counted by one kind of case: only that kind's steps, and its cases rather than its runs.
    expect((await now(deps, { ...mail, counts: { kind: 'cases', playbook: 'support' } })).waiting).toEqual([]);
    expect(await now(deps, { ...mail, counts: { kind: 'cases', playbook: 'getting_paid' } })).toMatchObject({ cases: { open: 2, last_at: 70 }, moved_at: 70 });
  });

  it('ties a scheduled prompt\'s held call to the prompt, and one approval of several to its first', async () => {
    const source = { channel: 'schedule', actor: 'system', cron: '0 9 * * *', chat_session_id: 's', turn_id: 't', prompt_schedule: { schedule_id: 'ps_1' } };
    const open = [ask({ handler_kind: PREFLIGHT_GATHERED_HANDLER_KIND, handler_payload: { members: [{ checkpoint_id: 'cp_1', run_id: 'run_1' }, { checkpoint_id: 'cp_2', run_id: 'run_2' }] } })];
    const found = await facts({ open, checkpointOf: cp({ raw_op: { execution_source: source } } as never) }).stepOf(open[0]!);
    expect(found).toMatchObject({ automation: 'prompt:ps_1', id: 'run_1' });
  });

  it('leaves out one approval it cannot read, and keeps the rest', async () => {
    const open = [ask({ ask_id: 'bad', handler_payload: { checkpoint_id: 'broken', run_id: 'run_b' } }), ask({})];
    const result = await now({ open, checkpointOf: async (id) => { if (id === 'broken') throw new Error('unreadable'); return null; }, runOf: async () => ({ dish_id: 'dsh_remind' }) });
    expect(result.waiting.map((wait) => wait.ask_id)).toEqual(['ask_1']);
  });

  it('says what became of each step from what is kept of it, never from the words of its card', async () => {
    const answered = (ask_id: string, option: string, note?: string) => ask({ ask_id, status: 'handled', options: [{ id: 'keep', label: 'Keep it' }, { id: 'no', label: 'No' }],
      answer: { option, answered_at: 5, ...(note !== undefined ? { note } : {}) } });
    const open = [answered('a_no', 'deny', '  They  paid already '), answered('a_keep', 'keep'), answered('a_yes', 'yes'), answered('a_with', 'approve', 'In German next time'), ask({ ask_id: 'a_closed', status: 'handled' })];
    const decisions = {
      exitsFor: () => new Map(Object.entries({ r_done: 'done', r_late: 'nobody_answered', r_new: 'replaced', r_failed: 'failed' })
        .map(([chain_id, reason]) => [chain_id, { chain_id, at: 1, kind: 'run', reason } as never])),
      forChains: () => new Map<string, never[]>([
        ['r_no', [{ by: 'owner', verdict: 'refused' } as never]], ['r_failed', [{ by: 'check', verdict: 'asked_owner' }, { by: 'owner', verdict: 'let_through' }] as never[]],
      ]),
    };
    const gone = [['r_no', 'a_no'], ['r_done', 'x'], ['r_late', 'x'], ['r_new', 'x'], ['r_failed', 'x'], ['r_none', 'x'], ['ask:a_keep', 'a_keep'], ['ask:a_yes', 'a_yes'], ['ask:a_with', 'a_with'], ['ask:a_closed', 'a_closed']]
      .map(([id, ask_id]) => ({ id: id!, ask_id: ask_id! }));
    expect(await facts({ open, decisions }).outcomes(gone)).toEqual({
      r_no: { outcome: 'no', note: 'They paid already' }, r_done: { outcome: 'yes', ended: 'done', ended_at: 1 }, r_late: { outcome: 'expired' }, r_new: { outcome: 'replaced' },
      // Let through, and then it failed: the owner said yes, and the failure is told as a failure.
      r_failed: { outcome: 'yes', ended: 'failed', ended_at: 1 }, r_none: { outcome: 'unknown' },
      'ask:a_keep': { outcome: 'answered', answer: 'Keep it' }, 'ask:a_yes': { outcome: 'yes', at: 5 }, 'ask:a_with': { outcome: 'yes', at: 5, note: 'In German next time' }, 'ask:a_closed': { outcome: 'unknown' },
    });
  });
});

describe('D-419 §5.11 — what the owner let it do without asking', () => {
  type Row = Awaited<ReturnType<NonNullable<GoalFactsDeps['preapprovals']>>>[number];
  const row = (id: string, state: Row['state'], over: Partial<Row> = {}): Row =>
    ({ id, state, recipe_id: 'remind-clients', trigger: { kind: 'event_trigger', trigger_id: 'trg_0' }, ...over });
  const allowed = async (rows: Row[], one = link()) =>
    (await now({ starts: { dsh_remind: [{ on: true }, { on: true, trigger: { kind: 'schedule', schedule_id: 'sch_1' } }] }, preapprovals: async () => rows }, one)).allowed;

  it('takes those of what starts it, and marks one its change ended', async () => {
    const schedule = { kind: 'schedule', schedule_id: 'sch_1' } as const;
    expect(await allowed([row('p1', 'live'), row('p2', 'outdated', { trigger: schedule }), row('p3', 'live', { trigger: { kind: 'event_trigger', trigger_id: 'trg_other' } })]))
      .toEqual([{ id: 'p1' }, { id: 'p2', changed: true }]);
    // The owner ended one, and another's start is gone: neither is the change's.
    expect(await allowed([row('p1', 'revoked'), row('p2', 'detached')])).toEqual([]);
  });

  it('leaves out one the owner allowed again for the same start, and one whose recipe is gone', async () => {
    expect(await allowed([row('p2', 'live'), row('p1', 'outdated')])).toEqual([{ id: 'p2' }]);
    expect(await allowed([row('p1', 'outdated', { recipe_id: 'gone' })])).toEqual([]);
  });

  it('takes a scheduled prompt\'s own, which are ended by a change to its text', async () => {
    const trigger = { kind: 'prompt_schedule', schedule_id: 'ps_1' } as const;
    expect(await allowed([row('p1', 'outdated', { trigger, recipe_id: 'ps_1' }), row('p2', 'live')], link({ ref: { kind: 'prompt', schedule_id: 'ps_1' } })))
      .toEqual([{ id: 'p1', changed: true }]);
  });

  it('⛔ says nothing of them when they cannot be read, rather than that there are none', async () => {
    expect(Object.keys(await now({ preapprovals: async () => { throw new Error('locked'); } }))).not.toContain('allowed');
  });
});

describe('D-419 — what can be put in a goal', () => {
  it('lists the automations by the names the app shows, those on first, an AI automation with its kinds of case', async () => {
    const list = [dish({ dish_id: 'dsh_off', enabled: false, name: 'Old' }), dish(),
      dish({ dish_id: 'dsh_mail', recipe_id: 'pay-the-bill', ai_automation: { switched_over: true, grid: {}, reminds_invoices: {}, playbook: 'sales' } as never }),
      dish({ dish_id: 'dsh_today', recipe_id: 'pay-the-bill', name: 'Rent', ai_automation: { switched_over: false, grid: {} } as never })];
    const prompts = () => ({ list: async () => [{ schedule_id: 'ps_1', title: 'Weekly numbers', enabled: true }] as PromptSchedule[], get: async () => { throw new Error(); } });
    const choices = await facts({ list, prompts, cases: { get: () => null, count: () => ({ open: 0 }), kinds: () => ['outreach'] } }).choices();
    expect(choices.map((choice) => [choice.name, choice.on, choice.cases])).toEqual([
      ['Pay the bill', true, ['sales', 'outreach', 'getting_paid']], ['Remind clients', true, undefined], ['Rent · Pay the bill', true, undefined],
      ['Weekly numbers', true, undefined], ['Old · Remind clients', false, undefined],
    ]);
  });
});

describe('whether a recipe is an automation of the owner\'s, and on', () => {
  const now = (over: Parameters<typeof facts>[0] = {}, recipe_id = 'remind-clients') => facts(over).runsByItself()(recipe_id);
  const starting = { recipeOf: () => ({ metadata: { name: 'Watch' }, event_triggers: [{ on: 'data.mail.*.created' }] }) as unknown as RecipeDefinition };

  it('is on while something starts it and its own switch is on, in one of its dishes or in several', () => {
    expect(now({ starts: { dsh_remind: [{ on: true }] } })).toBe('on');
    expect(now({ starts: { dsh_remind: [{ on: false }, { on: true }] } })).toBe('on');
    expect(now({ list: [dish({ enabled: false }), dish({ dish_id: 'dsh_two' })], starts: { dsh_remind: [{ on: true }], dsh_two: [{ on: true }] } })).toBe('on');
  });

  it('is off by either switch, by an AI automation\'s own pause, and before it was ever switched on', () => {
    expect(now({ starts: { dsh_remind: [{ on: false }] } })).toBe('off');
    expect(now({ list: [dish({ enabled: false })], starts: { dsh_remind: [{ on: true }] } })).toBe('off');
    expect(now({ list: [dish({ ai_automation: { switched_over: true, grid: {}, paused: true } as never })], starts: { dsh_remind: [{ on: true }] } })).toBe('off');
    expect(now({ list: [], ...starting })).toBe('off');
  });

  it('⛔ is none where nothing starts it: a recipe the owner only runs by hand, or one that is not there', () => {
    expect(now()).toBeUndefined();
    expect(now({ list: [] })).toBeUndefined();
    expect(now({ starts: { dsh_remind: [{ on: true }] } }, 'pay-the-bill')).toBeUndefined();
    expect(now({}, 'gone')).toBeUndefined();
  });
});
