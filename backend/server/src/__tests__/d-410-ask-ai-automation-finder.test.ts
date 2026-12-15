/** D-410 slice 4a, part 2 — which ask is an AI automation's held call, and what its card is told of the case
 *  (`createAskAiAutomationFinder`, wired in `compose-listeners.ts`). The composed server's test drives a reply's ask and
 *  a task's end to end; this pins each way an ask is not one, and each field, with the hold store and the cases as
 *  plain functions. */

import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_LEAD_ASK_KIND, AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, AI_AUTOMATION_ORDER_ASK_KIND, AI_AUTOMATION_REPLY_TOOL,
  decideInsideAiAutomation,
  type ChatPlanProposal, type Checkpoint, type GridDecision,
} from '@recued/contracts';
import { PREFLIGHT_GATHERED_HANDLER_KIND, PREFLIGHT_HANDLER_KIND } from '@recued/gateway';

import {
  createAskAiAutomationFinder, createAskChatPlanFinder, createAskKindReader, type AskAiAutomationDeps,
} from '../history-handler.js';
import { AI_AUTOMATION_LEAD_ASK_KIND as LEAD_MODULE_KIND } from '../ai-automation/lead.js';

type Ask = Parameters<ReturnType<typeof createAskAiAutomationFinder>>[0];
type Held = { chat_session_id: string | null; life: { handed_over: boolean } } | null;

const WHY = [
  { label: 'Case', value: 'Routine' },
  { label: 'Action', value: 'Reply, rank 4 of 5' },
];
const source = (over: Record<string, unknown> = {}) => ({
  channel: 'reactive', actor: 'system',
  ai_automation: { automation_id: 'dish_1', case_id: 'case_1', incident_rank: 'routine', grid: { preset: 'balanced' }, ...over },
});
const checkpoint = (over: { rows?: unknown; session?: string; source?: unknown } = {}): Checkpoint => ({
  checkpoint_id: 'cp_1',
  run_id: 'run_1',
  raw_op: {
    execution_source: over.source ?? source(),
    tier1_tool: 'case.reply',
    ...(over.session !== undefined ? { tier1_session_id: over.session } : {}),
  },
  preflight_context: { ai_automation_rows: 'rows' in over ? over.rows : WHY },
}) as unknown as Checkpoint;
const ask = (payload: Record<string, unknown> = { checkpoint_id: 'cp_1' }, kind: string = PREFLIGHT_HANDLER_KIND): Ask =>
  ({ ask_id: 'ask_1', handler_kind: kind, handler_payload: payload }) as unknown as Ask;
const finder = (opts: { checkpoint?: Checkpoint | null; held?: Held } = {}) => {
  const reads: string[] = [];
  const cases: string[] = [];
  const find = createAskAiAutomationFinder({
    getCheckpoint: async (id) => { reads.push(id); return opts.checkpoint === undefined ? checkpoint() : opts.checkpoint; },
    caseOf: (case_id) => {
      cases.push(case_id);
      return opts.held !== undefined ? opts.held : { chat_session_id: 'chat_1', life: { handed_over: false } };
    },
  });
  return { find, reads, cases };
};

