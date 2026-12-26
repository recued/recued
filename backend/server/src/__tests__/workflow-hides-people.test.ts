/** An AI step in a workflow is told nobody the server knows, whichever built-in step the record came from.
 *
 *  Settings → Privacy says so. Where a person stands in a step's answer is a table written by hand
 *  (`KERNEL_INGREDIENT_PROFILES`), and until 2026-12-25 it was wrong with every test of it green, as each test spoke
 *  the table's own names. The step that lists emails had been renamed in June, the calendar and contact steps had no
 *  entry, and a conversation's entry named fields it never answers with: an AI step over the owner's inbox was sent
 *  each sender's name and address. So the steps run here over real records, on the server's own path, and what is
 *  read is the request the AI got. */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, type RecipeDefinition } from '@recued/contracts';
import type { KernelDispatchers } from '@recued/ingredients';
import { createQuotaTracker, executeLLM, type LLMAdapter } from '@recued/llm';
import { createWarehouseEventBus } from '@recued/warehouse-events';

import { applyAutoPiiForExecution } from '../auto-pii-apply.js';
import { createContactKnownValueIndexBuilder } from '../chat-recall-index.js';
import { handleCollectionGet, handleCollectionList, handleCollectionSearch } from '../collections/collection-handler.js';
import { buildRecord, createMailCollection } from '../collections/mail/mail-collection.js';
import type { CanonicalMessage } from '../collections/mail/provider.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { handleContactResolve } from '../contact-handler.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { handleMailGet } from '../mail-get-handler.js';
import { handleMailThreadRead } from '../mail-thread-handler.js';
import { createReminderDispatchers } from '../reminders/reminder-service.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createContactStore } from '../storage/contact-store.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createTestCalendarStack } from './helpers/calendar-stack.js';
import { createServerRecipePath, type ServerRecipePath } from './helpers/server-recipe-path.js';

const NOW = Date.parse('2026-12-25T09:00:00Z');
const HOUR = 3_600_000;
const [NAME, ADDRESS, PHONE, STREET, COMPANY] = ['Ada Lindqvist', 'ada.lindqvist@nordwerk.example', '+49 30 1234567', 'Hauptstraße 5', 'Nordwerk GmbH'];
/** Someone the server does not know, and a place no contact has: found where a record has a field for them. */
const [STRANGER, STRANGERS_ADDRESS, PLACE] = ['Jonas Weber', 'jonas@weber-bau.example', 'Lindenweg 7'];
const PERSONAL = /lindqvist|nordwerk|1234567|hauptstra|weber|lindenweg/iu;

const dir = mkdtempSync(join(tmpdir(), 'workflow-hides-people-'));
let path: ServerRecipePath;
let calendar: Awaited<ReturnType<typeof createTestCalendarStack>>;
let db: Database.Database;
/** What the AI was asked, whole. */
let asked: string[];

const message = (n: number, more: Partial<CanonicalMessage>): CanonicalMessage => ({
  source_id: `m${n}`, rfc_message_id: `<CAF+XyZ_${n}@mail.Example.org>`, direction: 'inbound', from: ADDRESS, from_name: NAME,
  to: ['robin@example.org'], cc: [], subject: 'Offer', thread_id: 'T1', folder_or_label: 'INBOX', is_read: false,
  is_flagged: false, has_attachments: false, received_at: NOW - n * HOUR, body_text: '', ...more,
} as CanonicalMessage);

