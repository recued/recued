/** D-410 part 4c's first step (ruling 17, §6.1) — an AI automation's What it does lists the owner's recipes its records
 *  can start, before anything has run: by the kinds of record it may make, the rules that are on whose trigger takes
 *  one, and what those rules' recipes make in turn (`walkRecordStarts`), each with whether it acts without asking (its
 *  rule's Always allow, as the Contracts page lists it) and how many of the records it made have started it
 *  (`recordStartsOf`). Those counts come from slice 2's ledger (9d): each run's start keeps the rule that fired
 *  (`keepStart`), and the ledger reads the rules that records an automation made started (`startsByMaker`). A start
 *  table kept before the rule was (9b's) gains it, with the work store's triggers on it. The rule is kept on both paths
 *  that start a run (`d-410-slice-4b-run-start-kept.test.ts`); the page's words are the contracts' own
 *  (`d-410-slice-4b-what-it-does.test.ts`); the composed server's reading, `d-410-slice-3-automation-composed.test.ts`. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_AUTOMATION_RECORD_START_STEPS, type LedgerRecordRef, type TriggerPreapprovalView, type WorkEntityKind,
} from '@recued/contracts';

import {
  recordStartsOf, ruleTakesKind, walkRecordStarts, workRecordsMadeBy, type RecordStartRule,
} from '../ai-automation/record-starts.js';
import {
  createRunRecordLedgerStore, RUN_RECORD_START_TABLE,
} from '../storage/run-record-ledger-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';

const task = (id: string): LedgerRecordRef => ({ kind: 'work', entity: 'task', id });
const made = (id: string) => [{ action: 'made' as const, record: task(id), operation_id: 'recued/work.task.create' }];
const caseOf = (run_id: string, dish_id: string, at: number) => ({ run_id, run_kind: 'ai_automation' as const, at, dish_id });

describe('D-410 slice 4b (9d) — the rules the records an AI automation made started, in slice 2\'s ledger', () => {
  const dbs: Database.Database[] = [];
  afterEach(() => { for (const db of dbs.splice(0)) db.close(); });
  const open = () => {
    const db = new Database(':memory:');
    dbs.push(db);
    ensureWorkEntitySchema(db);
    const ledger = createRunRecordLedgerStore(db);
    const work = createWorkEntityStore(db);
    work.registerSource({ id: 'recued.task', top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued',
      write_capable: true, registered_at: 1 });
    const tasks = (...ids: string[]) => {
      for (const id of ids) work.writeTask({ id, source_id: 'recued.task', title: id, done: false });
    };
    return { db, ledger, work, tasks };
  };
  const startsOf = (ledger: ReturnType<typeof open>['ledger'], dish_id: string): string[] => ledger.startsByMaker(dish_id)
    .map((start) => `${start.trigger_id} ${start.record.kind === 'work' ? start.record.id : '?'}`).sort();

  it('the rules the records an automation made started, once each, while each record is kept', () => {
    const { ledger, work, tasks } = open();
    tasks('t-1', 't-2', 't-3', 't-4', 't-5');
    // This automation made t-1 and t-2; another made t-3; a rule made t-4; this automation only changed t-5.
    ledger.stamp(made('t-1'), caseOf('case-1', 'dsh_desk', 1));
    ledger.stamp(made('t-2'), caseOf('case-2', 'dsh_desk', 2));
    ledger.stamp(made('t-3'), caseOf('case-3', 'dsh_other', 3));
    ledger.stamp(made('t-4'), { run_id: 'run-r', run_kind: 'rule', at: 4, dish_id: 'dsh_desk' });
    ledger.stamp([{ action: 'changed', record: task('t-5'), operation_id: 'recued/work.task.update' }],
      caseOf('case-5', 'dsh_desk', 5));
    // The runs their events started, each with the rule that fired.
    ledger.keepStart('run-1', task('t-1'), 10, 'rule-a');
    ledger.keepStart('run-2', task('t-1'), 11, 'rule-a');
    ledger.keepStart('run-3', task('t-1'), 12, 'rule-b');
    ledger.keepStart('run-4', task('t-2'), 13, 'rule-a');
    ledger.keepStart('run-5', task('t-3'), 14, 'rule-a');
    ledger.keepStart('run-6', task('t-4'), 15, 'rule-a');
    ledger.keepStart('run-7', task('t-5'), 16, 'rule-a');
    // A start that names no rule (kept before it was): counted for none.
    ledger.keepStart('run-8', task('t-2'), 17);
    ledger.keepStart('run-9', task('t-2'), 18, '');
    expect(startsOf(ledger, 'dsh_desk')).toEqual(['rule-a t-1', 'rule-a t-2', 'rule-b t-1']);
    expect(startsOf(ledger, 'dsh_other')).toEqual(['rule-a t-3']);
    expect([startsOf(ledger, 'dsh_none'), startsOf(ledger, '')]).toEqual([[], []]);
    expect(ledger.startOf('run-1')).toEqual({ record: task('t-1'), at: 10, made: expect.objectContaining({ run_id: 'case-1' }),
      trigger_id: 'rule-a' });
    expect([ledger.startOf('run-8'), ledger.startOf('run-9')].map((start) => start !== undefined && 'trigger_id' in start))
      .toEqual([false, false]);
    // In the trash it is kept, and still counts; deleted outright, it is forgotten with its starts.
    expect(work.deleteTask('t-2', { tombstone: true })).toBe(true);
    expect(startsOf(ledger, 'dsh_desk')).toEqual(['rule-a t-1', 'rule-a t-2', 'rule-b t-1']);
    expect(work.deleteTask('t-1')).toBe(true);
    expect(startsOf(ledger, 'dsh_desk')).toEqual(['rule-a t-2']);
  });

  for (const first of ['work', 'ledger'] as const) {
    it(`a start table kept before the rule was (9b's) gains it, the work store's triggers on it (${first} store first)`, () => {
      const { db, tasks } = open();
      tasks('t-1');
      // As 9b left it: its starts name no rule.
      db.exec(`ALTER TABLE ${RUN_RECORD_START_TABLE} DROP COLUMN trigger_id`);
      const columns = () => (db.prepare(`PRAGMA table_info(${RUN_RECORD_START_TABLE})`).all() as Array<{ name: string }>)
        .map((column) => column.name);
      expect(columns()).toEqual(['run_id', 'record_key', 'record_json', 'at']);
      db.prepare(`INSERT INTO ${RUN_RECORD_START_TABLE} (run_id, record_key, record_json, at) VALUES (?, ?, ?, ?)`)
        .run('run-old', 'work:task:t-1', JSON.stringify(task('t-1')), 1);
      // Opened again, as the next server opens it.
      let work!: ReturnType<typeof createWorkEntityStore>;
      let ledger!: ReturnType<typeof createRunRecordLedgerStore>;
      const opens = { work: () => { work = createWorkEntityStore(db); }, ledger: () => { ledger = createRunRecordLedgerStore(db); } };
      for (const store of first === 'work' ? ['work', 'ledger'] as const : ['ledger', 'work'] as const) {
        expect(opens[store]).not.toThrow();
      }
      expect(columns()).toEqual(['run_id', 'record_key', 'record_json', 'at', 'trigger_id']);
      expect(ledger.startOf('run-old')).toEqual({ record: task('t-1'), at: 1 });
      ledger.keepStart('run-new', task('t-1'), 2, 'rule-a');
      expect(ledger.startOf('run-new')).toEqual({ record: task('t-1'), at: 2, trigger_id: 'rule-a' });
      // The work store's guard and its forget still hold on it: no start for a task that is gone, and a task deleted
      // forgets its starts.
      ledger.keepStart('run-gone', task('t-9'), 3, 'rule-a');
      expect(ledger.startOf('run-gone')).toBeUndefined();
      expect(work.deleteTask('t-1')).toBe(true);
      expect([ledger.startOf('run-old'), ledger.startOf('run-new')]).toEqual([undefined, undefined]);
    });
  }
});

const rule = (trigger_id: string, pattern: string, recipe_id = `recipe-${trigger_id}`, dish_id = `dsh_${trigger_id}`): RecordStartRule =>
  ({ trigger_id, recipe_id, dish_id, pattern });
const makesBy = (by: Record<string, readonly WorkEntityKind[]>) => (recipe_id: string): readonly WorkEntityKind[] => by[recipe_id] ?? [];
const walked = (input: Parameters<typeof walkRecordStarts>[0]) => {
  const { reached, deeper } = walkRecordStarts(input);
  return { reached: reached.map((each) => [each.rule.trigger_id, each.kinds.join('+'), each.through?.trigger_id ?? '-', each.step]), deeper };
};

describe('D-410 ruling 17 (4c) — the owner\'s recipes an automation\'s records can start, by kind', () => {
  it('a rule takes a kind when any event on a record of that kind matches its trigger, as the dispatcher matches it', () => {
    const takes = (pattern: string) => (['task', 'note', 'commitment', 'project', 'booking', 'asset'] as const)
      .filter((kind) => ruleTakesKind(pattern, kind));
    expect(takes('data.work.task.item.created')).toEqual(['task']);
    // The clock's due dates and a later change carry what it wrote too.
    expect(takes('data.work.commitment.item.due_soon')).toEqual(['commitment']);
    expect(takes('data.work.note.item.updated')).toEqual(['note']);
    expect(takes('data.work.task.item.completed')).toEqual(['task']);
    expect(takes('data.work.*.item.created')).toEqual(['task', 'note', 'commitment', 'project', 'booking', 'asset']);
    expect(takes('data.work.**')).toHaveLength(6);
    expect(takes('data.**')).toHaveLength(6);
    expect(takes('data.*.task.*.*')).toEqual(['task']);
    // Not a work record's.
    for (const pattern of ['data.mail.**', 'data.mail.work.message.created', 'run.d410-triage.*.completed', 'data.work.task.item',
      'data.work.task.message.created', 'data.work.task.item.synced', 'data.work.task.item.created.more']) {
      expect([pattern, takes(pattern)]).toEqual([pattern, []]);
    }
  });

  it('a recipe makes the kinds its steps create, by the op as a pre-approval names it: a kernel op by its slug', () => {
    expect(workRecordsMadeBy(['note-create', 'task-create'])).toEqual(['task', 'note']);
    expect(workRecordsMadeBy(['core.work-entity.project.create', 'core.work-entity.asset.create'])).toEqual(['project', 'asset']);
    // A proposed commitment is made as one; a booking's create makes a booking.
    expect(workRecordsMadeBy(['commitment-propose'])).toEqual(['commitment']);
    expect(workRecordsMadeBy(['core.work-entity.commitment.create', 'booking-create'])).toEqual(['commitment', 'booking']);
    // A change, a read, a send, a pack's op: nothing made.
    expect(workRecordsMadeBy(['task-update', 'task-mark-done', 'core.work-entity.note.update', 'core.work-entity.get',
      'mail-send', 'shared-write', 'recued-core/hubspot-catalog.deal.create', 'task-create-ish', ''])).toEqual([]);
  });

  it('walks the rules its records start, then what those make, each once, nearest first, a bounded number deep', () => {
    const rules = [
      rule('follow', 'data.work.task.item.created'),
      rule('triage', 'data.work.task.**'),
      rule('mail', 'data.mail.**'),
      rule('log', 'data.work.note.item.created'),
      rule('archive', 'data.work.project.item.created'),
      rule('deep', 'data.work.asset.item.created'),
    ];
    // Triage makes notes; the notes' rule makes projects; the projects' rule makes assets.
    const makes = makesBy({ 'recipe-triage': ['note'], 'recipe-log': ['project'], 'recipe-archive': ['asset'] });
    expect(walked({ kinds: ['task'], rules, makes })).toEqual({
      reached: [['follow', 'task', '-', 1], ['triage', 'task', '-', 1], ['log', 'note', 'triage', 2], ['archive', 'project', 'log', 3]],
      // "deep" starts on what "archive" makes, a fourth recipe along: not named, and said.
      deeper: true,
    });
    expect(AI_AUTOMATION_RECORD_START_STEPS).toBe(3);
    // A kind it makes itself is its own records' first: "log" is reached through nothing.
    expect(walked({ kinds: ['task', 'note'], rules, makes }).reached.slice(0, 3)).toEqual([
      ['follow', 'task', '-', 1], ['triage', 'task', '-', 1], ['log', 'note', '-', 1],
    ]);
    // A rule on a kind it does not make, reached by nothing, is not named.
    expect(walked({ kinds: ['commitment'], rules, makes })).toEqual({ reached: [], deeper: false });
    // Nothing it may make: nothing starts.
    expect(walked({ kinds: [], rules, makes })).toEqual({ reached: [], deeper: false });
    // Each kind it takes, of those that reach it.
    expect(walked({ kinds: ['task', 'note', 'asset'], rules: [rule('any', 'data.work.*.item.created')], makes: makesBy({}) }).reached)
      .toEqual([['any', 'task+note+asset', '-', 1]]);
  });

  it('a recipe that starts itself, or two that start each other, are each named once, and the walk ends', () => {
    const rules = [rule('self', 'data.work.task.item.created'), rule('ping', 'data.work.task.item.created'),
      rule('pong', 'data.work.note.item.created')];
    const makes = vi.fn(makesBy({ 'recipe-self': ['task'], 'recipe-ping': ['note'], 'recipe-pong': ['task'] }));
    expect(walked({ kinds: ['task'], rules, makes })).toEqual({
      reached: [['self', 'task', '-', 1], ['ping', 'task', '-', 1], ['pong', 'note', 'ping', 2]], deeper: false,
    });
    expect(makes.mock.calls.map(([recipe_id]) => recipe_id)).toEqual(['recipe-self', 'recipe-ping', 'recipe-pong']);
  });

  const view = (over: Partial<TriggerPreapprovalView> & Pick<TriggerPreapprovalView, 'id' | 'trigger'>): TriggerPreapprovalView => ({
    recipe_id: 'r1', recipe_sha256: 'a'.repeat(64), writes: ['*'], max_per_run: 0, uses: 0, created_at: 1, state: 'live',
    recipe_name: 'Follow up', write_labels: ['Send an email'], ai_steps: [], description: 'Follow up, …', ...over,
  });
  const onRule = (trigger_id: string) => ({ kind: 'event_trigger' as const, trigger_id });

  it('names each, says whether it acts without asking, as the Contracts page lists its Always allow, and counts what it made',
    async () => {
      const rules = [rule('a', 'data.work.task.item.created'), rule('b', 'data.work.task.item.created'),
        rule('c', 'data.work.note.item.created'), rule('own', 'data.work.task.**', 'recipe-desk', 'dsh_desk'),
        { trigger_id: 'old', recipe_id: 'recipe-old', pattern: 'data.work.task.item.created' }];
      const ledger = { startsByMaker: vi.fn((_dish_id: string) => [
        { trigger_id: 'a', record: task('t-1') }, { trigger_id: 'a', record: task('t-2') }, { trigger_id: 'a', record: task('t-1') },
        // A task and a note with one id are two records.
        { trigger_id: 'a', record: { kind: 'work' as const, entity: 'note' as const, id: 't-1' } },
        // Not a work record: no kind to count it by.
        { trigger_id: 'b', record: { kind: 'op' as const, catalog_slug: 'shopify', resource: 'order', id: 'o-1' } },
        // A rule its records started that is no longer on: not walked, so not named.
        { trigger_id: 'gone', record: task('t-3') },
      ]) };
      const preapprovals = vi.fn(async (): Promise<readonly TriggerPreapprovalView[]> => [
        view({ id: 'tpa_a', trigger: onRule('a'), description: 'A, …' }),
        // Two on one rule: each is said.
        view({ id: 'tpa_a2', trigger: onRule('a'), description: 'A again, …' }),
        // Off, out of date after an edit, detached: it asks.
        view({ id: 'tpa_b', trigger: onRule('b'), state: 'revoked' }),
        view({ id: 'tpa_b2', trigger: onRule('b'), state: 'outdated' }),
        view({ id: 'tpa_b3', trigger: onRule('b'), state: 'detached' }),
        // Not a rule's, whatever its id.
        view({ id: 'tpa_w', trigger: { kind: 'webhook', ingress_id: 'c' } }),
      ]);
      const nameOf = (each: RecordStartRule) => `Name of ${each.trigger_id}`;
      const starts = await recordStartsOf({ rules: () => rules, makes: makesBy({ 'recipe-b': ['note'] }), nameOf, preapprovals, ledger },
        'dsh_desk', ['task']);
      expect(starts).toEqual({
        kinds: ['task'],
        deeper: false,
        recipes: [
          { trigger_id: 'a', name: 'Name of a', dish_id: 'dsh_a', kinds: ['task'], records: { task: 2, note: 1 },
            preapprovals: [{ id: 'tpa_a', description: 'A, …' }, { id: 'tpa_a2', description: 'A again, …' }] },
          { trigger_id: 'b', name: 'Name of b', dish_id: 'dsh_b', kinds: ['task'], records: {}, preapprovals: [] },
          // A rule kept before D-319 has no dish: named, its line links nowhere.
          { trigger_id: 'old', name: 'Name of old', kinds: ['task'], records: {}, preapprovals: [] },
          { trigger_id: 'c', name: 'Name of c', dish_id: 'dsh_c', kinds: ['note'], through: 'Name of b', records: {}, preapprovals: [] },
        ],
      });
      // Its own dish's rules take its mail: never named as a recipe its records start.
      expect(starts.recipes.map((each) => each.trigger_id)).not.toContain('own');
      expect(ledger.startsByMaker.mock.calls).toEqual([['dsh_desk']]);
      // Nothing starts: neither the pre-approvals nor the ledger is read.
      preapprovals.mockClear();
      ledger.startsByMaker.mockClear();
      expect(await recordStartsOf({ rules: () => rules, makes: makesBy({}), nameOf, preapprovals, ledger }, 'dsh_desk', ['asset']))
        .toEqual({ kinds: ['asset'], recipes: [], deeper: false });
      expect([preapprovals.mock.calls.length, ledger.startsByMaker.mock.calls.length]).toEqual([0, 0]);
    });

  it('what it cannot read fails the read, for What it does to say so, never as none', async () => {
    const rules = () => [rule('a', 'data.work.task.item.created')];
    const ledger = { startsByMaker: () => [] };
    const nameOf = () => 'A';
    await expect(recordStartsOf({ rules, makes: makesBy({}), nameOf, ledger, preapprovals: () => Promise.reject(new Error('locked')) },
      'dsh_desk', ['task'])).rejects.toThrow('locked');
    const broken = { startsByMaker: () => { throw new Error('the disk is gone'); } };
    await expect(recordStartsOf({ rules, makes: makesBy({}), nameOf, ledger: broken, preapprovals: async () => [] }, 'dsh_desk', ['task']))
      .rejects.toThrow('the disk');
    await expect(recordStartsOf({ rules: () => { throw new Error('no triggers'); }, makes: makesBy({}), nameOf, ledger,
      preapprovals: async () => [] }, 'dsh_desk', ['task'])).rejects.toThrow('no triggers');
  });
});
