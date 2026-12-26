/** A recipe makes a task, a project, a note, a promise, a booking, a thing the owner owns, an event or a contact, and nobody gave
 *  some of its optional settings. What is stored, and what the approval says, is what the same recipe stores and says without
 *  those lines. The owner, 2026-12-26, asked whether new records, contacts and reminders should follow the rule for changes
 *  (`work-change-keeps-what-nobody-gave.test.ts`): "go ahead". Before, a priority typed and deleted again stopped the run, and
 *  a link that names nobody was stored. Through `handleExecute`, the real store, and the owner's answers. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RUN_QUESTION_ASK_KIND } from '@recued/contracts';
import { registerCalendarCollections } from '../collections/calendar/compose.js';
import { handleExecute } from '../execute-handler.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';
import { GIVEN, NOBODY_GAVE_ONE } from './helpers/nobody-gave-one.js';
import { CHAT, recipeOf } from './run-question-mail-fixture.js';

const X = '{{config.given}}', AT = Date.UTC(2027, 0, 14, 15), work = (kind: string) => `core.work-entity.${kind}`;
const PROMISE = { promised_for_at: X, expiry_policy: X, monetary_value: { amount: X, currency: X }, counterparty_contact_id: X, derived_from_mail_thread_id: X,
  blocks_task_ids: [X], blocks_project_ids: [X], source_extension_blob: { seat: X }, idempotency_key: X, source_id: X };
/** For each kind: the action, where it is stored, what a new one needs, every other field that a recipe can give, in the shape
 *  that it has, and one of them to give a text. */
const KINDS = {
  task: { op: work('task.create'), table: 'data_task', needs: { title: 'Oak' }, gives: 'body',
    may: { body: X, due_at: X, priority: X, state: X, progress: X, done: X, completed_at: X, parent_project_id: X, assigned_contact_id: X, parent_calendar_event_id: X,
      linked_mail_thread_id: X, blocks_task_ids: [X], source_extension_blob: { seat: X }, container_names: { list: X }, idempotency_key: X, source_id: X } },
  project: { op: work('project.create'), table: 'data_project', needs: { title: 'Oak' }, gives: 'description',
    may: { description: X, state: X, target_completion_at: X, time_budget_minutes: X, related_contact_ids: [X], parent_project_id: X, source_extension_blob: { seat: X },
      container_names: { list: X }, idempotency_key: X, source_id: X } },
  note: { op: work('note.create'), table: 'data_note', needs: { body: 'Oak' }, gives: 'title',
    may: { title: X, related_contact_ids: [X], related_calendar_event_ids: [X], related_mail_thread_ids: [X], related_project_ids: [X], source_extension_blob: { seat: X },
      container_names: { list: X }, idempotency_key: X, source_id: X } },
  commitment: { op: work('commitment.create'), table: 'data_commitment', needs: { statement: 'Oak', direction: 'outbound', derivation: 'user_declared' }, gives: 'counterparty_contact_id',
    may: { ...PROMISE, promised_at: X, derivation_confidence: X, derived_from_meeting_id: X, evidence_blob: X } },
  'proposed commitment': { op: work('commitment.propose'), table: 'data_commitment', gives: 'counterparty_contact_id', may: PROMISE,
    needs: { statement: 'Oak', direction: 'outbound', derivation: 'mail_extracted', derivation_confidence: 0.9 } },
  booking: { op: work('booking.create'), table: 'data_booking', needs: { title: 'Oak' }, gives: 'counterparty_contact_id',
    may: { lifecycle_state: X, slot_start_at: X, slot_end_at: X, monetary_value: { amount: X, currency: X }, counterparty_contact_id: X, source_extension_blob: { seat: X },
      idempotency_key: X, source_id: X } },
  asset: { op: work('asset.create'), table: 'data_asset', needs: { name: 'Oak', source: { kind: 'extracted', ref: 'receipt-1' } }, gives: 'serial_number',
    may: { class_id: X, holder_contact: X, belongs_to: X, audience: X, sphere: X, document_number: X, serial_number: X, exact_address: X, status: X, dates: { review_on: X },
      readings: { length: X }, observations: { length: X }, settings: { hold_ms: X }, attributes: { length: X }, values: [X], anchors: [{ kind: X, name: X }],
      idempotency_key: X, source_id: X } },
  event: { op: 'core.data.calendar.create', table: 'collection_calendar_', needs: { calendar_id: 'local', start_at: AT, end_at: AT + 3_600_000 }, gives: 'location',
    may: { summary: X, description: X, location: X, timezone: X, status: X, is_all_day: X, attendees: [{ email: X }], conference_url: X, reminders: [{ minutes: X }],
      recurrence_rule: X, ical_uid: X, organizer: { email: X }, marked_private: X, categories: [X] } },
  contact: { op: 'core.contact.upsert', table: 'contacts', needs: {}, gives: 'display_name', may: { display_name: X, last_interaction: X, first_seen: X } },
} as const;
type Kind = keyof typeof KINDS;
const kinds = (Object.keys(KINDS) as Kind[]).map((kind) => [kind] as const);
/** `value` for every X, and with `flat` for every field as a whole. */
const put = (may: unknown, value: unknown): unknown => Array.isArray(may) ? may.map((part) => put(part, value))
  : may !== null && typeof may === 'object' ? Object.fromEntries(Object.entries(may).map(([field, part]) => [field, put(part, value)])) : value;
