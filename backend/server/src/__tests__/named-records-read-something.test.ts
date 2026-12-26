/** What the recipe check says of a reference that names a record (`packages/recipes/src/validate/named-records.ts`), held
 *  against the server: each record is there, each recipe runs, and what comes out is what the check said would.
 *
 *  A recipe that named a contact ran to its end with nothing in that place, and the guide promised the name (found
 *  2026-12-24). A kind the server learns to read by name turns one of these red until the check stops warning of it. */

import { createHash } from 'node:crypto';
import { getKernelOp, type CanonicalEvent, type RecipeDefinition } from '@recued/contracts';
import { validateRecipe } from '@recued/recipes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { registerCalendarCollections } from '../collections/calendar/compose.js';
import { handleExecute } from '../execute-handler.js';
import { createAnnotationStore } from '../storage/annotation-store.js';
import { attachment, boot, FROM_THE_APP, mailWithPdf, type Live } from './helpers/file-recipes-server.js';

type Step = Record<string, unknown>;
const ADA = 'ada@example.test';
const DEAL = 'hubspot_deal_47291';
const DAY = 86_400_000;

let live: Live;
/** The ids the references name. */
const ids: Record<'mailbox' | 'mail' | 'file' | 'event' | 'task' | 'note' | 'commitment' | 'project' | 'memory', string> = {} as never;

const recipeOf = (steps: Step[]): RecipeDefinition => ({
  recipe_id: `names-${createHash('sha256').update(JSON.stringify(steps)).digest('hex').slice(0, 12)}`, version: 1, ttl: 0,
  requires: ['read_memory', 'read_audit'],
  metadata: { name: 'Names a record', description: 'Says what one record holds.', author: 'local', supported_platforms: [] },
  variables: {}, prefetch_steps: [], steps, output: { render: [{ type: 'text', source: 'step.said' }], sidebar: [] },
}) as unknown as RecipeDefinition;
const NOTHING = 'nothing at all';
const say = (ref: string, ...before: Step[]): RecipeDefinition =>
  recipeOf([...before, { id: 'said', transform: 'default', value: ref, fallback: NOTHING }]);

const ran = async (recipe: RecipeDefinition): Promise<unknown> => {
  const result = await handleExecute(live.execution.executeDeps, { recipe_id: recipe.recipe_id, recipe, config: {},
    trigger_source: 'manual', execution_source: FROM_THE_APP } as never) as unknown as
    { errors?: unknown; output: { render: Array<{ data: unknown }> } };
  expect(result.errors ?? []).toEqual([]);
  return result.output.render[0]!.data;
};
const warning = (recipe: RecipeDefinition): string | undefined => {
  const { valid, issues } = validateRecipe(recipe);
  expect(valid, JSON.stringify(issues.filter((issue) => issue.severity === 'error'))).toBe(true);
  return issues.find((issue) => issue.code === 'reference_reads_nothing')?.message;
};

beforeAll(async () => {
  live = await boot([], { onlyShipped: true });
  const { app, collection } = live, now = Date.now();
  const mailbox: Parameters<typeof live.receive>[0] = [];
  await live.firstSync(mailbox);
  await live.receive(mailbox, mailWithPdf('i1', now - DAY));
  const mail = collection.collectionRegistry.list().find((one) => one.platform === 'mail')!;
  const emails = (mail as unknown as { list(query: object): Array<{ record_id: string }> }).list({ platform: 'mail', slug: mail.slug, limit: 5 });
  ids.mailbox = mail.slug;
  ids.mail = emails[0]!.record_id;
  ids.file = attachment(live);
  app.contactStoreRef!.upsertManual({ email: ADA, name: 'Ada Lovelace' });
  await collection.calendarStack!.startAll();
  registerCalendarCollections(collection.calendarStack!, collection.collectionRegistry);
  const local = collection.calendarStack!.listLive().find((one) => one.slug === 'local')!;
  local.table.upsert({ event: { source_id: 'dentist', ical_uid: 'dentist@x', calendar_id: 'primary', summary: 'Dentist', start_at: now + DAY,
    end_at: now + DAY + 1_800_000, timezone: 'UTC', is_all_day: false, status: 'confirmed', created_at: 1, updated_at: 1 } as CanonicalEvent, size_bytes: 0 });
  ids.event = local.table.listSnapshots({ limit: 5 })[0]!.record_id;
  const work = collection.workEntityDispatchers!;
  ids.task = (await work.taskCreate({ title: 'Call the plumber' } as never)).task.id;
  ids.note = (await work.noteCreate({ title: 'Paint colours', body: 'Blue.' } as never)).note.id;
  ids.project = (await work.projectCreate({ title: 'New kitchen' } as never)).project.id;
  ids.commitment = (await work.commitmentCreate({ direction: 'outbound', statement: 'Send the plans', derivation: 'user_declared' } as never)).commitment.id;
  ids.memory = (await app.userMemoryStore!.create({ kind: 'note', summary: 'Ada likes mornings' } as never)).memory_id;
  await app.sharedStoreRef!.write('client.7', { note: 'call back' }, { author_id: 'test' });
  app.enrichmentStoreRef!.upsert({ topic: 'contact_timeline_rollup', scope: 'contact', target_id: ADA, authored_by: 'test',
    value: { interaction_count: 4, last_interaction: now, recent_subjects: ['Plans'], cursor_at: now, window_ms: DAY } } as never);
  app.enrichmentStoreRef!.upsert({ topic: 'deal_health_score', scope: 'connection.api.hubspot.deal', target_id: DEAL, authored_by: 'test',
    value: { deal_id: DEAL, score: 71, signals: ['Replied today'], reasoning: 'Active.', computed_at: now } } as never);
  const annotations: Pick<ReturnType<typeof createAnnotationStore>, 'annotate'> = app.annotationStoreRef!;
  await annotations.annotate({ target_collection: 'contact', target_id: ADA, key: 'summary', value: 'Writes on Mondays',
    authored_by_recipe_id: 'test', source_record_hash: 'h' });
}, 60_000);
afterAll(async () => {
  await live.storage.fileStack!.disposeAll();
  await live.close();
});

