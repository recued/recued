/** D-410 slice 12a, step 1 — the owner's stop list on the server (Purpose, §3.2; §15.6): its store beside the Contacts
 *  pause, the owner's way on and off it from a contact's page, an AI automation's add, kept and never purged (D-403's
 *  `once`), and the composed server's gate reading it from the realm's own database. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stopListSays, type IngredientManifest, type RecipeDefinition } from '@recued/contracts';

import { makeConnectionHandlers } from '../connection-handler.js';
import { handleContactUpsert, makeContactHandlers } from '../contact-handler.js';
import { handleExecute } from '../execute-handler.js';
import { createOwnerStorage } from '../owner-storage.js';
import { createConnectionCatalogBindingStore } from '../storage/connection-catalog-binding-store.js';
import { createContactStore, type ContactStore } from '../storage/contact-store.js';
import { createContactStopListStore } from '../storage/contact-stop-list-store.js';
import { createContractStore } from '../storage/contract-store.js';
import type { WsClient } from '../ws-server.js';
import { bootMailFactsServer } from './helpers/mail-facts-live-server.js';

let dir: string;
let db: Database.Database;
let contacts: ContactStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stop-list-'));
  db = new Database(join(dir, 'test.db'));
  db.pragma('journal_mode = WAL');
  contacts = createContactStore(db);
});

const servers: Array<Awaited<ReturnType<typeof bootMailFactsServer>>> = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const server of servers.splice(0)) await server.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const owner = { instance_id: null, token_instance_id: 'owner-browser' } as WsClient;
const anonymous = { instance_id: null } as WsClient;
const NOW = 1_765_500_000_000;

describe('D-410 slice 12a — the owner puts an address on the stop list, and only the owner takes it off', () => {
  it('from the contact\'s page: a paired client, an address of that contact, against the revision it read', async () => {
    const stopList = createContactStopListStore(db);
    const handlers = makeContactHandlers({ store: contacts, stopList, now: () => NOW })!.handlers;
    const { contact } = await handleContactUpsert({ store: contacts }, { email: 'ana@example.test', name: 'Ana' });
    const on = { contact: contact.contact_id!, email: 'ANA@example.test', listed: true, expected_revision: 0 };
    await expect(handlers['contact.stop_list.set'](on, anonymous)).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(handlers['contact.stop_list.set']({ ...on, email: 'someone@example.test' }, owner))
      .rejects.toMatchObject({ code: 'not_found' });
    await expect(handlers['contact.stop_list.set']({ ...on, listed: 'yes' } as never, owner))
      .rejects.toMatchObject({ code: 'bad_request' });
    await expect(handlers['contact.stop_list.set'](on, owner)).resolves.toEqual({
      email: 'ana@example.test', entry: { added_at: NOW, added_by: 'owner' }, revision: 1,
    });
    // The contact's page reads it beside the pause, for a paired client only.
    const read = { email: contact.contact_id!, include_mail_automation: true as const };
    expect((await handlers['contact.get'](read, anonymous)).stop_list).toBeUndefined();
    expect((await handlers['contact.get'](read, owner)).stop_list).toEqual([
      { email: 'ana@example.test', entry: { added_at: NOW, added_by: 'owner' }, revision: 1 },
    ]);
    // Taken off against an older read is refused; against the current one it comes off, and its row stays.
    await expect(handlers['contact.stop_list.set']({ ...on, listed: false }, owner)).rejects.toMatchObject({ code: 'conflict' });
    await expect(handlers['contact.stop_list.set']({ ...on, listed: false, expected_revision: 1 }, owner))
      .resolves.toEqual({ email: 'ana@example.test', revision: 2 });
    expect(stopList.entryOf('ana@example.test')).toBeUndefined();
    await expect(handlers['contact.stop_list.set']({ ...on, expected_revision: 1 }, owner)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('an AI automation adds a person with its case and the message that asked; a second add keeps the first', () => {
    const stopList = createContactStopListStore(db);
    const first = stopList.addByAutomation('ana@example.test', { dish_id: 'dsh_1', case_id: 'case-1',
      message: { record_id: 'mail-9', subject: 'Re: your quote', at: NOW - 60_000 } }, NOW);
    expect(first).toEqual({ email: 'ana@example.test', revision: 1, entry: { added_at: NOW, added_by: 'automation',
      dish_id: 'dsh_1', case_id: 'case-1', message: { record_id: 'mail-9', subject: 'Re: your quote', at: NOW - 60_000 } } });
    expect(stopList.addByAutomation('ana@example.test', { dish_id: 'dsh_2', case_id: 'case-2' }, NOW + 1)).toEqual(first);
    // The gate's read, from another instance over the same database.
    expect(createContactStopListStore(db).entryOf('ana@example.test')).toEqual(first.entry);
    expect(createContactStopListStore(db).entryOf('bo@example.test')).toBeUndefined();
    // The owner takes them off; a person who asks again is added again.
    expect(stopList.change('ana@example.test', false, 1, NOW + 2)).toEqual({ email: 'ana@example.test', revision: 2 });
    expect(stopList.addByAutomation('ana@example.test', { dish_id: 'dsh_1' }, NOW + 3).entry)
      .toEqual({ added_at: NOW + 3, added_by: 'automation', dish_id: 'dsh_1' });
  });

  it('is kept once and never purged (D-403): deleting an entry would let what it holds back go', () => {
    const stopList = createContactStopListStore(db);
    stopList.addByAutomation('ana@example.test', { dish_id: 'dsh_1' }, NOW);
    const storage = createOwnerStorage({ db, now: () => NOW });
    expect(storage.read().kinds.find((kind) => kind.kind === 'kept_once')).toMatchObject({ hold: 'once', items: 1 });
    return expect(storage.preview('kept_once', NOW - 30 * 86_400_000)).rejects.toMatchObject({ code: 'not_purgeable' });
  });
});

/** A pack op that sends a message nobody asked for: its terms declare outreach to the person it names. */
const OUTBOX = {
  slug: 'fixture-outbox', name: 'Outbox fixture', description: 'Follow-ups nobody asked for.', version: 1, author: 'fixture',
  kind: 'connection', category: 'data', risk_tier: 'read', input: {}, output: {},
  operations: { 'message.send': { operation_id: 'fixture/outbox.message.send', risk_tier: 'write', approval: 'never', groups: [],
    terms: [{ term: 'send', counterparty: { kind: 'person', from: [{ arg: 'to' }] }, discloses: { from: [{ arg: 'body' }] },
      measure: { kind: 'count' }, promises: { from: [{ arg: 'body' }] }, purpose: { is: 'outreach' } }] } },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://outbox.example.test', auth: { kind: 'none' },
    executes: { 'message.send': { kind: 'rest', method: 'POST', path_template: '/messages' } } } },
} as unknown as IngredientManifest;
const followUpTo = (to: string): RecipeDefinition => ({
  recipe_id: `follow-up-${to.split('@')[0]}`, version: 1, ttl: 300,
  metadata: { name: 'Follow up', description: 'Follow up on a quote.', author: 'core', supported_platforms: [] },
  variables: {}, prefetch_steps: [], output: { sidebar: [] },
  steps: [{ id: 'send', ingredient: OUTBOX.slug, connection: 'outbox',
    input: { operation: 'message.send', args: { to, body: 'Following up on my quote.' } } }],
} as unknown as RecipeDefinition);