const flat = (may: object, value: unknown) => Object.fromEntries(Object.keys(may).map((field) => [field, value]));

describe('a recipe makes a record, and an optional setting is left empty', () => {
  let server: Awaited<ReturnType<typeof composedServer>>;
  let made = 0;
  const started = Date.now();
  beforeAll(async () => {
    server = await composedServer();
    await server.storage.bootSigningIdentity();
    await server.collection.calendarStack!.startAll();
    registerCalendarCollections(server.collection.calendarStack!, server.collection.collectionRegistry);
  }, 90_000);
  afterAll(closeComposedServers);

  const sql = (query: string) => server.storage.db!.prepare(query);
  /** The same of two runs: without the ids that each gets, and the times at which it was made. */
  const same = (text: string) => text.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32,}|make-\d+/gu, '(id)')
    .replace(/\b1\d{12}\b/gu, (at) => Number(at) >= started && Number(at) <= Date.now() ? '0' : at);
  /** Runs it from the owner's chat and says yes until nothing is asked any more. */
  const run = async (steps: unknown[], config: Record<string, unknown>) => {
    const recipe = { ...recipeOf(steps, { ...GIVEN, other: { label: 'Other', type: 'string', optional: true } }), recipe_id: `make-${made += 1}` };
    server.storage.recipeStore.register(recipe);
    await handleExecute(server.execution.executeDeps, { recipe_id: recipe.recipe_id, trigger_source: 'chat', execution_source: CHAT, config: { ...config } });
    const texts: string[] = [];
    for (let ask = server.asks()[0]; ask !== undefined && texts.length < 4; ask = server.asks()[0]) {
      texts.push(same(ask.message.text));
      await server.answer(ask, ask.handler_kind === RUN_QUESTION_ASK_KIND ? 'run_each_step' : 'approve');
    }
    const errors = (await server.storage.auditLog!.listByRecipe(recipe.recipe_id, 5)).flatMap((entry) => entry.errors ?? []);
    return { texts, errors: errors.map(({ message }) => message) };
  };
  const step = (kind: Kind, args: Record<string, unknown>) => ({ id: 'make', op: KINDS[kind].op,
    args: kind === 'event' ? { slug: 'local', calendar_id: 'local', event: args } : args });
  const make = async (kind: Kind, may: object = {}, config: Record<string, unknown> = {}, steps: unknown[] = []) => {
    const { needs, table } = KINDS[kind];
    const name = (sql(`SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB '${table}*' AND sql LIKE '%NOT NULL%' ORDER BY length(name)`).get() as { name: string }).name;
    const count = () => (sql(`SELECT COUNT(*) AS n FROM ${name}`).get() as { n: number }).n, before = count();
    const email = kind === 'contact' ? { email: `make-${made}@example.com` } : {};
    const { texts, errors } = await run([...steps, step(kind, { ...needs, ...email, ...may })], config);
    expect(errors).toEqual([]);
    expect(count()).toBe(before + 1);
    return { texts, row: JSON.parse(same(JSON.stringify(sql(`SELECT * FROM ${name} ORDER BY rowid DESC LIMIT 1`).get()))) as Record<string, unknown> };
  };

  describe.each(kinds)('a new %s', (kind) => {
    let plain: Awaited<ReturnType<typeof make>>;
    beforeAll(async () => { plain = await make(kind); });

    it.each(NOBODY_GAVE_ONE)('%s: as if the recipe did not name those fields', async (_what, value, config, steps) => {
      expect(await make(kind, flat(KINDS[kind].may, value), config, steps)).toEqual(plain);
    });

    it.each(NOBODY_GAVE_ONE)('%s, inside a list or a group that holds nothing else: the same', async (_what, value, config, steps) => {
      expect(await make(kind, put(KINDS[kind].may, value) as object, config, steps)).toEqual(plain);
    });

    it('keeps what was given beside them', async () => {
      const { texts, row } = await make(kind, { ...flat(KINDS[kind].may, X), [KINDS[kind].gives]: '{{config.other}}' }, { given: '', other: 'elm-1' });
      expect(texts.at(-1)).toContain('elm-1');
      expect(JSON.stringify(row)).toContain('elm-1');
    });
  });

  it.each([
    ['commitment', { blocks_task_ids: ['{{step.found.id}}'] }],
    ['event', { attendees: [{ email: '{{step.found.email}}' }] }],
  ] as const)('a new %s leaves out a link or a guest the previous step did not find', async (kind, fields) => {
    const steps = [{ id: 'found', transform: 'default', value: { name: 'Jo', kind } }];
    const plain = await make(kind);
    // A step's saved answer can have lost its missing fields. Check the first run and a repeat.
    for (let attempt = 0; attempt < 2; attempt++) expect(await make(kind, fields, {}, steps)).toEqual(plain);
  });

  it('an event that nobody gave a title or a status has none, and is on', async () => {
    const plain = await make('event');
    expect(plain.row).toMatchObject({ summary: '', status: 'confirmed', start_at: AT });
    expect(await make('event', { status: '' })).toEqual(plain);
    expect(await make('event', { status: null })).toEqual(plain);
    expect((await make('event', { status: 'tentative' })).texts.join('\n')).toContain('- Status: tentative');
  });

  it.each([['its start', 'start_at'], ['its end', 'end_at']])('an event without %s is refused in words, not by the database', async (_what, field) => {
    const { errors } = await run([step('event', { ...KINDS.event.needs, [field]: X })], { given: '' });
    expect(errors).toEqual([expect.stringContaining('an event needs a start and an end')]);
  });

  // An all-day event with an empty start once filled every day from January 1970 to the day it ended.
  it.each([
    ['start_at', '', true], ['end_at', '  ', true], ['start_at', '  ', false], ['end_at', '', false],
  ] as const)('a step hands on a blank %s (%j, all day %s) when making or changing an event', async (field, time, is_all_day) => {
    const calendar = server.collection.calendarStack!;
    const table = calendar.listLive().find(c => c.slug === 'local')!.table;
    const event = { ...KINDS.event.needs, summary: 'Choir', timezone: 'UTC', is_all_day };
    const found = { id: 'found', transform: 'default', value: { time } };
    const patch = { [field]: '{{step.found.time}}', summary: 'Moved' };
    const before = table.eventCount();
    const create = await run([found, step('event', { ...event, ...patch })], {});
    expect(table.eventCount()).toBe(before);
    expect(create.errors).toEqual([expect.stringContaining('an event needs a start and an end')]);

    const { source_id } = await calendar.kernelDispatchers.calendarCreate!({ slug: 'local', calendar_id: 'local', event });
    const original = table.get(source_id)!.event;
    const move = { id: 'move', op: 'core.data.calendar.update', args: { slug: 'local', source_id, patch } };
    const change = await run([found, move], {});
    expect(table.get(source_id)!.event).toEqual(original);
    expect(change.errors).toEqual(create.errors);
    expect(change.texts).toHaveLength(1); // Only the question about running the recipe. No approval of an invalid move.
  });

  it('⛔ a blank that the recipe writes itself is stored as one', async () => {
    expect((await make('task', { body: '' })).row.body).toBe('');
    expect((await make('note', { title: '{{step.sent.given}}' }, { given: '' }, [{ id: 'sent', transform: 'default', value: { given: X } }])).row.title).toBe('');
  });

  it('in a loop: each is made, and the one approval names no blank', async () => {
    const titles = () => (sql('SELECT title, priority FROM data_task ORDER BY rowid DESC LIMIT 2').all() as unknown[]);
    const { texts, errors } = await run([{ id: 'rows', transform: 'default', value: ['Concert', 'Rehearsal'] },
      { ...step('task', { title: '{{item}}', priority: X }), foreach: '{{step.rows}}' }], { given: '' });
    expect(errors).toEqual([]);
    expect(texts.at(-1)).not.toMatch(/priority/iu);
    expect(titles()).toEqual([{ title: 'Rehearsal', priority: null }, { title: 'Concert', priority: null }]);
  });
});