describe('D-410 slice 4a, part 2 — the case an ask\'s held call was made in', () => {
  it('names the case, its Chat and why it asks, read from the hold', async () => {
    const { find, reads, cases } = finder();
    expect(await find(ask())).toEqual({ case_id: 'case_1', chat_session_id: 'chat_1', why: WHY });
    expect([reads, cases]).toEqual([['cp_1'], ['case_1']]);
  });

  it('says when the owner holds the case already, so its card offers to withdraw what waits there', async () => {
    const { find } = finder({ held: { chat_session_id: 'chat_1', life: { handed_over: true } } });
    expect(await find(ask())).toEqual({ case_id: 'case_1', chat_session_id: 'chat_1', handed_over: true, why: WHY });
  });

  it('a case with no Chat of its own leads to the turn\'s, and to none when neither has one', async () => {
    const turns = finder({ checkpoint: checkpoint({ session: 'chat_turn' }), held: { chat_session_id: null, life: { handed_over: false } } });
    expect(await turns.find(ask())).toEqual({ case_id: 'case_1', chat_session_id: 'chat_turn', why: WHY });
    // The case's own Chat wins over the turn's.
    const own = finder({ checkpoint: checkpoint({ session: 'chat_turn' }) });
    expect((await own.find(ask()))?.chat_session_id).toBe('chat_1');
    for (const session of [undefined, '']) {
      const none = finder({ checkpoint: checkpoint(session === undefined ? {} : { session }), held: { chat_session_id: null, life: { handed_over: false } } });
      const found = await none.find(ask());
      expect(found).toEqual({ case_id: 'case_1', why: WHY });
      expect(found).not.toHaveProperty('chat_session_id');
    }
  });

  it('an approval of several, or another kind of ask, is no one call\'s: nothing is read for it', async () => {
    for (const [payload, kind] of [
      [{ checkpoint_id: 'cp_1', batch_id: 'batch_1', payload_version: 1 }, PREFLIGHT_HANDLER_KIND],
      [{ members: [{ checkpoint_id: 'cp_1' }] }, PREFLIGHT_GATHERED_HANDLER_KIND],
      [{ checkpoint_id: 'cp_1' }, 'chat.question'],
      // A hold named by its run alone has no checkpoint to read.
      [{ run_id: 'run_1' }, PREFLIGHT_HANDLER_KIND],
    ] as const) {
      const { find, reads } = finder();
      expect(await find(ask(payload, kind)), JSON.stringify(payload)).toBeNull();
      expect(reads).toEqual([]);
    }
  });

  it('a hold that recorded no reasons, a run outside a case, a hold gone, or a case gone is no case\'s', async () => {
    // A recipe's step that a case's turn runs records no reasons (§12: not said yet), so its card stays a recipe's.
    for (const rows of [[], undefined, 'rows', [{ label: '', value: 'x' }]]) {
      expect(await finder({ checkpoint: checkpoint({ rows }) }).find(ask()), JSON.stringify(rows)).toBeNull();
    }
    expect(await finder({ checkpoint: checkpoint({ source: source({ case_id: undefined }) }) }).find(ask())).toBeNull();
    expect(await finder({ checkpoint: checkpoint({ source: { ...source(), channel: 'manual' } }) }).find(ask())).toBeNull();
    expect(await finder({ checkpoint: null }).find(ask())).toBeNull();
    const gone = finder({ held: null });
    expect(await gone.find(ask())).toBeNull();
    expect(gone.cases).toEqual(['case_1']);
  });
});