describe('a reference to a record that is there', () => {
  it.each([
    ['a shared record', () => '{{data.shared.client.7.note}}', 'call back'],
    ['a memory', () => `{{data.memory.${ids.memory}.summary}}`, 'Ada likes mornings'],
    ['what a recipe noted on a contact', () => `{{data.contact.${ADA}.annotations.summary}}`, 'Writes on Mondays'],
  ])('%s is read, and not warned of', async (_what, ref, value) => {
    const recipe = say(ref());
    expect(warning(recipe)).toBeUndefined();
    expect(await ran(recipe)).toBe(value);
  });

  it('under shared reads as nothing, and the name the warning gives reads it', async () => {
    const named = say('{{shared.client.7.note}}'), said = warning(named);
    expect(await ran(named)).toBe(NOTHING);
    const instead = say(/use (\{\{data\.shared\.[^}]+\}\}) /u.exec(said!)![1]!);
    expect(warning(instead)).toBeUndefined();
    expect(await ran(instead)).toBe('call back');
  });

  it('a run, by its id, reads as nothing', async () => {
    // One with a step that reads: a run that only shows text leaves no entry (`audit-exemption.ts`).
    const kept = say('x', { id: 'read', op: 'core.contact.resolve', args: { email: ADA } });
    await ran(kept);
    const run = (await live.storage.auditLog!.listRecent(1))[0]!;
    expect(run).toMatchObject({ recipe_id: kept.recipe_id, run_id: expect.any(String) });
    const named = say(`{{data.audit.${run.run_id}.recipe_id}}`);
    expect(warning(named)).toContain('no recipe reads the run history');
    expect(await ran(named)).toBe(NOTHING);
  });

  it('a connection, by its name, reads as nothing', async () => {
    live.app.connectionStoreRef!.upsert({ kind: 'api', name: 'acme-crm', display_name: 'Acme', auth_ciphertext: 'opaque',
      config_json: JSON.stringify({ base_url: 'https://api.example.test' }), enrolled_at: 1, updated_at: 1 });
    expect(live.app.connectionStoreRef!.get('api', 'acme-crm')).toMatchObject({ display_name: 'Acme' });
    const named = say('{{connection.api.acme-crm.display_name}}');
    expect(warning(named)).toContain('{{context.connections.<name>}}');
    expect(await ran(named)).toBe(NOTHING);
  });

  /** The record each names, and the arguments that find it: the step and where it answers are the warning's own words. */
  const READ_IN_A_STEP: Array<[string, () => string, () => Step, string | object]> = [
    ['a contact', () => `{{data.contact.${ADA}.name}}`, () => ({ email: ADA }), 'Ada Lovelace'],
    ['an email', () => `{{data.mail.${ids.mail}.subject}}`, () => ({ slug: ids.mailbox, record_id: ids.mail }), 'Your invoice'],
    ['an appointment', () => `{{data.calendar.${ids.event}.summary}}`, () => ({ slug: 'local', source_id: 'dentist' }), 'Dentist'],
    ['a file', () => `{{data.file.${ids.file}.filename}}`, () => ({ slug: 'received', record_id: ids.file }), 'invoice.pdf'],
    ['a task', () => `{{data.task.${ids.task}.title}}`, () => ({ kind: 'task', id: ids.task }), expect.objectContaining({ title: 'Call the plumber' })],
    ['a note', () => `{{data.note.${ids.note}.title}}`, () => ({ kind: 'note', id: ids.note }), expect.objectContaining({ title: 'Paint colours' })],
    ['a commitment', () => `{{data.commitment.${ids.commitment}.statement}}`, () => ({ kind: 'commitment', id: ids.commitment }),
      expect.objectContaining({ statement: 'Send the plans' })],
    ['a project', () => `{{data.project.${ids.project}.title}}`, () => ({ kind: 'project', id: ids.project }), expect.objectContaining({ title: 'New kitchen' })],
    ['a prepared fact', () => `{{data.enrichment.contact.${ADA}.contact_timeline_rollup}}`,
      () => ({ topic: 'contact_timeline_rollup', scope: 'contact', target_id: ADA, limit: 1 }), expect.objectContaining({ interaction_count: 4 })],
    // One fact on a CRM record, under each of the names it has gone by.
    ...[`{{data.enrichment.connection.api.hubspot.deal.${DEAL}.deal_health_score}}`, `{{data.hubspot.deal.${DEAL}.enrichments.deal_health_score}}`,
      `{{data.crm.deal.${DEAL}.enrichments.deal_health_score}}`].map((ref): (typeof READ_IN_A_STEP)[number] => [`a CRM fact, as ${ref},`, () => ref,
      () => ({ topic: 'deal_health_score', scope: 'connection.api.hubspot.deal', target_id: DEAL, limit: 1 }), expect.objectContaining({ score: 71 })]),
  ];
  it.each(READ_IN_A_STEP)('%s reads as nothing by its name, and the step the warning gives reads it', async (_what, ref, args, value) => {
    const named = say(ref()), said = warning(named);
    expect(said).toContain(`${ref()} is always empty: `);
    expect(await ran(named)).toBe(NOTHING);

    const op = /\((core\.[a-z.-]+) with /u.exec(said!)?.[1], answer = /use (\{\{step\.<id>\.[^}]+\}\})\.$/u.exec(said!)?.[1];
    // It only reads: `core.contact.upsert` answers with the contact too, and writes one.
    expect(getKernelOp(op!)?.risk).toBe('read');
    for (const name of Object.keys(args())) expect(said).toContain(name);
    const read = say(answer!.replace('<id>', 'read'), { id: 'read', op, args: args() });
    expect(warning(read)).toBeUndefined();
    expect(await ran(read)).toEqual(value);
  });

  it('⛔ a memory is read only by a recipe that says it reads the memory', async () => {
    const named = say(`{{data.memory.${ids.memory}.summary}}`), run = (requires: string[]) => handleExecute(live.execution.executeDeps, {
      recipe_id: named.recipe_id, recipe: { ...named, requires }, config: {}, trigger_source: 'manual', execution_source: FROM_THE_APP } as never);
    const refused = await run([]);
    expect(JSON.stringify(refused.errors)).toContain('memory_read_permission_missing');
    expect(JSON.stringify(refused)).not.toContain('Ada likes mornings');
    expect(JSON.stringify(await run(['read_memory']))).toContain('Ada likes mornings');
  });

  it('a prepared fact is read by the guide\'s other step too, which takes its name without the braces', async () => {
    const said = { transform: 'enrichment-or-fetch', ref: `data.contact.${ADA}.contact_timeline_rollup` };
    expect(await ran(recipeOf([{ id: 'said', ...said }]))).toMatchObject({ source: 'enrichment', value: { interaction_count: 4 } });
  });
});

