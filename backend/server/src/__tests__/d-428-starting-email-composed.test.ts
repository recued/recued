/** D-428 §5.3 — the composed server asks before a write of a recipe that an email started, "Always allow" or not, until it
 *  can confirm who sent the email. `d-428-starting-email.test.ts` has the rules, with the reader handed in; here the
 *  server's own is used, so one that is no longer composed, or no longer passed on to a run, is seen. */
import {
  TRIGGER_PREAPPROVAL_ALL_WRITES, TRIGGER_PREAPPROVAL_WHOLE_RECIPE, UNCONFIRMED_SENDER_NOTES, type RecipeDefinition,
} from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createMailCollection, type MailCollection } from '../collections/mail/mail-collection.js';
import { handleExecute } from '../execute-handler.js';
import { triggerPreapprovalRecipeSha256 } from '../trigger-preapproval-rpc.js';
import { triggerEventContext } from '../triggers/event-context.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';
import { REPAIR_DESK, repairDesk, staffList } from './helpers/made-up-shop.js';

afterAll(closeComposedServers);

const JOB = 'recued-core.repair-desk.job';
/** Adds the job an email asks for. */
const TAKE_IN = {
  recipe_id: 'take-in-by-email', version: 1, ttl: 0,
  metadata: { name: 'Take in a job by email', description: 'Adds the job an email asks for.', author: 'owner', supported_platforms: [] },
  variables: { id: { type: 'string', label: 'Number' } }, prefetch_steps: [],
  steps: [{ id: 'job', op: `${JOB}.create`, args: { id: '{{config.id}}', values: { what: 'A bike', stage: 'new' } } }],
  output: { render: [{ type: 'summary', source: 'step.job' }], sidebar: [] },
} as unknown as RecipeDefinition;

const server = async () => {
  const s = await composedServer([staffList, repairDesk]);
  await s.install('staff-list'); await s.install('repair-desk');
  s.storage.recipeStore.register(TAKE_IN);
  s.storage.triggerPreapprovalStore!.grant({ trigger: { kind: 'event_trigger', trigger_id: 'trg_1' }, recipe_id: TAKE_IN.recipe_id,
    recipe_sha256: triggerPreapprovalRecipeSha256(TAKE_IN), writes: [TRIGGER_PREAPPROVAL_ALL_WRITES],
    max_per_run: TRIGGER_PREAPPROVAL_WHOLE_RECIPE, now: Date.now() });
  const mail: MailCollection = createMailCollection({
    db: s.storage.db, blobs: s.app.cacheBlobs!, bus: s.app.warehouseBus, slug: 'shop', now: () => Date.now(),
    gate: createStorageGate({ quota: 1 << 26, reservePct: 10, surface: 'd-428' }),
    provider: { kind: 'imap', slug: 'shop', accountEmail: 'shop@example.com', sendCapable: true, mutationCapable: false } as never,
    config: () => ({ backfill_days: 3650, retention_days: 3650, quota_bytes: 1 << 26 }),
  });
  s.collection.collectionRegistry.register(mail);
  const email = (id: string, check: 'pass' | 'fail' | 'unknown') => {
    mail.upsert({ record_id: `mail:${id}`, source_id: id, received_at: Date.now(), modified_at: Date.now(), body_inline: 'My bike is broken.',
      size_bytes: 18, hot_fields: { subject: 'My bike', from: 'ana@example.com', to: ['shop@example.com'], cc: [], thread_id: `t-${id}`,
        direction: 'inbound', sender_check: `v1:${check}` } } as never);
    return { platform: 'mail', slug: 'shop', entity_type: 'message', event_kind: 'created', record_id: `mail:${id}`, at: Date.now() };
  };
  /** The run a trigger starts for an event, and what the owner is then asked. */
  const run = async (id: string, event: object) => {
    const before = new Set(s.asks().map((ask) => ask.ask_id));
    const response = await handleExecute(s.execution.executeDeps, {
      recipe_id: TAKE_IN.recipe_id, config: { id }, context: triggerEventContext('trg_1', event as never), trigger_source: 'event_trigger',
      execution_source: { channel: 'reactive', actor: 'system', event_kind: 'data.mail.shop.message.created',
        source_recipe: TAKE_IN.recipe_id, trigger_id: 'trg_1' },
    } as never);
    expect(response.errors ?? [], id).toEqual([]);
    const asked = s.asks().filter((ask) => !before.has(ask.ask_id)).map((ask) =>
      Object.entries(UNCONFIRMED_SENDER_NOTES).find(([, note]) => ask.message.text.includes(note))?.[0] ?? 'asked');
    return { asked, made: s.storage.recordsStore!.ownerGet(REPAIR_DESK, 'job', id) !== null };
  };
  return { ...s, email, run };
};

let s: Awaited<ReturnType<typeof server>>;
beforeAll(async () => { s = await server(); }, 60_000);
const WENT_ON = { asked: [], made: true }, heldAs = (doubt: string) => ({ asked: [doubt], made: false });

describe('a composed server\'s run that an email started', () => {
  it('goes on for a confirmed sender and asks for any other, whose mailbox the owner may pin a check for', async () => {
    expect(await s.run('confirmed', s.email('one', 'pass'))).toEqual(WENT_ON);
    expect(await s.run('forged', s.email('two', 'fail'))).toEqual(heldAs('failed'));
    expect(await s.run('not-pinned', s.email('three', 'unknown'))).toEqual(heldAs('not_pinned'));
    s.storage.db.prepare(`INSERT INTO mail_checker_pin (address, slug, state, checker, at)
      VALUES ('shop@example.com', 'shop', 'pinned', 'mx.example.com', ?)`).run(Date.now());
    expect(await s.run('unknown', s.email('four', 'unknown'))).toEqual(heldAs('unknown'));
  });

  it('knows the email of an AI automation\'s case, by its milestone and by a record of it, and of a record such a run wrote', async () => {
    const forged = s.email('five', 'fail');
    const milestone = { platform: 'case', slug: 'dsh_1', entity_type: 'case', event_kind: 'done', record_id: 'case_1', at: Date.now() };
    s.app.bindAiAutomation!({ caseEmail: (case_id: string) => (case_id === 'case_1'
      ? { forged: false, email: { slug: forged.slug, record_id: forged.record_id } } : undefined) } as never);
    expect(await s.run('of-a-case', milestone)).toEqual(heldAs('failed'));

    const reader = s.execution.executeDeps.startingEmail!, ledger = s.storage.runRecordLedgerStore;
    const record = (id: string) => ({ kind: 'records' as const, ...REPAIR_DESK, entity: 'job', id });
    const watched = (id: string) => ({ event: { type: 'record.created', event_id: 'e', pack_ref: 'recued-core/repair-desk', kind: 'job', id } });
    ledger.stamp([{ action: 'made', record: record('by-email'), operation_id: `${JOB}.create` }],
      { run_id: 'run-1', run_kind: 'rule', at: Date.now(), starting_email: 'failed' });
    expect([reader.ofRecord('run-2', watched('by-email')), reader.ofRecord('run-2', watched('by-hand'))]).toEqual(['failed', undefined]);

    // The run a record of the case started, by what started it.
    ledger.stamp([{ action: 'made', record: record('by-case'), operation_id: `${JOB}.create` }],
      { run_id: 'case_1', run_kind: 'ai_automation', dish_id: 'dsh_1', at: Date.now() });
    ledger.keepStart('run-3', record('by-case'), Date.now());
    expect(reader.ofRecord('run-3', watched('by-case'))).toBe('failed');
  });
});