describe('D-410 slice 4a, part 2\'s last step — an ask\'s kind, read from the automation\'s log', () => {
  const grid = (over: Partial<Parameters<typeof decideInsideAiAutomation>[0]> = {}): GridDecision => decideInsideAiAutomation({
    automationId: 'dish_1', grid: { preset: 'balanced' }, incident: 'routine', action: 4, actionBecause: 'Reply',
    term: 'reply', send: { isReply: true, reachLimited: true }, ...over,
  });
  type Logged = ReturnType<NonNullable<AskAiAutomationDeps['actionByHold']>>;
  const withLog = (opts: { logged?: Logged; held?: Held; names?: Record<string, string> } = {}) => {
    const holds: string[] = [];
    const named: string[] = [];
    const deps: AskAiAutomationDeps = {
      getCheckpoint: async () => checkpoint(),
      caseOf: () => opts.held !== undefined ? opts.held : { chat_session_id: 'chat_1', life: { handed_over: false } },
      actionByHold: (hold_run_id) => {
        holds.push(hold_run_id);
        return opts.logged !== undefined ? opts.logged : { case_id: 'case_1', tool_name: AI_AUTOMATION_REPLY_TOOL, grid: grid() };
      },
      automationName: (dish_id) => { named.push(dish_id); return (opts.names ?? { dish_1: 'Front desk' })[dish_id]; },
    };
    return { find: createAskAiAutomationFinder(deps), read: createAskKindReader(deps), holds, named };
  };
  const KIND = { key: '["dish_1","reply","routine"]', words: 'Reply, in Routine cases, by Front desk' };

  it('the card carries the kind the log decided for the held write: its automation, term and rank, by name', async () => {
    const { find, read, holds, named } = withLog();
    expect(await find(ask())).toEqual({ case_id: 'case_1', chat_session_id: 'chat_1', why: WHY, kind: KIND });
    // The log is read by the hold's run, as the checkpoint names it; the approval reads the same kind and that run.
    expect(await read(ask())).toEqual({ kind: KIND, hold_run_id: 'run_1' });
    expect(holds).toEqual(['run_1', 'run_1']);
    expect(named).toEqual(['dish_1', 'dish_1']);
  });

  it('an op the log keeps with no term is the kind of its tool, said in its own words; a dish not found is unnamed', async () => {
    const untermed = grid({ action: 3, actionBecause: 'Change a record', term: undefined, send: undefined, incident: 'normal' });
    const { find } = withLog({ logged: { case_id: 'case_1', tool_name: 'episode.record', grid: untermed }, names: {} });
    expect((await find(ask()))?.kind).toEqual({ key: '["dish_1","tool:episode.record","normal"]', words: 'Record your day, in Normal cases' });
  });

  it('no kind in a case the owner holds, nor for a hold the log does not keep, nor one it keeps for another case', async () => {
    const handed = withLog({ held: { chat_session_id: 'chat_1', life: { handed_over: true } } });
    expect(await handed.find(ask())).toEqual({ case_id: 'case_1', chat_session_id: 'chat_1', handed_over: true, why: WHY });
    // Its log is not even read: in a case the owner holds, the AI only drafts.
    expect(handed.holds).toEqual([]);
    expect(await handed.read(ask())).toBeNull();
    for (const logged of [
      null,
      { case_id: 'case_2', tool_name: AI_AUTOMATION_REPLY_TOOL, grid: grid() },
      { case_id: 'case_1', tool_name: AI_AUTOMATION_REPLY_TOOL },
      // Pay or delete is approved on its own (ruling 14).
      { case_id: 'case_1', tool_name: 'work.delete', grid: grid({ action: 5, actionBecause: 'Delete', term: 'delete', send: undefined }) },
    ] as Logged[]) {
      const { find, read } = withLog({ logged });
      const found = await find(ask());
      expect(found, JSON.stringify(logged)).toEqual({ case_id: 'case_1', chat_session_id: 'chat_1', why: WHY });
      expect(await read(ask()), JSON.stringify(logged)).toBeNull();
    }
  });

  it('what is no case\'s ask has no kind to read: an approval of several, a hold gone, a case gone', async () => {
    const { read, holds } = withLog();
    expect(await read(ask({ checkpoint_id: 'cp_1', batch_id: 'b', payload_version: 1 }))).toBeNull();
    expect(await read(ask({ checkpoint_id: 'cp_1' }, 'chat.question'))).toBeNull();
    expect(await withLog({ held: null }).read(ask())).toBeNull();
    const gone = createAskKindReader({ getCheckpoint: async () => null, caseOf: () => ({ chat_session_id: null, life: { handed_over: false } }),
      actionByHold: () => { throw new Error('not read'); } });
    expect(await gone(ask())).toBeNull();
    expect(holds).toEqual([]);
  });
});