/** A name with a mistake in it, and the writing the check gives instead. */
describe('a name with a mistake in it reads as nothing', () => {
  const rows = { id: 'rows', transform: 'pick', source: { list: [{ 'Last Name': 'Lovelace' }], 'content-type': 'text/plain' } };
  it.each([
    ['{{step.ro-ws.list}}', undefined],
    ['{{step.rows.list[0].Last Name}}', '{{step.rows.list.0.Last Name}}'],
    ['{{step.rows.list.0["Last Name"]}}', '{{step.rows.list.0.Last Name}}'],
    ['{{step.rows.list | length}}', undefined],
    ['{{step.rows.list.[step.rows.n]}}', undefined],
    ['{{rows.con-tent.x}}', undefined],
  ])('%s', async (ref, instead) => {
    const said = warning(say(ref, rows));
    expect(said).toContain(ref);
    expect(await ran(say(ref, rows))).toBe(NOTHING);
    expect(/Write (\{\{[^}]+\}\})\.$/u.exec(said!)?.[1]).toBe(instead);
    if (instead === undefined) return;
    expect(warning(say(instead, rows))).toBeUndefined();
    expect(await ran(say(instead, rows))).toBe('Lovelace');
  });

  it('a hyphen that is really there is read, and not warned of', async () => {
    const named = say('{{step.rows.content-type}}', rows);
    expect(warning(named)).toBeUndefined();
    expect(await ran(named)).toBe('text/plain');
  });
});
