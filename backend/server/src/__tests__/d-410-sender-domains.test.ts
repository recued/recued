/** D-410 ruling 14 (2026-12-25) — what this server knows of a sender by its own records: every domain in the contacts, with
 *  since when, and whether the owner keeps someone there (`listSenderDomains`, `ownerKeeps`), and whether they have written
 *  to an address (`wroteTo`). Over the real store and mail table, written to by the doors real writes come through: a
 *  sender's first email makes them a contact, so being on file never says the owner knows them. */
import { lookalikeDomainOf } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { createInstanceStore } from '../collections/instance-store.js';
import { createMailCollection } from '../collections/mail/mail-collection.js';
import type { CanonicalMessage, MailProvider, ProviderSyncCallback } from '../collections/mail/provider.js';
import { handleContactUpsert, makeContactHandlers } from '../contact-handler.js';
import { applyContactFileImport } from '../contact-import-file.js';
import { createContactStore, ensureContactSchema } from '../storage/contact-store.js';
import type { WsClient } from '../ws-server.js';

const closing: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const close of closing.splice(0).reverse()) await close(); });

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 25, 9);
const contacts = () => {
  const db = new Database(':memory:');
  closing.push(() => { db.close(); });
  let clock = NOW;
  const store = createContactStore(db, { now: () => clock });
  const app = makeContactHandlers({ store, now: () => clock })!.handlers;
  const OWNER_APP = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;
  return {
    db, store,
    later: (days: number) => { clock += days * DAY; },
    /** An email they sent, as the mail hook notes its people. */
    wrote: (email: string, dated = clock) => store.observe({ email, source: 'email_from', event_at: dated }, clock),
    /** The owner, in their own app. */
    saves: (email: string, more: object = {}) => app['contact.upsert']({ email, ...more } as never, OWNER_APP),
    byName: async (name: string) => (await app['contact.create_by_name']({ name } as never, OWNER_APP) as { contact: { contact_id: string } }).contact.contact_id,
    addsEmail: (contact_id: string, email: string) => app['contact.add_email']({ contact_id, email } as never, OWNER_APP),
    changesEmail: (contact_id: string, email: string) => app['contact.change_email']({ contact_id, email } as never, OWNER_APP),
    /** A recipe or an AI, under the run's own origin. */
    recipe: (email: string, more: object = {}) =>
      handleContactUpsert({ store, now: () => clock, origin_actor: 'system', origin_surface: 'engine' }, { email, ...more }),
    imports: (vcard: string) => applyContactFileImport({ store, now: () => clock }, vcard, true),
    domain: (domain: string) => store.listSenderDomains().find((row) => row.domain === domain),
  };
};
const vcard = (...lines: string[]) => ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD'].join('\r\n');