describe('D-410 slice 4b — its case by its Chat\'s name, and the record its call acts on (§17.1)', () => {
  const withNames = (opts: {
    title?: (chat_session_id: string) => string | undefined; args?: unknown; tool?: string; held?: Held; session?: string;
  } = {}) => {
    const titled: string[] = [];
    const held = checkpoint(opts.session !== undefined ? { session: opts.session } : {});
    const raw_op = {
      ...held.raw_op!, ...(opts.tool !== undefined ? { tier1_tool: opts.tool } : {}), ...('args' in opts ? { op_args: opts.args } : {}),
    };
    const deps: AskAiAutomationDeps = {
      getCheckpoint: async () => ({ ...held, raw_op }) as Checkpoint,
      caseOf: () => opts.held !== undefined ? opts.held : { chat_session_id: 'chat_1', life: { handed_over: false } },
      ...(opts.title !== undefined ? { chatTitleOf: (id: string) => { titled.push(id); return opts.title!(id); } } : {}),
    };
    return { find: createAskAiAutomationFinder(deps), titled };
  };
  const ANSWERS = { slug: 'work', record_id: 'mail:abc' };

  it('names the case as its Chat is titled now, on one line', async () => {
    const { find, titled } = withNames({ title: () => '  Ana asks\n about  Saturday ' });
    expect(await find(ask())).toEqual({ case_id: 'case_1', chat_session_id: 'chat_1', why: WHY, case_title: 'Ana asks about Saturday' });
    expect(titled).toEqual(['chat_1']);
    // The turn's Chat, when the case has none of its own.
    const turn = withNames({ title: (id) => `Title of ${id}`, held: { chat_session_id: null, life: { handed_over: false } }, session: 'chat_turn' });
    expect((await turn.find(ask()))?.case_title).toBe('Title of chat_turn');
    // A case the owner holds keeps its name: what waits there is still named by it.
    const handed = withNames({ title: () => 'Quick question', held: { chat_session_id: 'chat_1', life: { handed_over: true } } });
    expect((await handed.find(ask()))?.case_title).toBe('Quick question');
  });

  it('a name that cannot be read is not said, and never costs the ask', async () => {
    for (const title of [() => undefined, () => '', () => ' \n ', () => { throw new Error('store closed'); }]) {
      expect(await withNames({ title }).find(ask())).toEqual({ case_id: 'case_1', chat_session_id: 'chat_1', why: WHY });
    }
    // No Chat to name: none is read.
    for (const session of [undefined, '']) {
      const none = withNames({ title: () => 'never', held: { chat_session_id: null, life: { handed_over: false } },
        ...(session !== undefined ? { session } : {}) });
      expect(await none.find(ask()), JSON.stringify(session)).toEqual({ case_id: 'case_1', why: WHY });
      expect(none.titled).toEqual([]);
    }
    // Composed without a title reader, the ask is what it was.
    expect(await withNames().find(ask())).toEqual({ case_id: 'case_1', chat_session_id: 'chat_1', why: WHY });
  });

  it('a reply names the email it answers, as its host wrote the call; a task names none', async () => {
    expect((await withNames({ args: { answers: ANSWERS, body: 'Hello' } }).find(ask()))?.record)
      .toEqual({ kind: 'email', slug: 'work', record_id: 'mail:abc' });
    // A task makes its record only once approved, whatever its arguments carry.
    expect(await withNames({ args: { kind: 'task', title: 'Call Ana', answers: ANSWERS }, tool: 'work.create' }).find(ask()))
      .not.toHaveProperty('record');
    for (const args of [
      undefined, null, 'answers', {}, { answers: null }, { answers: 'work/mail:abc' }, { answers: { slug: 'work' } },
      { answers: { slug: '', record_id: 'mail:abc' } }, { answers: { slug: 'work', record_id: 7 } },
    ]) {
      expect(await withNames({ args }).find(ask()), JSON.stringify(args)).toEqual({ case_id: 'case_1', chat_session_id: 'chat_1', why: WHY });
    }
  });
});

