/** A task, a project, a note, a promise, a booking or a thing the owner owns keeps a field when a recipe changes it and
 *  nobody gave that field, and no approval says that it goes. The owner, 2026-12-25, asked whether tasks and projects should
 *  do as a calendar event does (`calendar-change-keeps-the-place.test.ts`): "yes follow same rule"; and whether the other
 *  four should: "yes follow the same rule". Through `handleExecute`, the real store, and the owner's answers. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RUN_QUESTION_ASK_KIND } from '@recued/contracts';
import { handleExecute } from '../execute-handler.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';
import { GIVEN, NOBODY_GAVE_ONE } from './helpers/nobody-gave-one.js';
import { CHAT, recipeOf } from './run-question-mail-fixture.js';

const DAY = Date.UTC(2027, 0, 14);
const PRICE = { amount: '12.50', currency: 'EUR' }, RECEIPT = [{ collection: 'file', id: 'receipt-1' }];
/** For each kind: the field that the recipe changes, what the record holds in every other field that a recipe can change
 *  (`parent`: the record it belongs to), what else it needs, and what a recipe empties on purpose: how the approval names
 *  that, and which other fields follow from it. */
const KINDS = {
  task: { changes: 'title', parent: 'parent_project_id', also: { source_id: 'recued.task', created_at: 1, done: false },
    kept: { body: 'Bring scores', due_at: DAY, priority: 'high', state: 'open', progress: 40, assigned_contact_id: 'jo@example.com', linked_mail_thread_id: 'thread-1',
      parent_calendar_event_id: 'event-1', blocks_task_ids: ['task-1'], source_extension_blob: { seat: '7' } }, empties: { body: '' }, named: ['Body'] },
  project: { changes: 'title', parent: 'parent_project_id', also: { source_id: 'recued.project', created_at: 1, last_activity_at: 1 },
    kept: { description: 'Bring scores', state: 'paused', target_completion_at: DAY, time_budget_minutes: 90, related_contact_ids: ['jo@example.com'],
      source_extension_blob: { seat: '7' } }, empties: { description: '' }, named: ['Description'] },
  note: { changes: 'body', also: { source_id: 'recued.note', created_at: 1 },
    kept: { title: 'Bring scores', related_contact_ids: ['jo@example.com'], related_calendar_event_ids: ['event-1'], related_mail_thread_ids: ['thread-1'],
      related_project_ids: ['project-1'], source_extension_blob: { seat: '7' } }, empties: { title: '' }, named: ['Title'] },
  commitment: { changes: 'statement', also: { source_id: 'recued.commitment', created_at: 1, direction: 'outbound', derivation: 'user_declared' },
    kept: { promised_for_at: DAY, expiry_policy: 'strict_expire', monetary_value: PRICE, counterparty_contact_id: 'jo@example.com', derivation_confidence: 0.5,
      blocks_task_ids: ['task-1'], blocks_project_ids: ['project-1'], source_extension_blob: { seat: '7' } }, empties: { promised_for_at: null }, named: ['Due (now: Thu 14 Jan 2027)'],
    follow: ['due_status', 'due_status_changed_at', 'state_changed_at'] },
  booking: { changes: 'title', also: { source_id: 'recued.booking' },
    kept: { lifecycle_state: 'confirmed', slot_start_at: DAY, slot_end_at: DAY + 3_600_000, monetary_value: PRICE, counterparty_contact_id: 'contact-1',
      source_extension_blob: { seat: '7' } }, empties: { slot_start_at: null, slot_end_at: null }, named: ['Starts', 'Ends'] },
  asset: { changes: 'name', parent: 'belongs_to', also: { source_id: 'recued.asset', source: { kind: 'extracted', ref: 'receipt-1' } },
    kept: { class_id: 'instrument', holder_contact: 'jo@example.com', sphere: 'personal', document_number: 'D-1', serial_number: 'S-1', exact_address: 'Elm 1', status: 'active',
      dates: { review_on: '2027-11-01' }, attributes: { length: '25 m' }, settings: { hold_ms: 5 }, anchors: [{ kind: 'place', name: 'Home' }],
      readings: { length: { value: 25, unit: 'm', as_of: 1, evidence: RECEIPT } }, values: [{ ...PRICE, as_of: 1, basis: 'purchase', evidence: RECEIPT }] },
    empties: { serial_number: '' }, named: ['Serial number'] },
} as const;
type Kind = keyof typeof KINDS;
const kinds = (Object.keys(KINDS) as Kind[]).map((kind) => [kind] as const);
const isGroup = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object';
const without = (row: object, fields: readonly string[]) => Object.fromEntries(Object.entries(row).filter(([field]) => !fields.includes(field)));
/** `value` in place of everything that `kept` holds, inside its lists and groups too. */
const inside = (kept: unknown, value: unknown): unknown => Array.isArray(kept) ? kept.map((item) => inside(item, value))
  : isGroup(kept) ? Object.fromEntries(Object.entries(kept).map(([field, held]) => [field, inside(held, value)])) : value;