describe('whether the owner keeps a contact', () => {
  it('⛔ never because mail, a calendar, a visitor\'s form, a recipe or an AI put them on file', async () => {
    const t = contacts();
    t.wrote('mail@one.example');
    t.store.observe({ email: 'cc@two.example', source: 'email_to', event_at: NOW }, NOW);
    t.store.observe({ email: 'guest@three.example', source: 'calendar_attendee', event_at: NOW }, NOW);
    // As the booking page and an approved form write them: no stamp, and the form's name as the visitor typed it.
    await handleContactUpsert({ store: t.store }, { email: 'booked@four.example' });
    await handleContactUpsert({ store: t.store }, { email: 'form@five.example', name: 'Jo' }, { attribution_source: 'derived' });
    await t.recipe('lead@six.example', { name: 'Lee', phone: '+1 415 555 0100' });
    // A recipe or Chat the owner started runs under their name, and what it writes is not their saving.
    await handleContactUpsert({ store: t.store, origin_actor: 'user_self', origin_surface: 'engine' }, { email: 'run@eight.example', name: 'Kit' });
    // Nor does the app's own door make an owner of whoever else comes through it.
    t.store.upsertManual({ email: 'other@nine.example' }, NOW, { origin_actor: 'system', origin_surface: 'client_rpc' });
    for (const [address, domain] of [['mail@one.example', 'one.example'], ['cc@two.example', 'two.example'], ['guest@three.example', 'three.example'],
      ['booked@four.example', 'four.example'], ['form@five.example', 'five.example'], ['lead@six.example', 'six.example'], ['run@eight.example', 'eight.example'],
      ['other@nine.example', 'nine.example']] as const) {
      expect({ address, kept: t.store.ownerKeeps(address), domain: t.domain(domain)?.kept }).toEqual({ address, kept: false, domain: false });
    }
    expect(t.store.ownerKeeps('nobody@seven.example')).toBe(false);
    expect(t.store.ownerKeeps('')).toBe(false);
  });

  it('because they saved them in their app, though their first email had put them on file, and nothing was changed on the form', async () => {
    const t = contacts();
    t.wrote('ana@shop.example');
    expect(t.store.ownerKeeps('ana@shop.example')).toBe(false);
    await t.saves('ana@shop.example', { name: 'ana' });
    expect(t.store.ownerKeeps('Ana@Shop.example')).toBe(true);
    // Their site is one the owner keeps someone at, whoever else writes from it.
    t.wrote('orders@shop.example');
    expect([t.store.ownerKeeps('orders@shop.example'), t.domain('shop.example')?.kept]).toEqual([false, true]);
  });

  it('⛔ and for good: a recipe, an AI, a form or more mail that writes to the contact later takes nothing away', async () => {
    const t = contacts();
    await t.saves('ana@shop.example', { name: 'Ana Ruiz' });
    t.later(30);
    await t.recipe('ana@shop.example', { phone: '+1 415 555 0100' });
    await handleContactUpsert({ store: t.store }, { email: 'ana@shop.example', name: 'ana' }, { attribution_source: 'derived' });
    t.wrote('ana@shop.example');
    // The row's own stamp is its last writer's by now.
    expect(t.db.prepare('SELECT origin_actor, origin_surface FROM contacts').get()).toEqual({ origin_actor: 'system', origin_surface: 'system' });
    expect(t.store.ownerKeeps('ana@shop.example')).toBe(true);
  });

  it('because they made the contact by name and gave it its address, or gave one to a contact an AI had made', async () => {
    const t = contacts();
    await t.addsEmail(await t.byName('Dana Fischer'), 'dana@millbrook.example');
    expect(t.store.ownerKeeps('dana@millbrook.example')).toBe(true);
    const made = t.store.createMentionOnlyContact({ name: 'Tom Reyes' }, NOW, { origin_actor: 'system', origin_surface: 'engine' });
    await t.addsEmail(made.contact_id!, 'tom@oakline.example');
    expect(t.store.ownerKeeps('tom@oakline.example')).toBe(true);
    // Made by the owner, it stays theirs whoever finds its address.
    t.store.promoteMentionOnlyToVerified({ contact_id: await t.byName('Lena Ortiz'), email: 'lena@pine.example' }, NOW,
      { origin_actor: 'system', origin_surface: 'engine' });
    expect(t.store.ownerKeeps('lena@pine.example')).toBe(true);
    // The address changed since: the old one stays theirs, and so does its domain.
    await t.changesEmail(made.contact_id!, 'tom@oak-line.example');
    expect([t.store.ownerKeeps('tom@oak-line.example'), t.store.ownerKeeps('tom@oakline.example')]).toEqual([true, true]);
    expect([t.domain('oak-line.example')?.kept, t.domain('oakline.example')?.kept]).toEqual([true, true]);
  });

  it('because they changed the address of one that mail had made', async () => {
    const t = contacts();
    const { contact_id } = t.wrote('tom@oakline.example');
    await t.changesEmail(contact_id!, 'tom@oak-line.example');
    expect(t.store.ownerKeeps('tom@oak-line.example')).toBe(true);
  });

  it('because their own list holds them: a file they import, their address book, the CRM people they brought in', () => {
    const t = contacts();
    t.wrote('bob@harbor.example');
    t.imports(vcard('FN:Bob Smith', 'EMAIL:bob@harbor.example'));
    t.imports(vcard('FN:Mia Lang', 'EMAIL:mia@tilia.example'));
    t.store.createImportedContact({ email: 'kim@book.example', name: 'Kim', source: 'contact_book' }, NOW);
    t.store.createImportedContact({ email: 'lou@crm.example', name: 'Lou', source: 'crm_import' }, NOW);
    // In the address book, though an email had put them on file first: the row keeps how it was made.
    const { contact_id } = t.wrote('sam@cobalt.example');
    t.store.upsertContactAttribute({ contact_id: contact_id!, kind: 'name', value: 'Sam Whitlock', source: 'contact_book', source_id: 'google-1', as_of: NOW }, NOW);
    for (const address of ['bob@harbor.example', 'mia@tilia.example', 'kim@book.example', 'lou@crm.example', 'sam@cobalt.example']) {
      expect({ address, kept: t.store.ownerKeeps(address), domain: t.domain(address.split('@')[1]!)?.kept })
        .toEqual({ address, kept: true, domain: true });
    }
    // An import never reads as typed by the owner, which its text is not (D-177 N.11).
    expect(t.db.prepare("SELECT DISTINCT origin_surface FROM contacts WHERE email IN ('bob@harbor.example', 'mia@tilia.example')").all())
      .toEqual([{ origin_surface: 'system' }]);
  });

  it('two contacts the owner says are one person are both kept when either is', async () => {
    for (const saved of ['jonas@tilia.example', 'jonas@weber.example']) {
      const t = contacts();
      t.wrote('jonas@tilia.example');
      t.wrote('jonas@weber.example');
      await t.saves(saved);
      t.store.setMergedInto([t.store.get('jonas@weber.example')!], 'jonas@tilia.example', NOW);
      expect({ saved, kept: ['jonas@tilia.example', 'jonas@weber.example'].map((address) => t.store.ownerKeeps(address)) })
        .toEqual({ saved, kept: [true, true] });
      expect([t.domain('tilia.example')?.kept, t.domain('weber.example')?.kept]).toEqual([true, true]);
    }
    // Merged while neither was, and saved since: the one left standing answers for both.
    const t = contacts();
    t.wrote('jonas@tilia.example');
    t.wrote('jonas@weber.example');
    t.store.setMergedInto([t.store.get('jonas@weber.example')!], 'jonas@tilia.example', NOW);
    expect([t.store.ownerKeeps('jonas@weber.example'), t.domain('weber.example')?.kept]).toEqual([false, false]);
    await t.saves('jonas@tilia.example');
    expect([t.store.ownerKeeps('jonas@weber.example'), t.domain('weber.example')?.kept]).toEqual([true, true]);
  });

  it('for the contacts of a server that had no such mark yet, once: those its rows still show the owner saved', async () => {
    const t = contacts();
    await t.saves('app@one.example', { name: 'App' });
    await t.saves('client@two.example', { relationship: 'client' });
    await t.recipe('client@two.example', { phone: '+1 415 555 0100' });
    t.imports(vcard('FN:Bob Smith', 'EMAIL:file@three.example'));
    t.wrote('mail@four.example');
    await t.recipe('lead@five.example', { name: 'Lee' });
    await handleContactUpsert({ store: t.store }, { email: 'booked@six.example' });
    await handleContactUpsert({ store: t.store }, { email: 'form@seven.example', name: 'Jo' }, { attribution_source: 'derived' });
    const kept = () => t.store.listSenderDomains().filter((row) => row.kept).map((row) => row.domain).sort();
    const before = kept();
    t.db.exec('ALTER TABLE contacts DROP COLUMN owner_saved_at');
    ensureContactSchema(t.db);
    expect(before).toEqual(['one.example', 'three.example', 'two.example']);
    expect(kept()).toEqual(before);
    // Once: what a recipe wrote since is not taken for the owner's at the next start.
    t.db.prepare("UPDATE contacts SET origin_actor = 'user_self', origin_surface = 'client_rpc' WHERE email = 'lead@five.example'").run();
    ensureContactSchema(t.db);
    expect(kept()).toEqual(before);
  });
});