describe('D-410 part 5b, step 4 — a lead\'s ask: the case it asks about, for its card (§7.3)', () => {
  const lead = (payload: Record<string, unknown> = { case_id: 'case_1', title: 'Oak desks' }): Ask =>
    ask(payload, AI_AUTOMATION_LEAD_ASK_KIND);
  const withCase = (opts: { held?: Held; title?: (chat_session_id: string) => string | undefined } = {}) => {
    const reads: string[] = [];
    const cases: string[] = [];
    const titled: string[] = [];
    const deps: AskAiAutomationDeps = {
      getCheckpoint: async (id) => { reads.push(id); return checkpoint(); },
      caseOf: (case_id) => {
        cases.push(case_id);
        return opts.held !== undefined ? opts.held : { chat_session_id: 'chat_1', life: { handed_over: false } };
      },
      actionByHold: () => { throw new Error('not read'); },
      ...(opts.title !== undefined ? { chatTitleOf: (id: string) => { titled.push(id); return opts.title!(id); } } : {}),
    };
    return { find: createAskAiAutomationFinder(deps), read: createAskKindReader(deps), reads, cases, titled };
  };

  it('the list reads the kind the lead module raises its ask under', () => {
    expect(LEAD_MODULE_KIND).toBe(AI_AUTOMATION_LEAD_ASK_KIND);
  });

  it('names the case its payload names, by its Chat as titled now: a lead\'s, with no reasons, no kind and no record', async () => {
    const { find, reads, cases, titled } = withCase({ title: () => ' Oak desks\n for the office ' });
    expect(await find(lead())).toEqual({
      case_id: 'case_1', chat_session_id: 'chat_1', lead: true, why: [], case_title: 'Oak desks for the office',
    });
    // Read from the case alone: there is no hold behind it, and no log entry.
    expect([reads, cases, titled]).toEqual([[], ['case_1'], ['chat_1']]);
  });

  it('says when the owner holds the case, so its card says so in Take over\'s place', async () => {
    expect(await withCase({ held: { chat_session_id: 'chat_1', life: { handed_over: true } } }).find(lead()))
      .toEqual({ case_id: 'case_1', chat_session_id: 'chat_1', handed_over: true, lead: true, why: [] });
  });

  it('a case with no Chat is named by none; a case gone, or a payload naming none, is no case\'s', async () => {
    const none = withCase({ held: { chat_session_id: null, life: { handed_over: false } }, title: () => 'never' });
    const found = await none.find(lead());
    expect(found).toEqual({ case_id: 'case_1', lead: true, why: [] });
    expect(found).not.toHaveProperty('chat_session_id');
    expect(none.titled).toEqual([]);
    // A deleted automation's case: its answer does nothing, and there is nothing to take over.
    const gone = withCase({ held: null });
    expect(await gone.find(lead())).toBeNull();
    expect(gone.cases).toEqual(['case_1']);
    for (const payload of [{}, { case_id: '' }, { case_id: 7 }, { case_id: null }, { title: 'Oak desks' }]) {
      const read = withCase();
      expect(await read.find(lead(payload)), JSON.stringify(payload)).toBeNull();
      expect(read.cases).toEqual([]);
    }
  });

  it('has no kind, so approving every ask of one kind never reaches it; nor does a held call\'s read', async () => {
    const { read, reads, cases } = withCase();
    expect(await read(lead())).toBeNull();
    expect([reads, cases]).toEqual([[], []]);
    // Its payload naming a checkpoint changes nothing: it is read as a lead's.
    const { find } = withCase();
    expect(await find(lead({ case_id: 'case_1', checkpoint_id: 'cp_1' }))).toEqual({
      case_id: 'case_1', chat_session_id: 'chat_1', lead: true, why: [],
    });
  });
});