describe('a recipe changes one of the owner\'s records, and an optional setting is left empty', () => {
  let server: Awaited<ReturnType<typeof composedServer>>;
  let made = 0;
  beforeAll(async () => {
    server = await composedServer();
    await server.storage.bootSigningIdentity();
  }, 90_000);
  afterAll(closeComposedServers);

  const store = (does: 'read' | 'write', kind: Kind) => {
    const work = server.storage.workEntityStoreRef! as unknown as Record<string, (what: unknown) => Record<string, unknown>>;
    return (what: unknown) => work[`${does}${kind[0]!.toUpperCase()}${kind.slice(1)}`]!(what);
  };
  const add = (kind: Kind, name: string) => {
    const { changes, also, kept, ...rest } = KINDS[kind];
    const parentKind = kind === 'asset' ? 'asset' : 'project';
    const parent = 'parent' in rest ? { [rest.parent]: store('write', parentKind)({ id: `parent-${made += 1}`, [KINDS[parentKind].changes]: 'Choir', ...KINDS[parentKind].also,
      ...(parentKind === 'project' ? { state: 'active', related_contact_ids: [] } : {}) }).id } : {};
    const id = String(store('write', kind)({ id: `row-${made += 1}`, [changes]: name, ...also, ...kept, ...parent }).id);
    return { id, before: read(kind, id) };
  };
  /** What a record says, and everything else it holds but `except` and the times of its last change. A thing also keeps who
   *  gave each fact, and when: a change that leaves a fact alone leaves that alone too. */
  const read = (kind: Kind, id: string, except: readonly string[] = []) => {
    const { [KINDS[kind].changes]: says, field_sources, ...row } = JSON.parse(JSON.stringify(store('read', kind)(id))) as Record<string, unknown>;
    return { says, row, rest: { ...without(row, ['updated_at', 'last_seen_at', 'last_user_action_at', ...except]),
      field_sources: without(field_sources ?? {}, [KINDS[kind].changes, ...except]) } };
  };
  /** Runs it from the owner's chat and says yes until nothing is asked any more; comes back with every approval's text. */
  const run = async (steps: unknown[], config: Record<string, unknown>, first: 'run_once' | 'run_each_step'): Promise<string[]> => {
    const recipe = { ...recipeOf(steps, GIVEN), recipe_id: `change-${made += 1}` };
    server.storage.recipeStore.register(recipe);
    await handleExecute(server.execution.executeDeps, { recipe_id: recipe.recipe_id, trigger_source: 'chat', execution_source: CHAT, config: { ...config } });
    const texts: string[] = [];
    for (let ask = server.asks()[0]; ask !== undefined && texts.length < 4; ask = server.asks()[0]) {
      texts.push(ask.message.text);
      await server.answer(ask, ask.handler_kind === RUN_QUESTION_ASK_KIND ? first : 'approve');
    }
    return texts;
  };
  const change = (kind: Kind, id: string, args: Record<string, unknown>) => ({ id: 'change', op: `core.work-entity.${kind}.update`,
    args: { id, ...(kind === 'asset' ? { source: KINDS.asset.also.source } : {}), [KINDS[kind].changes]: 'Spring concert', ...args } });
  const label = (kind: Kind) => `${KINDS[kind].changes[0]!.toUpperCase()}${KINDS[kind].changes.slice(1)}`;
  /** The same value for every field at once. */
  const all = (kind: Kind, value: unknown) => Object.fromEntries([...Object.keys(KINDS[kind].kept),
    ...('parent' in KINDS[kind] ? [(KINDS[kind] as { parent: string }).parent] : [])].map((field) => [field, value]));

  it('keeps links nobody found, replaces a mixed list and names the one deliberately emptied', async () => {
    const found = { id: 'found', transform: 'default', value: { absent: null, empty: '', project: 'project-2', none: [], blanks: [null] } };
    const args = { related_contact_ids: ['{{step.found.id}}'], related_calendar_event_ids: '{{step.found.blanks}}',
      related_project_ids: ['{{step.found.absent}}', '{{step.found.project}}', '{{step.found.empty}}'], related_mail_thread_ids: '{{step.found.none}}' };
    for (const first of ['run_once', 'run_each_step'] as const) {
      const { id } = add('note', 'Concert');
      const texts = await run([found, change('note', id, args)], {}, first);
      expect(read('note', id)).toMatchObject({ says: 'Spring concert', row: { related_contact_ids: ['jo@example.com'],
        related_calendar_event_ids: ['event-1'], related_project_ids: ['project-2'], related_mail_thread_ids: [] } });
      expect(texts).toHaveLength(first === 'run_once' ? 1 : 2);
      for (const text of texts) {
        expect(text).toContain('Empties: Related email conversations');
        expect(text).toContain('project-2');
        expect(text).not.toMatch(/Related contacts|Related calendar events|\[null/u);
      }
    }
  });

  it('uses each note’s own link in the shared approval and in the change', async () => {
    const a = add('note', 'Concert'), b = add('note', 'Rehearsal');
    const rows = [{ id: a.id }, { id: b.id, person: 'mia@example.org' }];
    const texts = await run([{ id: 'rows', transform: 'default', value: rows },
      { ...change('note', '{{item.id}}', { related_contact_ids: ['{{item.person}}'] }), foreach: '{{step.rows}}' }], {}, 'run_each_step');
    expect(texts[1]).toContain('mia@example.org');
    expect(texts[1]).not.toMatch(/\(null\)|Empties/u);
    expect(read('note', a.id)).toMatchObject({ says: 'Spring concert', row: { related_contact_ids: ['jo@example.com'] } });
    expect(read('note', b.id)).toMatchObject({ says: 'Spring concert', row: { related_contact_ids: ['mia@example.org'] } });
  });

  describe.each(kinds)('a %s', (kind) => {
    describe.each([['run_once', 1], ['run_each_step', 2]] as const)('approved with %s', (first, approvals) => {
      const keepsAll = async (steps: unknown[], args: Record<string, unknown>, config: Record<string, unknown>) => {
        const { id, before } = add(kind, 'Concert');
        const texts = await run([...steps, change(kind, id, args)], config, first);
        expect(texts).toHaveLength(approvals);
        for (const text of texts) {
          expect(text).toContain(`- ${label(kind)}: Spring concert`);
          expect(text).not.toContain('Empties');
        }
        expect(before.rest).toMatchObject(KINDS[kind].kept);
        const { says, rest } = read(kind, id);
        expect(says).toBe('Spring concert');
        expect(rest).toEqual(before.rest);
      };

      it.each([...NOBODY_GAVE_ONE,
        ['a value that an earlier step does not have', '{{step.earlier.given}}', {}, [{ id: 'earlier', transform: 'default', value: { other: 'x' } }]] as (typeof NOBODY_GAVE_ONE)[number],
      ])('%s: it keeps every field', (_what, value, config, steps) => keepsAll(steps, all(kind, value), config));

      it.each(NOBODY_GAVE_ONE)('%s, inside a list or a group that holds nothing else: it keeps every field', (_what, value, config, steps) =>
        keepsAll(steps, inside(KINDS[kind].kept, value) as Record<string, unknown>, config));

      it.each([
        ['the recipe says so', (blank: unknown) => blank, []],
        ['a step says so, as for a partner who emptied it', () => '{{step.sent.given}}', [{ id: 'sent', transform: 'default', value: { given: '{{config.given}}' } }]],
      ])('emptied on purpose, because %s: it goes, each approval names that first, and the rest stays', async (_what, written, steps) => {
        const { empties, named, ...more } = KINDS[kind];
        const gone = Object.keys(empties), except = [...gone, ...('follow' in more ? more.follow : [])];
        const { id } = add(kind, 'Concert');
        const before = read(kind, id, except);
        const args = Object.fromEntries(Object.entries(empties).map(([field, blank]) => [field, written(blank)]));
        const texts = await run([...steps, change(kind, id, args)], { given: Object.values(empties)[0] }, first);
        expect(texts).toHaveLength(approvals);
        for (const text of texts) {
          const line = text.split('\n').find((shown) => shown.startsWith('- '));
          expect(line).toMatch(/^- Empties: /u);
          for (const field of named) expect(line).toContain(field);
        }
        const { says, row, rest } = read(kind, id, except);
        expect(says).toBe('Spring concert');
        expect(gone.map((field) => row[field] ?? '')).toEqual(gone.map(() => ''));
        expect(rest).toEqual(before.rest);
      });
    });

    it('in a loop: one approval for all of them, which lists each', async () => {
      const rows = [add(kind, 'Concert'), add(kind, 'Rehearsal')];
      const texts = await run([{ id: 'rows', transform: 'default', value: rows.map(({ id }) => id) },
        { ...change(kind, '{{item}}', all(kind, '{{config.given}}')), foreach: '{{step.rows}}' }], { given: '' }, 'run_each_step');
      expect(texts).toHaveLength(2);
      expect(texts[1]).toContain(`${KINDS[kind].changes}: Spring concert\n  1. id: ${rows[0]!.id}\n  2. id: ${rows[1]!.id}\n`);
      for (const { id, before } of rows) expect(read(kind, id).rest).toEqual(before.rest);
      expect(rows.map(({ id }) => read(kind, id).says)).toEqual(['Spring concert', 'Spring concert']);
    });
  });
});