describe('since when a domain is here', () => {
  it('by the earliest date its emails give and by this server\'s own clock, over every address of it', () => {
    const t = contacts();
    t.wrote('new@acme.example', NOW - 2 * DAY);
    t.later(10);
    t.wrote('old@ACME.example', NOW - 900 * DAY);
    expect(t.domain('acme.example')).toEqual({ domain: 'acme.example', first_seen: NOW - 900 * DAY, added_at: NOW, kept: false });
  });

  it('a contact\'s second address counts from when it was added; one with no address has no domain', async () => {
    const t = contacts();
    const { contact_id } = t.wrote('ana@shop.example', NOW - 50 * DAY);
    t.later(3);
    t.store.upsertContactAlias({ contact_id: contact_id!, kind: 'email_alias', alias_pattern: 'ana@home.example', source: 'user_confirmed' }, NOW + 3 * DAY);
    await t.byName('Dana Fischer');
    expect(t.store.listSenderDomains().sort((a, b) => a.domain.localeCompare(b.domain))).toEqual([
      { domain: 'home.example', first_seen: NOW + 3 * DAY, added_at: NOW + 3 * DAY, kept: false },
      { domain: 'shop.example', first_seen: NOW - 50 * DAY, added_at: NOW, kept: false },
    ]);
  });

  it('⛔ a stranger at a copied domain is seen on their first email and after, until the owner saves them (it was never seen)', async () => {
    const t = contacts();
    t.wrote('billing@paypal.example', NOW - 40 * DAY);
    t.later(40);
    t.wrote('billing@paypa1.example');
    const taken = () => lookalikeDomainOf('paypa1.example', t.store.listSenderDomains());
    expect(taken()).toBe('paypal.example');
    t.later(5);
    t.wrote('billing@paypa1.example');
    await t.recipe('billing@paypa1.example', { name: 'Billing' });
    expect(taken()).toBe('paypal.example');
    expect(lookalikeDomainOf('paypal.example', t.store.listSenderDomains())).toBeUndefined();
    await t.saves('billing@paypa1.example');
    expect(taken()).toBeUndefined();
  });
});