describe('D-410 slice 10 — the notice of a call held for its time: its case, its card, and when it goes (§4.1, §15.5)', () => {
  /** A notice as `ai-automation/notify-first.ts` raises it: its payload names its hold's run. */
  const notice = (payload: Record<string, unknown> = { hold_run_id: 'run_1' }, ask_id = 'ask_1'): Ask =>
    ({ ask_id, handler_kind: AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, handler_payload: payload }) as unknown as Ask;
  type Item = NonNullable<ReturnType<NonNullable<AskAiAutomationDeps['notifyItem']>>>;
  const ITEM: Item = { case_id: 'case_1', checkpoint_id: 'cp_1', ask_id: 'ask_1', due_at: 1_765_000_000_000 };
  const ANSWERS = { slug: 'work', record_id: 'mail:abc' };
  const withItem = (opts: {
    item?: Item | null; held?: Held; title?: (chat_session_id: string) => string | undefined; args?: unknown; reader?: false;
  } = {}) => {
    const items: string[] = [];
    const reads: string[] = [];
    const cases: string[] = [];
    const held = checkpoint({ session: 'chat_turn' });
    const deps: AskAiAutomationDeps = {
      getCheckpoint: async (id) => {
        reads.push(id);
        return { ...held, raw_op: { ...held.raw_op!, op_args: 'args' in opts ? opts.args : { answers: ANSWERS, body: 'Hello' } } } as Checkpoint;
      },
      caseOf: (case_id) => {
        cases.push(case_id);
        return opts.held !== undefined ? opts.held : { chat_session_id: 'chat_1', life: { handed_over: false } };
      },
      // Its log's entry is a kind's, as a held call's is: a notice never reads it.
      actionByHold: () => ({ case_id: 'case_1', tool_name: 'case.reply', grid: decided() }),
      ...(opts.title !== undefined ? { chatTitleOf: opts.title } : {}),
      ...(opts.reader === false ? {} : {
        notifyItem: (hold_run_id: string) => { items.push(hold_run_id); return opts.item !== undefined ? opts.item : ITEM; },
      }),
    };
    return { find: createAskAiAutomationFinder(deps), read: createAskKindReader(deps), items, reads, cases };
  };
  const decided = (): GridDecision => decideInsideAiAutomation({
    automationId: 'dish_1', grid: { preset: 'balanced' }, incident: 'routine', action: 4, actionBecause: 'a reply', rehearsal: false,
  });

  it('names the case its item keeps, by its Chat as titled now, the email its reply answers, and when it goes: it asks '
    + 'nothing, so no reasons and no kind', async () => {
    const { find, items, reads, cases } = withItem({ title: () => ' Ana asks\n about Saturday ' });
    const found = await find(notice());
    expect(found).toEqual({
      case_id: 'case_1', chat_session_id: 'chat_1', why: [], case_title: 'Ana asks about Saturday',
      record: { kind: 'email', slug: 'work', record_id: 'mail:abc' }, notify_first: { goes_at: ITEM.due_at },
    });
    expect(found).not.toHaveProperty('kind');
    expect([items, reads, cases]).toEqual([['run_1'], ['cp_1'], ['case_1']]);
  });

  it('its time is its item\'s only for the notice its item sent, once kept: before, or for another notice, it says none',
    async () => {
      for (const item of [{ ...ITEM, ask_id: null }, { ...ITEM, ask_id: 'ask_other' }, { ...ITEM, due_at: null }]) {
        expect((await withItem({ item }).find(notice()))?.notify_first, JSON.stringify(item)).toEqual({});
      }
    });

  it('a case the owner holds says so; a case with no Chat leads to its turn\'s; a task names no record', async () => {
    expect(await withItem({ held: { chat_session_id: 'chat_1', life: { handed_over: true } } }).find(notice())).toMatchObject({
      case_id: 'case_1', handed_over: true, notify_first: { goes_at: ITEM.due_at },
    });
    expect((await withItem({ held: { chat_session_id: null, life: { handed_over: false } } }).find(notice()))?.chat_session_id)
      .toBe('chat_turn');
    expect(await withItem({ args: { kind: 'task', title: 'Call Ana' } }).find(notice())).not.toHaveProperty('record');
  });

  it('an item no longer kept, a case gone, a payload naming no hold, or no item reader: shown as any ask, with its Stop',
    async () => {
      const gone = withItem({ item: null });
      expect(await gone.find(notice())).toBeNull();
      expect(gone.cases).toEqual([]);
      expect(await withItem({ held: null }).find(notice())).toBeNull();
      for (const payload of [{}, { hold_run_id: '' }, { hold_run_id: 7 }, { hold_run_id: null }, { checkpoint_id: 'cp_1' }]) {
        const read = withItem();
        expect(await read.find(notice(payload)), JSON.stringify(payload)).toBeNull();
        expect([read.items, read.reads, read.cases]).toEqual([[], [], []]);
      }
      // A composition before this reads none: the notice is any ask.
      const older = withItem({ reader: false });
      expect(await older.find(notice())).toBeNull();
      expect(older.reads).toEqual([]);
    });

  it('has no kind, so approving every ask of one kind never reaches it, though its call\'s log entry has one', async () => {
    const { read, items, reads } = withItem();
    expect(await read(notice())).toBeNull();
    expect(await read(notice({ hold_run_id: 'run_1', checkpoint_id: 'cp_1' }))).toBeNull();
    expect([items, reads]).toEqual([[], []]);
  });

  it('leads to its call\'s card in Chat while the call waits there, which can change it before it goes', async () => {
    const asked: string[] = [];
    const plan = (over: Partial<ChatPlanProposal> = {}): ChatPlanProposal => ({
      plan_id: 'plan_1', session_id: 'chat_1', status: 'proposed', tool: 'case.reply', args: { body: 'Hello' },
      editable_args: ['body'], hold: { run_id: 'run_1' }, ...over,
    }) as ChatPlanProposal;
    const finderOf = (found: ChatPlanProposal | undefined) => createAskChatPlanFinder({
      findByHoldRun: async (run_id: string) => { asked.push(run_id); return found; },
    } as never);
    expect(await finderOf(plan())(notice())).toEqual({ session_id: 'chat_1', plan_id: 'plan_1', changeable: true });
    expect(asked).toEqual(['run_1']);
    // A card that cannot change it still leads to it.
    expect(await finderOf(plan({ editable_args: [] }))(notice())).toEqual({ session_id: 'chat_1', plan_id: 'plan_1' });
    // Gone, gone ahead or stopped: its card no longer waits.
    for (const status of ['approved', 'cancelled'] as const) {
      expect(await finderOf(plan({ status }))(notice()), status).toBeNull();
    }
    expect(await finderOf(undefined)(notice())).toBeNull();
    asked.length = 0;
    for (const payload of [{}, { hold_run_id: '' }, { hold_run_id: 7 }]) {
      expect(await finderOf(plan())(notice(payload)), JSON.stringify(payload)).toBeNull();
    }
    expect(asked).toEqual([]);
  });
});