describe('a change to a reminder or a contact: the approval names only what changes', () => {
  let server: Awaited<ReturnType<typeof composedServer>>;
  beforeAll(async () => {
    server = await composedServer();
    await server.storage.bootSigningIdentity();
  }, 90_000);
  afterAll(closeComposedServers);

  const reminder = () => server.storage.db!.prepare('SELECT reminder_id, text, at FROM reminders ORDER BY rowid DESC LIMIT 1').get() as { reminder_id: string; text: string; at: number };
  /** The rows of the last approval of a run that the owner says yes to. */
  const rows = async (recipe: { recipe_id: string }, config: Record<string, unknown>): Promise<string[]> => {
    server.storage.recipeStore.register(recipe as never);
    await handleExecute(server.execution.executeDeps, { recipe_id: recipe.recipe_id, trigger_source: 'chat', execution_source: CHAT, config: { ...config } });
    let text = '';
    for (let ask = server.asks()[0], asked = 0; ask !== undefined && asked < 4; ask = server.asks()[0], asked += 1) {
      text = ask.message.text;
      await server.answer(ask, ask.handler_kind === RUN_QUESTION_ASK_KIND ? 'run_each_step' : 'approve');
    }
    return text.split('\n').filter((line) => line.startsWith('- '));
  };
  const NOON = '2027-01-15T12:00:00Z';

  it.each([
    ['only a new text', { reminder_text: 'Call Mia' }, 'Call Mia', undefined, ['- Text: Call Mia']],
    ['only a new time', { remind_at: NOON }, 'Call Jo', NOON, [expect.stringMatching(/^- At: 15 Jan 2027, /u)]],
    ['a new time, and a text typed and deleted again', { remind_at: NOON, reminder_text: '' }, 'Call Jo', NOON, [expect.stringMatching(/^- At: 15 Jan 2027, /u)]],
  ])('"Change a reminder" with %s', async (_what, config, text, time, named) => {
    const at = Date.UTC(2027, 0, 14, 15);
    await rows({ ...recipeOf([{ id: 'made', op: 'core.reminder.create', args: { text: 'Call Jo', at } }], {}), recipe_id: 'remind' }, {});
    const { reminder_id } = reminder();
    const shipped = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../community/recipes/change-reminder.json', import.meta.url)), 'utf8'));
    expect(await rows(shipped, { reminder_id, ...config })).toEqual([`- Reminder ID: ${reminder_id}`, ...named]);
    expect(reminder()).toEqual({ reminder_id, text, at: time === undefined ? at : Date.parse(time) });
  });

  it.each([['nothing', null], ['an empty text', '']])('a reminder for which a step found %s as its text', async (_what, found) => {
    await rows({ ...recipeOf([{ id: 'made', op: 'core.reminder.create', args: { text: 'Call Jo', at: Date.UTC(2027, 0, 14, 15) } }], {}), recipe_id: 'remind' }, {});
    const { reminder_id } = reminder();
    const move = { ...recipeOf([{ id: 'found', transform: 'default', value: { text: found } },
      { id: 'move', op: 'core.reminder.update', args: { reminder_id, text: '{{step.found.text}}', at: Date.parse(NOON) } }], {}), recipe_id: 'move' };
    expect(await rows(move, {})).toEqual([`- Reminder ID: ${reminder_id}`, expect.stringMatching(/^- At: 15 Jan 2027, /u)]);
    expect(reminder()).toEqual({ reminder_id, text: 'Call Jo', at: Date.parse(NOON) });
  });

  it('a contact whose name a step did not find keeps the one it has', async () => {
    const named = (name: string) => ({ ...recipeOf([{ id: 'found', transform: 'default', value: { name: null } },
      { id: 'save', op: 'core.contact.upsert', args: { email: 'jo@example.com', display_name: name } }], {}), recipe_id: `contact-${name.length}` });
    expect(await rows(named('Jo Elm'), {})).toEqual(['- Email: jo@example.com', '- Display name: Jo Elm']);
    expect(await rows(named('{{step.found.name}}'), {})).toEqual(['- Email: Jo Elm <jo@example.com>']);
    expect(server.storage.db!.prepare("SELECT name FROM contacts WHERE email = 'jo@example.com'").get()).toEqual({ name: 'Jo Elm' });
  });
});