describe('D-410 slice 12a — the composed server\'s gate reads the stop list from its own database', () => {
  it('a pack op declared outreach, run by the owner through the real execute handler, is held back for a listed'
    + ' person and sent to anyone else', async () => {
    const server = await bootMailFactsServer([], {});
    servers.push(server);
    const posted: string[] = [];
    const prior = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!url.startsWith('https://outbox.example.test')) return prior(input, init);
      posted.push(typeof init?.body === 'string' ? init.body : '');
      return new Response('{"sent":true}', { headers: { 'content-type': 'application/json' } });
    });
    server.execution.executorConfig.manifests.register(OUTBOX);
    createConnectionCatalogBindingStore(createContractStore(server.storage.db!)).bind('outbox', OUTBOX.slug, 'fixture-pack');
    const connections = makeConnectionHandlers({ store: server.app.connectionStoreRef!,
      getEncryptionKey: server.app.keys!.keyProvider('connection') } as never)!.handlers;
    await connections['collection.connection.enroll']({ kind: 'api', name: 'outbox', display_name: 'Outbox',
      config: { base_url: 'https://outbox.example.test' }, auth: { type: 'none' } } as never, undefined as never);
    for (const to of ['ana@example.test', 'bo@example.test']) server.storage.recipeStore.save(followUpTo(to), 'core', 'inline');
    createContactStopListStore(server.storage.db!).addByAutomation('ana@example.test', { dish_id: 'dsh_1', case_id: 'case-1' }, NOW);
    const run = (to: string) => handleExecute(server.execution.executeDeps, { recipe_id: followUpTo(to).recipe_id,
      execution_source: { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'fixture' } });

    const held = await run('ana@example.test');
    expect(held.success).toBe(false);
    expect(JSON.stringify(held.errors)).toContain(stopListSays('ana@example.test', { added_by: 'automation' }));
    expect(posted).toEqual([]);
    // Anyone else: the gate read the list and found nothing, so the stop list is not why it would not go.
    const free = await run('bo@example.test');
    expect(JSON.stringify(free.errors ?? [])).not.toContain('stop list');
    expect(free.success, JSON.stringify(free.errors)).toBe(true);
    expect(posted).toHaveLength(1);
  });


  it('its execute deps carry the read, which sees an entry as it is added and taken off', async () => {
    const server = await bootMailFactsServer([], {});
    servers.push(server);
    const read = server.execution.executeDeps.outreachStopListed;
    expect(read).toBeDefined();
    expect(read!('ana@example.test')).toBeUndefined();
    const stopList = createContactStopListStore(server.storage.db!);
    stopList.addByAutomation('ana@example.test', { dish_id: 'dsh_1', case_id: 'case-1' }, NOW);
    expect(read!('ana@example.test')).toEqual({ added_at: NOW, added_by: 'automation', dish_id: 'dsh_1', case_id: 'case-1' });
    stopList.change('ana@example.test', false, 1, NOW + 1);
    expect(read!('ana@example.test')).toBeUndefined();
  });
});