describe('D-410 part 5d, step 4a — an order\'s ask: its case, and the document a send would send (§7.6)', () => {
  const HASH = 'b'.repeat(64);
  const FILE = `file:${'c'.repeat(32)}`;
  const orderAsk = (payload: Record<string, unknown>): Ask => ask(payload, AI_AUTOMATION_ORDER_ASK_KIND);
  const make = { case_id: 'case_1', action: 'paid_document.generate', action_id: 'act_1' };
  const send = { case_id: 'case_1', action: 'paid_document.deliver', action_id: 'act_2', artifact_hash: HASH, artifact_ref: FILE };

  it('names its case, an order\'s, with no reasons, no kind and no Chat; a send\'s names the file it would send', async () => {
    const made = finder();
    expect(await made.find(orderAsk(make))).toEqual({ case_id: 'case_1', order: true, why: [] });
    // Read from the case alone: there is no hold behind it.
    expect([made.reads, made.cases]).toEqual([[], ['case_1']]);
    expect(await finder().find(orderAsk(send))).toEqual({
      case_id: 'case_1', order: true, why: [], record: { kind: 'file', record_id: FILE },
    });
  });

  it('says when the owner holds the case; a case gone, or a payload that is not an order ask\'s, is no case\'s', async () => {
    expect(await finder({ held: { chat_session_id: null, life: { handed_over: true } } }).find(orderAsk(make)))
      .toEqual({ case_id: 'case_1', handed_over: true, order: true, why: [] });
    expect(await finder({ held: null }).find(orderAsk(make))).toBeNull();
    for (const payload of [{}, { case_id: 'case_1' }, { ...make, action: 'paid_document.refund' }, { ...send, artifact_hash: undefined },
      { ...send, artifact_ref: 'file:short' }]) {
      const read = finder();
      expect(await read.find(orderAsk(payload)), JSON.stringify(payload)).toBeNull();
      expect(read.cases).toEqual([]);
    }
  });
});