beforeAll(async () => {
  const now = (): number => NOW;
  db = new Database(':memory:');
  calendar = await createTestCalendarStack({ now, calendars: ['home'] });
  const mail = createMailCollection({
    db, slug: 'work', blobs: createBlobStore(dir), bus: createWarehouseEventBus(),
    gate: { addUsed: () => {}, getUsed: () => 0 } as never, provider: { start: async () => {}, stop: async () => {} } as never,
    config: () => ({ backfill_days: 3650, retention_days: 3650, quota_bytes: 64 * 1024 * 1024 }),
  });
  for (const msg of [
    message(1, { subject: `Offer for ${NAME}`, body_text: `Please send the offer to Ada.Lindqvist@Nordwerk.example, my number is ${PHONE}. ${NAME}` }),
    message(2, { direction: 'outbound', from: 'robin@example.org', from_name: 'Robin', to: [ADDRESS], cc: [ADDRESS], subject: 'Re: Offer', body_text: `Hello ${NAME}, it is on its way.` }),
    message(3, { from: STRANGERS_ADDRESS, from_name: STRANGER, thread_id: 'T2', subject: 'Tiles', body_text: 'Which tiles would you like?' }),
  ]) mail.upsert({ ...buildRecord(msg, now).record, body_inline: msg.body_text } as never);
  const registry = createCollectionRegistry();
  registry.register(mail as never);

  calendar.seed({
    source_id: 'lunch', summary: `Lunch with ${NAME}`, start_at: NOW + HOUR, location: `${PLACE}, Berlin`,
    organizer: { email: STRANGERS_ADDRESS, display_name: STRANGER },
    attendees: [{ email: ADDRESS, display_name: NAME, response_status: 'accepted' }] as never,
  });

  const contacts = createContactStore(db);
  contacts.upsertManual({ email: ADDRESS, name: NAME, phone: '+49301234567', company: COMPANY,
    mailing_address: { address1: STREET, city: 'Berlin', zip: '10115', country: 'DE' } as never }, NOW);

  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  work.writeTask({ id: 'T1', title: `Call ${NAME}`, body: `Write to ${ADDRESS}`, source_id: RECUED_BUILTIN_SOURCE_ID('task') } as never, NOW);
  const reminders = createReminderDispatchers({ store: createReminderStore(db), timeZone: () => 'Europe/Berlin', quietHours: () => ({ enabled: false }), now } as never);
  await reminders.reminderCreate({ text: `Send ${NAME} the offer`, at: NOW + 24 * HOUR } as never);

  /** A model that says back what it read, so that a result shows whether each name came home. */
  const model: LLMAdapter = {
    provider: 'anthropic',
    complete: async (_slot, messages) => {
      asked.push(messages.map(({ content }) => (typeof content === 'string' ? content : JSON.stringify(content))).join('\n'));
      const read = String(messages.at(-1)!.content);
      const rows = /^Records:\n([\s\S]*\])/u.exec(read)?.[1];
      return {
        text: rows === undefined ? read
          : JSON.stringify((JSON.parse(rows) as Array<{ key: string; value: Array<{ body: string }> }>).map(({ key, value }) =>
            ({ key, summary: value.map(({ body }) => body).join(' '), key_points: [key] }))),
        usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
      } as never;
    },
  };
  const piiKnownValues = createContactKnownValueIndexBuilder(() => contacts);
  path = createServerRecipePath({
    now,
    piiKnownValues,
    dispatchers: {
      ...calendar.stack.kernelDispatchers,
      ...createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now }),
      ...reminders,
      collectionList: (args: never) => handleCollectionList({ registry }, args),
      collectionSearch: (args: never) => handleCollectionSearch({ registry }, args),
      collectionGet: (args: never) => handleCollectionGet({ registry }, args),
      mailGet: (args: never) => handleMailGet({ registry }, args),
      mailThreadRead: (args: never) => handleMailThreadRead({ registry }, args),
      contactResolve: (args: never) => handleContactResolve({ store: contacts }, args),
    } as unknown as Partial<KernelDispatchers>,
    stand: (slug, input) => {
      const manifest = KERNEL_MANIFESTS.find((one) => one.slug === slug);
      if (manifest?.kind !== 'ai') return undefined;
      return executeLLM(manifest, input, {
        config: { slot_1: { provider: 'anthropic', model: 'any', api_key: 'none' } } as never,
        adapters: () => model, quota: createQuotaTracker(), tabProbe: async () => new Set(), piiKnownValues,
      });
    },
  });
});
beforeEach(() => { asked = []; });
afterAll(() => {
  path.close(); calendar.close(); db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** As someone writes one: a step reads, and an AI step is told what it answered. */
const over = (steps: Array<Record<string, unknown>>, ref: string): RecipeDefinition => ({
  recipe_id: 'own-workflow', version: 1, ttl: 0, metadata: { name: 'Own workflow', author: 'local', supported_platforms: [], tags: [] },
  steps: [...steps, { id: 'said', op: 'core.ai.prompt', args: { 'llm.prompt': `Who is this about?\n{{step.${ref}}}`, 'llm.output_format': 'text' } }],
  output: { render: [{ type: 'text', source: 'step.said' }] },
} as unknown as RecipeDefinition);
const mails = { id: 'mails', op: 'core.mail.email.list', args: { slug: 'work', limit: 5 } };
const events = { id: 'events', op: 'core.data.calendar.list', args: { slug: 'home', limit: 5 } };

/** The reading steps, what is handed on of their answer, and what of it must reach the owner. */
const READS: ReadonlyArray<[string, Array<Record<string, unknown>>, string, readonly string[]]> = [
  ['emails, listed', [mails], 'mails.records', [NAME, ADDRESS, STRANGER, STRANGERS_ADDRESS]],
  ['emails, listed, with all around them', [mails], 'mails', [NAME, ADDRESS]],
  ['one email of the list', [mails], 'mails.records.0', [NAME, ADDRESS, 'Ada.Lindqvist@Nordwerk.example', PHONE]],
  ['emails, searched', [{ id: 'found', op: 'core.mail.email.search', args: { slug: 'work', query: 'offer', limit: 5 } }], 'found.matches', [NAME, ADDRESS]],
  ['an email, opened', [mails, { id: 'one', op: 'core.mail.get', args: { slug: 'work', record_id: '{{step.mails.records.0.record_id}}' } }], 'one.record', [NAME, ADDRESS]],
  ['an opened email\'s text', [mails, { id: 'one', op: 'core.mail.get', args: { slug: 'work', record_id: '{{step.mails.records.0.record_id}}' } }], 'one.record.body_inline', [NAME]],
  ['a conversation', [{ id: 'thread', op: 'core.mail.thread-read', args: { slug: 'work', thread_id: 'T1' } }], 'thread.messages', [NAME, ADDRESS]],
  ['events, listed', [events], 'events.records', [NAME, PLACE, STRANGERS_ADDRESS]],
  ['events, searched', [{ id: 'found', op: 'core.data.calendar.search', args: { slug: 'home', query: 'Lunch', limit: 5 } }], 'found.matches', [NAME, PLACE]],
  ['an event, opened', [events, { id: 'one', op: 'core.data.calendar.get', args: { slug: 'home', source_id: '{{step.events.records.0.source_id}}' } }], 'one.record', [NAME, ADDRESS, PLACE, STRANGER, STRANGERS_ADDRESS]],
  ['a contact', [{ id: 'who', op: 'core.contact.resolve', args: { email: ADDRESS } }], 'who.contact', [NAME, ADDRESS, COMPANY, STREET]],
  ['tasks, listed', [{ id: 'tasks', op: 'core.work-entity.list', args: { kind: 'task', limit: 5 } }], 'tasks.entities', [NAME, ADDRESS]],
  ['reminders, which no entry of the table names', [{ id: 'mine', op: 'core.reminder.list', args: {} }], 'mine.reminders', [NAME]],
];

describe('what an AI step is told of the people in the records of a workflow', () => {
  it.each(READS)('%s: nothing, and the answer names them again', async (_what, steps, ref, back) => {
    const recipe = over(steps, ref);
    const run = await path.run(applyAutoPiiForExecution(recipe));
    expect(run.errors ?? []).toEqual([]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.length).toBeGreaterThan(40);
    expect(asked[0]!.match(PERSONAL)?.[0]).toBeUndefined();
    const shown = JSON.stringify(run.output);
    for (const real of back) expect(shown).toContain(real);
    expect(shown).not.toMatch(/pii\.|@d\d+\.invalid/u);
    // The control: unprotected, the same workflow does tell the AI.
    asked = [];
    await path.run({ ...recipe, recipe_id: 'own-workflow-raw' });
    expect(asked[0]).toMatch(PERSONAL);
  });

  it('a digest that sums up the emails of each sender tells it no sender, and lists them by their address', async () => {
    const digest = {
      recipe_id: 'own-digest', version: 1, ttl: 0, metadata: { name: 'Own digest', author: 'local', supported_platforms: [], tags: [] },
      steps: [
        mails,
        { id: 'flat', transform: 'map', array: '{{step.mails.records}}',
          expression: { source: '{{item.hot_fields.from}}', subject: '{{item.hot_fields.subject}}', body: '{{item.body_inline}}' } },
        { id: 'by_source', transform: 'group_by', array: '{{step.flat}}', field: 'source' },
        { id: 'sources', transform: 'to_list', input: '{{step.by_source}}' },
        { id: 'summary_rows', op: 'core.ai.summarize', args: { 'llm.data': '{{step.sources}}', 'llm.id_field': 'key', 'llm.focus': 'what this source covered',
          'llm.pii_fields': { key: 'email', 'value.[].source': 'email', 'value.[].subject': 'content', 'value.[].body': 'content' } } },
      ],
      output: { render: [{ type: 'json', source: 'step.summary_rows' }] },
    } as unknown as RecipeDefinition;
    const run = await path.run(applyAutoPiiForExecution(digest));
    expect(run.errors ?? []).toEqual([]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('is on its way');
    expect(asked[0]!.match(PERSONAL)?.[0]).toBeUndefined();
    expect(JSON.stringify(run.stepResults.get('summary_rows'))).toContain(ADDRESS);
    expect(JSON.stringify(run.output)).not.toMatch(/pii\.|@d\d+\.invalid/u);
  });
});