describe('whether the owner has written to an address', () => {
  const ME = 'me@owner.example';
  const mailbox = async () => {
    const db = new Database(':memory:');
    let push: ProviderSyncCallback | null = null;
    const provider: MailProvider = {
      kind: 'imap', slug: 'work', sendCapable: false, mutationCapable: false, accountEmail: ME,
      async connect() {}, async initialScan() {}, async close() {},
      async startSync(cb) { push = cb; return async () => { push = null; }; },
      health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
      async send() { throw new Error('nothing is sent here'); },
    };
    const instances = createInstanceStore({ db });
    instances.upsert({ platform: 'mail', slug: 'work', adapter_type: 'imap', config: { account_email: ME }, caps: {}, auth_state: 'healthy', last_synced_at: null } as never);
    const collection = createMailCollection({
      db, bus: createWarehouseEventBus(), slug: 'work', provider, instances, now: () => NOW,
      gate: createStorageGate({ quota: 1e8, reservePct: 10, surface: 'collection:mail:work' }),
      config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 1e8 }),
    } as never);
    await collection.sync.start();
    closing.push(async () => { await collection.close(); db.close(); });
    let made = 0;
    const stored = async (message: Partial<CanonicalMessage>) => {
      const source_id = `m-${made += 1}`;
      await push!({ kind: 'created', source_id, message: {
        source_id, from: ME, to: ['ana@shop.example'], cc: [], subject: 'Hello', thread_id: source_id, folder_or_label: 'Sent', direction: 'outbound',
        is_read: true, is_flagged: false, has_attachments: false, received_at: NOW, rfc_message_id: `<${source_id}@owner.example>`,
        body_text: 'Hello.', attachments: [], reply_automation: 'unmarked', ...message,
      } as CanonicalMessage });
    };
    return { collection, stored };
  };

  it('when an email went out to it from this mailbox, to it alone, among others or in copy, in any spelling', async () => {
    const t = await mailbox();
    expect(t.collection.wroteTo('ana@shop.example')).toBe(false);
    await t.stored({ to: ['Bo <bo@else.example>', 'Ana Ruiz <Ana@Shop.example>'] });
    await t.stored({ to: ['x@else.example'], cc: ['cy.o\'neil+work@third.example'] });
    for (const address of ['ana@shop.example', 'ANA@shop.example', 'Ana Ruiz <ana@shop.example>', 'bo@else.example', 'cy.o\'neil+work@third.example']) {
      expect({ address, wrote: t.collection.wroteTo(address) }).toEqual({ address, wrote: true });
    }
  });

  it('⛔ never for an address that only wrote, stands in a text, or is part of another', async () => {
    const t = await mailbox();
    await t.stored({ from: 'ana@shop.example', to: [ME], direction: 'inbound', folder_or_label: 'INBOX' });
    await t.stored({ from: 'cy@third.example', to: [ME], cc: ['dee@fourth.example'], direction: 'inbound', folder_or_label: 'INBOX' });
    await t.stored({ to: ['bo@else.example'], subject: 'About eve@fifth.example', body_text: 'Write to eve@fifth.example.' });
    await t.stored({ to: ['mary.ann@else.example', 'ann@else.example.org'] });
    // A draft nobody has sent, which an AI may have written.
    await t.stored({ to: ['fay@sixth.example'], direction: 'draft', folder_or_label: 'Drafts' });
    for (const address of ['ana@shop.example', 'cy@third.example', 'dee@fourth.example', 'eve@fifth.example', 'ann@else.example',
      'fay@sixth.example', ME, 'nobody', '', '@', '"']) {
      expect({ address, wrote: t.collection.wroteTo(address) }).toEqual({ address, wrote: false });
    }
  });

  it('⛔ nor for one only a program has answered on its own, until the owner writes too', async () => {
    const t = await mailbox();
    await t.stored({ reply_automation: 'automatic' });
    expect(t.collection.wroteTo('ana@shop.example')).toBe(false);
    await t.stored({});
    expect(t.collection.wroteTo('ana@shop.example')).toBe(true);
  });

  it('⛔ nor for one that a stranger\'s email, written as from the owner, was sent to', async () => {
    const t = await mailbox();
    // It came in: its From is the stranger's word (D-417).
    await t.stored({ to: [ME], cc: ['eve@fifth.example'], direction: 'inbound', folder_or_label: 'INBOX' });
    expect(t.collection.wroteTo('eve@fifth.example')).toBe(false);
  });
});
