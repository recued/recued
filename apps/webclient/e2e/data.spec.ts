import { handleContactMergeConfirm, handleContactMergeList, handleContactMergeSplit } from '../../../backend/server/src/contact-merge-handler.js';
import type { ContactMergeSplitRequest, RecordsImportUndoRow, RecordsImportUndoSummary, RecordsImportUndoTarget } from '@recued/contracts';
import Database from 'better-sqlite3';
import { createContactStore } from '../../../backend/server/src/storage/contact-store.js';
import { createProactiveHistoryStore } from '../../../backend/server/src/storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../../../backend/server/src/storage/proactive-proposal-store.js';
import { handleContactGet, handleContactList, handleContactSearchLocal } from '../../../backend/server/src/contact-handler.js';
import { applyContactFileImport, planContactFileImport } from '../../../backend/server/src/contact-import-file.js';
import { parseContactFile } from '../../../backend/server/src/contact-import-parse.js';
import { readFile } from 'node:fs/promises';
import type { ContactImportFileApplyChanges, ContactImportOccasionSelection, YoursCommand, YoursSnapshot } from '@recued/contracts';
import { installProjectOverviewFixture } from './helpers/project-overview-fixture.js';
import { installTaskNoteSourceFixture } from './helpers/task-note-source-fixture.js';
import { installCommitmentWorkspaceFixture } from './helpers/commitment-workspace-fixture.js';
import { installDocumentSearchFixture } from './helpers/document-content-search-fixture.js';
import { expect, test, type Page } from '@playwright/test';
import { openRecordsManagement, recordsResultRows } from './helpers/records.js';
import { installSearchEverywhereFixture } from './helpers/search-everywhere-fixture.js';
import type { ContactRecord, MailFactRow, MailFactRowsCursor, MailFactRowsQuery, MailFactSenderDismissal, MailFactSendersResult, ReminderView, WorkEntity } from '@recued/contracts';
import type { MailTemplate, MailTemplatePreviewRequest, MailTemplatePreviewResult, MailTemplateUpdateRequest } from '@recued/contracts';
import {
  DATA_DETAIL_HEADING, HARNESS_URL, SHARED_PROVENANCE, SHARED_PROVENANCE_DETAIL,
  SHARED_PROVENANCE_PRIMARY, SHARED_REFERENCE, SHARED_REFERENCE_ID, installFullAppHooks,
} from './helpers/full-app.js';

/**
 * Data browser journeys against the deterministic full-app harness.
 * Shares the app boot and uncaught-page-error gates with full-app.spec.ts.
 * Included in e2e:webclient:full and the standard webclient Playwright config.
 */
const DATA_TAB = 'data-recued-data-route-tab';
const DATA_CONTACT_ROW = 'data-recued-data-contact-row';
const DATA_CONTACT_DETAIL_HEADING = 'data-recued-data-contact-detail-heading';
const DATA_CONTACT_LOAD_MORE = 'data-recued-data-contact-load-more';
const DATA_CONTACT_DISCARD_GUARD = 'data-recued-data-contact-discard-guard';
const DATA_CONTACT_DISCARD_KEEP = 'data-recued-data-contact-discard-keep';
const DATA_CONTACT_DISCARD_COMMIT = 'data-recued-data-contact-discard-commit';
const DATA_CONTACT_IMPORT = 'data-recued-data-contact-import';
const DATA_CONTACT_IMPORT_RESULT =
  'data-recued-data-contact-import-result';
const DATA_CONTACT_SCAN = 'data-recued-data-contact-scan';
const DATA_SCAN_RESULT = 'data-recued-data-scan-result';
const DATA_MERGE_RESULT = 'data-recued-data-merge-result';
const DATA_WORK_ENTITY_LOAD_MORE = 'data-recued-data-work-entity-load-more';
const DATA_WORK_ENTITY_DISCARD_GUARD =
  'data-recued-data-work-entity-discard-guard';
const DATA_WORK_ENTITY_DISCARD_KEEP =
  'data-recued-data-work-entity-discard-keep';
const DATA_WORK_ENTITY_DISCARD_COMMIT =
  'data-recued-data-work-entity-discard-commit';
const DATA_FORM_RESPONSE_LOAD_MORE = 'data-recued-data-form-response-load-more';
const DATA_FORM_RESPONSE_DETAIL_HEADING =
  'data-recued-data-form-response-detail-heading';
const DATA_FORM_RESPONSE_VALUES = 'data-recued-data-form-response-values';
const DATA_FORM_RESPONSE_EMAIL = 'data-recued-data-form-response-email';
const DATA_FORM_RESPONSE_STATE = 'data-recued-data-form-response-state';
const DATA_FORM_RESPONSE_DISCARD_GUARD =
  'data-recued-data-form-response-discard-guard';
const DATA_FORM_RESPONSE_DISCARD_KEEP =
  'data-recued-data-form-response-discard-keep';
const DATA_FORM_RESPONSE_DISCARD_COMMIT =
  'data-recued-data-form-response-discard-commit';
const DATA_MEMORY_COMPOSE_DISCARD_GUARD =
  'data-recued-memory-compose-discard-guard';
const DATA_MEMORY_COMPOSE_DISCARD_KEEP =
  'data-recued-memory-compose-discard-keep';
const DATA_MEMORY_COMPOSE_DISCARD_COMMIT =
  'data-recued-memory-compose-discard-commit';
const DATA_MEMORY_IMPORT_DISCARD_GUARD =
  'data-recued-memory-import-discard-guard';
const DATA_MEMORY_IMPORT_DISCARD_KEEP =
  'data-recued-memory-import-discard-keep';
const DATA_MEMORY_IMPORT_DISCARD_COMMIT =
  'data-recued-memory-import-discard-commit';
const DATA_MEMORY_DETAIL_HEADING = 'data-recued-memory-detail-heading';
const DATA_FORM_RESPONSE_RUN = 'data-recued-data-form-response-run';
const DATA_FORM_RESPONSE_RUN_PICKER =
  'data-recued-data-form-response-run-picker';
const DATA_COLLECTION_SLUG = 'data-collection-slug';
const DATA_COLLECTION_RECORD = 'data-collection-record';
const DATA_DOWNLOAD_FILE = 'data-recued-data-download-file';

const installFileDetailFixture = async (page: Page, failures = 0): Promise<void> => {
  await page.addInitScript(({ failures }) => {
    const record = { record_id: `file:${'1'.repeat(32)}`, source_id: 'file-detail-fixture',
      received_at: 1_700_000_000_000, modified_at: 1_700_000_000_000, size_bytes: 16,
      hot_fields: { filename: 'Quarterly planning.txt', mime_type: 'text/plain' }, body_inline: 'Planning details.' };
    let remaining = failures;
    Object.assign(window, { __connectionsFixture: async (method: string, raw: unknown) => {
      const args = raw as { platform?: string } | undefined;
      if (method === 'collection.listInstances') return { result: { instances: [] } };
      if (method === 'data.file.attachments.list') return { result: { files: [{ file_id: record.record_id,
        filename: record.hot_fields.filename, mime_type: record.hot_fields.mime_type, size: record.size_bytes,
        media_class: 'document', selection_revision: 'a'.repeat(64) }] } };
      if (method === 'collection.list' && args?.platform === 'file') return { result: { records: [record] } };
      if (method === 'collection.get' && args?.platform === 'file') {
        if (failures) await new Promise(resolve => setTimeout(resolve, 750));
        return remaining-- > 0 ? { error: { code: 'unavailable', message: 'File record detail is temporarily unavailable.' } }
          : { result: { record } };
      }
      return undefined;
    } });
  }, { failures });
};

type ReminderWriteOutcome = 'success' | 'refused' | 'error';
type ReminderReadOutcome = 'current' | 'missing' | 'error';
declare global { interface Window {
  __reminderFocus: {
    reads: number;
    writes: { method: string; args: { reminder_id: string; at?: number } }[];
    waitingForRead: boolean;
    releaseWrite(outcome: ReminderWriteOutcome): void;
    releaseRead(outcome: ReminderReadOutcome): void;
  };
} }

/** Held replies exercise the real Data route's repaint and focus capture. */
const openReminderFocusFixture = async (page: Page, holdRead = false): Promise<void> => {
  await page.addInitScript(({ holdRead }) => {
    type Reply = { result?: unknown; error?: { code: string; message: string } };
    let reminder: ReminderView = {
      reminder_id: 'rem_1', text: 'Call the dentist', at: Date.UTC(2030, 9, 16, 19),
      when: 'Wednesday 16 October at 7:00 PM', state: 'pending', delivered_at: null, time_zone: 'UTC',
    };
    const neighbor: ReminderView = { ...reminder, reminder_id: 'rem_2', text: 'Read a book' };
    const history: ReminderView = { ...reminder, reminder_id: 'rem_0', text: 'Stretch', state: 'delivered', delivered_at: reminder.at };
    let write: { method: string; args: { reminder_id: string; at?: number }; resolve: (reply: Reply) => void } | null = null;
    let read: ((reply: Reply) => void) | null = null;
    const listed = (): Reply => ({ result: {
      reminders: [...(reminder.state === 'pending' ? [reminder] : []), neighbor],
      count: reminder.state === 'pending' ? 2 : 1,
      delivered: [history, ...(reminder.state !== 'pending' ? [reminder] : [])],
    } });
    const fixture: Window['__reminderFocus'] = {
      reads: 0, writes: [], waitingForRead: false,
      releaseWrite(outcome) {
        if (write === null) throw new Error('No reminder write is waiting.');
        const pending = write; write = null;
        if (outcome === 'error') {
          pending.resolve({ error: { code: 'unavailable', message: 'Fixture reminder request interrupted.' } });
        } else if (pending.method === 'reminder.update') {
          if (outcome === 'success') reminder = { ...reminder, at: pending.args.at!, when: 'Moved to the chosen time' };
          pending.resolve({ result: { updated: outcome === 'success', reminder: { ...reminder }, message: outcome === 'success' ? 'Reminder time changed.' : 'Reminder time could not be changed.' } });
        } else {
          if (outcome === 'success') reminder = { ...reminder, state: 'cancelled' };
          pending.resolve({ result: { cancelled: outcome === 'success', reminder: { ...reminder }, message: outcome === 'success' ? 'Reminder cancelled.' : 'Reminder could not be cancelled.' } });
        }
      },
      releaseRead(outcome) {
        if (read === null) throw new Error('No reminder read is waiting.');
        const resolve = read; read = null; fixture.waitingForRead = false;
        if (outcome === 'missing') reminder = { ...reminder, state: 'delivered', delivered_at: reminder.at };
        resolve(outcome === 'error'
          ? { error: { code: 'unavailable', message: 'Fixture reminder list interrupted.' } }
          : listed());
      },
    };
    window.__reminderFocus = fixture;
    Object.assign(window, { __connectionsFixture: async (method: string, args: { reminder_id: string; at?: number }) => {
      if (method === 'reminder.list') {
        fixture.reads += 1;
        if (holdRead && fixture.writes.length > 0) return new Promise<Reply>(resolve => { read = resolve; fixture.waitingForRead = true; });
        return listed();
      }
      if (method === 'reminder.update' || method === 'reminder.cancel') {
        fixture.writes.push({ method, args });
        return new Promise<Reply>(resolve => { write = { method, args, resolve }; });
      }
      return undefined;
    } });
  }, { holdRead });
  await page.goto(`${HARNESS_URL}?reminder_focus=1#data/reminder`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.locator('[data-recued-reminders]')).toContainText('Call the dentist');
};

const startReminderWrite = async (page: Page, action: 'save' | 'cancel', scripted = false): Promise<void> => {
  const row = page.locator('.reminders-row[data-reminder-id="rem_1"]');
  await row.getByRole('button', { name: action === 'save' ? 'Edit reminder' : 'Cancel', exact: true }).click();
  if (action === 'save') await row.locator('[data-recued-reminders-field="at"]').fill('2030-10-17T20:30');
  const button = row.getByRole('button', { name: action === 'save' ? 'Save' : 'Cancel it', exact: true });
  if (scripted) {
    await page.locator('[data-recued-account-menu-trigger]').focus();
    await button.evaluate(node => (node as HTMLButtonElement).click());
  } else {
    await button.focus();
    await page.keyboard.press('Enter');
  }
  await expect.poll(() => page.evaluate(() => window.__reminderFocus.writes.length)).toBe(1);
};

const expectReminderWrite = async (page: Page, action: 'save' | 'cancel'): Promise<void> => {
  expect(await page.evaluate(() => window.__reminderFocus.writes)).toEqual([{
    method: action === 'save' ? 'reminder.update' : 'reminder.cancel',
    args: { reminder_id: 'rem_1', ...(action === 'save' ? { at: Date.UTC(2030, 9, 17, 20, 30) } : {}) },
  }]);
};

type MailFactsPageReply = 'page' | 'empty' | 'missing-email' | 'duplicates' | 'error';
declare global { interface Window {
  __mailFactsPaging: {
    queries: MailFactRowsQuery[];
    pending: boolean;
    release(reply: MailFactsPageReply): void;
  };
} }

const openMailFactsPagingFixture = async (
  page: Page, failure: 'initial' | 'first-append' | 'third-page' = 'third-page',
): Promise<void> => {
  await page.addInitScript(({ failure }) => {
    type Reply = { result?: unknown; error?: { code: string; message: string } };
    const cursor = (id: string): MailFactRowsCursor => ({ email_at: id === 'a' ? 3000 : 2000, slug: 'work', record_id: `mail:${id}` });
    const row = (id: string): MailFactRow => ({
      fact: {
        fact_id: id, type: 'shipment', template_id: null, email: { slug: 'work', record_id: `mail:${id}` },
        email_at: id === 'a' ? 3000 : id === 'b' ? 2000 : 1000, position: 0, identity_keys: [], thing_id: null,
        variables: { carrier: 'UPS', tracking_number: `1Z-${id}`, state: 'in_transit' },
        passes: { carrier: 'standard', tracking_number: 'standard', state: 'standard' },
        data: { parcel: id }, missing: [], refused: [], complete: true, source_hash: `fixture-${id}`, revision: 1, created_at: 1,
      },
      email: { slug: 'work', record_id: `mail:${id}`, from: 'parcels@example.test', subject: `Parcel ${id}`, at: id === 'a' ? 3000 : id === 'b' ? 2000 : 1000 },
      thing: null, of_email: { index: 1, count: 1 }, runs: [],
    });
    let failed = false;
    let pending: { resolve: (reply: Reply) => void; query: MailFactRowsQuery } | null = null;
    const fixture: Window['__mailFactsPaging'] = {
      queries: [], pending: false,
      release(reply) {
        if (pending === null) throw new Error('No mail facts page is waiting.');
        const { resolve, query } = pending; pending = null; fixture.pending = false;
        if (reply === 'error') resolve({ error: { code: 'unavailable', message: 'Fixture page interrupted.' } });
        else if (reply === 'empty') resolve({ result: { rows: [] } });
        else if (reply === 'missing-email') resolve({ result: { rows: [{ ...row('c'), email: null }] } });
        else if (reply === 'duplicates') resolve({ result: { rows: [row('a'), row('b')] } });
        else resolve({ result: query.before === undefined ? { rows: [row('a')], next_cursor: cursor('a') }
          : { rows: [row('b'), row('c')] } });
      },
    };
    window.__mailFactsPaging = fixture;
    Object.assign(window, { __connectionsFixture: async (method: string, query: MailFactRowsQuery) => {
      if (method === 'mail_fact.template.list') return { result: { templates: [] } };
      if (method === 'mail_fact.type.list') return { result: { types: [] } };
      if (method !== 'mail_fact.facts.list') return undefined;
      fixture.queries.push(structuredClone(query));
      if (query.type === 'bill') return { result: { rows: [row('filtered')] } };
      const shouldFail = failure === 'initial' ? query.before === undefined
        : query.before?.record_id === (failure === 'first-append' ? 'mail:a' : 'mail:b');
      if (shouldFail) {
        if (!failed) { failed = true; return { error: { code: 'unavailable', message: 'Fixture page interrupted.' } }; }
        return new Promise<Reply>(resolve => { pending = { resolve, query }; fixture.pending = true; });
      }
      return { result: query.before === undefined ? { rows: [row('a')], next_cursor: cursor('a') }
        : { rows: [row('b')], next_cursor: cursor('b') } };
    } });
  }, { failure });
  await page.goto(`${HARNESS_URL}?mail_facts_paging=1#data/mail_fact`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const host = page.locator('[data-recued-mail-facts]');
  if (failure !== 'initial') {
    await expect(host.locator('[data-recued-mail-fact-row]')).toHaveCount(1);
    if (failure === 'third-page') {
      await host.getByRole('button', { name: 'Load more', exact: true }).click();
      await expect(host.locator('[data-recued-mail-fact-row]')).toHaveCount(2);
    }
    await host.getByRole('button', { name: 'Load more', exact: true }).click();
  }
  await expect(host.getByRole('alert')).toContainText('Fixture page interrupted.');
};

const openMailFactsWorkspaceFixture = async (page: Page, destination: 'email' | 'run'): Promise<void> => {
  await page.addInitScript(() => {
    const rows: MailFactRow[] = Array.from({ length: 34 }, (_, index) => {
      const id = `shipment-${index + 1}`;
      const at = Date.UTC(2026, 8, 20, 10) - index * 3_600_000;
      const email = { slug: 'work', record_id: index === 26 ? 'mail-1' : `mail:${id}` };
      const subject = index === 26 ? 'Quarterly planning' : `Parcel ${index + 1}`;
      const variables = { carrier: 'West Freight', tracking_number: `1Z-${id}`, state: 'in_transit' };
      return {
        fact: {
          fact_id: id, type: 'shipment', template_id: null, email, email_at: at, position: 0, identity_keys: [],
          thing_id: id, variables, passes: { tracking_number: 'standard' }, data: { parcel: id },
          missing: [], refused: [], complete: true, source_hash: id, revision: 1, created_at: at,
        },
        email: { ...email, from: 'lead@example.com', subject, at },
        thing: {
          thing_id: id, type: 'shipment', identity_keys: [], variables, passes: {}, variable_email_at: {},
          last_email_at: at, missing: [], complete: true, created_at: at, updated_at: at,
        },
        of_email: { index: 1, count: 1 },
        runs: index === 26 ? [{
          trigger_id: 'shipment-review', recipe_id: 'calendar/schedule-review', recipe_name: 'Schedule customer review',
          run_id: 'run-verify', outcome: 'completed', status: 'succeeded', at,
        }] : [],
      };
    });
    const next = rows[19]!.fact;
    Object.assign(window, { __connectionsFixture: async (method: string, query: MailFactRowsQuery) => {
      if (method === 'mail_fact.template.list') return { result: { templates: [] } };
      if (method === 'mail_fact.type.list') return { result: { types: [] } };
      if (method !== 'mail_fact.facts.list') return undefined;
      if (query.before !== undefined) return { result: { rows: rows.slice(20) } };
      return { result: { rows: rows.slice(0, 20), next_cursor: { ...next.email, email_at: next.email_at } } };
    } });
  });
  const fixture = destination === 'email' ? 'connection=source-answer' : 'journey=verification';
  await page.goto(`${HARNESS_URL}?${fixture}#data/mail_fact/facts`);
  await page.waitForFunction(() => window.__app?.ready === true);
};

const retryMailFactsPage = async (page: Page): Promise<void> => {
  const before = await page.evaluate(() => window.__mailFactsPaging.queries.length);
  const retry = page.locator('[data-recued-mail-facts-focus="retry"]');
  await retry.focus(); await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__mailFactsPaging.pending)).toBe(true);
  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click(); });
  await expect.poll(() => page.evaluate(() => window.__mailFactsPaging.queries.length)).toBe(before + 1);
};

type MailSendersReply = 'populated' | 'empty' | 'dismissed' | 'error';
declare global { interface Window {
  __mailSendersRecovery: {
    reads: number;
    writes: MailFactSenderDismissal[];
    pending: number;
    release(reply: MailSendersReply): void;
  };
} }

const openMailSendersRecoveryFixture = async (page: Page, ready = false): Promise<void> => {
  await page.addInitScript(({ ready }) => {
    type Reply = { result?: unknown; error?: { code: string; message: string } };
    let pending: ((reply: Reply) => void) | null = null;
    let dismissed = false;
    const listed = (reply: Exclude<MailSendersReply, 'error'>): MailFactSendersResult => ({
      senders: reply === 'populated' && !dismissed ? [{
        address: 'news@club.example.test', count: 3, subjects: [{ subject: 'Club news', count: 3 }],
        newest: { slug: 'work', record_id: 'mail:9', from: 'news@club.example.test', subject: 'Club news', at: 1 },
      }] : [],
      dismissed: dismissed ? ['news@club.example.test'] : reply === 'dismissed' ? ['old@club.example.test'] : [],
      days: 30, scanned: 40,
    });
    const interrupted: Reply = { error: { code: 'unavailable', message: 'Fixture sender count interrupted.' } };
    const fixture: Window['__mailSendersRecovery'] = {
      reads: 0, writes: [], pending: 0,
      release(reply) {
        if (pending === null) throw new Error('No sender read is waiting.');
        const resolve = pending; pending = null; fixture.pending = 0;
        resolve(reply === 'error' ? interrupted : { result: listed(reply) });
      },
    };
    window.__mailSendersRecovery = fixture;
    Object.assign(window, { __connectionsFixture: async (method: string, args: MailFactSenderDismissal) => {
      if (method === 'mail_fact.facts.list') return { result: { rows: [] } };
      if (method === 'mail_fact.template.list') return { result: { templates: [] } };
      if (method === 'mail_fact.type.list') return { result: { types: [] } };
      if (method === 'mail_fact.senders.list') {
        fixture.reads += 1;
        if (fixture.reads === 1) return ready ? { result: listed('populated') } : interrupted;
        if (ready && fixture.reads === 2 && fixture.writes.length > 0) return interrupted;
        return new Promise<Reply>(resolve => { pending = resolve; fixture.pending = 1; });
      }
      if (method === 'mail_fact.senders.dismiss') {
        fixture.writes.push(structuredClone(args)); dismissed = args.dismissed;
        return { result: args };
      }
      return undefined;
    } });
  }, { ready });
  await page.goto(`${HARNESS_URL}?mail_senders_recovery=1#data/mail_fact/senders`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const host = page.locator('[data-recued-mail-facts="senders"]');
  if (ready) await expect(host.locator('[data-recued-mail-fact-sender]')).toHaveCount(1);
  else {
    await expect(host.getByRole('alert')).toContainText('Fixture sender count interrupted.');
    await expect(host.getByText('Loading…', { exact: true })).toHaveCount(0);
    await expect(host.getByText('Counting your mail…', { exact: true })).toHaveCount(0);
  }
};

const retryMailSendersRead = async (page: Page): Promise<void> => {
  const before = await page.evaluate(() => window.__mailSendersRecovery.reads);
  const retry = page.locator('[data-recued-mail-facts-focus="snd:retry"]');
  await retry.focus(); await page.keyboard.press('Enter');
  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click(); });
  await expect.poll(() => page.evaluate(() => window.__mailSendersRecovery.pending)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__mailSendersRecovery.reads)).toBe(before + 1);
};

installFullAppHooks();

test.describe('Standalone Notes reader', () => {
  test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });
  type ClipboardWindow = Window & { __noteCopies: string[]; __holdNoteCopy: boolean; __releaseNoteCopy?: () => void };
  const note = (id: string, title: string, body: string, source_id = 'recued.note'): Extract<WorkEntity, { _kind: 'note' }> => ({
    _kind: 'note', id, title, body, source_id, sync_state: 'live', conflict_policy: 'recued_wins',
    created_at: Date.parse('2026-09-08T19:00:00Z'), updated_at: Date.parse('2026-09-08T19:00:00Z'),
    last_seen_at: Date.parse('2026-09-08T19:00:00Z'), last_user_action_at: Date.parse('2026-09-08T19:00:00Z'),
    related_contact_ids: [], related_calendar_event_ids: [], related_mail_thread_ids: [], related_project_ids: [],
  });
  const boot = async (page: Page, notes: Extract<WorkEntity, { _kind: 'note' }>[], durablePair = false) => {
    await page.clock.install({ time: new Date('2026-09-08T12:00:00-07:00') });
    await page.addInitScript(rows => {
      const project = { _kind: 'project', id: 'project-one', title: 'Launch project', state: 'active', source_id: 'recued.project',
        sync_state: 'live', conflict_policy: 'recued_wins', related_contact_ids: [], created_at: 1, updated_at: 1, last_seen_at: 1 };
      Object.assign(window, { __connectionsFixture: async (method: string, args: Record<string, unknown>) => {
        if (method === 'work_entity.get' && args.kind === 'project') return { result: { entity: args.id === project.id ? project : null } };
        if (method === 'work_entity.search' && args.kind === 'project') return { result: { groups: [{ kind: 'project', offset: 0, more: false,
          matches: project.title.toLowerCase().includes(String(args.query).toLowerCase()) ? [{ id: project.id, title: project.title, excerpt: '',
            source_id: project.source_id, source_label: 'Recued', updated_at: 1, stale: false, pending_write: false }] : [] }] } };
        return undefined;
      } });
      if (sessionStorage.getItem('recued-test-today-entities') === null) sessionStorage.setItem('recued-test-today-entities', JSON.stringify(rows));
      const state = window as unknown as ClipboardWindow;
      state.__noteCopies = []; state.__holdNoteCopy = false;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => {
        state.__noteCopies.push(text);
        if (state.__holdNoteCopy) { state.__holdNoteCopy = false; await new Promise<void>(resolve => { state.__releaseNoteCopy = resolve; }); }
      } } });
    }, notes);
    await page.goto(`${HARNESS_URL}?data=today${durablePair ? '&server_profiles=multiple' : ''}#data/note`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await expect(page.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible();
  };
  const open = (page: Page, id: string) => page.locator(`[data-action="open-edit-work-entity"][data-entity-id="${id}"]`).click();
  const reader = (page: Page) => page.locator('.work-entity-note-reader');
  const editor = (page: Page) => page.getByRole('dialog', { name: 'Edit Note', exact: true });
  const writes = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-today-mutations') ?? '[]') as { args: Record<string, unknown> }[]);
  const reloadNote = async (page: Page) => {
    const accept = (dialog: import('@playwright/test').Dialog) => { void dialog.accept(); };
    page.on('dialog', accept);
    try { await page.reload(); } finally { page.off('dialog', accept); }
    await page.waitForFunction(() => window.__app?.ready === true);
    await expect(page.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible();
  };

  test('broadens Find in note into Universal Search with the current literal query and records only that explicit search', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const body = '# Context\n\nUse the saved source.';
    await boot(page, [note('search-everywhere-note', 'Source note', body, 'imported.note')]);
    await installSearchEverywhereFixture(page); await open(page, 'search-everywhere-note');
    const view = reader(page); await view.getByRole('button', { name: 'Formatted', exact: true }).click();
    await view.getByRole('button', { name: 'Find in note', exact: true }).click();
    const find = view.getByRole('searchbox', { name: 'Find in this note', exact: true });
    const everywhere = view.locator('[data-note-find-everywhere]'); await expect(everywhere).toBeDisabled();
    await find.fill('   '); await expect(everywhere).toBeDisabled(); await find.fill('first fragment');
    const query = 'Café & <renewal>'; await find.fill(`  ${query}  `);
    await expect(view.locator('[data-note-find-status]')).toHaveText('No matches.');
    await expect(everywhere).toHaveAccessibleName(`Search everywhere for ${query}`); await expect(everywhere).toBeEnabled();
    expect(await page.evaluate(() => window.__searchEverywhereFixture.calls)).toEqual([]);
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('note-search-everywhere-phone.png') });
    await everywhere.focus(); await everywhere.press('Enter');
    const global = page.getByRole('searchbox', { name: 'Search everything', exact: true });
    await expect(global).toHaveValue(query); await expect(global).toBeFocused(); await expect(view).toHaveCount(0);
    await expect(page.locator('[data-search-record]')).toContainText(`Global result for ${query}`);
    expect(await page.evaluate(() => window.__searchEverywhereFixture.calls.filter(call => call.method === 'collection.searchAll'))).toEqual([{ method: 'collection.searchAll', args: { query } }]);
    await global.fill(''); await page.clock.runFor(350);
    await expect(page.getByRole('region', { name: 'Recent searches', exact: true }).locator('.rq-recent-run')).toHaveText([query]);
    expect(await writes(page)).toEqual([]);
    await page.goBack(); await expect(view.getByRole('heading', { name: 'Source note', exact: true })).toBeVisible();
    expect(await view.locator('[data-note-body]').textContent()).toContain('Use the saved source.');
  });

  test('formats an imported note safely, navigates its outline with the keyboard, and copies the exact source on a phone', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const body = '# Café & **brief**\r\n\r\n- First item\r\n- Second item\r\n\r\n'
      + '[Website](https://example.com/notes) [Unsafe](java&#x73;cript:alert%281%29) [App route](#data/task)\r\n\r\n'
      + '<img src=x onerror="throw new Error(\'unsafe\')">\r\n\r\n![Remote image](https://example.com/tracker.png)\r\n\r\n'
      + '```md\r\n# Only code\r\n<img src=x>\r\n```\r\n\r\n'
      + `${'A full paragraph before the next section.\r\n\r\n'.repeat(25)}## Decisions\r\n\r\n`
      + 'Use the original **source**.\r\n\r\n## Decisions\r\n\r\n'
      + `${'More text after the final heading.\r\n\r\n'.repeat(20)}  `;
    await boot(page, [note('markdown-import', 'Imported brief', body, 'imported.note'), note('plain-next', 'Next note', '# Literal text')]);
    await open(page, 'markdown-import');
    const view = reader(page);
    await expect(view.getByRole('button', { name: 'Plain text', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await view.getByRole('button', { name: 'Formatted', exact: true }).click();
    await expect(view.getByRole('button', { name: 'Formatted', exact: true })).toBeFocused();
    await expect(view.getByRole('heading', { name: 'Café & brief', exact: true })).toBeVisible();
    await expect(view.locator('[data-note-body] strong').first()).toHaveText('brief');
    await expect(view.getByRole('listitem').filter({ hasText: 'First item' })).toHaveCount(1);
    await expect(view.locator('pre code')).toHaveText('# Only code\n<img src=x>');
    await expect(view.getByRole('link', { name: 'Website', exact: true })).toHaveAttribute('href', 'https://example.com/notes');
    await expect(view.getByRole('link', { name: 'Website', exact: true })).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(view.getByRole('link', { name: /Unsafe|App route/ })).toHaveCount(0);
    await expect(view.locator('[data-note-body] img, [data-note-body] script')).toHaveCount(0);
    await expect(view.locator('[data-note-body]')).toContainText('<img src=x onerror=');
    await expect(view.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    const outline = view.locator('[data-note-section="outline"]');
    await outline.locator('summary').click();
    await expect(outline.getByRole('button')).toHaveCount(3);
    await expect(outline.getByRole('button', { name: 'Only code', exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('notes-formatted-phone.png') });
    const hash = await page.evaluate(() => location.hash);
    const decisions = outline.getByRole('button', { name: 'Decisions', exact: true }).last();
    await decisions.focus(); await decisions.press('Enter');
    await expect(view.getByRole('heading', { name: 'Decisions', exact: true }).last()).toBeFocused();
    expect(await view.locator('.work-entity-note-content').evaluate(element => element.scrollTop)).toBeGreaterThan(500);
    expect(await page.evaluate(() => location.hash)).toBe(hash);
    const position = await view.locator('.work-entity-note-content').evaluate(element => element.scrollTop);
    await page.evaluate(() => { (window as unknown as ClipboardWindow).__holdNoteCopy = true; });
    await view.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(view.getByRole('button', { name: 'Copying…', exact: true })).toBeVisible();
    await view.getByRole('heading', { name: 'Decisions', exact: true }).last().focus();
    await page.evaluate(() => { (window as unknown as ClipboardWindow).__releaseNoteCopy?.(); });
    await expect(view.locator('[data-note-notice]')).toHaveText('Note text copied.');
    await expect(view.getByRole('heading', { name: 'Decisions', exact: true }).last()).toBeFocused();
    expect(await page.evaluate(() => (window as unknown as ClipboardWindow).__noteCopies)).toEqual([body]);
    expect(await view.locator('.work-entity-note-content').evaluate(element => element.scrollTop)).toBe(position);
    // Each representation keeps its own place; the Markdown source is unchanged.
    await view.getByRole('button', { name: 'Plain text', exact: true }).click();
    expect(await view.locator('[data-note-body]').textContent()).toBe(body.replace(/\r\n/g, '\n'));
    await view.getByRole('button', { name: 'Formatted', exact: true }).click();
    expect(await view.locator('.work-entity-note-content').evaluate(element => element.scrollTop)).toBe(position);
    await expect(outline).toHaveAttribute('open', '');
    await outline.locator('summary').focus(); await outline.locator('summary').press('Enter');
    await expect(outline).not.toHaveAttribute('open', '');
    await view.getByRole('button', { name: 'Back to notes', exact: true }).click();
    await open(page, 'plain-next');
    await expect(reader(page).getByRole('button', { name: 'Plain text', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(reader(page).locator('[data-note-body]')).toHaveText('# Literal text');
    expect(await reader(page).locator('.work-entity-note-content').evaluate(element => element.scrollTop)).toBe(0);
    expect(await writes(page)).toEqual([]);
  });

  test('returns to the same formatted section after cancel, discard, and a confirmed edit above that section', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1100, height: 900 });
    const body = '# Project brief\n\n' + 'An opening paragraph with **context**.\n\n'.repeat(32)
      + '## Decisions\n\n' + 'The decision and its supporting details.\n\n'.repeat(30);
    await boot(page, [note('markdown-edit', 'Project brief', body)]); await open(page, 'markdown-edit');
    const view = reader(page);
    await view.getByRole('button', { name: 'Formatted', exact: true }).click();
    await view.locator('[data-note-section="outline"] summary').click();
    await page.screenshot({ path: testInfo.outputPath('notes-formatted-desktop.png') });
    await view.getByRole('navigation', { name: 'Note headings' }).getByRole('button', { name: 'Decisions', exact: true }).click();
    const offset = () => view.getByRole('heading', { name: 'Decisions', exact: true }).evaluate(heading =>
      heading.getBoundingClientRect().top - heading.closest('.work-entity-note-content')!.getBoundingClientRect().top);
    const before = await offset();
    expect(before).toBeGreaterThanOrEqual(0); expect(before).toBeLessThan(40);
    await view.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor(page).getByLabel('Note text')).toHaveValue(body);
    await editor(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(view.getByRole('button', { name: 'Formatted', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(Math.abs(await offset() - before)).toBeLessThan(2);
    await view.getByRole('button', { name: 'Edit', exact: true }).click();
    await editor(page).getByLabel('Note text').fill('An unsaved replacement');
    await editor(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await editor(page).getByRole('button', { name: 'Keep editing', exact: true }).click();
    await expect(editor(page).getByLabel('Note text')).toHaveValue('An unsaved replacement');
    await editor(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await editor(page).getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(view.getByRole('button', { name: 'Edit', exact: true })).toBeFocused();
    expect(Math.abs(await offset() - before)).toBeLessThan(2);
    expect(await writes(page)).toEqual([]);
    await view.getByRole('button', { name: 'Edit', exact: true }).click();
    const saved = '# Project brief\n\n' + 'New source text before the section.\n\n'.repeat(10) + body.slice('# Project brief\n\n'.length);
    await editor(page).getByLabel('Note text').fill(saved);
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(view.locator('[data-note-notice]')).toHaveText('Note saved.');
    await expect(view.locator('[data-note-notice]')).toBeFocused();
    expect(Math.abs(await offset() - before)).toBeLessThan(2);
    await expect(view.locator('[data-note-section="outline"]')).toHaveAttribute('open', '');
    expect((await writes(page))[0]?.args).toEqual({ kind: 'note', id: 'markdown-edit', body: saved });
    await view.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor(page).getByLabel('Note text')).toHaveValue(saved);
  });

  test('reads and copies a standalone imported note, preserves the list, and ignores late copy feedback', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const body = `  needle — café 🧾\r\n<img src=x onerror="throw new Error('unsafe')">\r\n${'A complete line of saved note text.\r\n'.repeat(120)}  `;
    await boot(page, [note('imported-note', 'Imported note', body, 'imported.note'), note('other-note', 'Other note', 'Another independent note.')]);
    const source = page.getByRole('combobox', { name: 'Source', exact: true });
    const search = page.locator('[data-action="search-work-entities"][data-kind="note"]');
    const filters = page.getByRole('button', { name: 'Note filters', exact: true });
    await filters.click();
    await source.selectOption('imported.note');
    await filters.click();
    await search.fill('needle'); await open(page, 'imported-note');
    const view = reader(page);
    await expect(view.getByRole('heading', { name: 'Imported note', exact: true })).toBeVisible();
    expect(await view.locator('[data-note-body]').textContent()).toBe(body.replace(/\r\n/g, '\n'));
    await expect(view.locator('[data-note-body] img, [data-note-body] script')).toHaveCount(0);
    await expect(view.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    await expect(view.getByText('Related records', { exact: true })).toHaveCount(0);
    await expect(view.getByText('Activity timeline', { exact: true })).toHaveCount(0);
    const content = view.locator('.work-entity-note-content'); await content.evaluate(element => { element.scrollTop = 350; });
    const position = await content.evaluate(element => element.scrollTop); expect(position).toBeGreaterThan(0);
    await view.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(view.locator('[data-note-notice]')).toHaveText('Note text copied.');
    expect(await page.evaluate(() => (window as unknown as ClipboardWindow).__noteCopies)).toEqual([body]);
    expect(await content.evaluate(element => element.scrollTop)).toBe(position);
    await page.evaluate(() => { (window as unknown as ClipboardWindow).__holdNoteCopy = true; });
    await view.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(view.getByRole('button', { name: 'Copying…', exact: true })).toBeVisible();
    await view.getByRole('button', { name: 'Back to notes', exact: true }).click();
    await expect(view).toHaveCount(0); await expect(search).toHaveValue('needle');
    await filters.click();
    await expect(source).toHaveValue('imported.note');
    await source.selectOption({ label: 'All Sources' });
    await filters.click();
    await search.fill(''); await open(page, 'other-note');
    await expect(reader(page).getByRole('heading', { name: 'Other note', exact: true })).toBeVisible();
    await page.evaluate(async () => {
      (window as unknown as ClipboardWindow).__releaseNoteCopy?.();
      for (let index = 0; index < 8; index++) await Promise.resolve();
    });
    await expect(reader(page).locator('[data-note-notice]')).toHaveCount(0);
    expect(await writes(page)).toEqual([]);
  });

  test('edits title and exact text, keeps optional links, and cancels a draft back to the saved reader', async ({ page }) => {
    const body = '\n  Original text\r\nSecond line with spaces  \r\n';
    await boot(page, [{ ...note('editable-note', 'Original\r\n title', body), related_project_ids: ['project-one'] }]);
    await open(page, 'editable-note');
    const related = reader(page).locator('details').filter({ has: page.getByText('Related records', { exact: true }) });
    await related.locator('summary').click();
    await expect(related.getByRole('button', { name: 'Manage related records', exact: true })).toBeVisible();
    await reader(page).getByText('Note actions', { exact: true }).click();
    await reader(page).getByRole('button', { name: 'Copy text', exact: true }).click();
    await expect(reader(page).locator('[data-note-notice]')).toHaveText('Note text copied.');
    await expect(related.getByRole('button', { name: 'Manage related records', exact: true })).toBeVisible();
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor(page).getByLabel('Note text')).toHaveValue(body.replace(/\r\n/g, '\n'));
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reader(page).locator('[data-note-notice]')).toHaveText('No changes to save.');
    expect(await writes(page)).toEqual([]);
    const changed = '\n  revised 🧾\nA line with trailing spaces  \n';
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await editor(page).getByLabel('Title', { exact: true }).fill('');
    await editor(page).getByLabel('Note text').fill(changed);
    await editor(page).getByRole('button', { name: 'More details', exact: true }).click();
    await expect(editor(page).getByRole('combobox', { name: 'Related projects 1', exact: true })).toHaveValue(/Launch project/);
    await editor(page).getByRole('button', { name: 'Fewer details', exact: true }).click();
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reader(page).getByRole('heading', { name: 'Note', exact: true })).toBeVisible();
    await expect(reader(page).locator('[data-note-notice]')).toHaveText('Note saved.');
    expect(await reader(page).locator('[data-note-body]').textContent()).toBe(changed);
    expect((await writes(page))[0]?.args).toEqual({ kind: 'note', id: 'editable-note', title: '', body: changed });
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-today-entities')!)[0].related_project_ids)).toEqual(['project-one']);
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await editor(page).getByLabel('Title', { exact: true }).fill('Unsaved title'); await page.keyboard.press('Escape');
    const discard = page.getByRole('alertdialog'); await expect(discard).toBeVisible();
    await discard.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await expect(editor(page).getByLabel('Title', { exact: true })).toHaveValue('Unsaved title');
    await editor(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await discard.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(reader(page).getByRole('heading', { name: 'Note', exact: true })).toBeVisible();
    expect(await reader(page).locator('[data-note-body]').textContent()).toBe(changed); expect(await writes(page)).toHaveLength(1);
    await reader(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.locator('[data-entity-id="editable-note"] .work-entity-list-row-primary')).toContainText('revised');
  });

  test('creates a note with optional details and preserves collapsed fields on save', async ({ page }) => {
    await boot(page, []);
    await page.getByRole('button', { name: '+ New Note', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New Note', exact: true });
    const body = '\n  New note text 🧾\nKeep these spaces.  \n';
    await dialog.getByLabel('Title', { exact: true }).fill('New note');
    await dialog.getByLabel('Note text').fill(body);
    await dialog.getByRole('button', { name: 'More details', exact: true }).click();
    const addProject = dialog.locator('[data-form-array-add="related_project"]');
    await expect(addProject).toBeVisible(); await addProject.click();
    await dialog.getByRole('combobox', { name: 'Related projects 1', exact: true }).fill('Launch');
    await dialog.getByRole('option', { name: 'Launch project · Recued', exact: true }).click();
    await dialog.getByRole('button', { name: 'Fewer details', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await writes(page)).toEqual([{ args: expect.objectContaining({
      kind: 'note', source_id: 'recued.note', title: 'New note', body, related_project_ids: ['project-one'],
    }), method: 'work_entity.upsert' }]);
    await open(page, 'note-created');
    await expect(reader(page).getByRole('heading', { name: 'New note', exact: true })).toBeVisible();
    expect(await reader(page).locator('[data-note-body]').textContent()).toBe(body);
    await reader(page).getByText('Related records', { exact: true }).click();
    await expect(reader(page).getByText('1 project', { exact: true })).toBeVisible();
  });

  test('rechecks edit permission and retains a rejected or unconfirmed draft without repeating the write', async ({ page }) => {
    await boot(page, [note('confirmed-note', 'Confirmed note', 'Original source text')]); await open(page, 'confirmed-note');
    await page.evaluate(() => { document.documentElement.dataset.notesReadonly = '1'; });
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(reader(page).getByRole('alert')).toContainText('cannot be edited now'); await expect(editor(page)).toHaveCount(0);
    expect(await writes(page)).toEqual([]);
    await reader(page).getByRole('button', { name: 'Close', exact: true }).click();
    await page.evaluate(() => { delete document.documentElement.dataset.notesReadonly; }); await open(page, 'confirmed-note');
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await editor(page).getByLabel('Note text').fill('Keep this draft');
    await page.evaluate(() => {
      const rows = JSON.parse(sessionStorage.getItem('recued-test-today-entities')!); rows[0].title = 'Changed at source';
      sessionStorage.setItem('recued-test-today-entities', JSON.stringify(rows)); document.documentElement.dataset.todayVendorWon = '1';
    });
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor(page).getByRole('alert')).toContainText('did not confirm your edits');
    await expect(editor(page).getByLabel('Note text')).toHaveValue('Keep this draft');
    expect((await writes(page))[0]?.args).toEqual({ kind: 'note', id: 'confirmed-note', body: 'Keep this draft' });
    await page.evaluate(() => { delete document.documentElement.dataset.todayVendorWon; document.documentElement.dataset.todayAwaitingVerify = '1'; });
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor(page).getByRole('alert')).toContainText('source has not confirmed');
    await expect(editor(page).getByRole('alert')).toBeFocused();
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor(page).getByRole('alert')).toContainText('waiting for its source'); expect(await writes(page)).toHaveLength(2);
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-today-entities')!)[0].title)).toBe('Changed at source');
  });

  test('finds only note body text, wraps through matches, and closes Find before the note on a phone', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const gap = '\n\nA paragraph between the things we want to find.'.repeat(30);
    await boot(page, [note('find-phone', 'Needle in the title', `needle at the start${gap}\n\nNEEDLE in the middle${gap}\n\nneedle at the end`)]);
    await open(page, 'find-phone');
    const view = reader(page), trigger = view.getByRole('button', { name: 'Find in note', exact: true });
    await trigger.focus(); await trigger.press('Control+f');
    const field = view.getByRole('searchbox', { name: 'Find in this note', exact: true });
    const status = view.locator('[data-note-find-status]');
    await expect(field).toBeFocused(); await field.fill('needle');
    await expect(status).toHaveText('1 of 3 matches.');
    await field.press('Enter'); await expect(status).toHaveText('2 of 3 matches.');
    await expect(view.locator('[data-note-find-current]')).toBeInViewport();
    await field.press('Shift+Enter'); await expect(status).toHaveText('1 of 3 matches.');
    await field.press('Shift+Enter'); await expect(status).toHaveText('3 of 3 matches.');
    await expect(view.locator('[data-note-find-current]')).toBeInViewport();
    await field.press('Enter'); await expect(status).toHaveText('1 of 3 matches.');
    const next = view.getByRole('button', { name: 'Next match', exact: true });
    await next.click(); await expect(next).toBeFocused(); await expect(status).toHaveText('2 of 3 matches.');
    await view.getByRole('button', { name: 'Previous match', exact: true }).click();
    await expect(status).toHaveText('1 of 3 matches.');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('note-find-phone-dark.png') });
    await field.fill('absent text'); await expect(status).toHaveText('No matches.');
    await expect(next).toBeDisabled();
    await expect(view.getByRole('button', { name: 'Previous match', exact: true })).toBeDisabled();
    await field.press('Escape'); await expect(field).toHaveCount(0); await expect(view).toBeVisible(); await expect(trigger).toBeFocused();
    await trigger.press('Meta+f'); await expect(field).toBeFocused(); await expect(field).toHaveValue('absent text');
    await field.press('Escape'); await trigger.press('Escape'); await expect(view).toHaveCount(0);
    expect(await writes(page)).toEqual([]);
  });

  test('finds phrases across formatted inline text without changing links, source, or safe markup', async ({ page }, testInfo) => {
    const body = '# Heading\r\n\r\nRe**newal** [deadline](https://example.test/secret-target) is soon.\r\n\r\n'
      + 'Renewal **deadline** is later.\r\n\r\n<img src=x onerror="throw new Error(\'unsafe\')">\r\n\r\n'
      + '```txt\r\nrenewal deadline\r\n```\r\n\r\nAcme\r\n\r\nCorp';
    await boot(page, [note('find-formatted', 'Renewal deadline', body, 'imported.note')]); await open(page, 'find-formatted');
    const view = reader(page), formatted = view.getByRole('button', { name: 'Formatted', exact: true });
    const plain = view.getByRole('button', { name: 'Plain text', exact: true });
    await formatted.click();
    const originalMarkup = await view.locator('[data-note-body]').innerHTML();
    await plain.click(); await view.getByRole('button', { name: 'Find in note', exact: true }).click();
    const field = view.getByRole('searchbox', { name: 'Find in this note', exact: true });
    const status = view.locator('[data-note-find-status]');
    await field.fill('renewal deadline'); await expect(status).toHaveText('1 of 1 matches.');
    await formatted.click(); await expect(field).toHaveValue('renewal deadline'); await expect(status).toHaveText('1 of 3 matches.');
    expect(await view.locator('[data-note-find-match="0"]').allTextContents()).toEqual(['Re', 'newal', ' ', 'deadline']);
    await expect(view.getByRole('link', { name: 'deadline', exact: true })).toHaveAttribute('href', 'https://example.test/secret-target');
    await expect(view.getByRole('link', { name: 'deadline', exact: true })).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(view.locator('[data-note-body] img, [data-note-body] script')).toHaveCount(0);
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('note-find-formatted.png') });
    await view.getByText('Note actions', { exact: true }).click();
    await view.getByRole('button', { name: 'Copy text', exact: true }).click();
    await expect(view.locator('[data-note-notice]')).toHaveText('Note text copied.');
    expect(await page.evaluate(() => (window as unknown as ClipboardWindow).__noteCopies)).toEqual([body]);
    await field.fill('secret-target'); await expect(status).toHaveText('No matches.');
    await plain.click(); await expect(status).toHaveText('1 of 1 matches.');
    await formatted.click(); await expect(status).toHaveText('No matches.');
    await field.fill('<img'); await expect(status).toHaveText('1 of 1 matches.');
    await expect(view.locator('[data-note-body] img, [data-note-body] script')).toHaveCount(0);
    await field.fill('Acme Corp'); await expect(status).toHaveText('No matches.');
    await field.fill('renewal deadline'); await view.getByRole('button', { name: 'Close Find', exact: true }).click();
    expect(await view.locator('[data-note-body]').innerHTML()).toBe(originalMarkup);
    await expect(view.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    expect(await writes(page)).toEqual([]);
  });

  test('keeps Find selection and reading position through a copy repaint, edits raw source, and isolates notes', async ({ page }) => {
    const body = `needle first\n\n${'A paragraph to scroll past.\n\n'.repeat(70)}needle last`;
    await boot(page, [note('find-edit', 'Editable search', body), note('find-other', 'Another note', 'needle elsewhere')]);
    await open(page, 'find-edit');
    const view = reader(page);
    await view.getByRole('button', { name: 'Find in note', exact: true }).click();
    const field = view.getByRole('searchbox', { name: 'Find in this note', exact: true });
    const status = view.locator('[data-note-find-status]');
    await field.fill('needle'); await field.press('Enter'); await expect(status).toHaveText('2 of 2 matches.');
    await page.evaluate(() => { (window as unknown as ClipboardWindow).__holdNoteCopy = true; });
    await view.getByText('Note actions', { exact: true }).click();
    await view.getByRole('button', { name: 'Copy text', exact: true }).click();
    await expect(view.getByRole('button', { name: 'Copying…', exact: true })).toBeVisible();
    await field.focus(); await field.evaluate((element: HTMLInputElement) => element.setSelectionRange(1, 4, 'backward'));
    const scroll = await view.locator('.work-entity-note-content').evaluate(element => element.scrollTop);
    await page.evaluate(() => { (window as unknown as ClipboardWindow).__releaseNoteCopy?.(); });
    await expect(view.locator('[data-note-notice]')).toHaveText('Note text copied.');
    await expect(field).toBeFocused();
    expect(await field.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd, element.selectionDirection])).toEqual([1, 4, 'backward']);
    expect(await view.locator('.work-entity-note-content').evaluate(element => element.scrollTop)).toBe(scroll);
    await expect(status).toHaveText('2 of 2 matches.');
    await view.getByRole('button', { name: 'Edit', exact: true }).click();
    const text = editor(page).getByLabel('Note text'); await expect(text).toHaveValue(body);
    expect(await text.evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true })))).toBe(true);
    await expect(page.locator('[data-note-find-input]')).toHaveCount(0);
    await text.fill(`needle added\n\n${body}`); await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(view).toBeVisible(); await expect(field).toHaveValue('needle'); await expect(status).toHaveText('2 of 3 matches.');
    expect((await writes(page)).map(write => write.args)).toEqual([{ kind: 'note', id: 'find-edit', body: `needle added\n\n${body}` }]);
    await view.getByRole('button', { name: 'Close', exact: true }).click(); await open(page, 'find-other');
    await expect(field).toHaveCount(0); await view.getByRole('button', { name: 'Find in note', exact: true }).click();
    await expect(field).toHaveValue(''); await expect(status).toHaveText('Type to find text.');
  });

  test('recovers a new note immediately after reload, including exact text and collapsed related records', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 }); await boot(page, [], true);
    await page.getByRole('button', { name: '+ New Note', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New Note', exact: true });
    const body = '\n  Café 🧾\n<img src=x onerror="throw new Error(\'unsafe\')">\nTrailing spaces  \n';
    await dialog.getByLabel('Title', { exact: true }).fill('Unfinished <brief>'); await dialog.getByLabel('Note text').fill(body);
    await dialog.getByRole('button', { name: 'More details', exact: true }).click();
    await dialog.locator('[data-form-array-add="related_project"]').click();
    await dialog.getByRole('combobox', { name: 'Related projects 1', exact: true }).fill('Launch');
    await dialog.getByRole('option', { name: 'Launch project · Recued', exact: true }).click();
    await dialog.getByRole('button', { name: 'Fewer details', exact: true }).click();
    await reloadNote(page);
    const recovery = page.getByRole('region', { name: 'Unfinished notes', exact: true });
    await expect(recovery.getByRole('heading', { name: 'Unfinished <brief>', exact: true })).toBeVisible();
    await recovery.getByRole('button', { name: 'Review draft', exact: true }).click();
    await expect(recovery.getByLabel('Draft text', { exact: true })).toHaveValue(body);
    await expect(recovery.locator('img,script')).toHaveCount(0); expect(await writes(page)).toEqual([]);
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('note-draft-recovery-phone.png') });
    await recovery.getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue('Unfinished <brief>');
    await expect(dialog.getByLabel('Note text')).toHaveValue(body);
    await expect(dialog.getByRole('combobox', { name: 'Related projects 1', exact: true })).toHaveValue(/Launch project/);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click(); await expect(dialog).toHaveCount(0);
    expect((await writes(page)).map(write => write.args)).toEqual([expect.objectContaining({ kind: 'note', source_id: 'recued.note', body, related_project_ids: ['project-one'] })]);
    await expect(recovery).toHaveCount(0); await reloadNote(page); await expect(recovery).toHaveCount(0);
  });

  test('resumes existing note edits, keeps the caret while checkpointing, and clears confirmed saves and explicit discards', async ({ page }) => {
    await boot(page, [{ ...note('draft-edit', 'Saved title', 'Saved body'), related_project_ids: ['project-one'] }], true); await open(page, 'draft-edit');
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const body = editor(page).getByLabel('Note text'); await body.fill('Recovered edit 🧾\n  with spaces  ');
    await body.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(2, 7, 'backward'));
    await page.clock.runFor(350); await expect(editor(page).locator('[data-note-recovery-status]')).toHaveText('Changes kept in this tab.');
    await expect(body).toBeFocused(); expect(await body.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd])).toEqual([2, 7]);
    await reloadNote(page);
    const recovery = reader(page).getByRole('region', { name: 'Unfinished notes', exact: true });
    await recovery.getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(body).toHaveValue('Recovered edit 🧾\n  with spaces  ');
    await expect(editor(page).getByRole('combobox', { name: 'Related projects 1', exact: true })).toHaveValue(/Launch project/);
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reader(page).locator('[data-note-notice]')).toHaveText('Note saved.'); await expect(recovery).toHaveCount(0);
    expect((await writes(page)).map(write => write.args)).toEqual([{ kind: 'note', id: 'draft-edit', body: 'Recovered edit 🧾\n  with spaces  ' }]);
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click(); await body.fill('Explicitly discarded');
    await page.clock.runFor(350); await editor(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard changes', exact: true }).click();
    await reloadNote(page); await expect(recovery).toHaveCount(0);
    expect(await reader(page).locator('[data-note-body]').textContent()).toBe('Recovered edit 🧾\n  with spaces  ');
  });

  test('shows both the recovery text and the changed saved note without applying an outdated draft', async ({ page }, testInfo) => {
    await boot(page, [note('draft-conflict', 'Saved title', 'Original body')], true); await open(page, 'draft-conflict');
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click(); await editor(page).getByLabel('Note text').fill('My unfinished text');
    await page.addInitScript(() => {
      const rows = JSON.parse(sessionStorage.getItem('recued-test-today-entities')!); rows[0].body = 'Changed elsewhere, with the same timestamp';
      sessionStorage.setItem('recued-test-today-entities', JSON.stringify(rows));
    });
    await reloadNote(page);
    const recovery = reader(page).getByRole('region', { name: 'Unfinished notes', exact: true });
    await recovery.getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(recovery.getByRole('alert')).toContainText('saved note changed'); await expect(recovery.getByRole('alert')).toBeFocused();
    await expect(recovery.getByLabel('Draft text', { exact: true })).toHaveValue('My unfinished text');
    await expect(editor(page)).toHaveCount(0); expect(await reader(page).locator('[data-note-body]').textContent()).toBe('Changed elsewhere, with the same timestamp');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('note-draft-conflict.png') });
    expect(await writes(page)).toEqual([]);
    await recovery.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await expect(recovery.getByRole('button', { name: 'Keep draft', exact: true })).toBeFocused();
    await recovery.getByRole('button', { name: 'Keep draft', exact: true }).click(); await expect(recovery).toBeVisible();
    await recovery.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await recovery.getByRole('button', { name: 'Discard recovery copy', exact: true }).click(); await expect(recovery).toHaveCount(0);
  });

  test('rechecks source write access before restoring an edit and keeps its text available', async ({ page }) => {
    await boot(page, [note('draft-readonly', 'Saved title', 'Original body')], true); await open(page, 'draft-readonly');
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click(); await editor(page).getByLabel('Note text').fill('Keep this draft');
    await page.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.dataset.notesReadonly = '1'; }); });
    await reloadNote(page);
    const recovery = reader(page).getByRole('region', { name: 'Unfinished notes', exact: true });
    await recovery.getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(recovery.getByRole('alert')).toContainText('cannot be reopened for editing');
    await expect(recovery.getByLabel('Draft text', { exact: true })).toHaveValue('Keep this draft');
    await expect(editor(page)).toHaveCount(0); await expect(reader(page).getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    expect(await writes(page)).toEqual([]);
  });

  test('keeps unconfirmed new-note saves for review without allowing a second create after reload', async ({ page }) => {
    await boot(page, [], true); await page.getByRole('button', { name: '+ New Note', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New Note', exact: true }); await dialog.getByLabel('Title', { exact: true }).fill('Unconfirmed note');
    await dialog.getByLabel('Note text').fill('Check this note before creating another.');
    await page.evaluate(() => { document.documentElement.dataset.todayAwaitingVerify = '1'; });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click(); await expect(dialog.getByRole('alert')).toContainText('did not confirm the new note');
    await reloadNote(page);
    const recovery = page.getByRole('region', { name: 'Unfinished notes', exact: true });
    await expect(recovery).toContainText('Save was not confirmed'); await expect(recovery.getByRole('button', { name: 'Resume draft', exact: true })).toBeDisabled();
    await recovery.getByRole('button', { name: 'Review draft', exact: true }).click(); await expect(recovery.getByLabel('Draft text', { exact: true })).toHaveValue('Check this note before creating another.');
    expect(await writes(page)).toHaveLength(1); await recovery.getByRole('button', { name: 'Open saved note', exact: true }).click();
    await expect(reader(page).getByRole('heading', { name: 'Unconfirmed note', exact: true, level: 2 })).toBeVisible(); expect(await writes(page)).toHaveLength(1);
  });

  test('reports a blocked recovery checkpoint without repainting the editor and retries when storage returns', async ({ page }) => {
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('recued.note.draft-recovery.v1:') && document.documentElement.dataset.noteStorageBlocked === '1') throw new DOMException('Full', 'QuotaExceededError');
        setItem.call(this, key, value);
      };
    });
    await boot(page, [], true); await page.getByRole('button', { name: '+ New Note', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New Note', exact: true }), text = dialog.getByLabel('Note text');
    await page.evaluate(() => { document.documentElement.dataset.noteStorageBlocked = '1'; }); await text.fill('Still in the editor'); await page.clock.runFor(350);
    await expect(dialog.locator('[data-note-recovery-status]')).toContainText('Latest edits could not be kept'); await expect(text).toBeFocused(); await expect(text).toHaveValue('Still in the editor');
    await page.evaluate(() => { delete document.documentElement.dataset.noteStorageBlocked; }); await text.fill('Storage returned'); await page.clock.runFor(350);
    await expect(dialog.locator('[data-note-recovery-status]')).toHaveText('Changes kept in this tab.'); await reloadNote(page);
    const recovery = page.getByRole('region', { name: 'Unfinished notes', exact: true }); await recovery.getByRole('button', { name: 'Review draft', exact: true }).click();
    await expect(recovery.getByLabel('Draft text', { exact: true })).toHaveValue('Storage returned'); expect(await writes(page)).toEqual([]);
  });

  test('bounds dense-note highlights and leaves composing key events to the input', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await boot(page, [note('find-dense', 'Dense note', 'needle '.repeat(1001))]); await open(page, 'find-dense');
    const view = reader(page); await view.getByRole('button', { name: 'Find in note', exact: true }).click();
    const field = view.getByRole('searchbox', { name: 'Find in this note', exact: true });
    const status = view.locator('[data-note-find-status]'); await field.fill('needle');
    await expect(status).toHaveText('1 of 1,000+ matches. Narrow your search to see more.');
    await expect(view.locator('[data-note-find-match]')).toHaveCount(1000);
    await field.press('Shift+Enter'); await expect(status).toHaveText('1000 of 1,000+ matches. Narrow your search to see more.');
    await expect(view.locator('[data-note-find-current]')).toBeInViewport();
    expect(await field.evaluate(element => ['Escape', 'Enter'].map(key => element.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true }))))).toEqual([true, true]);
    await expect(field).toBeVisible(); await expect(status).toHaveText('1000 of 1,000+ matches. Narrow your search to see more.');
    await field.press('Escape'); await expect(field).toHaveCount(0); await expect(view).toBeVisible();
    expect(await writes(page)).toEqual([]);
  });
});

test.describe('Task editing and due-date shortcuts', () => {
  test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });
  const log = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-today-mutations') ?? '[]') as { method: string; args: Record<string, unknown> }[]);
  const boot = async (page: Page) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.clock.install({ time: new Date('2026-09-08T12:00:00-07:00') });
    await page.goto(`${HARNESS_URL}?data=today#today`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
  };

  test('Today moves a timed due and requires source confirmation before clearing it', async ({ page }) => {
    await boot(page);
    const row = page.locator('[data-today-item="task:task-today"]');
    const dueDate = row.getByRole('button', { name: 'Due date for Review the brief', exact: true });
    await dueDate.click();
    await row.getByRole('button', { name: 'Due tomorrow: Review the brief', exact: true }).click();
    await expect(page.locator('[data-today-task-notice]')).toContainText('Rescheduled');
    expect((await log(page))[0]).toEqual({ method: 'work_entity.upsert', args: {
      kind: 'task', id: 'task-today', due_at: Date.parse('2026-09-09T13:00:00-07:00'),
    } });

    await page.evaluate(() => { document.documentElement.dataset.todayAwaitingVerify = '1'; });
    await expect(dueDate).toHaveAttribute('aria-expanded', 'true');
    await row.getByRole('button', { name: 'Clear due date: Review the brief', exact: true }).click();
    await expect(row.locator('[data-today-task-error]')).toContainText('source has not confirmed');
    await expect(page.locator('[data-today-task-notice]')).toHaveCount(0);
    await expect(row).toContainText('Review the brief');
    expect((await log(page))[1]?.args).toEqual({ kind: 'task', id: 'task-today', clear_due_at: true });
    await row.locator('[data-today-task-editor]').getByRole('button', { name: 'Clear date', exact: true }).click();
    await expect(row.locator('[data-today-task-error]')).toContainText('waiting for its source');
    expect(await log(page)).toHaveLength(2);
  });

  test('Today opens the task editor, preserves collapsed relationships, and saves cleared notes and dates', async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('recued-test-today-entities', JSON.stringify([{
      _kind: 'task', id: 'task-edit', title: 'File the return', body: 'Check the receipt', priority: 'low',
      due_at: Date.parse('2026-09-08T00:00:00Z'), done: false, blocks_task_ids: ['follow-up'],
      source_id: 'recued.task', sync_state: 'live', conflict_policy: 'recued_wins',
      last_seen_at: 1, created_at: 1, updated_at: 1,
    }])));
    await boot(page);
    await page.getByRole('link', { name: 'File the return', exact: true }).click();
    await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit Task', exact: true });
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(/#data\/task\/task-edit$/);
    await dialog.getByLabel('Title').fill('File the final return');
    await dialog.getByLabel('Notes', { exact: true }).fill('');
    await dialog.getByLabel('Priority', { exact: true }).selectOption('high');
    await dialog.getByRole('button', { name: 'Due tomorrow', exact: true }).click();
    await dialog.getByRole('button', { name: 'More details', exact: true }).click();
    await expect(dialog.locator('[data-form-array-item="blocks_task"][data-form-array-index="0"]')).toHaveValue('follow-up');
    await expect(dialog.getByRole('combobox', { name: 'Depends on 1', exact: true })).toHaveValue('Unavailable task');
    await dialog.getByRole('button', { name: 'Fewer details', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const saved = (await log(page))[0]?.args;
    expect(saved).toMatchObject({ kind: 'task', id: 'task-edit', title: 'File the final return',
      body: '', priority: 'high', due_at: Date.parse('2026-09-09T00:00:00Z') });
    expect(saved).not.toHaveProperty('blocks_task_ids');

    await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(dialog.getByLabel('Notes', { exact: true })).toHaveValue('');
    await dialog.getByRole('button', { name: 'More details', exact: true }).click();
    await expect(dialog.locator('[data-form-array-item="blocks_task"][data-form-array-index="0"]')).toHaveValue('follow-up');
    await dialog.getByLabel('Priority', { exact: true }).selectOption('');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('already has a priority');
    expect(await log(page)).toHaveLength(1);
    await dialog.getByLabel('Priority', { exact: true }).selectOption('high');
    await dialog.getByRole('button', { name: 'Clear due date', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect((await log(page))[1]?.args).toMatchObject({ kind: 'task', id: 'task-edit', clear_due_at: true });
    expect((await log(page))[1]?.args).not.toHaveProperty('due_at');
    await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
    await dialog.getByRole('button', { name: 'More details', exact: true }).click();
    await dialog.getByRole('button', { name: 'Fewer details', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('task edits retain the draft on mismatched or pending confirmation without replaying untouched fields', async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('recued-test-today-entities', JSON.stringify([{
      _kind: 'task', id: 'task-today', title: 'Review the brief', done: false, blocks_task_ids: [],
      source_id: 'recued.task', sync_state: 'live', conflict_policy: 'source_wins',
      due_at: Date.parse('2026-09-09T00:00:00.001Z'),
      created_at: Date.parse('2026-09-08T12:00:00-07:00'), updated_at: Date.now(), last_seen_at: Date.now(),
    }])));
    await boot(page);
    await page.getByRole('link', { name: 'Review the brief', exact: true }).click();
    await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit Task', exact: true });
    await dialog.getByLabel('Notes', { exact: true }).fill('Keep this draft');
    await page.evaluate(() => {
      // A concurrent source update must survive saving only the notes.
      sessionStorage.setItem('recued-test-today-entities', JSON.stringify([{
        _kind: 'task', id: 'task-today', title: 'Updated at source', done: false, blocks_task_ids: [],
        source_id: 'recued.task', sync_state: 'live', conflict_policy: 'source_wins',
        due_at: Date.parse('2026-09-08T13:00:00-07:00'),
        created_at: Date.parse('2026-09-08T12:00:00-07:00'), updated_at: Date.now(), last_seen_at: Date.now(),
      }]));
      document.documentElement.dataset.todayVendorWon = '1';
    });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('did not confirm your edits');
    await expect(dialog.getByLabel('Notes', { exact: true })).toHaveValue('Keep this draft');
    await expect(dialog.getByLabel('Due date', { exact: true })).toHaveValue('2026-09-08T17:00');
    expect((await log(page))[0]?.args).toEqual({ kind: 'task', id: 'task-today', body: 'Keep this draft' });
    await page.evaluate(() => {
      delete document.documentElement.dataset.todayVendorWon;
      document.documentElement.dataset.todayAwaitingVerify = '1';
    });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('source has not confirmed');
    await expect(dialog.getByRole('alert')).toBeFocused();
    await expect(dialog.getByLabel('Notes', { exact: true })).toHaveValue('Keep this draft');
    expect((await log(page))[1]?.args).toEqual({ kind: 'task', id: 'task-today', body: 'Keep this draft' });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('waiting for its source');
    expect(await log(page)).toHaveLength(2);
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-today-entities')!)[0].title)).toBe('Updated at source');
  });
});

test('Data keeps keyboard focus on a collection tab through its repaint', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => window.__app.setHash('#data'));

  const tasks = page.locator(`[${DATA_TAB}="task"]`);
  await expect(tasks).toBeVisible();
  await tasks.focus();
  await expect(tasks).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/#data\/task$/);
  await expect(tasks).toHaveAttribute('data-active', 'true');
  await expect(tasks).toBeFocused();
});

test('Data collection tabs form one arrow-key keyboard stop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => window.__app.setHash('#data'));

  const tablist = page.getByRole('tablist', { name: 'Data collections' });
  const tabs = tablist.getByRole('tab');
  const contacts = page.locator(`[${DATA_TAB}="contact"]`);
  const tasks = page.locator(`[${DATA_TAB}="task"]`);
  const records = page.locator(`[${DATA_TAB}="records"]`);
  const search = page.locator(`[${DATA_TAB}="search"]`);
  await expect(tablist).toBeVisible();
  await expect(tablist).toHaveAttribute('aria-orientation', 'vertical');
  // D-290 — Today left this tablist for its own `#today` route (18 → 17),
  // D-315 put Mail facts under Received (17 → 18), and the Webhooks collection
  // was deleted (`3452f3017`, 18 → 17), and D-324 put Reminders last under
  // Owned (17 → 18).
  await expect(tabs).toHaveCount(18);
  await expect(tablist.locator('[tabindex="0"]')).toHaveCount(1);
  // ⚠ D-290 — a tabless `#data` lands on Contacts again (D-267 had made it
  // Today, which is no longer a tab here). This test is about the ARROW-KEY
  // STOP; the landing is asserted because it decides which tab holds that stop.
  await expect(contacts).toHaveAttribute('aria-selected', 'true');
  await expect(contacts).toHaveAccessibleDescription('Owned');
  await expect(records).toHaveAccessibleDescription('Records');
  await expect(page.getByRole('tabpanel', { name: 'Contacts' })).toBeVisible();

  await contacts.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page).toHaveURL(/#data\/task$/);
  await expect(tasks).toHaveAttribute('aria-selected', 'true');
  await expect(tasks).toBeFocused();
  await expect(tablist.locator('[tabindex="0"]')).toHaveCount(1);

  await page.keyboard.press('End');
  await expect(page).toHaveURL(/#data\/search$/);
  await expect(search).toHaveAttribute('aria-selected', 'true');
  await expect(search).toBeFocused();
  const railBounds = (await tablist.boundingBox())!;
  const searchBounds = (await search.boundingBox())!;
  expect(searchBounds.y).toBeGreaterThanOrEqual(railBounds.y - 1);
  expect(searchBounds.y + searchBounds.height).toBeLessThanOrEqual(railBounds.y + railBounds.height + 1);

  await page.keyboard.press('ArrowUp');
  await expect(page).toHaveURL(/#data\/records$/);
  await expect(records).toHaveAttribute('aria-selected', 'true');
  await expect(records).toBeFocused();

  await page.keyboard.press('Home');
  await expect(page).toHaveURL(/#data\/contact$/);
  await expect(contacts).toHaveAttribute('aria-selected', 'true');
  await expect(contacts).toBeFocused();
  await expect(tablist.locator('[tabindex="0"]')).toHaveCount(1);
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');
  await expect(contacts).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tasks).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(tablist).toHaveAttribute('aria-orientation', 'vertical');
  await expect(tasks).toBeFocused();
});

test('Data makes room for the active collection and keeps navigation in the header when the desktop rail is collapsed', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 900 });
  await page.goto(`${HARNESS_URL}?data=contacts-paged&settle_reads=1#data/contact`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('button', { name: 'Pin navigation', exact: true }).click();

  const header = page.getByRole('heading', { level: 1, name: 'Data', exact: true }).locator('..');
  await expect(header.getByRole('group', { name: 'Data or Memory' })).toBeVisible();
  await expect(header.getByRole('link', { name: 'Saved views', exact: true })).toBeVisible();
  const rail = page.getByRole('tablist', { name: 'Data collections' });
  const collapse = header.getByRole('button', { name: 'Collapse collections', exact: true });
  const show = header.getByRole('button', { name: 'Show collections', exact: true });
  const collections = page.getByRole('combobox', { name: 'Collection', exact: true });
  const contacts = page.getByRole('tabpanel', { name: 'Contacts', exact: true });
  const query = contacts.getByRole('searchbox', { name: 'Search contacts' });
  await query.fill('example.test');
  await expect(contacts.locator(`[${DATA_CONTACT_ROW}]`)).toHaveCount(3);
  await expect(rail).toBeVisible();
  await expect(collections).toBeHidden();
  const expandedWidth = (await contacts.boundingBox())!.width;
  const searchField = await query.elementHandle();
  await collapse.press('Enter');

  await expect(show).toBeFocused();
  await expect(rail).toBeHidden();
  await expect(collections).toHaveValue('contact');
  await expect(query).toHaveValue('example.test');
  expect(await searchField!.evaluate(node => node.isConnected)).toBe(true);
  expect((await contacts.boundingBox())!.width).toBeGreaterThan(expandedWidth);
  await page.keyboard.press('Tab');
  await expect(collections).toBeFocused();
  await collections.selectOption('task');
  await expect(page).toHaveURL(/#data\/task$/u);
  await expect(page.getByRole('tabpanel', { name: 'Tasks', exact: true })).toBeVisible();
  await expect(collections).toBeFocused();

  await show.press('Enter');
  await expect(collapse).toBeFocused();
  await expect(collections).toBeHidden();
  const tasks = rail.getByRole('tab', { name: 'Tasks', exact: true });
  await expect(tasks).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Tab');
  await expect(tasks).toBeFocused();

  await collapse.focus();
  await page.setViewportSize({ width: 1279, height: 900 });
  await expect(collapse).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Collapse collections', exact: true })).toBeFocused();
  await page.setViewportSize({ width: 1536, height: 900 });
  await expect(collapse).toBeFocused();
});

test('Data keeps the desktop collection choice through resize and reload, with focus on the visible navigation', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 900 });
  await page.goto(`${HARNESS_URL}?data=contacts&settle_reads=1#data/contact`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('button', { name: 'Collapse collections', exact: true }).press('Enter');
  const show = page.getByRole('button', { name: 'Show collections', exact: true });
  const collections = page.getByRole('combobox', { name: 'Collection', exact: true });
  const rail = page.getByRole('tablist', { name: 'Data collections' });
  const notes = rail.getByRole('tab', { name: 'Notes', exact: true });
  await collections.focus();
  await collections.selectOption('note');
  await expect(collections).toBeFocused();

  await page.setViewportSize({ width: 959, height: 900 });
  await expect(show).toBeHidden();
  await expect(rail).toHaveAttribute('aria-orientation', 'horizontal');
  await expect(notes).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(collections).toBeFocused();
  await expect(collections).toHaveValue('note');
  await expect(rail).toBeHidden();

  await page.setViewportSize({ width: 960, height: 900 });
  await expect(show).toBeVisible();
  await expect(collections).toBeFocused();
  await page.reload();
  await expect(show).toBeVisible();
  await expect(collections).toHaveValue('note');
  await expect(rail).toBeHidden();
});

test('Data exposes full mobile targets for its persistent navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#data'));

  const switcher = page.getByRole('group', { name: 'Data or Memory' });
  const lenses = switcher.getByRole('button');
  await expect(lenses).toHaveCount(2);
  const heights = await lenses.evaluateAll((buttons) =>
    buttons.map((button) => button.getBoundingClientRect().height)
  );
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(36);

  const collections = page.getByRole('combobox', { name: 'Collection', exact: true });
  // One option per Data tab: 18 since D-324 added Reminders.
  await expect(collections.locator('option')).toHaveCount(18);
  await expect(collections).toBeVisible();
  expect((await collections.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole('tablist', { name: 'Data collections' })).toBeHidden();

  const memory = switcher.getByRole('button', { name: 'Memory' });
  await memory.focus();
  await expect(memory).toBeFocused();
});

for (const { query, collection, label } of [
  { query: 'task', collection: 'task', label: 'Tasks' },
  { query: 'calendar', collection: 'calendar', label: 'Calendar' },
  { query: 'pack', collection: 'records', label: 'Pack records' },
]) {
  test(`Data preserves native Collection picker typeahead for ${query}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${HARNESS_URL}?data=contacts&settle_reads=1#data/contact`);
    await page.waitForFunction(() => window.__app?.ready === true);

    const collections = page.getByRole('combobox', { name: 'Collection', exact: true });
    await expect(collections).toHaveValue('contact');
    await collections.focus();
    await page.keyboard.type(query, { delay: 80 });

    await expect(collections).toHaveValue(collection);
    await expect(collections).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`#data/${collection}(?:/|$)`));
    await expect(page.getByRole('tabpanel', { name: label, exact: true })).toBeVisible();
  });
}

test('Data hands collection focus between tabs and picker at the breakpoint', async ({ page }) => {
  await page.setViewportSize({ width: 641, height: 900 });
  await page.goto(`${HARNESS_URL}?data=contacts&settle_reads=1#data/contact`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const contacts = page.locator(`[${DATA_TAB}="contact"]`);
  const tasks = page.locator(`[${DATA_TAB}="task"]`);
  const notes = page.locator(`[${DATA_TAB}="note"]`);
  const commitments = page.locator(`[${DATA_TAB}="commitment"]`);
  const collections = page.getByRole('combobox', { name: 'Collection', exact: true });
  await contacts.focus();
  await page.keyboard.press('ArrowRight');
  await expect(tasks).toBeFocused();

  await page.setViewportSize({ width: 640, height: 900 });
  await expect(collections).toHaveValue('task');
  await expect(collections).toBeFocused();
  await page.keyboard.press('n');
  await expect(collections).toHaveValue('note');

  await page.setViewportSize({ width: 641, height: 900 });
  await expect(notes).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(commitments).toBeFocused();
  await expect(page).toHaveURL(/#data\/commitment$/);

  await page.keyboard.press('Home');
  await expect(contacts).toBeFocused();
  const search = page.getByRole('searchbox', { name: 'Search contacts' });
  await search.focus();
  await page.setViewportSize({ width: 640, height: 900 });
  await expect(search).toBeFocused();
  await page.setViewportSize({ width: 641, height: 900 });
  await expect(search).toBeFocused();
});

test('Data keeps a contact file apply visible, owned, and single-flight', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=contact-import&hold_rpc=contact.import.file_apply`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact/import'));

  const importView = page.locator(`[${DATA_CONTACT_IMPORT}]`);
  const picker = page.getByLabel('Choose a vCard or CSV file');
  await expect(importView).toBeVisible();
  await picker.setInputFiles({
    name: 'contacts.vcf',
    mimeType: 'text/vcard',
    buffer: Buffer.from('BEGIN:VCARD\nFN:Bob Smith\nEND:VCARD'),
  });

  const changes = page.getByRole('checkbox', {
    name: 'Also change 1 contact you already have',
  });
  await expect(changes).toBeVisible();
  await changes.check();
  const apply = importView.locator(
    '[data-recued-data-action="contact-import-file-apply"]',
  );
  await expect(apply).toHaveText('Import 2 new and 1 change');
  await apply.focus();
  await page.keyboard.press('Enter');

  await expect(apply).toHaveText('Importing…');
  await expect(apply).toBeFocused();
  await expect(apply).not.toHaveAttribute('disabled');
  await expect(apply).toHaveAttribute('aria-disabled', 'true');
  await expect(apply).toHaveAttribute('aria-busy', 'true');
  await expect(picker).toBeDisabled();
  await expect(changes).toBeDisabled();
  const cancel = importView.getByRole('button', { name: 'Cancel', exact: true });
  const back = importView.getByRole('button', { name: 'Back to contacts' });
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await expect(back).toHaveAttribute('aria-disabled', 'true');
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(apply).toBeFocused();
  await expect(apply).toBeInViewport({ ratio: 1 });

  // Synthetic dispatch bypasses browser affordances, so these assertions also
  // prove the imperative guards retain the exact visible owner.
  await cancel.dispatchEvent('click');
  await back.dispatchEvent('click');
  await apply.dispatchEvent('click');
  await apply.dispatchEvent('click');
  await expect(importView).toBeVisible();
  await expect(apply).toBeFocused();
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('contact.import.file_apply'),
  )).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('contact.import.file_apply'))).toBe(1);

  const receipt = page.locator(`[${DATA_CONTACT_IMPORT_RESULT}]`);
  await expect(receipt).toHaveText('2 added · 1 changed');
  await expect(receipt).toHaveAttribute('role', 'status');
  await expect(receipt).toHaveAttribute('tabindex', '-1');
  await expect(receipt).toBeFocused();
});

test('Data keeps CRM contact promotion attached to its reviewed selection', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=contact-promote&contact_import_promote_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact/import'));

  const importView = page.locator(`[${DATA_CONTACT_IMPORT}]`);
  await importView.getByRole('button', { name: 'Browse & add' }).click();
  const carol = importView.getByRole('checkbox', { name: /Carol Jones/ });
  const dave = importView.getByRole('checkbox', { name: /Dave Lee/ });
  await expect(carol).toBeVisible();
  await carol.check();

  const promote = importView.locator(
    '[data-recued-data-action="contact-import-promote"]',
  );
  await expect(promote).toHaveText('Add 1 to my contacts');
  await promote.focus();
  await page.keyboard.press('Enter');

  await expect(promote).toHaveText('Adding…');
  await expect(promote).toBeFocused();
  await expect(promote).not.toHaveAttribute('disabled');
  await expect(promote).toHaveAttribute('aria-disabled', 'true');
  await expect(promote).toHaveAttribute('aria-busy', 'true');
  await expect(importView.getByLabel('Search this CRM')).toBeDisabled();
  await expect(carol).toBeDisabled();
  await expect(dave).toBeDisabled();
  const back = importView.getByRole('button', { name: 'All sources' });
  await expect(back).toHaveAttribute('aria-disabled', 'true');

  await dave.dispatchEvent('click');
  await back.dispatchEvent('click');
  await promote.dispatchEvent('click');
  await promote.dispatchEvent('click');
  await expect(importView.getByRole('heading', { name: 'Add from HubSpot (work)' }))
    .toBeVisible();
  await expect(carol).toBeChecked();
  await expect(dave).not.toBeChecked();
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('contact.import.promote'),
  )).toBe(1);

  const receipt = page.locator(`[${DATA_CONTACT_IMPORT_RESULT}]`);
  await expect(receipt).toHaveText('1 added');
  await expect(receipt).toHaveAttribute('role', 'status');
  await expect(receipt).toHaveAttribute('tabindex', '-1');
  await expect(receipt).toBeFocused();
});

test('Data keeps CRM search and Add available while reviewing a long list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.addInitScript(() => {
    const candidates = Array.from({ length: 48 }, (_, index) => ({
      target_id: `hubspot:contact:work:hs_${index + 1}`,
      email: `person${index + 1}@example.test`,
      name: index === 0 ? 'Carol Jones' : index === 47 ? 'Zoe Walker' : `Person ${index + 1}`,
    }));
    const added = new Set<string>();
    Object.assign(window, {
      __connectionsFixture: (
        method: string,
        args: { query?: string; target_ids?: string[] },
      ) => {
        if (method === 'contact.import.candidates') {
          const remaining = candidates.filter(candidate => !added.has(candidate.target_id));
          const query = (args.query ?? '').toLowerCase();
          return { result: {
            candidates: remaining.filter(candidate => candidate.name.toLowerCase().includes(query)),
            total: remaining.length,
            mirrored: candidates.length,
          } };
        }
        if (method === 'contact.import.promote') {
          for (const id of args.target_ids ?? []) added.add(id);
          return { result: { created: added.size, already_known: 0, failures: [] } };
        }
        return undefined;
      },
    });
  });
  await page.goto(`${HARNESS_URL}?data=contact-promote&settle_reads=1&hold_rpc=contact.import.promote#data/contact/import`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const importView = page.locator(`[${DATA_CONTACT_IMPORT}]`);
  await importView.getByRole('button', { name: 'Browse & add' }).click();
  const carol = importView.getByRole('checkbox', { name: /Carol Jones/ });
  const zoe = importView.getByRole('checkbox', { name: /Zoe Walker/ });
  await carol.press('Space');
  await expect(carol).toBeChecked();
  await expect(carol).toBeFocused();

  await zoe.scrollIntoViewIfNeeded();
  await expect(zoe).toBeInViewport({ ratio: 0.95 });
  const search = importView.getByRole('searchbox', { name: 'Search this CRM' });
  const add = importView.getByRole('button', { name: 'Add 1 to my contacts' });
  await expect(search).toBeInViewport({ ratio: 0.95 });
  await expect(add).toBeInViewport({ ratio: 0.95 });
  await expect(importView.getByRole('button', { name: 'All sources' })).toBeInViewport({ ratio: 0.95 });

  await search.pressSequentially('Zoe');
  await expect(search).toHaveValue('Zoe');
  await expect(search).toBeFocused();
  await expect(importView.getByRole('checkbox')).toHaveCount(1);
  await zoe.press('Space');
  await expect(zoe).toBeChecked();
  const addBoth = importView.getByRole('button', { name: 'Add 2 to my contacts' });
  await addBoth.press('Enter');
  await expect(importView.getByRole('button', { name: 'Adding…' })).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('contact.import.promote'))).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('contact.import.promote'))).toBe(1);

  const receipt = importView.locator(`[${DATA_CONTACT_IMPORT_RESULT}]`);
  await expect(receipt).toHaveText('2 added');
  await expect(receipt).toBeFocused();
  await search.fill('');
  await expect(importView.getByRole('checkbox')).toHaveCount(46);
  await expect(zoe).toHaveCount(0);
  await expect(carol).toHaveCount(0);
});

test('Data keeps duplicate scanning owned and withholds its stale review queue', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=contact-scan&hold_rpc=contact.merge.scan_now`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact/scan'));

  const scanView = page.locator(`[${DATA_CONTACT_SCAN}]`);
  const review = page.getByRole('dialog', { name: 'Contact merge review' });
  await expect(scanView).toBeVisible();
  await expect(review).toBeVisible();
  const scan = scanView.locator(
    '[data-recued-data-action="run-merge-scan"]',
  );
  await scan.focus();
  await page.keyboard.press('Enter');

  await expect(scan).toHaveText('Scanning…');
  await expect(scan).toBeFocused();
  await expect(scan).not.toHaveAttribute('disabled');
  await expect(scan).toHaveAttribute('aria-disabled', 'true');
  await expect(scan).toHaveAttribute('aria-busy', 'true');
  await expect(review).toHaveCount(0);
  const back = scanView.getByRole('button', { name: /Back to contacts/ });
  await expect(back).toHaveAttribute('aria-disabled', 'true');

  await back.dispatchEvent('click');
  await scan.dispatchEvent('click');
  await scan.dispatchEvent('click');
  await expect(scanView).toBeVisible();
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('contact.merge.scan_now'),
  )).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('contact.merge.scan_now'))).toBe(1);

  const receipt = page.locator(`[${DATA_SCAN_RESULT}]`);
  await expect(receipt).toContainText('Compared 42 contacts');
  await expect(receipt).toContainText('1 new possible duplicate');
  await expect(receipt).toHaveAttribute('role', 'status');
  await expect(receipt).toHaveAttribute('tabindex', '-1');
  await expect(receipt).toBeFocused();
  await expect(review).toBeVisible();
});

test('Data keeps a merge decision owned through queue reconciliation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=contact-merge&hold_rpc=contact.merge.reject`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact/scan'));

  const scanView = page.locator(`[${DATA_CONTACT_SCAN}]`);
  const review = page.getByRole('dialog', { name: 'Contact merge review' });
  await expect(review.locator(
    '.merge-review-card[data-email="alice.a@example.test"]',
  )).toContainText('Alice Archer');
  await expect(review.locator(
    '.merge-review-card[data-email="alice.b@example.test"]',
  )).toContainText('Alice A.');
  const reject = review.locator('[data-action="contact-merge-reject"]');
  await reject.focus();
  await page.keyboard.press('Enter');

  await expect(reject).toHaveText('Marking as different…');
  await expect(reject).toBeFocused();
  await expect(reject).not.toHaveAttribute('disabled');
  await expect(reject).toHaveAttribute('aria-disabled', 'true');
  await expect(reject).toHaveAttribute('aria-busy', 'true');
  await expect(review.locator('[data-action="contact-merge-confirm"]'))
    .toBeDisabled();
  const survivorChoices = review.locator(
    '[data-action="contact-merge-set-survivor"]',
  );
  await expect(survivorChoices).toHaveCount(2);
  await expect(survivorChoices.nth(0)).toBeDisabled();
  await expect(survivorChoices.nth(1)).toBeDisabled();
  const back = scanView.getByRole('button', { name: /Back to contacts/ });
  const scan = scanView.locator('[data-recued-data-action="run-merge-scan"]');
  await expect(back).toHaveAttribute('aria-disabled', 'true');
  await expect(scan).toBeDisabled();

  await survivorChoices.nth(0).dispatchEvent('click');
  await back.dispatchEvent('click');
  await scan.dispatchEvent('click');
  await reject.dispatchEvent('click');
  await reject.dispatchEvent('click');
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('contact.merge.reject'),
  )).toBe(1);
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('contact.merge.scan_now'),
  )).toBe(0);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('contact.merge.reject'))).toBe(1);

  const receipt = page.locator(`[${DATA_MERGE_RESULT}]`);
  await expect(receipt).toContainText('Marked as different');
  await expect(receipt).toContainText('The list is up to date');
  await expect(receipt).toHaveAttribute('role', 'status');
  await expect(receipt).toHaveAttribute('tabindex', '-1');
  await expect(receipt).toBeFocused();
  await expect(review.getByText('No pending merge candidates')).toBeVisible();
});

test('desktop duplicate pairs keep the reviewed contact and own one merge through reconciliation', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  const writes: Array<Parameters<typeof handleContactMergeConfirm>[1]> = [];
  await page.exposeFunction('__desktopMergeFixture', (method: string, args: Parameters<typeof handleContactMergeConfirm>[1]) => {
    if (method === 'contact.merge.confirm') {
      writes.push(args);
      return { result: { survivor: { email: args.survivor_email }, losers: [] } };
    }
    if (method === 'contact.merge.list' && writes.length > 0) return { result: { candidates: [] } };
    return undefined;
  });
  await page.addInitScript(() => {
    const fixture = window as Window & { __desktopMergeFixture?(method: string, args: unknown): Promise<unknown> };
    Object.assign(window, { __connectionsFixture: (method: string, args: unknown) => fixture.__desktopMergeFixture?.(method, args) });
  });
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?data=contact-merge&hold_rpc=contact.merge.confirm#data/contact/scan`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const review = page.getByRole('dialog', { name: 'Contact merge review' });
  const decision = review.getByRole('group', { name: 'Merge decision', exact: true });
  const merge = decision.getByRole('button', { name: 'Merge', exact: true });
  const different = decision.getByRole('button', { name: 'Mark as different', exact: true });
  const choice = (email: string) => review.locator(`button[data-action="contact-merge-set-survivor"][data-email="${email}"]`);
  const alternative = choice('alice.a@example.test');
  const original = choice('alice.b@example.test');

  await expect(decision).toContainText('alice.b@example.test');
  await expect(original).toHaveAttribute('aria-pressed', 'true');
  await expect(alternative).toBeInViewport({ ratio: 1 });
  await expect(original).toBeInViewport({ ratio: 1 });
  await expect(merge).toBeInViewport({ ratio: 1 });
  await expect(different).toBeInViewport({ ratio: 1 });
  await alternative.press('Enter');
  await expect(alternative).toBeFocused();
  await expect(alternative).toHaveAttribute('aria-pressed', 'true');
  await expect(decision).toContainText('Alice Archer');
  await expect(decision).toContainText('alice.a@example.test');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(decision.getByText('Contact to keep', { exact: true })).toBeHidden();
  await expect(alternative).toBeFocused();
  await expect(alternative).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize(desktop);
  await expect(decision.getByText('alice.a@example.test', { exact: true })).toBeVisible();
  await expect(alternative).toBeFocused();

  await merge.press('Enter');
  const pending = decision.getByRole('button', { name: 'Merging…', exact: true });
  await expect(pending).toHaveAttribute('aria-busy', 'true');
  await expect(pending).toBeFocused();
  await expect(original).toBeDisabled();
  await expect(different).toBeDisabled();
  await original.dispatchEvent('click');
  await page.keyboard.press('Enter');
  await expect(decision).toContainText('alice.a@example.test');
  await expect.poll(() => writes).toEqual([{ candidate_ids: ['cand-alice'], survivor_email: 'alice.a@example.test' }]);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('contact.merge.confirm'))).toBe(1);

  const receipt = page.locator(`[${DATA_MERGE_RESULT}]`);
  await expect(receipt).toContainText('The list is up to date');
  await expect(receipt).toBeFocused();
  await expect(review.getByText('No pending merge candidates')).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.merge.confirm'))).toBe(1);
});

test('Data task search accepts continuous keyboard input', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#data/task'));

  const dataRoute = page.locator('[data-saved-data-route]');
  await expect(dataRoute.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(dataRoute.getByRole('heading', { name: 'Tasks', level: 2 }))
    .toBeVisible();
  await expect(dataRoute.getByRole('region', { name: 'Tasks' })).toBeVisible();
  await expect(dataRoute.locator('main')).toHaveCount(0);

  const search = page.locator(
    'input[data-action="search-work-entities"][data-kind="task"]',
  );
  await expect(search).toBeVisible();
  await search.focus();
  await expect(search).toBeFocused();
  await page.keyboard.type('budget');

  await expect(search).toHaveValue('budget');
  await expect(search).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('X');
  await expect(search).toHaveValue('budgXet');
  await expect(search).toBeFocused();
});

test('Data task source selection retains refresh ownership', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=work-entities-paged#data/task`);
  await page.waitForFunction(() => window.__app?.ready === true);

  await page.getByRole('button', { name: 'Task filters', exact: true }).click();
  const source = page.locator('select[data-action="select-source"]');
  await expect(source).toHaveAccessibleName('Source');
  const callsBefore = await page.evaluate(
    () => window.__app.rpcCallCount('work_entity.list'),
  );
  await source.focus();
  await source.selectOption('recued.task');

  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('work_entity.list')),
  ).toBe(callsBefore + 1);
  await expect(source).toHaveValue('recued.task');
  await expect(source).toBeFocused();
});

test('Data booking search coalesces server reads while typing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=work-entities-paged#data/booking`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const search = page.locator(
    'input[data-action="search-work-entities"][data-kind="booking"]',
  );
  await expect(search).toBeVisible();
  const callsBefore = await page.evaluate(
    () => window.__app.rpcCallCount('work_entity.list'),
  );
  await search.focus();
  await page.keyboard.type('opaque');

  await expect(search).toHaveValue('opaque');
  await expect(search).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('work_entity.list')),
  ).toBe(callsBefore + 1);
});

test('Data moves focus into New Task and restores its opener on Escape', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=work-entities-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/task'));

  const trigger = page.getByRole('button', { name: '+ New Task', exact: true });
  expect((await trigger.boundingBox())?.height).toBeGreaterThanOrEqual(36);
  await trigger.focus();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'New Task' });
  const title = dialog.getByLabel('Title');
  await expect(title).toBeFocused();
  await expect(title).toBeInViewport();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('Data protects an unfinished task create from Escape', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=work-entities-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/task'));

  const trigger = page.getByRole('button', { name: '+ New Task', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'New Task' });
  const title = dialog.getByLabel('Title');
  const guard = page.locator(`[${DATA_WORK_ENTITY_DISCARD_GUARD}]`);
  await title.fill('未完了のタスク');
  await title.focus();
  const composingEscape = await title.evaluate((input) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    const dispatched = input.dispatchEvent(event);
    return { dispatched, defaultPrevented: event.defaultPrevented };
  });
  expect(composingEscape).toEqual({
    dispatched: true,
    defaultPrevented: false,
  });
  await expect(guard).toHaveCount(0);
  await expect(title).toHaveValue('未完了のタスク');
  await expect(title).toBeFocused();

  await title.fill('Unfinished new task');
  await page.keyboard.press('Escape');

  await expect(guard).toBeFocused();
  await page.locator(`[${DATA_WORK_ENTITY_DISCARD_KEEP}]`).click();
  await expect(guard).toHaveCount(0);
  await expect(title).toHaveValue('Unfinished new task');
  await expect(title).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(guard).toBeFocused();
  await page.locator(`[${DATA_WORK_ENTITY_DISCARD_COMMIT}]`).click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test.describe('Contact quick actions', () => {
  type QuickState = { copies: string[]; mode: 'ok' | 'deny' | 'hold'; release?: () => void;
    legacyCopies: string[]; legacyWorks: boolean; restoreURL?: () => void; calls: string[] };
  type QuickWindow = Window & { __contactQuick: QuickState };
  const primary: ContactRecord = {
    _id: 'zoe@example.test', _collection: 'contact', email: 'zoe@example.test', name: 'Zoë Example 🧭',
    phone: '+442079460123', company: 'Northwind', title: 'Research lead', birthday: '--02-29',
    mailing_address: { address1: '10 downing street', address2: 'unit 4', city: 'london', state: 'london', zip: 'SW1A 2AA', country: 'GB' },
    source: 'manual', first_seen: 1, last_interaction: 1, interaction_count: 1, created_at: 1, updated_at: 1,
  };
  const noEmail: ContactRecord = { ...primary, _id: 'mention-only-no-email@_recued.invalid',
    email: 'mention-only-no-email@_recued.invalid', name: 'Without email', phone: '<img src=x onerror=alert(1)>', mailing_address: undefined };
  const boot = async (page: Page) => {
    await page.addInitScript(({ primary, noEmail }) => {
      const state: QuickState = { copies: [], mode: 'ok', legacyCopies: [], legacyWorks: true, calls: [] };
      Object.assign(window, { __contactQuick: state,
        __connectionsFixture: async (method: string, args: Record<string, unknown>) => {
          state.calls.push(method);
          if (method === 'contact.list' || method === 'contact.search.local') return { result: { contacts: [primary, noEmail], total: 2, rollups: {} } };
          if (method === 'contact.get') return { result: { contact: args.email === primary.email ? primary : args.email === noEmail.email ? noEmail : null,
            ...(args.email === primary.email ? { identifiers: { emails: ['zoe@work.test'], phones: ['020 7946 0123 ext. 42'] } } : {}) } };
          if (method === 'contact.contributions') return { result: { contributions: [] } };
          if (method === 'data.timeline' && String(args.entity_id).startsWith('contact:')) return { result: { entries: [] } };
          return undefined;
        },
      });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => {
        state.copies.push(text);
        if (state.mode === 'deny') throw new Error('Clipboard denied');
        if (state.mode === 'hold') { state.mode = 'ok'; await new Promise<void>(resolve => { state.release = resolve; }); }
      } } });
    }, { primary, noEmail });
    await page.goto(`${HARNESS_URL}?data=contacts&settle_reads=1#data/contact`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.locator(`[${DATA_CONTACT_ROW}="${primary.email}"] .data-contact-row-button`).click();
    await expect(page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`)).toHaveText(primary.name!);
  };
  const detail = (page: Page) => page.locator('[data-recued-data-contact-detail]');
  const copy = (page: Page, label: string) => detail(page).getByRole('button', { name: `Copy ${label}`, exact: true });
  const expectNoWrites = async (page: Page) => expect(await page.evaluate(() =>
    (window as unknown as QuickWindow).__contactQuick.calls.filter(method => /^contact\.(?:upsert|create|delete|merge|add_email|set_email|change_email|add_phone)/u.test(method)))).toEqual([]);

  test('copies displayed primary and additional values, exposes phone links, and downloads the contact on a phone', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 }); await boot(page);
    const address = '10 downing street, unit 4, london, london, SW1A 2AA, GB';
    const values = [
      ['email address: zoe@example.test', primary.email], ['phone number: +442079460123', primary.phone!],
      ['mailing address: ' + address, address], ['email address: zoe@work.test', 'zoe@work.test'],
      ['phone number: 020 7946 0123 ext. 42', '020 7946 0123 ext. 42'],
    ];
    for (const [label, value] of values) {
      const button = copy(page, label!); await button.click();
      await expect(button.locator('..').getByRole('status')).toHaveText('Copied.');
      await expect(button).toBeFocused();
      expect(await page.evaluate(() => (window as unknown as QuickWindow).__contactQuick.copies.at(-1))).toBe(value);
    }
    await expect(detail(page).getByRole('link', { name: 'Call +442079460123', exact: true })).toHaveAttribute('href', 'tel:+442079460123');
    await expect(detail(page).getByRole('link', { name: 'Call 020 7946 0123 ext. 42', exact: true })).toHaveAttribute('href', 'tel:02079460123;ext=42');
    await detail(page).locator('[data-contact-more] summary').click();
    const download = page.waitForEvent('download');
    await detail(page).getByRole('button', { name: 'Download contact (.vcf)', exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename().normalize('NFC')).toBe('contact-Zoë Example 🧭.vcf');
    const parsed = parseContactFile(await readFile((await file.path())!, 'utf8'));
    expect(parsed.errors).toEqual([]); expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]).toMatchObject({ name: primary.name, email: primary.email, emails: [primary.email, 'zoe@work.test'],
      phones: [primary.phone, '020 7946 0123 ext. 42'], address: primary.mailing_address, birthday: '--02-29', company: 'Northwind', title: 'Research lead' });
    await expect(detail(page).getByText('Contact download started.', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('contact-actions-phone.png'), fullPage: true });
    await expectNoWrites(page);
  });

  test('reports denied copies, prevents duplicate clipboard calls, and ignores a completion after opening another contact', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { (window as unknown as QuickWindow).__contactQuick.mode = 'deny'; });
    await copy(page, 'email address: zoe@example.test').click();
    await expect(detail(page).getByRole('alert')).toHaveText('Could not copy. Select this value and copy it.');
    await page.evaluate(() => { (window as unknown as QuickWindow).__contactQuick.mode = 'hold'; });
    const pending = copy(page, 'email address: zoe@example.test'); await pending.click();
    await expect(pending).toHaveText('Copying…');
    const otherCopy = copy(page, 'email address: zoe@work.test');
    await expect(otherCopy).toHaveAttribute('aria-disabled', 'true'); await otherCopy.dispatchEvent('click');
    expect(await page.evaluate(() => (window as unknown as QuickWindow).__contactQuick.copies)).toEqual([primary.email, primary.email]);
    await detail(page).getByRole('button', { name: '← Back to contacts', exact: true }).click();
    await page.locator(`[${DATA_CONTACT_ROW}="${noEmail.email}"] .data-contact-row-button`).click();
    await expect(page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`)).toHaveText('Without email');
    await page.evaluate(async () => {
      (window as unknown as QuickWindow).__contactQuick.release?.();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    await expect(detail(page).getByRole('button', { name: /^Copy email address/ })).toHaveCount(0);
    await expect(detail(page).getByRole('link', { name: /^Call / })).toHaveCount(0);
    await expect(detail(page).locator('img')).toHaveCount(0);
    await expect(detail(page).getByText('Copied.', { exact: true })).toHaveCount(0);
    await detail(page).locator('[data-contact-more] summary').click();
    const download = page.waitForEvent('download'); await detail(page).getByRole('button', { name: 'Download contact (.vcf)', exact: true }).click();
    const content = await readFile((await (await download).path())!, 'utf8');
    expect(content).toContain('FN:Without email'); expect(content).not.toContain('@_recued.invalid'); expect(content).not.toContain(primary.email);
    await expectNoWrites(page);
  });

  test('leaves an editing draft and its focus intact when a clipboard write finishes', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { (window as unknown as QuickWindow).__contactQuick.mode = 'hold'; });
    const button = copy(page, 'email address: zoe@example.test'); await button.click();
    await expect(button).toHaveText('Copying…');
    await detail(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit contact', exact: true });
    const name = editor.getByLabel('Name', { exact: true }); await name.fill('An unfinished contact draft');
    await page.evaluate(async () => {
      (window as unknown as QuickWindow).__contactQuick.release?.();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    await expect(name).toHaveValue('An unfinished contact draft'); await expect(name).toBeFocused();
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.locator(`[${DATA_CONTACT_DISCARD_COMMIT}]`).click();
    await expect(editor).toHaveCount(0); await expect(button).toHaveText('Copy');
    await expectNoWrites(page);
  });

  test('uses the clipboard fallback and keeps download failures retryable', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1100, height: 900 }); await boot(page);
    await page.evaluate(() => {
      const state = (window as unknown as QuickWindow).__contactQuick;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      document.execCommand = () => { state.legacyCopies.push((document.activeElement as HTMLTextAreaElement).value); return state.legacyWorks; };
      const original = URL.createObjectURL; state.restoreURL = () => { URL.createObjectURL = original; };
      URL.createObjectURL = () => { throw new Error('Download unavailable'); };
    });
    const button = copy(page, 'email address: zoe@work.test'); await button.click();
    await expect(button.locator('..').getByRole('status')).toHaveText('Copied.'); await expect(button).toBeFocused();
    expect(await page.evaluate(() => (window as unknown as QuickWindow).__contactQuick.legacyCopies)).toEqual(['zoe@work.test']);
    await detail(page).locator('[data-contact-more] summary').click();
    const downloadButton = detail(page).getByRole('button', { name: 'Download contact (.vcf)', exact: true });
    await downloadButton.click();
    await expect(detail(page).getByRole('alert')).toHaveText('The contact could not be downloaded. Try again.');
    await expect(downloadButton).toBeFocused();
    await page.evaluate(() => { (window as unknown as QuickWindow).__contactQuick.restoreURL?.(); });
    const download = page.waitForEvent('download'); await downloadButton.click(); await download;
    await expect(detail(page).getByRole('alert')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('contact-actions-desktop.png'), fullPage: true });
    await expectNoWrites(page);
  });
});

test('Data contact search retains its keyboard query while refreshing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const search = page.getByRole('searchbox', { name: 'Search contacts' });
  await expect(search).toBeVisible();
  const contactsBefore = await page.evaluate(
    () => window.__app.rpcCallCount('contact.search.local'),
  );
  const sourcesBefore = await page.evaluate(
    () => window.__app.rpcCallCount('contact.source.list'),
  );
  await search.focus();
  await expect(search).toBeFocused();
  await page.keyboard.type('mary');

  await expect(search).toHaveValue('mary');
  await expect(search).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('contact.search.local')),
  ).toBe(contactsBefore + 1);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('contact.source.list')),
  ).toBe(sourcesBefore + 1);
});

test('Data moves keyboard focus into the New contact dialog', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const trigger = page.getByRole('button', { name: 'New contact', exact: true });
  await trigger.focus();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Email')).toBeFocused();
});

test('Data restores the New contact trigger when its dialog closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const trigger = page.getByRole('button', { name: 'New contact', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await expect(dialog.getByLabel('Email')).toBeFocused();

  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await close.focus();
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('Data protects an unfinished contact create from dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const trigger = page.getByRole('button', { name: 'New contact', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  const email = dialog.getByLabel('Email');
  await email.fill('unfinished@example.test');
  await page.keyboard.press('Escape');

  const guard = page.locator(`[${DATA_CONTACT_DISCARD_GUARD}]`);
  await expect(dialog).toBeVisible();
  await expect(guard).toHaveAttribute('role', 'alertdialog');
  await expect(guard).toBeFocused();
  await expect(dialog.locator('.data-contact-dialog-editor'))
    .toHaveAttribute('inert', '');
  await page.keyboard.press('Escape');
  await expect(guard).toHaveCount(0);
  await expect(email).toHaveValue('unfinished@example.test');
  await expect(email).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(guard).toBeFocused();
  const keep = page.locator(`[${DATA_CONTACT_DISCARD_KEEP}]`);
  await page.keyboard.press('Tab');
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(guard).toHaveCount(0);
  await expect(email).toHaveValue('unfinished@example.test');
  await expect(email).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(guard).toBeFocused();
  const discard = page.locator(`[${DATA_CONTACT_DISCARD_COMMIT}]`);
  await page.keyboard.press('Shift+Tab');
  await expect(discard).toBeFocused();
  await discard.click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('Data keeps Tab navigation inside the Contact dialog', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.getByRole('button', { name: 'New contact', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await close.focus();
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');

  await expect(save).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
});

test('Data closes the Contact dialog with Escape and restores its trigger', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const trigger = page.getByRole('button', { name: 'New contact', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await expect(dialog.getByLabel('Email')).toBeFocused();
  await page.keyboard.press('Escape');

  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('Data focuses the invalid Contact field after validation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.getByRole('button', { name: 'New contact', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await save.focus();
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');

  // D-336 (2026-11-17) — a contact may be a name alone, so an empty form asks for either.
  await expect(dialog.getByRole('alert')).toHaveText('Write an email address or a name.');
  await expect(dialog.getByLabel('Email')).toBeFocused();
});

/** D-336 (the owner, 2026-11-17: "it is okay to create a contact with just a name because it can be
 *  beneficial to PII feature") — New contact takes a name alone, added as the Memory form's picker
 *  adds one (`contact.create_by_name`), with nothing more sent when nothing more was written. */
test('Data adds a contact from a name alone on New contact', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.getByRole('button', { name: 'New contact', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await expect(dialog).toContainText('Optional: someone with no email address can be added by name alone.');
  await dialog.getByLabel('Name').fill('Ada Okonkwo');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.create_by_name'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.upsert'))).toBe(0);
});

test('Data moves keyboard focus into the editable Contact field', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=contacts&contact_edit_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.locator(
    `[${DATA_CONTACT_ROW}="mary@example.test"] .data-contact-row-button`,
  ).click();
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await edit.focus();
  await expect(edit).toBeFocused();
  await page.keyboard.press('Enter');

  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount('contact.get'))).toBe(2);
  const opening = page.locator(
    '[data-recued-data-action="open-edit-contact"]',
  );
  expect(await opening.evaluate((button) => ({
    text: button.textContent?.trim(),
    disabled: button.hasAttribute('disabled'),
    ariaDisabled: button.getAttribute('aria-disabled'),
    ariaBusy: button.getAttribute('aria-busy'),
    focused: button === document.activeElement,
  }))).toEqual({
    text: 'Opening editor…',
    disabled: false,
    ariaDisabled: 'true',
    ariaBusy: 'true',
    focused: true,
  });
  await opening.dispatchEvent('click');
  await opening.dispatchEvent('click');
  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount('contact.get'))).toBe(2);

  const dialog = page.getByRole('dialog', { name: 'Edit contact' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Email')).toHaveAttribute('readonly', '');
  await expect(dialog.getByLabel('Name')).toBeFocused();

  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
});

test('Data preserves an unfinished contact edit through resize and Cancel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=contacts`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.locator(
    `[${DATA_CONTACT_ROW}="mary@example.test"] .data-contact-row-button`,
  ).click();
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Edit contact' });
  const name = dialog.getByLabel('Name');
  const relationship = dialog.getByRole('combobox', { name: 'Relationship' });
  const hidden = dialog.getByRole('checkbox', { name: 'Hidden', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
  await name.fill('Unfinished Mary');
  await name.evaluate((input: HTMLInputElement) => input.setSelectionRange(0, 10));
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(name).toBeFocused();
  expect(await name.evaluate((input: HTMLInputElement) =>
    input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0))).toBe('Unfinished');
  await expect(relationship).toBeInViewport({ ratio: 0.95 });
  await expect(hidden).toBeInViewport({ ratio: 0.95 });
  await relationship.selectOption('friend');
  await hidden.check();

  await page.setViewportSize({ width: 390, height: 844 });
  await cancel.focus();
  await page.keyboard.press('Enter');

  const guard = page.locator(`[${DATA_CONTACT_DISCARD_GUARD}]`);
  await expect(guard).toBeFocused();
  await page.locator(`[${DATA_CONTACT_DISCARD_KEEP}]`).click();
  await expect(guard).toHaveCount(0);
  await expect(name).toHaveValue('Unfinished Mary');
  await expect(relationship).toHaveValue('friend');
  await expect(hidden).toBeChecked();
  await expect(cancel).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(guard).toBeFocused();
  await page.locator(`[${DATA_CONTACT_DISCARD_COMMIT}]`).click();
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
});

test('Data does not reopen Contact edit after leaving its detail', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=contacts&contact_edit_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const row = page.locator(
    `[${DATA_CONTACT_ROW}="mary@example.test"] .data-contact-row-button`,
  );
  await row.click();
  await expect(page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`)).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount('contact.get'))).toBe(2);

  const back = page.getByRole('button', {
    name: '← Back to contacts',
    exact: true,
  });
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(row).toBeFocused();
  await page.waitForTimeout(900);

  await expect(page.getByRole('dialog', { name: 'Edit contact' })).toHaveCount(0);
  await expect(row).toBeFocused();
  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount('contact.get'))).toBe(2);
});

test('Data restores failed Contact edit focus without opening a dialog', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=contacts&contact_edit_response=fail-slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.locator(
    `[${DATA_CONTACT_ROW}="mary@example.test"] .data-contact-row-button`,
  ).click();
  await expect(page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`)).toBeVisible();
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await edit.focus();
  await page.keyboard.press('Enter');

  const opening = page.getByRole('button', {
    name: 'Opening editor…',
    exact: true,
  });
  await expect(opening).toBeFocused();
  await expect(page.getByRole('alert')).toHaveText(
    'Contact editor unavailable.',
  );
  await expect(page.getByRole('dialog', { name: 'Edit contact' })).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount('contact.get'))).toBe(2);
});

test('Data restores Contact edit focus after a successful save', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=contacts`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.locator(
    `[${DATA_CONTACT_ROW}="mary@example.test"] .data-contact-row-button`,
  ).click();
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Edit contact' });
  await dialog.getByLabel('Name').fill('Mary Updated');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await save.focus();
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');

  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount('contact.upsert'))).toBe(1);
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
});

test('Data restores the New contact trigger after a successful save', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=contacts`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const trigger = page.getByRole('button', { name: 'New contact', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await dialog.getByLabel('Email').fill('new@example.test');
  await dialog.getByLabel('Name').fill('New Person');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await save.focus();
  await page.keyboard.press('Enter');

  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount('contact.upsert'))).toBe(1);
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('Data keeps Contact save focused and single-flight', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=contacts&hold_rpc=contact.upsert`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const trigger = page.getByRole('button', { name: 'New contact', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  const email = dialog.getByLabel('Email');
  const name = dialog.getByLabel('Name');
  await email.fill('single-flight@example.test');
  await name.fill('Single Flight');
  const save = dialog.locator(
    '[data-recued-data-action="submit-contact-dialog"]',
  );
  await save.focus();
  await page.keyboard.press('Enter');

  await expect(save).toHaveText('Saving…');
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await expect(save).toHaveAttribute('aria-busy', 'true');
  await expect(save).not.toHaveAttribute('disabled', '');
  await expect(save).toBeFocused();
  await expect(email).toHaveAttribute('readonly', '');
  await expect(name).toHaveAttribute('readonly', '');
  await expect(dialog.getByLabel('Phone')).toHaveAttribute('readonly', '');
  await expect(dialog.getByLabel('Company')).toHaveAttribute('readonly', '');
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
  await expect(close).toHaveAttribute('aria-disabled', 'true');
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(save).toBeFocused();
  await close.dispatchEvent('click');
  await cancel.dispatchEvent('click');
  await expect(dialog).toBeVisible();
  await expect(save).toBeFocused();
  await save.dispatchEvent('click');
  await save.dispatchEvent('click');

  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount('contact.upsert'))).toBe(1);
  expect(await page.evaluate(
    () => window.__app.releaseRpcResponses?.('contact.upsert'),
  )).toBe(1);
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('Data retains a Contact save across tab and route leave', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=contacts&hold_rpc=contact.upsert`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const trigger = page.getByRole('button', { name: 'New contact', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await dialog.getByLabel('Email').fill('owned-save@example.test');
  await dialog.getByLabel('Name').fill('Owned Save');
  const save = dialog.locator(
    '[data-recued-data-action="submit-contact-dialog"]',
  );
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(save).toHaveText('Saving…');
  expect(await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    return window.dispatchEvent(event);
  })).toBe(false);

  await page.evaluate(() => {
    document.documentElement.setAttribute('data-audit-confirm-count', '0');
    window.confirm = (message?: string): boolean => {
      const root = document.documentElement;
      const count = Number(root.getAttribute('data-audit-confirm-count') ?? '0');
      root.setAttribute('data-audit-confirm-count', String(count + 1));
      root.setAttribute('data-audit-confirm-message', message ?? '');
      return false;
    };
    window.__app.setHash('#chat');
  });

  const html = page.locator('html');
  await expect(html).toHaveAttribute(
    'data-audit-confirm-message',
    'Something is still happening. Leave Data anyway?',
  );
  await expect.poll(() => page.evaluate(() => window.location.hash))
    .toBe('#data/contact');
  await expect(dialog).toBeVisible();
  await expect(save).toBeFocused();

  expect(await page.evaluate(
    () => window.__app.releaseRpcResponses?.('contact.upsert'),
  )).toBe(1);
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    return window.dispatchEvent(event);
  })).toBe(true);
  await page.evaluate(() => window.__app.setHash('#chat'));
  await expect(page).toHaveURL(/#chat$/);
  await expect(html).toHaveAttribute('data-audit-confirm-count', '1');
});

test('Data restores failed Contact save focus and draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=contacts&compose_commit_response=slow&contact_save_response=fail`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.getByRole('button', { name: 'New contact', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  const email = dialog.getByLabel('Email');
  const name = dialog.getByLabel('Name');
  await email.fill('retry@example.test');
  await name.fill('Retry Person');
  const save = dialog.locator(
    '[data-recued-data-action="submit-contact-dialog"]',
  );
  await save.focus();
  await page.keyboard.press('Enter');

  await expect(save).toHaveText('Saving…');
  await expect(save).toBeFocused();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Contact save unavailable.',
  );
  await expect(save).toHaveText('Save');
  await expect(save).toBeFocused();
  await expect(email).toHaveValue('retry@example.test');
  await expect(name).toHaveValue('Retry Person');
  await expect.poll(() => page.evaluate(() =>
    window.__app.rpcCallCount('contact.upsert'))).toBe(1);
});

test('Data contains long Contact identity text on a narrow phone', async ({ page }) => {
  const longName = `Contact${'Identity'.repeat(30)}`;
  const longEmail = `${'contact'.repeat(8)}@example.test`;
  const longCompany = `Company${'Identifier'.repeat(24)}`;
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=contacts&contact_text=long`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const row = page.locator(`[${DATA_CONTACT_ROW}]`).first();
  await expect(row.locator('.data-row-title')).toHaveText(longName);
  await expect(row.locator('.data-contact-company')).toHaveText(longCompany);
  await expect(row.locator('.data-row-meta')).toHaveText(longEmail);
  const listGeometry = await row.evaluate((node) => {
    const route = node.closest<HTMLElement>('[data-recued-data-route]');
    const elements = [
      node,
      node.querySelector<HTMLElement>('.data-contact-row-button'),
      node.querySelector<HTMLElement>('.data-contact-text'),
    ].filter((element): element is HTMLElement => element !== null);
    return {
      routeScrollWidth: route?.scrollWidth ?? 0,
      routeClientWidth: route?.clientWidth ?? 0,
      elements: elements.map((element) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      })),
    };
  });
  expect(listGeometry.routeScrollWidth)
    .toBeLessThanOrEqual(listGeometry.routeClientWidth);
  for (const bounds of listGeometry.elements) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
  }

  await row.getByRole('button').click();
  const heading = page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`);
  await expect(heading).toHaveText(longName);
  await expect(page.locator('.data-contact-detail-heading .data-row-meta'))
    .toHaveText(longEmail);
  const detailGeometry = await page.locator(
    '[data-recued-data-contact-detail]',
  ).evaluate((detail) => {
    const route = detail.closest<HTMLElement>('[data-recued-data-route]');
    const elements = [
      detail,
      detail.querySelector<HTMLElement>('.data-contact-detail-header'),
      detail.querySelector<HTMLElement>('.data-contact-detail-heading'),
      detail.querySelector<HTMLElement>(
        '[data-recued-data-contact-detail-heading]',
      ),
      detail.querySelector<HTMLElement>(
        '.data-contact-detail-heading .data-row-meta',
      ),
      detail.querySelector<HTMLElement>(
        '.data-contact-detail-heading .data-row-subtle',
      ),
      ...detail.querySelectorAll<HTMLElement>('.data-contact-value-text'),
    ].filter((element): element is HTMLElement => element !== null);
    return {
      routeScrollWidth: route?.scrollWidth ?? 0,
      routeClientWidth: route?.clientWidth ?? 0,
      elements: elements.map((element) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      })),
    };
  });
  expect(detailGeometry.routeScrollWidth)
    .toBeLessThanOrEqual(detailGeometry.routeClientWidth);
  for (const bounds of detailGeometry.elements) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
  }

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit contact' });
  await expect(dialog.getByLabel('Email')).toHaveValue(longEmail);
  await expect(dialog.getByLabel('Name')).toHaveValue(longName);
  await expect(dialog.getByLabel('Company')).toHaveValue(longCompany);
  const dialogGeometry = await dialog.evaluate((node) => ({
    left: node.getBoundingClientRect().left,
    right: node.getBoundingClientRect().right,
    scrollWidth: node.scrollWidth,
    clientWidth: node.clientWidth,
  }));
  expect(dialogGeometry.left).toBeGreaterThanOrEqual(-0.5);
  expect(dialogGeometry.right).toBeLessThanOrEqual(280.5);
  expect(dialogGeometry.scrollWidth).toBeLessThanOrEqual(
    dialogGeometry.clientWidth,
  );
});

test('Data previews contacts beside the desktop roster and opens the full profile on request', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 900 });
  await page.goto(`${HARNESS_URL}?data=contacts-paged&settle_reads=1#data/contact`);

  const search = page.getByRole('searchbox', { name: 'Search contacts' });
  const rows = page.locator(`[${DATA_CONTACT_ROW}]`);
  await expect(rows).toHaveCount(1);
  await search.fill('example.test');
  await expect(rows).toHaveCount(3);
  const john = page.getByRole('button', { name: 'Preview John Chen', exact: true });
  const mary = page.getByRole('button', { name: 'Preview Mary Rivera', exact: true });
  const contactGets = await page.evaluate(() => window.__app.rpcCallCount('contact.get'));
  await john.press('Enter');

  const pane = page.getByRole('complementary', { name: 'Contact preview' });
  await expect(pane.getByRole('heading', { name: 'John Chen', exact: true })).toBeFocused();
  await expect(pane.getByText('Wayfinder', { exact: true })).toBeVisible();
  await expect(pane.getByText('john@example.test', { exact: true })).toBeVisible();
  await expect(pane.getByText('+1 202-555-0143', { exact: true })).toBeVisible();
  await expect(john).toHaveAttribute('aria-expanded', 'true');
  await expect(search).toHaveValue('example.test');
  await expect(rows).toHaveCount(3);
  await expect(page).toHaveURL(/#data\/contact$/);
  const rosterBounds = await rows.first().boundingBox();
  const paneBounds = await pane.boundingBox();
  expect(paneBounds!.x).toBeGreaterThan(rosterBounds!.x + rosterBounds!.width);

  await mary.click();
  await expect(pane.getByRole('heading', { name: 'Mary Rivera', exact: true })).toBeFocused();
  await expect(john).toHaveAttribute('aria-expanded', 'false');
  await expect(pane.getByText('john@example.test', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(mary).toHaveAttribute('aria-expanded', 'false');
  await expect(mary).toBeFocused();

  await mary.press('Space');
  await pane.getByRole('button', { name: 'Close preview', exact: true }).click();
  await expect(pane).toHaveCount(0);
  await expect(mary).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.get'))).toBe(contactGets);

  await mary.press('Enter');
  await pane.getByRole('button', { name: 'Open contact', exact: true }).click();
  const detail = page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`);
  await expect(detail).toHaveText('Mary Rivera');
  await expect(detail).toBeFocused();
  await expect(page).toHaveURL(/#data\/contact\/mary%40example\.test$/);
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.get'))).toBe(contactGets + 1);
  await page.getByRole('button', { name: '← Back to contacts', exact: true }).press('Enter');
  await expect(search).toHaveValue('example.test');
  await expect(rows).toHaveCount(3);
  await expect(mary).toBeFocused();
  await expect(pane).toHaveCount(0);

  await mary.press('Enter');
  await pane.getByRole('button', { name: 'Open contact', exact: true }).press('Enter');
  await expect(detail).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/#data\/contact$/);
  await expect(search).toHaveValue('example.test');
  await expect(rows).toHaveCount(3);
  await expect(mary).toBeFocused();
  await expect(pane).toHaveCount(0);
});

test('Data retires the contact preview when the query or desktop breakpoint changes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${HARNESS_URL}?data=contacts-paged&settle_reads=1#data/contact`);
  const row = page.locator(`[${DATA_CONTACT_ROW}="mary@example.test"]`);
  const preview = row.getByRole('button', { name: 'Preview Mary Rivera', exact: true });
  const pane = page.getByRole('complementary', { name: 'Contact preview' });
  const search = page.getByRole('searchbox', { name: 'Search contacts' });

  await preview.press('Enter');
  await expect(pane).toBeVisible();
  await search.fill('Mary');
  await expect(pane).toHaveCount(0);
  await expect(search).toHaveValue('Mary');
  await expect(search).toBeFocused();

  await preview.press('Enter');
  await expect(pane.getByRole('heading', { name: 'Mary Rivera', exact: true })).toBeFocused();
  await page.setViewportSize({ width: 1279, height: 900 });
  await expect(pane).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  const openRow = row.locator('.data-contact-row-button');
  await expect(openRow).toBeFocused();
  await expect(search).toHaveValue('Mary');

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(preview).toHaveAttribute('aria-expanded', 'false');
  await expect(pane).toHaveCount(0);
  await expect(openRow).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(preview).toHaveCount(0);
  await openRow.press('Enter');
  await expect(page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`)).toHaveText('Mary Rivera');
});

test('Data keeps a scrolled contact roster in place on a short desktop viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.addInitScript(() => {
    Object.assign(window, { __connectionsFixture: (method: string) => {
      if (method !== 'contact.search.local') return;
      const contacts: ContactRecord[] = Array.from({ length: 40 }, (_, index) => {
        const email = `person-${index}@example.test`;
        return {
          _id: email, _collection: 'contact', email, name: `Roster Person ${index}`, company: 'Directory',
          first_seen: 1, last_interaction: 1, interaction_count: index,
          source: 'manual', created_at: 1, updated_at: 1,
        };
      });
      return { result: { contacts, total: contacts.length, rollups: {} } };
    } });
  });
  await page.goto(`${HARNESS_URL}?data=contacts-paged&settle_reads=1#data/contact`);
  await page.getByRole('searchbox', { name: 'Search contacts' }).fill('Roster');
  const row = page.getByRole('button', { name: 'Preview Roster Person 30', exact: true });
  await row.scrollIntoViewIfNeeded();
  const scrollTop = () => page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);
  const before = await scrollTop();
  expect(before).toBeGreaterThan(0);

  await row.click();
  const pane = page.getByRole('complementary', { name: 'Contact preview' });
  await expect(pane.getByRole('heading', { name: 'Roster Person 30', exact: true })).toBeFocused();
  await expect(pane.getByRole('button', { name: 'Open contact', exact: true })).toBeInViewport();
  expect(Math.abs(await scrollTop() - before)).toBeLessThan(2);

  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await expect(pane).toHaveCount(0);
  expect(Math.abs(await scrollTop() - before)).toBeLessThan(2);
});

test.describe('Contacts directory on a touch viewport', () => {
  test.use({ viewport: { width: 390, height: 620 }, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const contacts = Array.from({ length: 32 }, (_, index) => {
        const number = index + 1;
        return {
          contact_id: `roster-${number}`, email: `person-${number}@example.test`, name: `Roster Person ${number}`,
          company: number % 2 === 0 ? 'Directory' : 'Office', source: 'manual',
          first_seen: 1, last_interaction: 1, interaction_count: index,
        };
      });
      Object.assign(window, { __connectionsFixture: (method: string, args: Record<string, unknown>) => {
        if (method === 'contact.list' || method === 'contact.search.local') {
          const query = String(args.query ?? args.name_contains ?? '').toLowerCase();
          const matches = contacts.filter(row => [row.name, row.email, row.company].some(value => value.toLowerCase().includes(query)));
          return { result: { contacts: matches, total: matches.length, rollups: {} } };
        }
        if (method === 'contact.get') return { result: { contact: contacts.find(row => row.email === args.email) ?? null } };
        if (method === 'contact.source.list') {
          return { result: { sources: [{
            source_id: 'book.team.contact', source_label: 'Team directory', degraded: true, stale: false,
            last_success_at: null, last_error_code: 'unavailable', last_error_message: 'Team directory timed out.', last_cycle: null,
          }] } };
        }
        if (method === 'yours.spheres') {
          const refs = args.refs as { collection: string; id: string }[];
          return { result: { placements: refs.map(ref => ({
            ref, sphere: Number(ref.id.split('-').at(-1)) % 2 === 0 ? 'professional' : 'personal',
            reason: 'User choice', pinned: true,
          })) } };
        }
      } });
    });
    await page.goto(`${HARNESS_URL}?data=contacts&settle_reads=1&connection=source-answer#data/contact`);
    await expect(page.locator(`[${DATA_CONTACT_ROW}]`)).toHaveCount(32);
  });

  test('shows a source warning above usable contacts and keeps diagnostics open during filtering', async ({ page }) => {
    const rows = page.locator(`[${DATA_CONTACT_ROW}]`);
    const sources = page.locator('[data-recued-data-contact-sources]');
    const summary = sources.locator('summary').first();
    await expect(summary).toContainText('Team directory');
    await expect(summary).toContainText('1 of 1 need attention');
    await expect(rows.first()).toBeInViewport({ ratio: 1 });
    const diagnostic = sources.getByText('Team directory timed out.', { exact: true });
    await expect(diagnostic).toBeHidden();

    await summary.tap();
    await sources.getByText('What went wrong', { exact: true }).tap();
    await expect(diagnostic).toBeVisible();
    const filters = page.getByRole('button', { name: /^Filters/ });
    const sphere = page.getByRole('combobox', { name: 'Data sphere', exact: true });
    await expect(sphere).toBeHidden();
    await filters.tap();
    await sphere.selectOption('professional');
    await expect(rows).toHaveCount(16);
    await expect(sphere).toBeFocused();
    await expect(diagnostic).toBeVisible();
    await sphere.press('Escape');
    await expect(filters).toBeFocused();
    await expect(filters).toHaveAccessibleName('Filters, Work sphere active');
    await expect(sphere).toBeHidden();
    await summary.tap();
    await expect(diagnostic).toBeHidden();

    const more = page.getByRole('button', { name: 'More', exact: true });
    await more.tap();
    const duplicates = page.getByRole('button', { name: 'Find duplicates', exact: true });
    const importContacts = page.getByRole('button', { name: 'Import', exact: true });
    await expect(duplicates).toBeVisible();
    await importContacts.tap();
    await expect(page).toHaveURL(/#data\/contact\/import$/);
    await page.getByRole('button', { name: /Back to contacts/i }).tap();
    await expect(importContacts).toBeFocused();
    await expect(rows).toHaveCount(16);
  });

  test('restores a searched directory from both profile Back actions', async ({ page }) => {
    const search = page.getByRole('searchbox', { name: 'Search contacts' });
    await search.fill('Directory');
    const rows = page.locator(`[${DATA_CONTACT_ROW}]`);
    await expect(rows).toHaveCount(16);
    const row = rows.filter({ hasText: 'Roster Person 24' }).getByRole('button');
    const heading = page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`);
    const scrollTop = () => page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);
    const backActions = [
      () => page.goBack(),
      () => page.getByRole('button', { name: '← Back to contacts', exact: true }).tap(),
    ];
    for (const back of backActions) {
      await row.scrollIntoViewIfNeeded();
      const before = await scrollTop();
      expect(before).toBeGreaterThan(0);
      await row.tap();
      await expect(heading).toHaveText('Roster Person 24');
      await expect(heading).toBeFocused();
      await back();
      await expect(page).toHaveURL(/#data\/contact$/);
      await expect(search).toHaveValue('Directory');
      await expect(rows).toHaveCount(16);
      await expect(row).toBeFocused();
      await expect.poll(scrollTop).toBe(before);
    }
  });
});

test('Data hands keyboard focus from a contact row to its loaded detail', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=contacts`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const row = page.locator(
    `[${DATA_CONTACT_ROW}="mary@example.test"] .data-contact-row-button`,
  );
  await expect(row).toBeVisible();
  await row.focus();
  await expect(row).toBeFocused();
  await page.keyboard.press('Enter');

  const heading = page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`);
  await expect(heading).toHaveText('Mary Rivera');
  await expect(heading).toBeFocused();
  await expect(page.locator('.memory-entity-detail-title')).toHaveJSProperty(
    'tagName',
    'H4',
  );
  const activitySectionHeadings = await page
    .locator('.memory-entity-detail-section-title')
    .evaluateAll((elements) => elements.map((element) => element.tagName));
  expect(new Set(activitySectionHeadings)).toEqual(new Set(['H5']));
});

test('Data renders a prior in-page hash after opening contact detail', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=contacts`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const row = page.locator(
    `[${DATA_CONTACT_ROW}="mary@example.test"] .data-contact-row-button`,
  );
  await row.click();
  const heading = page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`);
  await expect(heading).toHaveText('Mary Rivera');
  await expect(page).toHaveURL(/#data\/contact\/mary%40example\.test$/);

  // Opening the detail writes through History (which emits no hashchange).
  // Returning to the prior hash must not equal a stale shell cache and no-op.
  await page.evaluate(() => window.__app.setHash('#data/contact'));
  await expect(page).toHaveURL(/#data\/contact$/);
  await expect(heading).toHaveCount(0);
  await expect(row).toBeVisible();
});

test('Data returns keyboard focus from contact detail to its exact row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=contacts`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const row = page.locator(
    `[${DATA_CONTACT_ROW}="mary@example.test"] .data-contact-row-button`,
  );
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`)).toBeFocused();

  const back = page.getByRole('button', {
    name: '← Back to contacts',
    exact: true,
  });
  await back.focus();
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(row).toBeVisible();
  await expect(row).toBeFocused();
});

test('Data guards contact pagination and advances focus on the final page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=contacts-paged&data_pagination_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  const loadMore = page.locator(`[${DATA_CONTACT_LOAD_MORE}] button`);
  await expect(loadMore).toBeVisible();
  await loadMore.focus();
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('contact.list'),
  );
  await page.evaluate((attr) => {
    document.querySelector<HTMLElement>(`[${attr}] button`)?.click();
    document.querySelector<HTMLElement>(`[${attr}] button`)?.click();
  }, DATA_CONTACT_LOAD_MORE);

  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('contact.list')),
  ).toBe(before + 1);
  expect(await loadMore.evaluate((button) => ({
    text: button.textContent?.trim(),
    disabled: button.hasAttribute('disabled'),
    ariaDisabled: button.getAttribute('aria-disabled'),
    ariaBusy: button.getAttribute('aria-busy'),
    focused: button === document.activeElement,
  }))).toEqual({
    text: 'Loading…',
    disabled: false,
    ariaDisabled: 'true',
    ariaBusy: 'true',
    focused: true,
  });

  const second = page.locator(
    `[${DATA_CONTACT_ROW}="john@example.test"] .data-contact-row-button`,
  );
  await expect(second).toBeVisible();
  await expect(page.locator(
    `[${DATA_CONTACT_ROW}="zoe@example.test"]`,
  )).toHaveCount(0);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('contact.list')),
  ).toBe(before + 1);
  await expect(loadMore).toBeFocused();

  await page.keyboard.press('Enter');
  const final = page.locator(
    `[${DATA_CONTACT_ROW}="zoe@example.test"] .data-contact-row-button`,
  );
  await expect(final).toBeVisible();
  await expect(page.locator(`[${DATA_CONTACT_LOAD_MORE}]`)).toHaveCount(0);
  await expect(final).toBeFocused();
});

test('Data keeps narrow Booking filters usable', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(`${HARNESS_URL}?data=work-entities-paged#data/booking`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const search = page.getByRole('searchbox', { name: 'Search bookings' });
  const filters = page.getByRole('button', { name: 'Booking filters', exact: true });
  const status = page.getByRole('combobox', { name: 'Filter bookings by status', exact: true });
  const source = page.getByRole('combobox', { name: 'Source', exact: true });
  await expect(status).toBeHidden();
  await filters.press('Enter');
  await expect(status).toBeVisible();
  await expect(source).toBeVisible();
  await status.selectOption('confirmed');
  for (const control of [search, filters, source, status]) {
    const bounds = await control.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(280.5);
  }
  await status.press('Escape');
  await expect(filters).toBeFocused();
  await expect(filters).toHaveAccessibleDescription('Confirmed');
});

test('Data contains long work-entity text on a narrow phone', async ({ page }) => {
  const longTitle = `WorkEntity${'Identity'.repeat(30)}`;
  const longBody = `Details${'Provider'.repeat(30)}`;
  const longSource = `Source${'Provider'.repeat(30)}`;
  const longRelationship = `task-${'Related'.repeat(30)}`;
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=work-entities-paged&work_entity_text=long#data/task`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const row = page.locator(
    '[data-action="open-edit-work-entity"][data-entity-id="task-0"]',
  );
  await expect(row.locator('.work-entity-list-row-primary'))
    .toHaveText(longTitle);
  await expect(row.locator('.work-entity-list-row-secondary'))
    .toContainText(longBody.slice(0, 40));
  await expect(row.locator('.work-entity-list-row-source'))
    .toHaveText(longSource);
  const filters = page.getByRole('button', { name: 'Task filters', exact: true });
  await filters.click();
  const listGeometry = await page.locator('.work-entity-page').evaluate(
    (surface) => {
      const route = surface.closest<HTMLElement>('[data-recued-data-route]');
      const elements = [
        surface,
        surface.querySelector<HTMLElement>('.work-entity-page-source-row'),
        surface.querySelector<HTMLElement>('.work-entity-source-dropdown'),
        surface.querySelector<HTMLElement>(
          '.work-entity-source-dropdown-select',
        ),
        surface.querySelector<HTMLElement>('.work-entity-list-row'),
        surface.querySelector<HTMLElement>('.work-entity-list-row-button'),
        surface.querySelector<HTMLElement>('.work-entity-list-row-primary'),
        surface.querySelector<HTMLElement>('.work-entity-list-row-secondary'),
        surface.querySelector<HTMLElement>('.work-entity-list-row-source'),
      ].filter((element): element is HTMLElement => element !== null);
      return {
        routeScrollWidth: route?.scrollWidth ?? 0,
        routeClientWidth: route?.clientWidth ?? 0,
        elements: elements.map((element) => ({
          left: element.getBoundingClientRect().left,
          right: element.getBoundingClientRect().right,
        })),
      };
    },
  );
  expect(listGeometry.routeScrollWidth)
    .toBeLessThanOrEqual(listGeometry.routeClientWidth);
  for (const bounds of listGeometry.elements) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
  }

  await filters.press('Escape');
  await row.click();
  await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Task' });
  await expect(dialog.getByLabel('Title')).toHaveValue(longTitle);
  await expect(dialog.getByLabel('Notes')).toHaveValue(longBody);
  await expect(dialog.locator('.work-entity-dialog-source-value'))
    .toHaveText(longSource);
  await dialog.getByRole('button', { name: 'More details', exact: true }).click();
  await expect(dialog.locator('[data-form-array-item="blocks_task"][data-form-array-index="0"]'))
    .toHaveValue(longRelationship);
  const dialogGeometry = await dialog.evaluate((surface) => {
    const elements = [
      surface,
      surface.querySelector<HTMLElement>('.work-entity-dialog-form'),
      surface.querySelector<HTMLElement>('.work-entity-dialog-source-static'),
      surface.querySelector<HTMLElement>('.work-entity-dialog-source-value'),
    ].filter((element): element is HTMLElement => element !== null);
    return elements.map((element) => ({
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
  });
  for (const bounds of dialogGeometry) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
  }
});

test('Data guards task pagination and advances focus on the final page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=work-entities-paged&data_pagination_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/task'));

  const loadMore = page.locator(`[${DATA_WORK_ENTITY_LOAD_MORE}] button`);
  await expect(loadMore).toBeVisible();
  await loadMore.focus();
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('work_entity.list'),
  );
  await page.evaluate((attr) => {
    document.querySelector<HTMLElement>(`[${attr}] button`)?.click();
    document.querySelector<HTMLElement>(`[${attr}] button`)?.click();
  }, DATA_WORK_ENTITY_LOAD_MORE);

  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('work_entity.list')),
  ).toBe(before + 1);
  expect(await loadMore.evaluate((button) => ({
    text: button.textContent?.trim(),
    disabled: button.hasAttribute('disabled'),
    ariaDisabled: button.getAttribute('aria-disabled'),
    ariaBusy: button.getAttribute('aria-busy'),
    focused: button === document.activeElement,
  }))).toEqual({
    text: 'Loading…',
    disabled: false,
    ariaDisabled: 'true',
    ariaBusy: 'true',
    focused: true,
  });

  const second = page.locator(
    '[data-action="open-edit-work-entity"][data-entity-id="task-1"]',
  );
  await expect(second).toBeVisible();
  await expect(page.locator('[data-entity-id="task-2"]')).toHaveCount(0);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('work_entity.list')),
  ).toBe(before + 1);
  await expect(loadMore).toBeFocused();

  await page.keyboard.press('Enter');
  const final = page.locator(
    '[data-action="open-edit-work-entity"][data-entity-id="task-2"]',
  );
  await expect(final).toBeVisible();
  await expect(page.locator(`[${DATA_WORK_ENTITY_LOAD_MORE}]`)).toHaveCount(0);
  await expect(final).toBeFocused();
});

test('Data carries task-row focus through edit loading and back from the dialog', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=work-entities-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/task'));

  const row = page.locator(
    '[data-action="open-edit-work-entity"][data-entity-id="task-0"]',
  );
  const readsBefore = await page.evaluate(
    () => window.__app.rpcCallCount('work_entity.get'),
  );
  await row.focus();
  await page.keyboard.press('Enter');

  await expect(row).toHaveAttribute('aria-disabled', 'true');
  await expect(row).toHaveAttribute('aria-busy', 'true');
  await expect(row).not.toHaveAttribute('disabled');
  await expect(row).toContainText('Opening…');
  await expect(row).toBeFocused();
  await row.evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('work_entity.get')),
  ).toBe(readsBefore + 1);

  await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Task' });
  const title = dialog.getByLabel('Title');
  await expect(title).toHaveValue('Task 0');
  await expect(title).toBeFocused();
  await expect(title).toBeInViewport();

  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(save).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();
});

test('Data protects an unfinished task edit from dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=work-entities-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/task'));

  const row = page.locator(
    '[data-action="open-edit-work-entity"][data-entity-id="task-0"]',
  );
  await row.click();
  await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Task' });
  const title = dialog.getByLabel('Title');
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await title.fill('Unfinished task edit');
  await close.focus();
  await page.keyboard.press('Enter');

  const guard = page.locator(`[${DATA_WORK_ENTITY_DISCARD_GUARD}]`);
  await expect(dialog).toBeVisible();
  await expect(guard).toHaveAttribute('role', 'alertdialog');
  await expect(guard).toBeFocused();
  await expect(guard).toContainText('Discard your task changes?');
  const guardActionHeights = await guard.getByRole('button').evaluateAll(
    (buttons) => buttons.map((button) => button.getBoundingClientRect().height),
  );
  expect(Math.min(...guardActionHeights)).toBeGreaterThanOrEqual(36);

  await page.keyboard.press('Escape');
  await expect(guard).toHaveCount(0);
  await expect(title).toHaveValue('Unfinished task edit');
  await expect(close).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(guard).toBeFocused();
  await page.locator(`[${DATA_WORK_ENTITY_DISCARD_KEEP}]`).click();
  await expect(guard).toHaveCount(0);
  await expect(close).toBeFocused();
  await expect(title).toHaveValue('Unfinished task edit');

  await page.keyboard.press('Enter');
  const discard = page.locator(`[${DATA_WORK_ENTITY_DISCARD_COMMIT}]`);
  await expect(discard).toHaveText('Discard changes');
  await discard.click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText('Task 0');
  await expect(row).toBeFocused();
});

test('Data focuses a newly added task relationship without losing the draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=work-entities-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/task'));

  await page.locator(
    '[data-action="open-edit-work-entity"][data-entity-id="task-0"]',
  ).click();
  await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Task' });
  const title = dialog.getByLabel('Title');
  await title.fill('Draft survives repaint');
  await dialog.getByRole('button', { name: 'More details', exact: true }).click();
  const add = dialog.getByRole('button', { name: 'Add Depends on' });
  await add.focus();
  await page.keyboard.press('Enter');

  const entry = dialog.getByRole('combobox', { name: 'Depends on 1' });
  await expect(entry).toHaveCount(1);
  await expect(entry).toBeFocused();
  await expect(entry).toBeInViewport();
  await expect(title).toHaveValue('Draft survives repaint');
});

test('Data restores task relationship removal focus to a survivor or Add', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: { kind?: string; id?: string; query?: string }) => {
    const tasks = ['a', 'b'].map(letter => ({ _kind: 'task', id: `task-${letter}`, title: `Dependency ${letter.toUpperCase()}`,
      done: false, blocks_task_ids: [], source_id: 'recued.task', sync_state: 'live', conflict_policy: 'recued_wins', created_at: 1, updated_at: 1, last_seen_at: 1 }));
    if (method === 'work_entity.get' && args.kind === 'task' && tasks.some(task => task.id === args.id)) return { result: { entity: tasks.find(task => task.id === args.id) } };
    if (method === 'work_entity.search' && args.kind === 'task') return { result: { groups: [{ kind: 'task', offset: 0, more: false,
      matches: tasks.filter(task => task.title.toLowerCase().includes((args.query ?? '').toLowerCase())).map(task => ({ id: task.id, title: task.title,
        source_id: task.source_id, source_label: 'Recued', excerpt: '', updated_at: 1, stale: false, pending_write: false })) }] } };
    return undefined;
  } }));
  await page.goto(`${HARNESS_URL}?data=work-entities-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/task'));

  await page.locator(
    '[data-action="open-edit-work-entity"][data-entity-id="task-0"]',
  ).click();
  await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Task' });
  const title = dialog.getByLabel('Title');
  await title.fill('Removal draft survives');
  await dialog.getByRole('button', { name: 'More details', exact: true }).click();
  const add = dialog.getByRole('button', { name: 'Add Depends on' });
  await add.click();
  await dialog.getByRole('combobox', { name: 'Depends on 1' }).fill('Dependency A');
  await dialog.getByRole('option', { name: 'Dependency A · Recued', exact: true }).click();
  await add.click();
  await dialog.getByRole('combobox', { name: 'Depends on 2' }).fill('Dependency B');
  await dialog.getByRole('option', { name: 'Dependency B · Recued', exact: true }).click();

  const firstRemove = dialog.getByRole('button', {
    name: 'Remove Depends on 1',
  });
  await firstRemove.focus();
  await page.keyboard.press('Enter');
  const survivor = dialog.getByRole('combobox', { name: 'Depends on 1' });
  await expect(survivor).toHaveValue('Dependency B · Recued');
  await expect(dialog.locator('[data-form-array-item="blocks_task"][data-form-array-index="0"]')).toHaveValue('task-b');
  await expect(survivor).toBeFocused();
  await expect(survivor).toBeInViewport();
  await expect(title).toHaveValue('Removal draft survives');

  const lastRemove = dialog.getByRole('button', {
    name: 'Remove Depends on 1',
  });
  await lastRemove.focus();
  await page.keyboard.press('Enter');
  await expect(survivor).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(add).toBeInViewport();
  await expect(title).toHaveValue('Removal draft survives');
});

test('Data keeps task save visible, single-flight, and returns focus to the updated row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=work-entities-paged&hold_rpc=work_entity.upsert`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/task'));

  const row = page.locator(
    '[data-action="open-edit-work-entity"][data-entity-id="task-0"]',
  );
  await row.click();
  await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Task' });
  await dialog.getByLabel('Title').fill('Task polished');
  const save = dialog.locator(
    '[data-action="submit-work-entity-dialog"]',
  );
  const writesBefore = await page.evaluate(
    () => window.__app.rpcCallCount('work_entity.upsert'),
  );
  await save.focus();
  await page.keyboard.press('Enter');

  await expect(save).toHaveText('Saving…');
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await expect(save).toHaveAttribute('aria-busy', 'true');
  await expect(save).not.toHaveAttribute('disabled');
  await expect(save).toBeFocused();
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
  await expect(close).toHaveAttribute('aria-disabled', 'true');
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(save).toBeFocused();
  await close.dispatchEvent('click');
  await cancel.dispatchEvent('click');
  await page.locator('.work-entity-dialog-backdrop').dispatchEvent('click');
  await expect(dialog).toBeVisible();
  await expect(save).toBeFocused();
  await save.evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert')),
  ).toBe(writesBefore + 1);

  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('work_entity.upsert'))).toBe(1);
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText('Task polished');
  await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Back to tasks', exact: true }).click();
  await expect(row).toBeFocused();
});

test('Data moves task validation ownership to the first invalid field', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=work-entities-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/task'));

  await page.locator(
    '[data-action="open-edit-work-entity"][data-entity-id="task-0"]',
  ).click();
  await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Task' });
  const title = dialog.getByLabel('Title');
  await title.fill('');
  const writesBefore = await page.evaluate(
    () => window.__app.rpcCallCount('work_entity.upsert'),
  );
  const save = dialog.locator(
    '[data-action="submit-work-entity-dialog"]',
  );
  await save.focus();
  await page.keyboard.press('Enter');

  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await expect(title).toHaveValue('');
  await expect(title).toBeFocused();
  await expect(title).toBeInViewport();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert')),
  ).toBe(writesBefore);
});

test('Data contains long form-response text on a narrow phone', async ({ page }) => {
  const longEmail = `${'visitor'.repeat(8)}@example.test`;
  const longEndpoint = `Endpoint${'Identifier'.repeat(24)}`;
  const longDefinition = `Form${'Definition'.repeat(24)}`;
  const longSource = `Template${'Provider'.repeat(24)}`;
  const longFieldLabel = `Question${'Identifier'.repeat(24)}`;
  const longValue = `Answer${'Provider'.repeat(30)}`;
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=form-responses-paged&form_response_text=long`
      + '#data/form_response',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const row = page.locator('[data-recued-data-form-response-row]').first();
  await expect(row.locator('.data-row-title')).toHaveText(longEmail);
  await expect(row.locator('.data-row-meta')).toHaveText(longSource);
  expect(await page.locator('[data-recued-data-route]').evaluate((route) => (
    route.scrollWidth <= route.clientWidth
  ))).toBe(true);

  await row.getByRole('button').click();
  const detail = page.locator('[data-recued-data-form-response-detail]');
  await expect(page.locator(`[${DATA_FORM_RESPONSE_DETAIL_HEADING}]`))
    .toHaveText(longEmail);
  await expect(detail.locator('.data-response-field dt'))
    .toHaveText(longFieldLabel);
  await expect(detail.locator('.data-response-field dd'))
    .toHaveText(longValue);
  await expect(detail.locator('.data-response-meta')).toContainText(
    longDefinition,
  );
  await expect(detail.locator('.data-response-meta')).toContainText(
    longEndpoint,
  );
  await expect(page.locator(`[${DATA_FORM_RESPONSE_EMAIL}]`))
    .toHaveValue(longEmail);
  await expect(page.locator(`[${DATA_FORM_RESPONSE_VALUES}]`))
    .toContainText(longValue);

  const detailGeometry = await detail.evaluate((surface) => {
    const route = surface.closest<HTMLElement>('[data-recued-data-route]');
    const elements = [
      surface,
      surface.querySelector<HTMLElement>(
        '.data-form-response-detail-content',
      ),
      surface.querySelector<HTMLElement>('.data-response-header'),
      surface.querySelector<HTMLElement>(
        '[data-recued-data-form-response-detail-heading]',
      ),
      ...surface.querySelectorAll<HTMLElement>('.data-response-meta > div'),
      ...surface.querySelectorAll<HTMLElement>('.data-response-meta dd'),
      surface.querySelector<HTMLElement>('.data-response-fields'),
      surface.querySelector<HTMLElement>('.data-response-field'),
      surface.querySelector<HTMLElement>('.data-response-field dt'),
      surface.querySelector<HTMLElement>('.data-response-field dd'),
      surface.querySelector<HTMLElement>('.data-response-editor'),
    ].filter((element): element is HTMLElement => element !== null);
    return {
      routeScrollWidth: route?.scrollWidth ?? 0,
      routeClientWidth: route?.clientWidth ?? 0,
      elements: elements.map((element) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      })),
    };
  });
  expect(detailGeometry.routeScrollWidth)
    .toBeLessThanOrEqual(detailGeometry.routeClientWidth);
  for (const bounds of detailGeometry.elements) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
  }
});

test('Data guards form-response pagination and advances focus on the final page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=form-responses-paged&data_pagination_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/form_response'));

  const loadMore = page.locator(`[${DATA_FORM_RESPONSE_LOAD_MORE}] button`);
  await expect(loadMore).toBeVisible();
  await loadMore.focus();
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('form_response.list'),
  );
  await page.evaluate((attr) => {
    document.querySelector<HTMLElement>(`[${attr}] button`)?.click();
    document.querySelector<HTMLElement>(`[${attr}] button`)?.click();
  }, DATA_FORM_RESPONSE_LOAD_MORE);

  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('form_response.list')),
  ).toBe(before + 1);
  expect(await loadMore.evaluate((button) => ({
    text: button.textContent?.trim(),
    disabled: button.hasAttribute('disabled'),
    ariaDisabled: button.getAttribute('aria-disabled'),
    ariaBusy: button.getAttribute('aria-busy'),
    focused: button === document.activeElement,
  }))).toEqual({
    text: 'Loading…',
    disabled: false,
    ariaDisabled: 'true',
    ariaBusy: 'true',
    focused: true,
  });

  const second = page.locator(
    '[data-recued-data-form-response-row="submission-1"] button',
  );
  await expect(second).toBeVisible();
  await expect(page.locator(
    '[data-recued-data-form-response-row="submission-2"]',
  )).toHaveCount(0);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('form_response.list')),
  ).toBe(before + 1);
  await expect(loadMore).toBeFocused();

  await page.keyboard.press('Enter');
  const final = page.locator(
    '[data-recued-data-form-response-row="submission-2"] button',
  );
  await expect(final).toBeVisible();
  await expect(page.locator(`[${DATA_FORM_RESPONSE_LOAD_MORE}]`)).toHaveCount(0);
  await expect(final).toBeFocused();
});

test('Data hands form-response focus into detail and returns it to the row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/form_response'));

  const row = page.locator(
    '[data-recued-data-form-response-row="submission-0"] button',
  );
  await expect(row).toBeVisible();
  await row.focus();
  await page.keyboard.press('Enter');

  const heading = page.locator(`[${DATA_FORM_RESPONSE_DETAIL_HEADING}]`);
  await expect(heading).toHaveText('visitor-0@example.test');
  await expect(heading).toBeFocused();

  const back = page.getByRole('button', {
    name: '← Back to form responses',
    exact: true,
  });
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(row).toBeVisible();
  await expect(row).toBeFocused();
});

test('Data desktop form responses keep loaded rows and reading position through an edit and browser Back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged&form_response_workspace=1#data/form_response`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const rows = page.locator('[data-recued-data-form-response-row]');
  const selected = rows.filter({ has: page.getByText('visitor-25@example.test', { exact: true }) }).getByRole('button');
  await expect(rows).toHaveCount(20);
  await page.getByRole('button', { name: 'Load more', exact: true }).click();
  await expect(rows).toHaveCount(34);
  const listReads = await page.evaluate(() => window.__app.rpcCallCount('form_response.list'));
  await selected.click();

  const pane = page.getByRole('region', { name: 'visitor-25@example.test', exact: true });
  await expect(pane.getByRole('heading', { name: 'visitor-25@example.test' })).toBeFocused();
  await expect(selected).toHaveAttribute('aria-current', 'true');
  await expect(selected).toBeInViewport();
  const rowBox = (await selected.boundingBox())!, paneBox = (await pane.boundingBox())!;
  expect(rowBox.x + rowBox.width).toBeLessThan(paneBox.x);
  await expect(pane.getByRole('heading', { name: 'Answers', exact: true })).toBeInViewport();
  await expect(pane.locator('.data-response-fields')).toContainText('Project 25');
  await expect(pane.getByRole('button', { name: 'Run this response', exact: true })).toBeVisible();
  await expect(pane.getByRole('link', { name: 'Automate this form', exact: true })).toBeVisible();
  await expect(page.locator('summary').filter({ hasText: /^Export all$/ })).toBeVisible();
  await expect(pane.getByRole('textbox', { name: 'Answers (JSON)', exact: true })).toHaveCount(0);

  await pane.getByRole('button', { name: 'Edit working record', exact: true }).click();
  const email = pane.getByRole('textbox', { name: 'Email', exact: true });
  const answers = pane.getByRole('textbox', { name: 'Answers (JSON)', exact: true });
  const save = pane.getByRole('button', { name: 'Save changes', exact: true });
  const cancel = pane.getByRole('button', { name: 'Cancel editing', exact: true });
  await expect(email).toBeFocused();
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  const originalAnswers = await answers.inputValue();
  await answers.fill('[]');
  await pane.locator('[data-form-response-reader-scroll]').evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await save.press('Enter');
  await expect(answers).toBeFocused();
  await expect(answers).toHaveValue('[]');
  await expect(answers).toHaveAccessibleDescription('Answers have to be a JSON object.');
  await expect(pane.getByRole('alert')).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.__app.rpcCallCount('form_response.update'))).toBe(0);
  await answers.fill(originalAnswers);
  await email.fill('reviewed-25@example.test');
  await pane.getByRole('combobox', { name: 'Lifecycle', exact: true }).selectOption('in_review');
  await save.press('Enter');
  const updated = rows.filter({ has: page.getByText('reviewed-25@example.test', { exact: true }) }).getByRole('button');
  await expect(updated).toContainText(/in review/i);
  await expect(rows).toHaveCount(34);
  const scrollTop = () => page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);
  const savedTop = await scrollTop();
  expect(savedTop).toBeGreaterThan(0);
  await page.goBack();
  await expect(page).toHaveURL(/#data\/form_response$/);
  await expect(page.getByRole('button', { name: 'Close response', exact: true })).toHaveCount(0);
  await expect(updated).toBeFocused();
  await expect(rows).toHaveCount(34);
  await expect.poll(async () => Math.abs(await scrollTop() - savedTop)).toBeLessThan(3);
  expect(await page.evaluate(() => window.__app.rpcCallCount('form_response.list'))).toBe(listReads);

  await page.evaluate(() => window.__app.setHash('#data/form_response/submission-25'));
  await expect(page.getByRole('button', { name: '← Back to form responses', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Email', exact: true })).toHaveValue('reviewed-25@example.test');
  await expect(rows).toHaveCount(0);
});

test('Data desktop form responses ignore stale reads and protect the working draft when switching rows', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 768 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged&hold_rpc=form_response.get#data/form_response`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const first = page.locator('[data-recued-data-form-response-row="submission-0"] button');
  const second = page.locator('[data-recued-data-form-response-row="submission-1"] button');
  const reads = () => page.evaluate(() => window.__app.rpcCallCount('form_response.get'));
  await page.getByRole('button', { name: 'Load more', exact: true }).click();
  await expect(second).toBeVisible();
  await first.click();
  await expect.poll(reads).toBe(1);
  await second.click();
  await expect.poll(reads).toBe(2);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('form_response.get', 1))).toBe(1);
  const pane = page.getByRole('region', { name: 'visitor-1@example.test', exact: true });
  await expect(pane.getByRole('heading', { name: 'visitor-1@example.test' })).toBeFocused();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('form_response.get'))).toBe(1);
  await expect(second).toHaveAttribute('aria-current', 'true');
  await expect(first).not.toHaveAttribute('aria-current');

  await pane.getByRole('button', { name: 'Edit working record', exact: true }).click();
  const email = pane.getByRole('textbox', { name: 'Email', exact: true });
  await email.fill('unfinished@example.test');
  await first.click();
  const guard = page.getByRole('alertdialog', { name: 'Discard your form-response changes?' });
  await expect(guard).toBeFocused();
  expect(await reads()).toBe(2);
  await guard.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(email).toHaveValue('unfinished@example.test');
  await expect(first).toBeFocused();

  await first.press('Enter');
  await guard.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect.poll(reads).toBe(3);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('form_response.get'))).toBe(1);
  await expect(page.getByRole('region', { name: 'visitor-0@example.test', exact: true })).toBeVisible();
  await expect(first).toHaveAttribute('aria-current', 'true');
  expect(await page.evaluate(() => window.__app.rpcCallCount('form_response.update'))).toBe(0);
});

test('Data desktop form responses preserve the draft on declined Back and restore the list after discard', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 768 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged#data/form_response`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const row = page.locator('[data-recued-data-form-response-row="submission-1"] button');
  await page.getByRole('button', { name: 'Load more', exact: true }).click();
  await row.click();
  await page.getByRole('button', { name: 'Edit working record', exact: true }).click();
  const email = page.getByRole('textbox', { name: 'Email', exact: true });
  await email.fill('back-draft@example.test');
  const prompts: string[] = [];
  page.once('dialog', dialog => { prompts.push(dialog.message()); void dialog.dismiss(); });
  await page.goBack();
  await expect.poll(() => prompts.length).toBe(1);
  expect(prompts[0]).toContain('Your form-response changes are not saved');
  await expect(page).toHaveURL(/#data\/form_response\/submission-1$/);
  await expect(email).toHaveValue('back-draft@example.test');

  page.once('dialog', dialog => { prompts.push(dialog.message()); void dialog.accept(); });
  await page.goBack();
  await expect.poll(() => prompts.length).toBe(2);
  await expect(page).toHaveURL(/#data\/form_response$/);
  await expect(row).toBeFocused();
  await expect(page.locator('[data-recued-data-form-response-row]')).toHaveCount(2);
  expect(await page.evaluate(() => window.__app.rpcCallCount('form_response.update'))).toBe(0);
});

test('Data protects unfinished form-response edits from Back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/form_response'));

  const row = page.locator(
    '[data-recued-data-form-response-row="submission-0"] button',
  );
  await row.click();
  const detail = page.locator(`[${DATA_FORM_RESPONSE_DETAIL_HEADING}]`);
  const email = page.locator(`[${DATA_FORM_RESPONSE_EMAIL}]`);
  const back = page.getByRole('button', {
    name: '← Back to form responses',
    exact: true,
  });
  await email.fill('unfinished@example.test');
  await back.focus();
  await page.keyboard.press('Enter');

  const guard = page.locator(`[${DATA_FORM_RESPONSE_DISCARD_GUARD}]`);
  await expect(detail).toBeVisible();
  await expect(guard).toHaveAttribute('role', 'alertdialog');
  await expect(guard).toBeFocused();
  await expect(page.locator('.data-form-response-detail-content'))
    .toHaveAttribute('inert', '');
  const collections = page.getByRole('combobox', { name: 'Collection', exact: true });
  await expect(collections).toBeDisabled();
  await collections.evaluate((select: HTMLSelectElement) => {
    select.value = 'contact';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(guard).toBeFocused();
  await expect(detail).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(guard).toHaveCount(0);
  await expect(email).toHaveValue('unfinished@example.test');
  await expect(back).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(guard).toBeFocused();
  const keep = page.locator(`[${DATA_FORM_RESPONSE_DISCARD_KEEP}]`);
  await page.keyboard.press('Tab');
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(guard).toHaveCount(0);
  await expect(email).toHaveValue('unfinished@example.test');
  await expect(back).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(guard).toBeFocused();
  const discard = page.locator(`[${DATA_FORM_RESPONSE_DISCARD_COMMIT}]`);
  await page.keyboard.press('Shift+Tab');
  await expect(discard).toBeFocused();
  await discard.click();
  await expect(detail).toHaveCount(0);
  await expect(row).toBeFocused();
});

for (const [layout, width] of [['mobile', 390], ['collapsed desktop', 960]] as const) test(`Data protects unfinished form-response edits from ${layout} collection changes`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/form_response'));
  if (layout === 'collapsed desktop') await page.getByRole('button', { name: 'Collapse collections', exact: true }).press('Enter');
  await page.locator(
    '[data-recued-data-form-response-row="submission-0"] button',
  ).click();

  const detail = page.locator(`[${DATA_FORM_RESPONSE_DETAIL_HEADING}]`);
  const email = page.locator(`[${DATA_FORM_RESPONSE_EMAIL}]`);
  const collections = page.getByRole('combobox', { name: 'Collection', exact: true });
  await email.fill('tab-switch-draft@example.test');
  await collections.focus();
  await collections.selectOption('contact');

  const guard = page.locator(`[${DATA_FORM_RESPONSE_DISCARD_GUARD}]`);
  await expect(detail).toBeVisible();
  await expect(guard).toBeFocused();
  await expect(collections).toHaveValue('form_response');

  await page.locator(`[${DATA_FORM_RESPONSE_DISCARD_KEEP}]`).click();
  await expect(guard).toHaveCount(0);
  await expect(email).toHaveValue('tab-switch-draft@example.test');
  await expect(collections).toBeFocused();

  await collections.selectOption('contact');
  await expect(guard).toBeFocused();
  await page.locator(`[${DATA_FORM_RESPONSE_DISCARD_COMMIT}]`).click();
  await expect(collections).toHaveValue('contact');
  await expect(detail).toHaveCount(0);
  await expect(collections).toBeFocused();
});

test('Data protects unfinished form-response edits before Kitchen handoff', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/form_response'));
  await page.locator(
    '[data-recued-data-form-response-row="submission-0"] button',
  ).click();

  const detail = page.locator(`[${DATA_FORM_RESPONSE_DETAIL_HEADING}]`);
  const email = page.locator(`[${DATA_FORM_RESPONSE_EMAIL}]`);
  const automate = page.getByRole('link', { name: 'Automate this form' });
  await email.fill('kitchen-handoff-draft@example.test');
  await automate.focus();
  await page.keyboard.press('Enter');

  const guard = page.locator(`[${DATA_FORM_RESPONSE_DISCARD_GUARD}]`);
  await expect(detail).toBeVisible();
  await expect(guard).toBeFocused();
  await expect(page).toHaveURL(/#data\/form_response\/submission-0$/);

  await page.locator(`[${DATA_FORM_RESPONSE_DISCARD_KEEP}]`).click();
  await expect(guard).toHaveCount(0);
  await expect(email).toHaveValue('kitchen-handoff-draft@example.test');
  await expect(automate).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(guard).toBeFocused();
  await page.locator(`[${DATA_FORM_RESPONSE_DISCARD_COMMIT}]`).click();
  await expect(page).toHaveURL(/#kitchen\/new\/form-response\/project-intake$/);
  await expect(detail).toHaveCount(0);
});

test('Data advances owned focus into form-response automation discovery', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/form_response'));
  await page.locator(
    '[data-recued-data-form-response-row="submission-0"] button',
  ).click();

  const discover = page.locator(`[${DATA_FORM_RESPONSE_RUN}]`);
  const readsBefore = await page.evaluate(
    () => window.__app.rpcCallCount('recipe.list'),
  );
  await discover.focus();
  await page.keyboard.press('Enter');

  await expect(discover).toHaveText('Looking for things that can run…');
  await expect(discover).toHaveAttribute('aria-disabled', 'true');
  await expect(discover).toHaveAttribute('aria-busy', 'true');
  await expect(discover).not.toHaveAttribute('disabled');
  await expect(discover).toBeFocused();
  await discover.evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('recipe.list')),
  ).toBe(readsBefore + 1);

  const picker = page.locator(`[${DATA_FORM_RESPONSE_RUN_PICKER}="ready"]`);
  const heading = picker.getByRole('heading', { level: 3 });
  await expect(heading).toHaveText('Run this response now');
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
});

test('Data distinguishes form-response run actions and retains modal ownership', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=form-responses-paged&recipe_execute_delay_ms=750`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/form_response'));
  await page.locator(
    '[data-recued-data-form-response-row="submission-0"] button',
  ).click();
  await page.locator(`[${DATA_FORM_RESPONSE_RUN}]`).click();

  const exactForm = page.getByRole('button', {
    name: 'Look at it and run Review project intake (project-intake-review)',
    exact: true,
  });
  const allForms = page.getByRole('button', {
    name: 'Look at it and run Review every intake (all-intakes-review)',
    exact: true,
  });
  await expect(exactForm).toHaveCount(1);
  await expect(allForms).toHaveCount(1);

  await allForms.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await expect(dialog).toBeFocused();
  await expect(dialog).toContainText('Review every intake');
  const context = dialog.locator('[data-recued-run-modal-context]');
  await expect(context).toContainText('"submission_id": "submission-0"');
  await expect(context).toContainText('"form_definition_id": "project-intake"');
  await expect(context).not.toContainText('visitor-0@example.test');
  await expect(context).not.toContainText('Project 0');

  const runsBefore = await page.evaluate(
    () => window.__app.rpcCallCount('execute'),
  );
  const run = dialog.locator(
    '[data-recued-run-modal-action="confirm-run"]',
  );
  await run.focus();
  await page.keyboard.press('Enter');
  await expect(run).toHaveAttribute('aria-disabled', 'true');
  await expect(run).toHaveAttribute('aria-busy', 'true');
  await expect(run).not.toHaveAttribute('disabled');
  await expect(run).toBeFocused();
  await run.evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  const close = dialog.getByRole('button', { name: 'Close' });
  await close.evaluate((button: HTMLElement) => {
    button.click();
  });
  await expect(dialog).toBeVisible();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('execute')),
  ).toBe(runsBefore + 1);
  await expect(run).not.toHaveAttribute('aria-busy');
  await expect(close).toBeFocused();
  await expect(dialog.getByRole('status')).toContainText('Run completed');

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(allForms).toBeFocused();

  await exactForm.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(exactForm).toBeFocused();
});

test('Data preserves form-response drafts and save ownership', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/form_response'));
  await page.locator(
    '[data-recued-data-form-response-row="submission-0"] button',
  ).click();

  const values = page.locator(`[${DATA_FORM_RESPONSE_VALUES}]`);
  const email = page.locator(`[${DATA_FORM_RESPONSE_EMAIL}]`);
  const lifecycle = page.locator(`[${DATA_FORM_RESPONSE_STATE}]`);
  const save = page.locator(
    'button[data-recued-data-action="save-form-response"]',
  );

  await values.fill('["not an object"]');
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText(
    'Answers have to be a JSON object',
  );
  await expect(values).toHaveValue('["not an object"]');
  await expect(values).toBeFocused();

  await values.fill('{"project":"Owner revised"}');
  await email.fill('corrected@example.test');
  await lifecycle.selectOption('in_review');
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(save).toHaveText('Saving…');
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await expect(save).toHaveAttribute('aria-busy', 'true');
  await expect(save).not.toBeDisabled();
  await expect(save).toBeFocused();

  await expect(save).toHaveText('Save changes');
  await expect(save).toBeFocused();
  await expect(values).toHaveValue('{\n  "project": "Owner revised"\n}');
  await expect(email).toHaveValue('corrected@example.test');
  await expect(lifecycle).toHaveValue('in_review');
});

test('Data keeps form-response navigation attached while saving', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 768 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged&hold_rpc=form_response.update`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/form_response'));
  await page.locator(
    '[data-recued-data-form-response-row="submission-0"] button',
  ).click();
  await page.getByRole('button', { name: 'Edit working record', exact: true }).click();

  const heading = page.locator(`[${DATA_FORM_RESPONSE_DETAIL_HEADING}]`);
  const email = page.locator(`[${DATA_FORM_RESPONSE_EMAIL}]`);
  const save = page.locator(
    'button[data-recued-data-action="save-form-response"]',
  );
  const back = page.getByRole('button', {
    name: 'Close response',
    exact: true,
  });
  const editorBack = page.getByRole('button', { name: 'Cancel editing', exact: true });
  const contactTab = page.locator(`[${DATA_TAB}="contact"]`);
  await email.fill('saving@example.test');
  await save.focus();
  await page.keyboard.press('Enter');

  await expect(save).toHaveText('Saving…');
  await expect(back).toHaveAttribute('aria-disabled', 'true');
  await expect(editorBack).toHaveAttribute('aria-disabled', 'true');
  await expect(contactTab).toHaveAttribute('aria-disabled', 'true');
  await back.dispatchEvent('click');
  await editorBack.dispatchEvent('click');
  await contactTab.dispatchEvent('click');
  await expect(heading).toBeVisible();
  await expect(page).toHaveURL(/#data\/form_response\/submission-0$/);
  await expect(page.locator(`[${DATA_TAB}="form_response"]`))
    .toHaveAttribute('aria-selected', 'true');

  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('form_response.update'))).toBe(1);
  await expect(save).toHaveText('Save changes');
  await expect(back).not.toHaveAttribute('aria-disabled');
  await expect(editorBack).not.toHaveAttribute('aria-disabled');
  await expect(contactTab).not.toHaveAttribute('aria-disabled');
});

test('Data keeps form-response export visible, focused, and single-flight', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?data=form-responses-paged`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/form_response'));

  const exportMenu = page.locator('summary').filter({ hasText: /^Export all$/ });
  await exportMenu.click();
  const csv = page.locator(
    'button[data-recued-data-action="export-form-responses"][data-format="csv"]',
  );
  const json = page.locator(
    'button[data-recued-data-action="export-form-responses"][data-format="json"]',
  );
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('form_response.export'),
  );
  const download = page.waitForEvent('download');
  await csv.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');

  await Promise.all([
    expect(csv).toHaveText('Exporting CSV…'),
    expect(csv).toHaveAttribute('aria-disabled', 'true'),
    expect(csv).toHaveAttribute('aria-busy', 'true'),
    expect(csv).not.toHaveAttribute('disabled'),
    expect(csv).toBeFocused(),
    expect(json).toHaveAttribute('aria-disabled', 'true'),
    expect(json).not.toHaveAttribute('aria-busy'),
  ]);

  await expect(csv).toHaveText('Export CSV');
  await expect(csv).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(exportMenu).toBeFocused();
  await expect(csv).toBeHidden();
  expect((await download).suggestedFilename()).toBe('form-responses.csv');
  await expect.poll(
    () => page.evaluate(
      () => window.__app.rpcCallCount('form_response.export'),
    ),
  ).toBe(before + 1);
});

const memoryDetail = (page: Page) => page.getByRole('region', { name: 'Memory detail', exact: true });
const memoryEntry = (page: Page, id: string) => page.locator(`.memory-list [data-memory-id="${id}"]`);
const openMemoryTools = async (page: Page) => {
  const tools = page.getByRole('button', { name: 'Memory tools', exact: true });
  if (await tools.getAttribute('aria-expanded') !== 'true') await tools.click();
};

for (const [layout, width] of [['desktop', 1280], ['phone', 390]] as const) {
  test(`Data keeps long Memory entries actionable and returns to the compact ${layout} list`, async ({ page }) => {
    await page.setViewportSize({ width, height: 620 });
    await page.addInitScript(() => {
      const body = 'Confirm the recipient and approval owner. Review the supporting record before submitting the invoice.\n\n'.repeat(44);
      const entries = Array.from({ length: 15 }, (_, i) => ({
        memory_id: `review-${i}`, origin_actor: 'user_self', kind: 'procedure',
        summary: `Invoice review ${i + 1}`, body_preview: 'Confirm the recipient and approval owner.',
        has_body: true, ts: 1_700_000_000_000 - i * 60_000,
      }));
      Object.assign(window, { __connectionsFixture: (method: string, args: { memory_id?: string }) => {
        if (method === 'memory.list') return { result: { entries } };
        if (method === 'memory.get') return { result: { ...entries.find(row => row.memory_id === args.memory_id), body } };
        return undefined;
      } });
    });
    await page.goto(`${HARNESS_URL}?data=memory-rows#data/memory`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const list = page.locator('.memory-list');
    const tools = page.getByRole('button', { name: 'Memory tools', exact: true });
    const detail = memoryDetail(page);
    const first = memoryEntry(page, 'review-0');
    await expect(list.getByRole('listitem')).toHaveCount(15);
    await expect(list.getByRole('button')).toHaveCount(15);
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeHidden();
    await tools.press('Enter');
    await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Export', exact: true }).press('Escape');
    await expect(tools).toBeFocused();
    await expect(tools).toHaveAttribute('aria-expanded', 'false');

    const older = memoryEntry(page, 'review-11');
    await older.scrollIntoViewIfNeeded();
    await older.focus();
    const scroll = page.locator('[data-recued-webclient-content]');
    const originalTop = await scroll.evaluate(el => el.scrollTop);
    expect(originalTop).toBeGreaterThan(0);
    await older.press('Enter');
    const edit = detail.getByRole('button', { name: /^Edit memory Invoice review 12/ });
    await expect(edit).toBeInViewport({ ratio: 1 });
    await edit.press('Enter');
    const editor = page.getByRole('form', { name: 'Edit memory', exact: true });
    await expect(editor.getByLabel('Summary')).toHaveValue('Invoice review 12');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(edit).toBeFocused();
    await detail.getByRole('button', { name: layout === 'desktop' ? 'Close reader' : '← Back', exact: true }).click();
    await expect(older).toBeFocused();
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeCloseTo(originalTop, 0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('memory.update'))).toBe(0);
  });
}

test('Data protects an unfinished Memory compose from Cancel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=memory`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  const add = page.getByRole('button', { name: 'Add memory', exact: true });
  await add.click();
  const form = page.getByRole('form', { name: 'New memory' });
  const kind = form.getByLabel('Kind');
  const body = form.getByLabel('Body');
  const cancel = form.getByRole('button', { name: 'Cancel', exact: true });
  await kind.fill('preference');
  await body.fill('Keep answers concise');
  await cancel.focus();
  await page.keyboard.press('Enter');

  const guard = page.locator(`[${DATA_MEMORY_COMPOSE_DISCARD_GUARD}]`);
  const keep = page.locator(`[${DATA_MEMORY_COMPOSE_DISCARD_KEEP}]`);
  const discard = page.locator(`[${DATA_MEMORY_COMPOSE_DISCARD_COMMIT}]`);
  await expect(form).toBeVisible();
  await expect(guard).toHaveAttribute('role', 'alertdialog');
  await expect(guard).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(keep).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(discard).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(guard).toHaveCount(0);
  await expect(kind).toHaveValue('preference');
  await expect(body).toHaveValue('Keep answers concise');
  await expect(cancel).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(guard).toBeFocused();
  await keep.click();
  await expect(guard).toHaveCount(0);
  await expect(cancel).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(guard).toBeFocused();
  await discard.click();
  await expect(form).toHaveCount(0);
  await expect(add).toBeFocused();
});

/** D-336 slice E — ⛔ typing a relation and pressing Save at once took two clicks: the form
 *  redrew when the relation field lost focus, replacing Save under the pointer between press
 *  and release (browser drive, 2026-10-31). What each end can be linked to now changes in
 *  place as the relation is typed. */
test('Data saves a Memory relationship on the first click, straight from its relation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?data=memory`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  await page.getByRole('button', { name: 'Add memory', exact: true }).click();
  const form = page.getByRole('form', { name: 'New memory' });
  await form.getByLabel('Kind').fill('fact');
  await form.getByLabel('Summary').fill("Mia is Dana's daughter");
  await form.getByRole('button', { name: 'Add a relationship', exact: true }).click();
  await form.getByLabel('First part').fill('Mia');
  await form.getByLabel('Second part').fill('Dana');
  const relation = form.getByLabel('Relation');
  await relation.fill('owns');
  // The relation decides what each end can be linked to, as it is typed.
  const firstPart = form.locator('[data-memory-claim-part="subject"]');
  const secondPart = form.locator('[data-memory-claim-part="object"]');
  await expect(firstPart.getByRole('button', { name: 'Link to a contact', exact: true })).toBeVisible();
  await expect(firstPart.getByRole('button', { name: 'Link to a thing you own', exact: true })).toBeHidden();
  await expect(secondPart.getByRole('button', { name: 'Link to a thing you own', exact: true })).toBeVisible();
  await expect(secondPart.getByRole('button', { name: 'Link to a contact', exact: true })).toBeHidden();
  await relation.fill('daughter of');
  await expect(secondPart.getByRole('button', { name: 'Link to a contact', exact: true })).toBeVisible();

  await page.locator('[data-recued-webclient-content]').evaluate(node => { node.scrollTop = 0; });
  const save = form.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(form.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('memory.create'))).toBe(1);
});

/** D-336 slice H — the picker makes the contact (§3.6): "Link to a contact" finds nobody, so
 *  it offers to add the name, and the relationship links the contact it added. */
test('Data keeps a contact added from a Memory relationship through resizing and keeping the draft', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?data=memory`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  await page.getByRole('button', { name: 'Add memory', exact: true }).click();
  const form = page.getByRole('form', { name: 'New memory' });
  await form.getByLabel('Kind').fill('fact');
  await form.getByRole('button', { name: 'Add a relationship', exact: true }).click();
  await form.getByLabel('First part').fill('Mia');
  await form.getByLabel('Relation').fill('daughter of');
  await form.getByLabel('Second part').fill('Dana');
  const secondPart = form.locator('[data-memory-claim-part="object"]');
  await secondPart.getByRole('button', { name: 'Link to a contact', exact: true }).click();
  await expect(secondPart.getByText('No contact matches “Dana”.')).toBeVisible();
  await secondPart.getByRole('button', { name: 'Add “Dana” as a contact', exact: true }).click();

  const linked = form.locator('[data-memory-claim-linked="object"]');
  const summary = form.getByLabel('Summary');
  const body = form.getByLabel('Body');
  const text = 'Mia and Dana are linked in the family notes.';
  const cancel = form.getByRole('button', { name: 'Cancel', exact: true });
  await expect(linked).toContainText('Dana');
  await expect(linked.getByRole('button', { name: 'Unlink', exact: true })).toBeFocused();
  await expect(form).not.toContainText('_recued.invalid');
  // The new note's summary follows the relationship, the contact by its name.
  await expect(summary).toHaveValue("Mia is Dana's daughter.");
  await body.fill(text);
  await body.evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(4, 12));
  for (const viewport of [{ width: 390, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(body).toBeFocused();
    await expect(body).toHaveValue(text);
    await expect(summary).toHaveValue("Mia is Dana's daughter.");
    await expect(linked).toHaveText(/Dana.*a contact/u);
    expect(await body.evaluate(node => {
      const { selectionStart, selectionEnd } = node as HTMLTextAreaElement;
      return [selectionStart, selectionEnd];
    })).toEqual([4, 12]);
  }
  expect(await page.evaluate(() => window.__app.rpcCallCount('memory.create'))).toBe(0);
  await cancel.press('Enter');
  const guard = form.getByRole('alertdialog', { name: 'Discard your memory changes?' });
  await expect(guard).toBeFocused();
  await expect(guard).toBeInViewport();
  await guard.getByRole('button', { name: 'Keep editing', exact: true }).press('Enter');
  await expect(cancel).toBeFocused();
  await expect(body).toHaveValue(text);
  await expect(linked).toHaveText(/Dana.*a contact/u);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('memory.create.linked_added_contact'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.create_by_name'))).toBe(1);
});

// Audit 2026-11-01 — an add under way was for the name as it was: changed meanwhile, the add
// is dropped with it, its "Adding…" at once, and its late answer links nothing.
test('Data drops a contact add under way when the owner changes the name meanwhile', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?data=memory`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));
  await page.evaluate(() => window.__app.holdRpcResponses!('contact.create_by_name'));

  await page.getByRole('button', { name: 'Add memory', exact: true }).click();
  const form = page.getByRole('form', { name: 'New memory' });
  await form.getByLabel('Kind').fill('fact');
  await form.getByRole('button', { name: 'Add a relationship', exact: true }).click();
  await form.getByLabel('First part').fill('Mia');
  await form.getByLabel('Relation').fill('daughter of');
  await form.getByLabel('Second part').fill('Dana');
  const secondPart = form.locator('[data-memory-claim-part="object"]');
  await secondPart.getByRole('button', { name: 'Link to a contact', exact: true }).click();
  await secondPart.getByRole('button', { name: 'Add “Dana” as a contact', exact: true }).click();
  await expect(secondPart.getByText('Adding “Dana”…')).toBeVisible();
  await form.getByLabel('Second part').fill('Sam');
  await expect(secondPart.getByText('Adding “Dana”…')).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('contact.create_by_name'))).toBe(1);
  // One task later the answer has been taken: it changed nothing.
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 0); }));
  await expect(form.locator('[data-memory-claim-linked="object"]')).toHaveCount(0);
  await expect(form.getByLabel('Second part')).toHaveValue('Sam');
});

test('Data gives a contact with no address its email from its Edit form', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?data=contact-no-address`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.locator(`[${DATA_CONTACT_ROW}="mention-only-ct-mia@_recued.invalid"] .data-contact-row-button`).click();
  await expect(page.getByRole('heading', { name: 'About Mia', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit contact' });
  const email = dialog.getByLabel('Email');
  await expect(email).toHaveValue('');
  await expect(email).not.toHaveAttribute('readonly', '');
  // D-336 slice R — a saved one can be changed now, so the hint no longer says it cannot.
  await expect(dialog.locator('[data-contact-email-hint]')).toHaveText('No email address yet.');
  await expect(dialog).not.toContainText('_recued.invalid');
  await email.fill('Mia@Example.test');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.data-contact-detail-heading .data-row-meta')).toHaveText('mia@example.test');
  await expect(page.getByRole('heading', { name: 'About mia@example.test', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeFocused();
  await expect(page).toHaveURL(/#data\/contact\/mia%40example\.test$/u);
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.add_email'))).toBe(1);
  // Only the address changed, so nothing else was saved.
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.upsert'))).toBe(0);
  // Back goes to the list, never to the address the contact no longer has.
  await page.goBack();
  await expect(page).toHaveURL(/#data\/contact$/u);
});

test('D-336 slice R — Data changes a contact\'s saved address on its Edit form, and keeps the old one as a second address', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=contact-saved-address`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.locator(`[${DATA_CONTACT_ROW}="dana@work.example.test"] .data-contact-row-button`).click();
  await expect(page.locator('.data-contact-detail-heading .data-row-meta')).toHaveText('dana@work.example.test');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit contact' });
  const email = dialog.getByLabel('Email');
  await expect(email).toHaveValue('dana@work.example.test');
  await expect(email).not.toHaveAttribute('readonly', '');
  await expect(dialog.locator('[data-contact-email-hint]'))
    .toHaveText('If you change it, the old address stays with this contact as a second one.');
  await email.fill('Dana@Home.example.test');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.data-contact-detail-heading .data-row-meta')).toHaveText('dana@home.example.test');
  await expect(page.getByRole('region', { name: 'Additional contact details' })).toContainText('Other email addresses');
  await expect(page.getByRole('region', { name: 'Additional contact details' })).toContainText('dana@work.example.test');
  await expect(page).toHaveURL(/#data\/contact\/dana%40home\.example\.test$/u);
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.change_email'))).toBe(1);
  // Only the address changed, so nothing else was saved.
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.upsert'))).toBe(0);
  // Nothing overflows the phone's width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('D-336 slice P — Data merges a contact with no address into the one that has the address given it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=contact-no-address&taken=1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/contact'));

  await page.locator(`[${DATA_CONTACT_ROW}="mention-only-ct-mia@_recued.invalid"] .data-contact-row-button`).click();
  await expect(page.getByRole('heading', { name: 'About Mia', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit contact' });
  await dialog.getByLabel('Email').fill('mia@example.test');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();

  // The refusal names her, and offers to merge Mia into her.
  await expect(dialog).toContainText('“mia@example.test” is already Mia Whitfield\'s address.');
  await expect(dialog).toContainText('This contact\'s notes and details join Mia Whitfield\'s.');
  // The names differ: the kept contact's is picked to start.
  await expect(dialog.getByRole('radio', { name: 'Mia Whitfield', exact: true })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Mia', exact: true })).not.toBeChecked();
  // Slice P's open item — so do their phones, hers picked to start; the owner keeps Mia's.
  const phones = dialog.getByRole('group', { name: 'Phone to keep' });
  await expect(phones.getByRole('radio', { name: '+15550001111', exact: true })).toBeChecked();
  await phones.getByRole('radio', { name: '+15550002222', exact: true }).check();
  await expect(phones.getByRole('radio', { name: '+15550002222', exact: true })).toBeChecked();
  await expect(phones.getByRole('radio', { name: '+15550001111', exact: true })).not.toBeChecked();
  const merge = dialog.getByRole('button', { name: 'Merge into Mia Whitfield', exact: true });
  await expect(merge).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await merge.click();

  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#data\/contact\/mia%40example\.test$/u);
  await expect(page.locator('.data-contact-detail-heading .data-row-meta')).toHaveText('mia@example.test');
  await expect(page.getByRole('heading', { name: 'Mia Whitfield', exact: true, level: 2 })).toBeVisible();
  await expect(page.locator('[data-recued-data-contact-detail]')).toContainText('+15550002222');
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.merge.pair'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.upsert'))).toBe(0);
});

test('Data protects an unfinished Memory import from Close', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=memory`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  const opener = page.locator(
    'button[data-recued-data-action="memory-import"]',
  );
  await openMemoryTools(page);
  await opener.click();
  const form = page.getByRole('form', { name: 'Import memory' });
  const input = form.getByLabel('JSON');
  const close = form.locator(
    'button[data-recued-data-action="memory-import-cancel"]',
  );
  await input.fill(
    '{"entries":[{"origin_actor":"user_self","kind":"note","body":"unfinished import"}]}',
  );
  await close.focus();
  await page.keyboard.press('Enter');

  const guard = page.locator(`[${DATA_MEMORY_IMPORT_DISCARD_GUARD}]`);
  const keep = page.locator(`[${DATA_MEMORY_IMPORT_DISCARD_KEEP}]`);
  const discard = page.locator(`[${DATA_MEMORY_IMPORT_DISCARD_COMMIT}]`);
  await expect(form).toBeVisible();
  await expect(guard).toHaveAttribute('role', 'alertdialog');
  await expect(guard).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(keep).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(discard).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(guard).toHaveCount(0);
  await expect(input).toContainText('unfinished import');
  await expect(close).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(guard).toBeFocused();
  await keep.click();
  await expect(guard).toHaveCount(0);
  await expect(close).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(guard).toBeFocused();
  await discard.click();
  await expect(form).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('Data keeps the desktop Memory import reachable through validation and one submission', async ({ page }) => {
  const desktop = { width: 1280, height: 560 };
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?data=memory-rows&hold_rpc=memory.import`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  const opener = page.locator('button[data-recued-data-action="memory-import"]');
  await openMemoryTools(page);
  await opener.click();
  const form = page.getByRole('form', { name: 'Import memory' });
  const input = form.getByLabel('JSON');
  const close = form.getByRole('button', { name: 'Close', exact: true });
  const submit = form.locator('button[data-recued-data-action="memory-import-submit"]');
  const draft = JSON.stringify({
    entries: [{ origin_actor: 'user_self', kind: 'note', body: 'Corrected import' }],
  }, null, 2);
  const invalid = draft.slice(0, -1);
  await input.fill(invalid);
  await expect(submit).toBeInViewport({ ratio: 1 });
  await submit.click();

  const alert = form.getByRole('alert');
  await expect(alert).toContainText('Recued could not read that');
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(submit).toBeInViewport({ ratio: 1 });
  await expect(submit).toBeFocused();
  await expect(input).toHaveValue(invalid);
  expect(await page.evaluate(() => window.__app.rpcCallCount('memory.import'))).toBe(0);

  await input.focus();
  await input.evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(5, 12));
  for (const viewport of [{ width: 390, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(invalid);
    expect(await input.evaluate(node => {
      const { selectionStart, selectionEnd } = node as HTMLTextAreaElement;
      return [selectionStart, selectionEnd];
    })).toEqual([5, 12]);
  }
  await input.evaluate((node, end) => {
    (node as HTMLTextAreaElement).setSelectionRange(end, end);
  }, invalid.length);
  await page.keyboard.insertText('}');
  await expect(input).toHaveValue(draft);
  await submit.press('Enter');

  await expect(submit).toHaveText('Importing…');
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
  await expect(submit).toHaveAttribute('aria-busy', 'true');
  await expect(submit).not.toHaveAttribute('disabled');
  await expect(submit).toBeFocused();
  await expect(input).toHaveAttribute('readonly', '');
  await expect(close).toHaveAttribute('aria-disabled', 'true');
  await expect(close).not.toHaveAttribute('disabled');

  await page.keyboard.press('Enter');
  // Dispatch directly because Playwright correctly treats aria-disabled as
  // non-actionable; the delegated handler still needs to reject a synthetic
  // or assistive-tech activation without hiding the pending operation.
  await close.dispatchEvent('click');
  await expect(form).toBeVisible();
  await expect(submit).toBeFocused();
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Memory', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(submit).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('memory.import'))).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('memory.import'))).toBe(1);

  const result = form.getByRole('status');
  await expect(result).toContainText('Imported — merged 0, inserted 1, deduped 0, skipped 0.');
  await expect(result).toBeInViewport({ ratio: 1 });
  await expect(input).toHaveValue(draft);
  await close.press('Enter');
  await expect(form).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('D-336 slice K — Data → Memory says what the relation list misses, inside the lens on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=memory-rows`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  const line = page.locator('[data-memory-claim-counts]');
  await expect(line).toBeVisible();
  await expect(line).toHaveText(
    '1 of the 2 notes an AI saved has no relationship. Replace one to add it. '
      + 'Relations in your own words: "taught piano to" (2).',
  );
  // It wraps within the lens, and sits above the list.
  const lineBox = await line.boundingBox();
  const lensBox = await page.locator('.memory-lens').first().boundingBox();
  expect(lineBox!.x + lineBox!.width).toBeLessThanOrEqual(lensBox!.x + lensBox!.width + 1);
  const firstRow = await page.locator('.memory-row').first().boundingBox();
  expect(lineBox!.y + lineBox!.height).toBeLessThanOrEqual(firstRow!.y);
});

test('Data owns Memory Delete and Hide from AI from review through completion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_delete_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  const ownRow = page.locator('.memory-row').filter({
    hasText: 'Concise answers',
  });
  const detail = memoryDetail(page);
  await memoryEntry(page, 'memory-own-1').click();
  const remove = detail.getByRole('button', {
    name: 'Delete memory Concise answers (memory-own-1)',
    exact: true,
  });
  await remove.focus();
  await page.keyboard.press('Enter');
  const confirm = detail.locator(
    'button[data-recued-data-action="memory-delete-confirm"]',
  );
  const cancel = detail.locator(
    'button[data-recued-data-action="memory-delete-cancel"]',
  );
  await expect(confirm).toHaveText('Confirm');
  await expect(confirm).toBeFocused();
  await cancel.click();
  await expect(remove).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Deleting…');
  await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).toHaveAttribute('aria-busy', 'true');
  await expect(confirm).not.toHaveAttribute('disabled');
  await expect(confirm).toBeFocused();
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await expect(cancel).not.toHaveAttribute('disabled');

  await page.keyboard.press('Enter');
  await cancel.dispatchEvent('click');
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Memory', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(confirm).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.delete')),
  ).toBe(1);

  await expect(ownRow).toHaveCount(0);
  const add = page.getByRole('button', { name: 'Add memory', exact: true });
  await expect(add).toBeFocused();

  const systemRow = page.locator('.memory-row[data-origin="system"]');
  await expect(systemRow).toContainText('Recipe execution remembered');
  await memoryEntry(page, 'memory-system-1').click();
  const hide = detail.getByRole('button', {
    name: 'Hide run from AI Recipe execution remembered (memory-system-1)',
    exact: true,
  });
  await expect(hide).toHaveText('Hide from AI');
  await hide.focus();
  await page.keyboard.press('Enter');
  await expect(detail).toContainText('Hide this run from AI? Your Logs still show it in full.');
  const hideConfirm = detail.locator(
    'button[data-recued-data-action="memory-delete-confirm"]',
  );
  await expect(hideConfirm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(hideConfirm).toHaveText('Hiding…');
  await expect(hideConfirm).toBeFocused();
  await expect(systemRow).toHaveClass(/is-redacted/);
  await expect(systemRow).toContainText('Hidden from AI. Your Logs still show this run.');
  await expect(add).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.delete')),
  ).toBe(2);
});

test('Data keeps a failed Memory Delete retryable and focused', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_delete_response=fail-once-slow-retry`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  const row = page.locator('.memory-row').filter({ hasText: 'Concise answers' });
  await memoryEntry(page, 'memory-own-1').click();
  const detail = memoryDetail(page);
  await detail.getByRole('button', {
    name: 'Delete memory Concise answers (memory-own-1)',
    exact: true,
  }).click();
  const confirm = detail.locator(
    'button[data-recued-data-action="memory-delete-confirm"]',
  );
  await confirm.focus();
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Deleting…');
  await expect(confirm).toBeFocused();

  await expect(detail.getByRole('alert')).toHaveText(
    'Memory delete temporarily unavailable.',
  );
  await expect(confirm).toHaveText('Confirm');
  await expect(confirm).toBeFocused();
  await expect(detail).toContainText('Concise answers');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.delete')),
  ).toBe(1);

  await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Deleting…');
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add memory', exact: true }))
    .toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.delete')),
  ).toBe(2);
});

test('D-336 slice T — Memory tells a name in words from a linked contact, and says how to link it', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${HARNESS_URL}?data=memory-rows&memory_claims=1`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.evaluate(() => window.__app.setHash('#data/memory'));

    const row = page.locator('.memory-row').filter({ hasText: 'Concise answers' });
    const line = row.locator('[data-memory-claim-line]');
    await expect(line).toBeVisible();
    const words = line.locator('[data-memory-claim-end-is="words"]');
    const contact = line.locator('[data-memory-claim-end-is="contact"]');
    await expect(words).toContainText('“Mia”');
    await expect(words).toContainText('not linked');
    await expect(contact).toContainText('Dana Whitfield');
    await expect(contact).toContainText('contact');
    // Drawn apart, not by colour alone: the name in words has a dashed edge.
    expect(await words.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('dashed');
    expect(await contact.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('solid');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await row.getByRole('button', { name: 'View memory Concise answers (memory-own-1)', exact: true }).click();
    const detail = page.getByRole('region', { name: 'Memory detail' });
    await expect(detail.locator('[data-memory-claim-line]')).toBeVisible();
    await expect(detail).toContainText('“Mia” is not linked, so Recued matches it only with notes in the same words. To link it, choose Edit.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('Data desktop Memory keeps loaded entries and gives the latest selection the reader', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 768 });
  await page.addInitScript(() => {
    const entries = Array.from({ length: 16 }, (_, index) => ({
      memory_id: `reader-${index}`,
      origin_actor: 'user_self',
      kind: 'note',
      summary: `Reading note ${index}`,
      body_preview: `Preview ${index}`,
      has_body: true,
      ts: 1_700_000_000_000 - index,
    }));
    Object.assign(window, {
      __connectionsFixture: async (method: string, args: {
        cursor?: string; origin_actors?: string[]; memory_id?: string;
      }) => {
        if (method === 'memory.list' && args.origin_actors?.includes('user_self')) {
          return { result: args.cursor ? { entries: entries.slice(2) }
            : { entries: entries.slice(0, 2), next_cursor: 'older-notes' } };
        }
        if (method === 'memory.get') {
          const index = entries.findIndex(entry => entry.memory_id === args.memory_id);
          if (index >= 0) return { result: { ...entries[index], body: `Full text of note ${index}.` } };
        }
        return undefined;
      },
    });
  });
  await page.goto(`${HARNESS_URL}?data=memory-rows&hold_rpc=memory.get#data/memory`);
  const origin = page.getByRole('group', { name: 'Filter memory by origin' });
  const you = origin.getByRole('button', { name: 'You', exact: true });
  const view = (index: number) => page.getByRole('button', {
    name: `View memory Reading note ${index} (reader-${index})`, exact: true,
  });
  const first = view(0);
  const older = view(15);
  const reader = page.getByRole('region', { name: 'Memory detail', exact: true });
  const entries = page.getByRole('region', { name: 'Memory entries', exact: true });
  const reads = () => page.evaluate(() => window.__app.rpcCallCount('memory.get'));
  const listReads = () => page.evaluate(() => window.__app.rpcCallCount('memory.list'));

  await you.click();
  await first.press('Enter');
  await expect(first).toHaveAttribute('aria-current', 'true');
  await expect(reader.getByRole('heading')).toBeFocused();
  await expect(reader).toContainText('Loading memory…');
  await expect.poll(reads).toBe(1);
  await entries.getByRole('button', { name: 'Load more', exact: true }).click();
  await older.scrollIntoViewIfNeeded();
  const scrolled = await entries.evaluate(node => node.scrollTop);
  expect(scrolled).toBeGreaterThan(0);
  const loadedListReads = await listReads();
  await older.press('Enter');
  await expect.poll(reads).toBe(2);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('memory.get', 1))).toBe(1);
  const heading = reader.getByRole('heading', { name: 'Reading note 15', exact: true });
  await expect(heading).toBeFocused();
  await expect(reader.getByText('Full text of note 15.', { exact: true })).toBeVisible();
  await expect(older).toHaveAttribute('aria-current', 'true');
  await expect(first).not.toHaveAttribute('aria-current');
  await expect(you).toHaveAttribute('aria-pressed', 'true');
  await expect(entries.getByRole('listitem')).toHaveCount(16);
  expect(await entries.evaluate(node => node.scrollTop)).toBe(scrolled);
  const listBounds = (await entries.boundingBox())!;
  const readerBounds = (await reader.boundingBox())!;
  expect(listBounds.x + listBounds.width).toBeLessThan(readerBounds.x);

  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('memory.get'))).toBe(1);
  await expect(heading).toBeFocused();
  await expect(reader).not.toContainText('Full text of note 0.');

  await first.focus();
  await page.setViewportSize({ width: 1279, height: 768 });
  await expect(entries).toHaveCount(0);
  await expect(heading).toBeFocused();
  await expect(reader).toContainText('Full text of note 15.');
  await page.setViewportSize({ width: 1280, height: 768 });
  await expect(heading).toBeFocused();
  await expect(older).toBeInViewport();
  await reader.getByRole('button', { name: 'Close reader', exact: true }).press('Enter');
  await expect(reader).toHaveCount(0);
  await expect(older).toBeFocused();
  await expect(you).toHaveAttribute('aria-pressed', 'true');
  expect(await listReads()).toBe(loadedListReads);
  expect(await reads()).toBe(2);

  await page.evaluate(() => window.__app.holdRpcResponses!('memory.get'));
  await first.press('Enter');
  await expect.poll(reads).toBe(3);
  const system = origin.getByRole('button', { name: 'System', exact: true });
  await system.press('Enter');
  await expect(system).toBeFocused();
  await expect(system).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.memory-row')).toHaveText(/Recipe execution remembered/);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('memory.get'))).toBe(1);
  await expect(reader).toHaveCount(0);
  await expect(system).toBeFocused();
});

test.describe('Data Memory on touch screens', () => {
  test.use({ hasTouch: true, viewport: { width: 1440, height: 800 } });

  test('keeps the single-view reader and restores the row on Back on wide touch screens', async ({ page }) => {
    await page.goto(`${HARNESS_URL}?data=memory-rows#data/memory`);
    const view = page.getByRole('button', { name: 'View memory Concise answers (memory-own-1)', exact: true });
    await view.tap();
    const reader = page.getByRole('region', { name: 'Memory detail', exact: true });
    await expect(reader).toContainText('Keep answers concise and direct.');
    await expect(view).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Filter memory by origin' })).toHaveCount(0);
    await reader.getByRole('button', { name: '← Back', exact: true }).tap();
    await expect(view).toBeFocused();
  });
});

test('Data owns Memory detail loading and returns Back to the exact row on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_get_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  const row = page.locator('.memory-row').filter({ hasText: 'Concise answers' });
  const view = row.getByRole('button', {
    name: 'View memory Concise answers (memory-own-1)',
    exact: true,
  });
  await view.focus();
  await page.keyboard.press('Enter');
  const detail = page.getByRole('region', { name: 'Memory detail' });
  const heading = detail.locator(`[${DATA_MEMORY_DETAIL_HEADING}]`);
  await expect(detail).toContainText('Loading memory…');
  await expect(heading).toBeFocused();
  await expect(view).toHaveCount(0);

  await detail.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(detail).toHaveCount(0);
  await expect(view).toBeFocused();
  await page.waitForTimeout(850);
  await expect(detail).toHaveCount(0);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.get')),
  ).toBe(1);

  await page.keyboard.press('Enter');
  await expect(detail).toContainText('Loading memory…');
  await expect(heading).toBeFocused();
  await expect(detail).toContainText('Keep answers concise and direct.');
  await expect(heading).toBeFocused();
  await detail.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(view).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.get')),
  ).toBe(2);
});

test('Data preserves outside-actor Memory provenance from list through detail', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_provenance=1#data/memory`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const ownRow = page.locator('.memory-row[data-origin="user_self"]');
  const agentRow = page.locator('.memory-row[data-origin="contracted_user"]');
  await expect(agentRow).toContainText('Agent-authored operating note');
  await expect(ownRow.locator(`[${SHARED_PROVENANCE_DETAIL}]`)).toHaveCount(0);

  const provenance = agentRow.locator(`[${SHARED_PROVENANCE}]`);
  await expect(provenance).toHaveAttribute('data-kind', 'agent');
  await expect(provenance.locator(`[${SHARED_PROVENANCE_PRIMARY}]`))
    .toHaveText('Agent');
  await expect(provenance.locator(`[${SHARED_PROVENANCE_DETAIL}]`)).toHaveText(
    'agent browser-agent, under contract browser-contract, asserted this',
  );

  await agentRow.getByRole('button', {
    name: 'View memory Agent-authored operating note (memory-agent-1)',
    exact: true,
  }).click();
  const detail = page.getByRole('region', { name: 'Memory detail' });
  await expect(detail).toContainText('Use the verified provider record.');
  await expect(detail.locator(`[${SHARED_PROVENANCE}]`))
    .toHaveAttribute('data-kind', 'agent');
  await expect(detail.locator(`[${SHARED_PROVENANCE_DETAIL}]`)).toHaveText(
    'agent browser-agent, under contract browser-contract, asserted this',
  );
});

test('Data keeps a failed Memory detail owned through a successful retry', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_get_response=fail-once-slow-retry`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  const row = page.locator('.memory-row').filter({ hasText: 'Concise answers' });
  const view = row.getByRole('button', {
    name: 'View memory Concise answers (memory-own-1)',
    exact: true,
  });
  await view.click();
  const detail = page.getByRole('region', { name: 'Memory detail' });
  const heading = detail.locator(`[${DATA_MEMORY_DETAIL_HEADING}]`);
  await expect(heading).toBeFocused();
  await expect(detail.getByRole('alert')).toHaveText(
    'Memory entry temporarily unavailable.',
  );
  await expect(heading).toBeFocused();

  await detail.getByRole('button', { name: 'Close reader', exact: true }).click();
  await expect(view).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(heading).toBeFocused();
  await expect(detail).toContainText('Keep answers concise and direct.');
  await expect(heading).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.get')),
  ).toBe(2);
});

test('Data owns Memory Edit prefill and keeps it single-flight', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_get_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  await memoryEntry(page, 'memory-own-1').click();
  const detail = memoryDetail(page);
  const edit = detail.locator(
    'button[data-recued-data-action="memory-edit"]',
  );
  const remove = detail.locator(
    'button[data-recued-data-action="memory-delete"]',
  );
  await edit.focus();
  await page.keyboard.press('Enter');
  await expect(edit).toHaveText('Opening…');
  await expect(edit).toHaveAttribute('aria-disabled', 'true');
  await expect(edit).toHaveAttribute('aria-busy', 'true');
  await expect(edit).not.toHaveAttribute('disabled');
  await expect(edit).toBeFocused();
  await expect(remove).toHaveAttribute('aria-disabled', 'true');

  await page.keyboard.press('Enter');
  await remove.dispatchEvent('click');
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Memory', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(edit).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.get')),
  ).toBe(2);

  const form = page.getByRole('form', { name: 'Edit memory' });
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Kind')).toHaveValue('preference');
  await expect(form.getByLabel('Body')).toHaveValue(
    'Keep answers concise and direct.',
  );
  await expect(form.getByLabel('Kind')).toBeFocused();
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(edit).toHaveText('Edit');
  await expect(edit).toBeFocused();
});

test('Data keeps a failed Memory Edit prefill local and retryable', async ({ page }) => {
  await page.addInitScript(() => {
    let detailReads = 0;
    Object.assign(window, { __connectionsFixture: (method: string) => {
      if (method === 'memory.get' && ++detailReads === 2) {
        return { error: { code: 'unavailable', message: 'Memory entry temporarily unavailable.' } };
      }
      return undefined;
    } });
  });
  await page.goto(`${HARNESS_URL}?data=memory-rows&memory_get_response=slow`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  await memoryEntry(page, 'memory-own-1').click();
  const detail = memoryDetail(page);
  const edit = detail.locator(
    'button[data-recued-data-action="memory-edit"]',
  );
  await edit.click();
  await expect(edit).toHaveText('Opening…');
  await expect(edit).toBeFocused();
  await expect(detail.getByRole('alert')).toHaveText(
    'Memory entry temporarily unavailable.',
  );
  await expect(edit).toHaveText('Edit');
  await expect(edit).toBeFocused();
  await expect(detail).toContainText('Concise answers');

  await page.keyboard.press('Enter');
  await expect(edit).toHaveText('Opening…');
  const form = page.getByRole('form', { name: 'Edit memory' });
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Kind')).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.get')),
  ).toBe(3);
});

test('Data gives every visible Memory control full mobile targets', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=memory-rows#data/memory`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const memory = page.getByRole('region', { name: 'Memory', exact: true });
  await expect(memory.getByRole('heading', {
    name: 'Memory',
    level: 2,
  })).toBeVisible();

  const controls = page.locator(
    '.memory-filter-chip, .memory-row-open, .memory-tools-trigger',
  );
  const heights = await controls.evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().height)
  );
  expect(heights.length).toBeGreaterThan(0);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(36);

  const lens = page.locator('[data-recued-memory-lens]');
  expect(await lens.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);

  await page.locator('[data-recued-data-action="memory-add"]').click();
  const compose = page.getByRole('form', { name: 'New memory' });
  await expect(compose).toBeVisible();
  await expect(compose.getByRole('heading', {
    name: 'New memory',
    level: 3,
  })).toBeVisible();
  const composeHeights = await compose.locator(
    'button, input, textarea',
  ).evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().height)
  );
  expect(Math.min(...composeHeights)).toBeGreaterThanOrEqual(36);
  await compose.getByRole('button', { name: 'Cancel', exact: true }).click();

  await openMemoryTools(page);
  await page.locator('[data-recued-data-action="memory-import"]').click();
  const importForm = page.getByRole('form', { name: 'Import memory' });
  await expect(importForm).toBeVisible();
  await expect(importForm.getByRole('heading', {
    name: 'Import memory',
    level: 3,
  })).toBeVisible();
  const importHeights = await importForm.locator(
    'button, textarea',
  ).evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().height)
  );
  expect(Math.min(...importHeights)).toBeGreaterThanOrEqual(36);
  await importForm.getByRole('button', { name: 'Close', exact: true }).click();

  await page.locator(
    '[data-recued-data-action="memory-open"][data-memory-id="memory-own-1"]',
  ).click();
  const detail = page.getByRole('region', { name: 'Memory detail' });
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', {
    name: 'Concise answers',
    level: 3,
  })).toBeVisible();
  const detailHeights = await detail.locator('button').evaluateAll((buttons) =>
    buttons.map((button) => button.getBoundingClientRect().height)
  );
  expect(Math.min(...detailHeights)).toBeGreaterThanOrEqual(36);
});

test('Data contains long Memory content and controls on a narrow phone', async ({ page }) => {
  const longOwnId = `memory-${'identifier'.repeat(30)}`;
  const longOwnKind = `preference_${'kind'.repeat(24)}`;
  const longOwnSummary = `summary-${'identity'.repeat(24)}`;
  const longOwnPreview = `preview-${'provider'.repeat(28)}`;
  const longOwnBody = `body-${'provider'.repeat(40)}`;
  const longSystemKind = `run_${'kind'.repeat(24)}`;
  const longSystemSummary = `remembered-${'execution'.repeat(26)}`;
  const longGetError = `memory-${'unavailable'.repeat(28)}`;
  const longDeleteError = `delete-${'unavailable'.repeat(28)}`;
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_text=long`
      + '&memory_get_response=fail-once-slow-retry'
      + '&memory_delete_response=fail-once-slow-retry#data/memory',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator('[data-recued-data-route]');
  const expectRouteContained = async (): Promise<void> => {
    expect(await route.evaluate((node) => (
      node.scrollWidth <= node.clientWidth
    ))).toBe(true);
  };
  const expectViewportBounds = async (selector: string): Promise<void> => {
    const bounds = await page.locator(selector).evaluateAll((elements) => (
      elements.map((element) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
      }))
    ));
    expect(bounds.length).toBeGreaterThan(0);
    for (const bound of bounds) {
      expect(bound.left).toBeGreaterThanOrEqual(-0.5);
      expect(bound.right).toBeLessThanOrEqual(280.5);
    }
  };

  const ownRow = page.locator('.memory-row[data-origin="user_self"]');
  const systemRow = page.locator('.memory-row[data-origin="system"]');
  await expect(ownRow.locator('.memory-row-kind')).toHaveText(longOwnKind);
  await expect(ownRow.locator('.memory-row-title')).toHaveText(longOwnSummary);
  await expect(ownRow.locator('.memory-row-preview'))
    .toHaveText(longOwnPreview);
  await expect(systemRow.locator('.memory-row-kind'))
    .toHaveText(longSystemKind);
  await expect(systemRow.locator('.memory-row-title'))
    .toHaveText(longSystemSummary);
  await expectRouteContained();
  await expectViewportBounds(
    '.memory-lens-controls, .memory-filter-chips, .memory-tools-trigger,'
      + ' .memory-row, .memory-row-head, .memory-row-title, .memory-row-preview',
  );

  const view = ownRow.locator('[data-recued-data-action="memory-open"]');
  await expect(view).toHaveAttribute('data-memory-id', longOwnId);
  await view.click();
  const detail = memoryDetail(page);
  await expect(detail.getByRole('alert')).toHaveText(longGetError);
  await expectRouteContained();
  await expectViewportBounds('.memory-detail, .memory-lens-error');

  await detail.getByRole('button', { name: 'Retry reading memory', exact: true }).click();
  await expect(detail.locator('.memory-row-kind')).toHaveText(longOwnKind);
  await expect(detail.locator('.memory-detail-title'))
    .toHaveText(longOwnSummary);
  await expect(detail.locator('.memory-detail-body')).toHaveText(longOwnBody);
  await expectRouteContained();
  await expectViewportBounds(
    '.memory-detail, .memory-detail-head, .memory-row-kind,'
      + ' .memory-detail-title, .memory-detail-body,'
      + ' .memory-detail-actions',
  );
  expect(await detail.locator('.memory-detail-body').evaluate((node) => (
    node.scrollWidth <= node.clientWidth
  ))).toBe(true);

  await detail.locator('[data-recued-data-action="memory-delete"]').click();
  const confirm = detail.locator(
    '[data-recued-data-action="memory-delete-confirm"]',
  );
  await confirm.click();
  await expect(detail.getByRole('alert')).toHaveText(longDeleteError);
  await expectRouteContained();
  await expectViewportBounds(
    '.memory-row-confirm, .memory-row-delete-error,'
      + ' [data-recued-data-action="memory-delete-confirm"],'
      + ' [data-recued-data-action="memory-delete-cancel"]',
  );
  await detail.locator('[data-recued-data-action="memory-delete-cancel"]').click();
  await detail.getByRole('button', { name: '← Back', exact: true }).click();

  await page.locator('[data-recued-data-action="memory-add"]').click();
  const compose = page.getByRole('form', { name: 'New memory' });
  await compose.getByLabel('Kind').fill(longOwnKind);
  await compose.getByLabel('Summary').fill(longOwnSummary);
  await compose.getByLabel('Body').fill(longOwnBody);
  await expectRouteContained();
  await expectViewportBounds(
    '.memory-compose, .memory-compose-editor, .memory-field,'
      + ' .memory-input, .memory-textarea, .memory-compose-actions',
  );
  await compose.getByRole('button', { name: 'Cancel', exact: true }).click();
  const composeGuard = page.getByRole('alertdialog', {
    name: 'Discard your memory changes?',
  });
  await expect(composeGuard).toBeVisible();
  await expectRouteContained();
  await expectViewportBounds(
    '[data-recued-memory-compose-discard-guard],'
      + ' .memory-compose-discard-actions',
  );
  await composeGuard.getByRole('button', {
    name: 'Discard changes',
    exact: true,
  }).click();

  await openMemoryTools(page);
  await page.locator('[data-recued-data-action="memory-import"]').click();
  const importForm = page.getByRole('form', { name: 'Import memory' });
  await importForm.getByLabel('JSON').fill(JSON.stringify([{
    kind: longOwnKind,
    summary: longOwnSummary,
    body: longOwnBody,
  }]));
  await expectRouteContained();
  await expectViewportBounds(
    '.memory-import-editor, .memory-field-hint, .memory-textarea,'
      + ' .memory-compose-actions',
  );
  await importForm.getByRole('button', { name: 'Close', exact: true }).click();
  const importGuard = page.getByRole('alertdialog', {
    name: 'Discard this import draft?',
  });
  await expect(importGuard).toBeVisible();
  await expectRouteContained();
  await expectViewportBounds(
    '[data-recued-memory-import-discard-guard],'
      + ' .memory-import-discard-actions',
  );
});

test('Data keeps Memory Export visible, focused, and single-flight', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_get_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  const exportButton = page.locator(
    'button[data-recued-data-action="memory-export"]',
  );
  const importButton = page.locator(
    'button[data-recued-data-action="memory-import"]',
  );
  const addButton = page.locator(
    'button[data-recued-data-action="memory-add"]',
  );
  const dataLens = page.getByRole('button', { name: 'Data', exact: true });
  const memoryLens = page.getByRole('button', { name: 'Memory', exact: true });
  const allFilter = page.getByRole('button', { name: 'All', exact: true });
  const youFilter = page.getByRole('button', { name: 'You', exact: true });
  const runEntry = memoryEntry(page, 'memory-system-1');
  const download = page.waitForEvent('download');

  await openMemoryTools(page);
  await exportButton.focus();
  await page.keyboard.press('Enter');
  await Promise.all([
    expect(exportButton).toHaveText('Exporting…'),
    expect(exportButton).toHaveAttribute('aria-disabled', 'true'),
    expect(exportButton).toHaveAttribute('aria-busy', 'true'),
    expect(exportButton).not.toHaveAttribute('disabled'),
    expect(exportButton).toBeFocused(),
    expect(importButton).toHaveAttribute('aria-disabled', 'true'),
    expect(addButton).toHaveAttribute('aria-disabled', 'true'),
    expect(dataLens).toHaveAttribute('aria-disabled', 'true'),
    expect(memoryLens).toHaveAttribute('aria-disabled', 'true'),
    expect(allFilter).toHaveAttribute('aria-disabled', 'true'),
    expect(youFilter).toHaveAttribute('aria-disabled', 'true'),
    expect(runEntry).toHaveAttribute('aria-disabled', 'true'),
  ]);

  await page.keyboard.press('Enter');
  await importButton.dispatchEvent('click');
  await addButton.dispatchEvent('click');
  await dataLens.dispatchEvent('click');
  await youFilter.dispatchEvent('click');
  await runEntry.dispatchEvent('click');
  await expect(page).toHaveURL(/#data\/memory$/);
  await expect(memoryLens).toHaveAttribute('aria-pressed', 'true');
  await expect(allFilter).toHaveAttribute('aria-pressed', 'true');
  await expect(exportButton).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.list')),
  ).toBe(2);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.get')),
  ).toBe(1);

  expect((await download).suggestedFilename()).toMatch(
    /^recued-memory-\d{4}-\d{2}-\d{2}\.json$/,
  );
  await expect(exportButton).toHaveText('Export');
  await expect(exportButton).not.toHaveAttribute('aria-busy');
  await expect(exportButton).toBeFocused();
});

test('Data keeps a failed Memory Export focused and retryable', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_list_response=fail-once-slow-retry`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));

  const exportButton = page.locator(
    'button[data-recued-data-action="memory-export"]',
  );
  await openMemoryTools(page);
  await exportButton.focus();
  await page.keyboard.press('Enter');
  await expect(exportButton).toHaveText('Exporting…');
  await expect(exportButton).toBeFocused();

  await expect(page.getByRole('alert')).toHaveText(
    'Memory export temporarily unavailable.',
  );
  await expect(exportButton).toHaveText('Export');
  await expect(exportButton).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.list')),
  ).toBe(2);

  const download = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  await expect(exportButton).toHaveText('Exporting…');
  await expect(exportButton).toBeFocused();
  expect((await download).suggestedFilename()).toMatch(
    /^recued-memory-\d{4}-\d{2}-\d{2}\.json$/,
  );
  await expect(exportButton).toHaveText('Export');
  await expect(exportButton).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.list')),
  ).toBe(3);
});

test('Data owns Memory origin filtering and withholds stale rows', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_list_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));
  await expect(page.locator('.memory-row')).toHaveCount(2);

  const filter = (value: string) => page.locator(
    `button[data-recued-data-action="memory-filter"][data-memory-filter="${value}"]`,
  );
  const all = filter('all');
  const you = filter('user_self');
  const system = filter('system');
  const exportButton = page.locator(
    'button[data-recued-data-action="memory-export"]',
  );
  const addButton = page.locator(
    'button[data-recued-data-action="memory-add"]',
  );
  const dataLens = page.getByRole('button', { name: 'Data', exact: true });
  const memoryLens = page.getByRole('button', { name: 'Memory', exact: true });

  await openMemoryTools(page);
  await you.focus();
  await page.keyboard.press('Enter');
  await Promise.all([
    expect(you).toHaveText('You…'),
    expect(you).toHaveAttribute('aria-pressed', 'true'),
    expect(you).toHaveAttribute('aria-disabled', 'true'),
    expect(you).toHaveAttribute('aria-busy', 'true'),
    expect(you).toBeFocused(),
    expect(all).toHaveAttribute('aria-disabled', 'true'),
    expect(system).toHaveAttribute('aria-disabled', 'true'),
    expect(exportButton).toHaveAttribute('aria-disabled', 'true'),
    expect(addButton).toHaveAttribute('aria-disabled', 'true'),
    expect(dataLens).toHaveAttribute('aria-disabled', 'true'),
    expect(memoryLens).toHaveAttribute('aria-disabled', 'true'),
    expect(page.getByText('Loading memory…', { exact: true })).toBeVisible(),
    expect(page.locator('.memory-row')).toHaveCount(0),
  ]);

  await page.keyboard.press('Enter');
  await system.dispatchEvent('click');
  await exportButton.dispatchEvent('click');
  await addButton.dispatchEvent('click');
  await dataLens.dispatchEvent('click');
  await expect(memoryLens).toHaveAttribute('aria-pressed', 'true');
  await expect(you).toHaveAttribute('aria-pressed', 'true');
  await expect(you).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.list')),
  ).toBe(2);

  await expect(you).toHaveText('You');
  await expect(you).not.toHaveAttribute('aria-busy');
  await expect(you).not.toHaveAttribute('aria-disabled');
  await expect(you).toBeFocused();
  await expect(page.locator('.memory-row')).toHaveCount(1);
  await expect(page.locator('.memory-row')).toContainText('Concise answers');
  await expect(page.locator('.memory-row')).not.toContainText(
    'Recipe execution remembered',
  );
});

test('Data retries the selected Memory origin after a failed refresh', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=memory-rows&memory_list_response=filter-fail-once-slow-retry`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/memory'));
  await expect(page.locator('.memory-row')).toHaveCount(2);

  const you = page.locator(
    'button[data-recued-data-action="memory-filter"][data-memory-filter="user_self"]',
  );
  await you.focus();
  await page.keyboard.press('Enter');
  await expect(you).toHaveText('You…');
  await expect(you).toBeFocused();
  await expect(page.getByRole('alert')).toHaveText(
    'Memory filter temporarily unavailable.',
  );
  await expect(you).toHaveText('You');
  await expect(you).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.list')),
  ).toBe(2);

  await page.keyboard.press('Enter');
  await expect(you).toHaveText('You…');
  await expect(you).toBeFocused();
  await expect(page.locator('.memory-row')).toHaveCount(1);
  await expect(page.locator('.memory-row')).toContainText('Concise answers');
  await expect(you).toHaveText('You');
  await expect(you).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('memory.list')),
  ).toBe(3);
});

test('Data gives every visible Records control a mobile-sized target', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=records`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/records'));
  await expect(page.getByRole('button', {
    name: 'Open record job-1',
    exact: true,
  })).toBeVisible();
  await expect(page.getByRole('region', {
    name: 'Record contents',
  })).toBeVisible();
  await expect(page.locator(
    '[data-recued-webclient-content] main',
  )).toHaveCount(0);

  const controls = page.locator(
    '.records-explorer button:visible, .records-explorer summary:visible, .records-explorer input:visible',
  );
  const targets = await controls.evaluateAll((elements) => elements.map((element) => ({
    name: element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '',
    height: element.getBoundingClientRect().height,
  })));
  expect(targets.length).toBeGreaterThan(0);
  expect(targets.filter((target) => target.height < 36)).toEqual([]);

  const records = page.locator('.records-explorer');
  expect(await records.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
});

test('Data contains long Records identities and diagnostics on a narrow phone', async ({ page }) => {
  const longPublisher = `publisher-${'identity'.repeat(10)}`;
  const longPack = `pack-${'identifier'.repeat(10)}`;
  const longKind = `entity_${'kind'.repeat(18)}`;
  const longField = `field_${'identifier'.repeat(18)}`;
  const longRecordId = `record-${'identifier'.repeat(30)}`;
  const longSourceId = `source-${'identifier'.repeat(30)}`;
  const longTitle = `title-${'value'.repeat(40)}`;
  const longRelationshipField = `relationship_${'field'.repeat(28)}`;
  const longEventType = `record.${'delivery'.repeat(24)}`;
  const longDeliveryRecipe = `recipe-${'identifier'.repeat(28)}`;
  const longDeliveryError = `delivery-${'failure'.repeat(32)}`;
  const longPackRef = `${longPublisher}/${longPack}`;
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?data=records&records_text=long#data/records`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator('[data-recued-data-route]');
  const expectRouteContained = async (): Promise<void> => {
    expect(await route.evaluate((node) => (
      node.scrollWidth <= node.clientWidth
    ))).toBe(true);
  };
  const expectViewportBounds = async (selector: string): Promise<void> => {
    const bounds = await page.locator(selector).evaluateAll((elements) => (
      elements.map((element) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
      }))
    ));
    for (const bound of bounds) {
      expect(bound.left).toBeGreaterThanOrEqual(-0.5);
      expect(bound.right).toBeLessThanOrEqual(280.5);
    }
  };

  // The pack by its name and publisher; the kind and field read as words. The identities
  // themselves stay in the data attributes, the record header and the purge confirmation.
  const longPackName = `Pack ${'Identifier'.repeat(10)}`;
  const pack = page.getByRole('combobox', { name: 'Pack', exact: true });
  await expect(pack.locator('option:checked')).toContainText(`${longPackName} · ${longPublisher}`);
  await expect(page.getByRole('tab', { name: /^Entity kind/ })).toBeVisible();
  const open = page.getByRole('button', { name: `Open record ${longRecordId}`, exact: true });
  await expect(open).toContainText(longTitle.slice(0, 100));
  await expect(open).toContainText(longRecordId);
  await expectRouteContained();
  await expectViewportBounds('.records-explorer, .records-pack-picker, .records-kind-nav button, .records-compact-list');

  await openRecordsManagement(page);
  await expect(page.locator('.records-pack-summary h3')).toHaveText(longPackName);
  await page.locator('.records-outbox > summary').click();
  const event = page.locator('.records-outbox-events > li');
  await expect(event.locator('strong')).toHaveText(longEventType);
  await expect(event.getByRole('alert')).toHaveText(longDeliveryError);
  await event.locator('details > summary').click();
  await expect(event.locator('code')).toHaveText(longDeliveryRecipe);
  await expect(event).toContainText(longDeliveryError);
  await expectRouteContained();
  await expectViewportBounds(
    '.records-outbox, .records-outbox > summary, .records-outbox-events > li,'
      + ' .records-outbox-events strong, .records-outbox-events .records-ref-link,'
      + ' .records-outbox-events details, .records-outbox-events code',
  );

  await page.locator('.records-row-open').click();
  const detail = page.locator('.records-detail');
  await expect(page.locator('#records-detail-title')).toHaveText(longRecordId);
  await expect(detail.locator('header small')).toContainText(longPackRef);
  const longFieldLabel = `Field ${'identifier'.repeat(18)}`;
  await expect(detail.locator('dt').filter({ hasText: longFieldLabel }))
    .toHaveText(longFieldLabel);
  await expect(detail.locator('dd').filter({ hasText: longTitle }))
    .toHaveText(longTitle);
  await expect(detail.locator('.records-relationship-impact .records-ref-link'))
    .toContainText(longSourceId);
  await expect(detail.locator('.records-relationship-impact code'))
    .toHaveText(longRelationshipField);
  await detail.locator(':scope > details > summary').click();
  const diagnostics = detail.locator(':scope > details > pre');
  await expect(diagnostics).toContainText(longRecordId);
  await detail.getByRole('button', { name: 'Delete record…' }).click();
  await expect(detail.locator('.records-delete-confirm')).toBeVisible();
  await expectRouteContained();
  await expectViewportBounds(
    '.records-detail, .records-detail header, #records-detail-title,'
      + ' .records-detail dl, .records-detail dl > div,'
      + ' .records-relationship-impact, .records-detail > details,'
      + ' .records-detail > details > pre, .records-delete-confirm',
  );
  expect(await diagnostics.evaluate((node) => (
    node.scrollWidth > node.clientWidth
  ))).toBe(true);

  await page.goto(
    `${HARNESS_URL}?data=records-orphaned&records_text=long#data/records`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await openRecordsManagement(page);
  await page.locator('[data-action="records-purge"]').click();
  const purge = page.locator('.records-purge-confirm');
  await expect(purge.locator('strong')).toHaveText(longPackRef);
  await expect(purge.locator('input')).toHaveAttribute(
    'placeholder',
    longPackRef,
  );
  await expectRouteContained();
  await expectViewportBounds(
    '.records-purge-confirm, .records-purge-confirm label,'
      + ' .records-purge-confirm input',
  );
});

test('Data opens Records with the keyboard and returns focus to the exact row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${HARNESS_URL}?data=records`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/records'));

  const record = page.getByRole('button', {
    name: 'Open record job-1',
    exact: true,
  });
  await expect(record).toBeVisible();
  await record.focus();
  await page.keyboard.press('Enter');

  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.get')),
  ).toBe(1);
  const heading = page.locator('#records-detail-title');
  await expect(heading).toHaveText('Prepare quote');
  await expect(page.locator('.records-detail header small')).toHaveText('publisher-a/same-board / job / job-1');
  await expect(heading).toBeFocused();

  const back = page.locator('[data-action="records-close-record"]');
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(record).toBeVisible();
  await expect(record).toBeFocused();
});

test('Data keeps a Records delete owned and reconciles its list once', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=records&hold_rpc=records.delete`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/records'));

  const record = page.getByRole('button', {
    name: 'Open record job-1',
    exact: true,
  });
  await record.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#records-detail-title')).toBeFocused();

  const request = page.locator('[data-action="records-delete-record"]');
  await request.focus();
  await page.keyboard.press('Enter');
  const confirm = page.locator('[data-action="records-confirm-delete"]');
  const cancel = page.locator('[data-action="records-cancel-delete"]');
  const back = page.locator('[data-action="records-close-record"]');
  const namespace = page.getByRole('combobox', { name: 'Pack', exact: true });
  const kind = page.locator(
    '[data-action="records-select-kind"][data-records-kind="job"]',
  );
  const reference = page.locator(
    '[data-action="records-open-reference"][data-records-id="job-0"]',
  );
  await expect(reference).toHaveAttribute(SHARED_REFERENCE, 'action');
  await expect(reference).toHaveAttribute(SHARED_REFERENCE_ID, 'job/job-0');
  const outbox = page.locator('.records-outbox');
  const outboxSummary = outbox.locator('summary');
  const outboxRefresh = page.locator('[data-action="records-refresh-outbox"]');
  const retire = page.locator('[data-action="records-retire-event"]');
  const contactTab = page.locator(
    '[data-recued-data-route-tab="contact"]',
  );
  const memoryLens = page.locator('[data-memory-lens="memory"]');
  await expect(confirm).toHaveText('Delete record');
  await expect(confirm).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Deleting…');
  await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).toHaveAttribute('aria-busy', 'true');
  await expect(confirm).not.toHaveAttribute('disabled');
  await expect(confirm).toBeFocused();
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await expect(cancel).not.toHaveAttribute('disabled');
  await expect(back).toHaveAttribute('aria-disabled', 'true');
  await expect(namespace).toHaveAttribute('aria-disabled', 'true');
  await expect(kind).toHaveAttribute('aria-disabled', 'true');
  await expect(reference).toHaveAttribute('aria-disabled', 'true');
  await expect(outboxSummary).toHaveAttribute('aria-disabled', 'true');
  await expect(outboxRefresh).toHaveAttribute('aria-disabled', 'true');
  await expect(retire).toHaveAttribute('aria-disabled', 'true');
  await expect(contactTab).toHaveAttribute('aria-disabled', 'true');
  await expect(memoryLens).toHaveAttribute('aria-disabled', 'true');

  await confirm.dispatchEvent('click');
  await confirm.dispatchEvent('click');
  await cancel.dispatchEvent('click');
  await back.dispatchEvent('click');
  await namespace.dispatchEvent('change');
  await kind.dispatchEvent('click');
  await reference.dispatchEvent('click');
  await outboxSummary.dispatchEvent('click');
  await outboxRefresh.dispatchEvent('click');
  await retire.dispatchEvent('click');
  await contactTab.dispatchEvent('click');
  await memoryLens.dispatchEvent('click');
  await expect(page.locator('#records-detail-title')).toHaveText('Prepare quote');
  await expect(outbox).not.toHaveAttribute('open');
  await expect(memoryLens).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.delete')),
  ).toBe(1);

  await page.evaluate(() => {
    document.documentElement.setAttribute('data-audit-confirm-count', '0');
    window.confirm = (message?: string): boolean => {
      const root = document.documentElement;
      const count = Number(root.getAttribute('data-audit-confirm-count') ?? '0');
      root.setAttribute('data-audit-confirm-count', String(count + 1));
      root.setAttribute('data-audit-confirm-message', message ?? '');
      return false;
    };
    window.__app.setHash('#packs');
  });
  const html = page.locator('html');
  await expect(html).toHaveAttribute(
    'data-audit-confirm-message',
    'Something is still happening in Records. Leave Data anyway?',
  );
  await expect(page).toHaveURL(/#data\/records\/publisher-a\/same-board\/job\/job-1$/);
  await expect(confirm).toBeFocused();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('records.delete'))).toBe(1);

  await expect(page.getByText('No records in this kind.')).toBeVisible();
  await expect(record).toHaveCount(0);
  await expect(kind).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.namespace.list')),
  ).toBe(2);

  await page.evaluate(() => window.__app.setHash('#packs'));
  await expect(page).toHaveURL(/#packs$/);
  await expect(html).toHaveAttribute('data-audit-confirm-count', '1');
});

test('Data keeps Records exports focused and single-flight', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?data=records`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/records'));
  await openRecordsManagement(page);

  const cases = [
    {
      action: 'records-export-pack',
      label: 'Export pack JSON',
      filename: 'publisher-a-same-board-records.json',
    },
    {
      action: 'records-export-kind-csv',
      label: 'Export kind CSV',
      filename: 'publisher-a-same-board-job-records.csv',
    },
  ] as const;
  const exports = page.locator('[data-action^="records-export-"]');
  await expect(exports).toHaveCount(4);
  let calls = await page.evaluate(
    () => window.__app.rpcCallCount('records.export'),
  );

  for (const candidate of cases) {
    const owner = page.locator(`[data-action="${candidate.action}"]`);
    const download = page.waitForEvent('download');
    await page.evaluate(() => window.__app.holdRpcResponses!('records.export'));
    await owner.focus();
    await page.keyboard.press('Enter');

    await expect(owner).toHaveText('Exporting…');
    await expect(owner).toHaveAttribute('aria-disabled', 'true');
    await expect(owner).toHaveAttribute('aria-busy', 'true');
    await expect(owner).not.toHaveAttribute('disabled');
    await expect(owner).toBeFocused();
    for (let index = 0; index < 4; index += 1) {
      const button = exports.nth(index);
      await expect(button).toHaveAttribute('aria-disabled', 'true');
      await expect(button).not.toHaveAttribute('disabled');
      if (await button.getAttribute('data-action') !== candidate.action) {
        await expect(button).not.toHaveAttribute('aria-busy');
      }
    }

    await owner.dispatchEvent('click');
    await owner.dispatchEvent('click');
    await exports.nth(1).dispatchEvent('click');
    await expect.poll(
      () => page.evaluate(() => window.__app.rpcCallCount('records.export')),
    ).toBe(calls + 1);

    expect(await page.evaluate(() => window.__app.releaseRpcResponses!('records.export'))).toBe(1);
    expect((await download).suggestedFilename()).toBe(candidate.filename);
    await expect(owner).toHaveText(candidate.label);
    await expect(owner).not.toHaveAttribute('aria-disabled');
    await expect(owner).not.toHaveAttribute('aria-busy');
    await expect(owner).toBeFocused();
    calls += 1;
  }
});

test('Data keeps Records event retirement visible, owned, and single-flight', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=records&hold_rpc=records.outbox.retire`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/records'));
  await openRecordsManagement(page);

  const outbox = page.locator('.records-outbox');
  const summary = outbox.locator('summary');
  await expect(outbox).not.toHaveAttribute('open');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(outbox).toHaveAttribute('open', '');
  await expect(summary).toBeFocused();

  const arm = page.locator(
    '[data-action="records-retire-event"][data-records-event-id="event-job-1"]',
  );
  await arm.focus();
  await page.keyboard.press('Enter');
  const confirm = page.locator(
    '[data-action="records-confirm-retire-event"]',
  );
  const cancel = page.locator(
    '[data-action="records-cancel-retire-event"]',
  );
  await expect(outbox).toHaveAttribute('open', '');
  await expect(confirm).toBeFocused();

  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(outbox).toHaveAttribute('open', '');
  await expect(arm).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Retiring…');
  await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).toHaveAttribute('aria-busy', 'true');
  await expect(confirm).not.toHaveAttribute('disabled');
  await expect(confirm).toBeFocused();
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await expect(summary).toHaveAttribute('aria-disabled', 'true');
  const refresh = page.locator('[data-action="records-refresh-outbox"]');
  const namespace = page.getByRole('combobox', { name: 'Pack', exact: true });
  const kind = page.locator('[data-action="records-select-kind"]');
  const record = page.getByRole('button', {
    name: 'Open record job-1',
    exact: true,
  });
  await expect(refresh).toHaveAttribute('aria-disabled', 'true');
  await expect(namespace).toHaveAttribute('aria-disabled', 'true');
  await expect(kind).toHaveAttribute('aria-disabled', 'true');
  await expect(record).toHaveAttribute('aria-disabled', 'true');

  await confirm.dispatchEvent('click');
  await confirm.dispatchEvent('click');
  await cancel.dispatchEvent('click');
  await summary.dispatchEvent('click');
  await refresh.dispatchEvent('click');
  await namespace.dispatchEvent('change');
  await kind.dispatchEvent('click');
  await record.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(
      () => window.__app.rpcCallCount('records.outbox.retire'),
    ),
  ).toBe(1);
  await expect(outbox).toHaveAttribute('open', '');
  await expect(confirm).toBeFocused();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('records.outbox.retire'))).toBe(1);

  await expect(summary).toContainText('0 pending · 1 dead-lettered');
  await expect(summary).toBeFocused();
  await expect(outbox.locator('li[data-status="dead_letter"]')).toHaveCount(1);
  await expect(confirm).toHaveCount(0);
  await expect(arm).toHaveCount(0);
  await expect(page.getByText('Loading Records…')).toHaveCount(0);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.namespace.list')),
  ).toBe(2);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.outbox.list')),
  ).toBe(2);
});

test('Data keeps Records outbox refresh focused and single-flight', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=records&records_outbox_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/records'));
  await openRecordsManagement(page);

  const outbox = page.locator('.records-outbox');
  const summary = outbox.locator('summary');
  await summary.focus();
  await page.keyboard.press('Enter');
  const refresh = page.locator('[data-action="records-refresh-outbox"]');
  await refresh.focus();
  await page.keyboard.press('Enter');

  await expect(refresh).toHaveText('Refreshing…');
  await expect(refresh).toHaveAttribute('aria-disabled', 'true');
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await expect(refresh).not.toHaveAttribute('disabled');
  await expect(refresh).toBeFocused();
  await refresh.dispatchEvent('click');
  await refresh.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.outbox.list')),
  ).toBe(2);

  await expect(refresh).toHaveText('Check again');
  await expect(refresh).not.toHaveAttribute('aria-disabled');
  await expect(refresh).not.toHaveAttribute('aria-busy');
  await expect(refresh).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(refresh).toHaveText('Refreshing…');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(outbox).not.toHaveAttribute('open');
  await expect(summary).toBeFocused();
  await expect(refresh).toHaveText('Check again');
  await expect(summary).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.outbox.list')),
  ).toBe(3);
});

test('Data preserves and owns orphaned Records namespace purge', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=records-orphaned&hold_rpc=records.purge`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/records'));
  await openRecordsManagement(page);

  const arm = page.locator('[data-action="records-purge"]');
  await arm.focus();
  await page.keyboard.press('Enter');
  const input = page.locator('[data-records-purge-confirmation]');
  const confirm = page.locator('[data-action="records-confirm-purge"]');
  const cancel = page.locator('[data-action="records-cancel-purge"]');
  await expect(input).toBeFocused();

  await input.fill('wrong/ref');
  await confirm.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert').filter({
    hasText: 'Type publisher-a/same-board exactly to purge this namespace.',
  })).toHaveText('Type publisher-a/same-board exactly to purge this namespace.');
  await expect(input).toHaveValue('wrong/ref');
  await expect(input).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.purge')),
  ).toBe(0);

  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(arm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await input.fill('publisher-a/same-board');
  await confirm.focus();
  await page.keyboard.press('Enter');

  await expect(confirm).toHaveText('Purging…');
  await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).toHaveAttribute('aria-busy', 'true');
  await expect(confirm).not.toHaveAttribute('disabled');
  await expect(confirm).toBeFocused();
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await expect(cancel).not.toHaveAttribute('disabled');
  await expect(input).toHaveValue('publisher-a/same-board');
  await expect(input).toHaveAttribute('readonly', '');
  await expect(input).toHaveAttribute('aria-disabled', 'true');
  const namespace = page.getByRole('combobox', { name: 'Pack', exact: true });
  const kind = page.locator('[data-action="records-select-kind"]');
  const exportPack = page.locator('[data-action="records-export-pack"]');
  const outboxSummary = page.locator('.records-outbox summary');
  await expect(namespace).toHaveAttribute('aria-disabled', 'true');
  await expect(kind).toHaveAttribute('aria-disabled', 'true');
  await expect(exportPack).toHaveAttribute('aria-disabled', 'true');
  await expect(outboxSummary).toHaveAttribute('aria-disabled', 'true');

  await confirm.dispatchEvent('click');
  await confirm.dispatchEvent('click');
  await cancel.dispatchEvent('click');
  await namespace.dispatchEvent('change');
  await kind.dispatchEvent('click');
  await exportPack.dispatchEvent('click');
  await outboxSummary.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.purge')),
  ).toBe(1);
  await expect(confirm).toBeFocused();
  await expect(input).toHaveValue('publisher-a/same-board');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('records.purge'))).toBe(1);

  await expect(page.getByText(
    'No pack-owned Records are installed or retained.',
  )).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await expect(arm).toHaveCount(0);
  const recordsTab = page.locator(
    '[data-recued-data-route-tab="records"]',
  );
  await expect(recordsTab).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.namespace.list')),
  ).toBe(2);
});

test('Data keeps Records namespace and kind switching focused and single-flight', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.goto(
    `${HARNESS_URL}?data=records-navigation&records_navigation_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/records'));

  const pack = page.getByRole('combobox', { name: 'Pack', exact: true });
  const invoice = page.getByRole('button', { name: 'Open record invoice-1', exact: true });
  await expect(invoice).toBeVisible();
  const kindReads = await page.evaluate(() => window.__app.rpcCallCount('records.kind.list'));
  await pack.focus();
  await pack.dispatchEvent('change');
  expect(await page.evaluate(() => window.__app.rpcCallCount('records.kind.list'))).toBe(kindReads);

  await pack.selectOption('publisher-b/same-board');
  await expect(pack).toHaveAttribute('aria-disabled', 'true');
  await expect(pack).toHaveAttribute('aria-busy', 'true');
  await expect(pack).not.toHaveAttribute('disabled');
  await expect(pack).toBeFocused();
  await pack.evaluate(node => {
    const select = node as HTMLSelectElement;
    select.value = 'publisher-a/same-board';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(pack).toHaveValue('publisher-b/same-board');
  expect(await page.evaluate(() => window.__app.rpcCallCount('records.kind.list'))).toBe(kindReads + 1);

  await expect(invoice).toBeVisible();
  await expect(pack).not.toHaveAttribute('aria-disabled');
  await expect(pack).not.toHaveAttribute('aria-busy');
  await expect(pack).toBeFocused();

  const invoiceKind = page.locator(
    '[data-action="records-select-kind"][data-records-kind="invoice"]',
  );
  const jobKind = page.locator(
    '[data-action="records-select-kind"][data-records-kind="job"]',
  );
  const kindPanel = page.locator('[data-records-kind-panel]');
  await expect(page.getByRole('tablist', { name: 'Record kinds' })).toBeVisible();
  await expect(page.locator(
    '[data-action="records-select-kind"][tabindex="0"]',
  )).toHaveCount(1);
  await expect(invoiceKind).toHaveAttribute('aria-selected', 'true');
  await expect(invoiceKind).toHaveAttribute('tabindex', '0');
  await expect(invoiceKind).toHaveAttribute(
    'aria-controls',
    'recued-records-kind-panel',
  );
  await expect(jobKind).toHaveAttribute('tabindex', '-1');
  await expect(kindPanel).toHaveAttribute(
    'aria-labelledby',
    'recued-records-kind-tab-invoice',
  );
  const searches = await page.evaluate(
    () => window.__app.rpcCallCount('records.search'),
  );
  await invoiceKind.focus();
  await page.keyboard.press('ArrowRight');
  await expect(jobKind).toHaveAttribute('aria-disabled', 'true');
  await expect(jobKind).toHaveAttribute('aria-busy', 'true');
  await expect(jobKind).not.toHaveAttribute('disabled');
  await expect(jobKind).toHaveAttribute('aria-selected', 'true');
  await expect(jobKind).toHaveAttribute('tabindex', '0');
  await expect(invoiceKind).toHaveAttribute('tabindex', '-1');
  await expect(jobKind).toBeFocused();
  await expect(invoiceKind).toHaveAttribute('aria-disabled', 'true');
  await expect(invoiceKind).not.toHaveAttribute('aria-busy');
  await jobKind.dispatchEvent('click');
  await jobKind.dispatchEvent('click');
  await invoiceKind.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('records.search')),
  ).toBe(searches + 1);

  await expect(page.getByRole('button', {
    name: 'Open record job-b',
    exact: true,
  })).toBeVisible();
  await expect(jobKind).not.toHaveAttribute('aria-disabled');
  await expect(jobKind).not.toHaveAttribute('aria-busy');
  await expect(jobKind).toBeFocused();
  await expect(kindPanel).toHaveAttribute(
    'aria-labelledby',
    'recued-records-kind-tab-job',
  );
  await expect(page.locator(
    '[data-action="records-select-kind"][tabindex="0"]',
  )).toHaveCount(1);

  const settledSearches = await page.evaluate(
    () => window.__app.rpcCallCount('records.search'),
  );
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  expect(await page.evaluate(
    () => window.__app.rpcCallCount('records.search'),
  )).toBe(settledSearches);
  await expect(jobKind).toBeFocused();
});

test('Data keeps the CRM lookup focused and the loaded record identified through resize and replacement', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?data=timeline&hold_rpc=data.timeline#data/crm`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const entity = page.getByRole('textbox', { name: 'Record ID', exact: true });
  await entity.fill('crm-1');
  const open = page.locator(
    'button[data-recued-data-action="load-timeline"]',
  );
  await open.focus();
  await expect(open).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');

  await Promise.all([
    expect(open).toHaveText('Loading…'),
    expect(open).toHaveAttribute('aria-disabled', 'true'),
    expect(open).toHaveAttribute('aria-busy', 'true'),
    expect(open).not.toHaveAttribute('disabled'),
    expect(open).toBeFocused(),
  ]);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('data.timeline')),
  ).toBe(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(entity).toHaveValue('crm-1');
  await expect(open).toHaveText('Loading…');
  await expect(open).toBeFocused();

  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data.timeline'))).toBe(1);
  const recordTitle = page.locator('.memory-entity-detail-title');
  await expect(recordTitle).toHaveText('About crm:crm-1');
  await expect(open).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(open).toBeFocused();

  await page.evaluate(() => window.__app.holdRpcResponses?.('data.timeline'));
  await entity.fill('crm-12');
  await open.press('Enter');
  await expect(open).toHaveText('Loading…');
  await expect(recordTitle).toHaveText('About crm:crm-1');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('data.timeline')),
  ).toBe(2);

  await entity.focus();
  await entity.evaluate((input: HTMLInputElement) => {
    input.setSelectionRange(input.value.length, input.value.length);
  });
  await page.keyboard.type('3');
  await expect(entity).toHaveValue('crm-123');
  await expect(entity).toBeFocused();
  await expect(open).toHaveText('Open timeline');
  await expect(open).not.toHaveAttribute('aria-disabled');
  await expect(open).not.toHaveAttribute('aria-busy');

  await open.focus();
  await page.keyboard.press('Enter');
  await expect(open).toHaveText('Loading…');
  await expect(open).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('data.timeline')),
  ).toBe(3);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data.timeline', 0))).toBe(1);
  await expect(open).toHaveText('Loading…');
  await expect(recordTitle).toHaveCount(0);

  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data.timeline'))).toBe(1);
  await expect(open).toHaveText('Open timeline');
  await expect(open).toBeFocused();
  await expect(recordTitle).toHaveText('About crm:crm-123');
});

test('Data renders outside-actor provenance in the CRM timeline', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?data=timeline&reference_provenance=1#data/crm`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  await page.getByRole('textbox', { name: 'Record ID', exact: true }).fill('crm-1');
  await page.getByRole('button', { name: 'Open timeline' }).click();

  const entry = page.locator('.memory-timeline-entry');
  await expect(entry).toHaveAttribute('data-source', 'memory');
  const provenance = entry.locator(`[${SHARED_PROVENANCE}]`);
  await expect(provenance).toHaveAttribute('data-kind', 'agent');
  await expect(provenance.locator(`[${SHARED_PROVENANCE_PRIMARY}]`)).toHaveText(
    'agent browser-agent, under contract browser-contract, asserted this',
  );
  await expect(provenance.locator(`[${SHARED_PROVENANCE_DETAIL}]`))
    .toHaveCount(0);
});

test('Data reads annotations beside the selected row and hands off focus on resize', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.addInitScript(() => Object.assign(window, {
    __connectionsFixture: (method: string) => {
      if (method !== 'annotation.list') return undefined;
      return { result: { annotations: Array.from({ length: 18 }, (_, index) => {
        const number = index + 1;
        return {
          _id: `annotation-reader-${number}`,
          _collection: 'annotation',
          key: `Delivery note ${number}`,
          target_collection: 'mail',
          target_id: `message-${number}`,
          value: number === 16 ? { approved: false, blockers: null, remaining: 0 } : `Review <draft> ${number} before sending.`,
          authored_by_recipe_id: 'delivery-review',
          source_record_hash: 'fixture-source',
          recipe_hash: 'fixture-recipe',
          authored_at: 1_700_000_000_000,
        };
      }) } };
    },
  }));
  await page.goto(`${HARNESS_URL}?data=contacts&settle_reads=1#data/annotation`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const row = (number: number) => page.locator(`[data-collection-record="annotation-reader-${number}"]`);
  const detail = page.getByRole('region', { name: 'Record detail' });
  const value = detail.getByRole('region', { name: 'Annotation value' });
  const sidebar = page.getByRole('navigation', { name: 'Annotations', exact: true });
  const reads = () => page.evaluate(() => ['annotation.list', 'collection.get'].map(method => window.__app.rpcCallCount(method)));

  await row(15).waitFor();
  const before = await reads();
  await row(15).press('Enter');
  await expect(detail.getByRole('heading', { name: 'Delivery note 15' })).toBeFocused();
  await expect(value).toHaveText('Review <draft> 15 before sending.');
  await expect(value).toBeInViewport({ ratio: 0.95 });
  await expect(detail.getByText('message-15', { exact: true })).toBeVisible();
  await expect(detail.getByText('delivery-review', { exact: true })).toBeVisible();
  await expect(row(15)).toHaveAttribute('aria-current', 'true');
  await expect(row(15)).toBeInViewport({ ratio: 0.95 });
  expect(await sidebar.evaluate(el => el.scrollTop)).toBeGreaterThan(0);

  await row(16).press('Enter');
  const heading = detail.getByRole('heading', { name: 'Delivery note 16' });
  await expect(heading).toBeFocused();
  await expect(value).toHaveText('{ "approved": false, "blockers": null, "remaining": 0 }');
  await expect(row(16)).toHaveAttribute('aria-current', 'true');
  await expect(row(15)).not.toHaveAttribute('aria-current');
  const raw = detail.locator('details').filter({ hasText: 'Raw fields' });
  await raw.getByText('Raw fields', { exact: true }).press('Enter');
  await expect(raw).toHaveAttribute('open', '');
  await row(16).press('Enter');
  await expect(raw).toHaveAttribute('open', '');
  await expect(row(16)).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sidebar).toBeHidden();
  await expect(value).toBeHidden();
  await expect(heading).toBeFocused();
  await expect(raw).toHaveAttribute('open', '');
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(row(16)).toBeInViewport({ ratio: 0.95 });
  await expect(heading).toBeFocused();
  await expect(raw).toHaveAttribute('open', '');

  await detail.getByRole('button', { name: '← Back', exact: true }).press('Enter');
  await expect(detail).toBeHidden();
  await expect(row(16)).toBeFocused();
  await expect(row(16)).toBeInViewport({ ratio: 0.95 });
  expect(await reads()).toEqual(before);
});

test('Data distinguishes links with the same role and restores their exact row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const longId = `project-${'northstar'.repeat(14)}-delivery`;
  await page.addInitScript(({ longId }) => Object.assign(window, {
    __connectionsFixture: (method: string) => {
      if (method !== 'link.list') return undefined;
      return { result: { links: Array.from({ length: 18 }, (_, index) => {
        const number = index + 1;
        return {
          _id: `link-reader-${number}`,
          _collection: 'link',
          role: 'follow_up_for',
          from_collection: 'mail',
          from_id: `delivery-thread-${number}`,
          to_collection: 'project',
          to_id: number === 16 ? longId : `project-delivery-${number}`,
          authored_by_recipe_id: 'delivery-follow-up',
          created_at: 1_700_000_000_000,
        };
      }) } };
    },
  }), { longId });
  await page.goto(`${HARNESS_URL}?data=contacts&settle_reads=1#data/link`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const first = page.getByRole('button', { name: /follow_up_for.*delivery-thread-15.*project-delivery-15/ });
  const second = page.getByRole('button', { name: /follow_up_for.*delivery-thread-16.*project-northstar/ });
  const sidebar = page.getByRole('navigation', { name: 'Links', exact: true });
  const detail = page.getByRole('region', { name: 'Record detail' });
  const heading = detail.getByRole('heading', { name: 'follow_up_for', exact: true });
  const from = detail.getByRole('region', { name: 'From', exact: true });
  const to = detail.getByRole('region', { name: 'To', exact: true });
  const raw = detail.locator('details').filter({ hasText: 'Raw fields' });
  const reads = () => page.evaluate(() => ['link.list', 'collection.get'].map(method => window.__app.rpcCallCount(method)));

  await first.waitFor();
  const before = await reads();
  await first.press('Enter');
  await expect(heading).toBeFocused();
  await expect(sidebar).toBeVisible();
  await expect(first).toHaveAttribute('aria-current', 'true');
  await expect(first).toBeInViewport({ ratio: 0.95 });
  await expect(from.getByText('delivery-thread-15', { exact: true })).toBeVisible();
  await expect(to.getByText('project-delivery-15', { exact: true })).toBeVisible();

  await second.press('Enter');
  await expect(page).toHaveURL(/#data\/link\/link-reader-16$/);
  await expect(heading).toBeFocused();
  await expect(first).not.toHaveAttribute('aria-current');
  await expect(second).toHaveAttribute('aria-current', 'true');
  await expect(from.getByRole('heading', { name: 'From mail' })).toBeVisible();
  await expect(to.getByRole('heading', { name: 'To project' })).toBeVisible();
  await expect(from.getByText('delivery-thread-16', { exact: true })).toBeInViewport({ ratio: 0.95 });
  await expect(to.getByText(longId, { exact: true })).toBeInViewport({ ratio: 0.95 });
  await expect(detail.getByText('delivery-follow-up', { exact: true })).toBeVisible();
  await expect(raw).not.toHaveAttribute('open');
  await raw.getByText('Raw fields', { exact: true }).press('Enter');
  await second.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sidebar).toBeHidden();
  await expect(from).toBeHidden();
  await expect(heading).toBeFocused();
  await expect(raw).toHaveAttribute('open', '');

  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(second).toBeInViewport({ ratio: 0.95 });
  await detail.getByRole('button', { name: '← Back', exact: true }).press('Enter');
  await expect(detail).toBeHidden();
  await expect(second).toBeFocused();
  await expect(second).toBeInViewport({ ratio: 0.95 });
  expect(await reads()).toEqual(before);
});

test('Data reads exact Shared storage values beside their keys and returns focus', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const objectValue = { routing: ['freight', 'parcel'], fallback: null, enabled: false, note: 'Review <release> before dispatch.' };
  await page.addInitScript(({ objectValue }) => Object.assign(window, {
    __connectionsFixture: (method: string) => {
      if (method !== 'shared.list') return undefined;
      const values = [objectValue, null, false, 0, ''];
      return { result: { entries: Array.from({ length: 19 }, (_, index) => ({
        key: `data.shared.fulfillment.entry-${index + 1}`,
        value: index < 14 ? `warehouse-${index + 1}` : values[index - 14],
      })) } };
    },
  }), { objectValue });
  await page.goto(`${HARNESS_URL}?data=contacts&settle_reads=1#data/shared`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const key = (number: number) => `data.shared.fulfillment.entry-${number}`;
  const row = (number: number) => page.locator(`[data-collection-record="${key(number)}"]`);
  const sidebar = page.getByRole('navigation', { name: 'Shared storage', exact: true });
  const detail = page.getByRole('region', { name: 'Record detail' });
  const value = detail.getByRole('region', { name: 'Stored value' });
  const raw = detail.locator('details').filter({ hasText: 'Raw fields' });
  const reads = () => page.evaluate(() => ['shared.list', 'collection.get'].map(method => window.__app.rpcCallCount(method)));

  await expect(row(15)).toContainText('4 fields');
  const before = await reads();
  await row(15).press('Enter');
  await expect(detail.getByRole('heading', { name: key(15), exact: true })).toBeFocused();
  await expect(sidebar).toBeVisible();
  await expect(row(15)).toHaveAttribute('aria-current', 'true');
  await expect(row(15)).toBeInViewport({ ratio: 0.95 });
  await expect(value).toBeInViewport({ ratio: 0.95 });
  expect(await value.locator('pre').textContent()).toBe(JSON.stringify(objectValue, null, 2));
  await expect(raw).not.toHaveAttribute('open');

  for (const [number, expected] of [[16, 'null'], [17, 'false'], [18, '0'], [19, '""']] as const) {
    await row(number).press('Enter');
    await expect(detail.getByRole('heading', { name: key(number), exact: true })).toBeFocused();
    await expect(value).toHaveText(expected);
    await expect(row(number)).toHaveAttribute('aria-current', 'true');
    await expect(row(number - 1)).not.toHaveAttribute('aria-current');
  }

  await raw.getByText('Raw fields', { exact: true }).press('Enter');
  await row(19).focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sidebar).toBeHidden();
  await expect(value).toBeHidden();
  const heading = detail.getByRole('heading', { name: key(19), exact: true });
  await expect(heading).toBeFocused();
  await expect(raw).toHaveAttribute('open', '');
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(row(19)).toBeInViewport({ ratio: 0.95 });
  await expect(heading).toBeFocused();
  await expect(raw).toHaveAttribute('open', '');

  await detail.getByRole('button', { name: '← Back', exact: true }).press('Enter');
  await expect(detail).toBeHidden();
  await expect(row(19)).toBeFocused();
  await expect(row(19)).toBeInViewport({ ratio: 0.95 });
  expect(await reads()).toEqual(before);
});

test('Data keeps file download visible, focused, and single-flight', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?data=file-download`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/files'));

  const record = page.locator(
    '[data-file-details-id="file:0123456789abcdef0123456789abcdef"]',
  );
  await record.focus();
  await page.keyboard.press('Enter');
  const detail = page.getByRole('region', { name: 'Record detail' });
  await expect(page.locator(`[${DATA_DETAIL_HEADING}]`)).toBeFocused();
  await expect(detail.locator('dt').filter({ hasText: /^Size$/ }))
    .toHaveCount(1);

  const download = page.locator(`[${DATA_DOWNLOAD_FILE}]`);
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('data.file.read'),
  );
  const saved = page.waitForEvent('download');
  await download.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');

  await Promise.all([
    expect(download).toHaveText('Downloading…'),
    expect(download).toHaveAttribute('aria-disabled', 'true'),
    expect(download).toHaveAttribute('aria-busy', 'true'),
    expect(download).not.toHaveAttribute('disabled'),
    expect(download).toBeFocused(),
  ]);

  await expect(download).toHaveText('Download file');
  await expect(download).toBeFocused();
  expect((await saved).suggestedFilename()).toBe('quarterly-plan.txt');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('data.file.read')),
  ).toBe(before + 1);
});

test('Data preserves calendar reschedule ownership', async ({ page }) => {
  await page.clock.setFixedTime(new Date(1_700_000_000_000));
  await page.goto(`${HARNESS_URL}?journey=verification&recipes=installed`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/calendar'));

  const record = page.locator(`[${DATA_COLLECTION_RECORD}="event-1"]`);
  await record.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator(`[${DATA_DETAIL_HEADING}]`)).toBeFocused();

  const open = page.getByRole('button', { name: 'Reschedule', exact: true });
  await open.focus();
  await page.keyboard.press('Enter');
  const input = page.locator(
    'input[data-recued-data-action="reschedule-input"]',
  );
  await expect(input).toBeFocused();
  await input.fill('2026-08-03T09:30');

  const save = page.locator(
    'button[data-recued-data-action="reschedule-submit"]',
  );
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('execute'),
  );
  await save.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await Promise.all([
    expect(save).toHaveText('Rescheduling…'),
    expect(save).toHaveAttribute('aria-disabled', 'true'),
    expect(save).toHaveAttribute('aria-busy', 'true'),
    expect(save).not.toHaveAttribute('disabled'),
    expect(save).toBeFocused(),
  ]);

  await expect(open).toBeVisible();
  await expect(open).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('execute')),
  ).toBe(before + 1);

  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(open).toBeFocused();
});

test('Data keeps keyboard focus on a collection source through record loading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?connection=source-answer`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/mail'));

  const work = page.locator(`[${DATA_COLLECTION_SLUG}="work"]`);
  await expect(work).toBeVisible();
  await work.focus();
  await expect(work).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(work).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Quarterly planning', { exact: true })).toBeVisible();
  await expect(work).toBeFocused();
});

test('Data keeps collection list recovery focused and retryable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?connection=source-answer`
    + '&collection_list_response=fail-twice-slow-retry',
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/mail'));

  const work = page.locator(`[${DATA_COLLECTION_SLUG}="work"]`);
  await work.focus();
  await page.keyboard.press('Enter');
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText('Mail records are temporarily unavailable.');
  const retry = page.locator(
    '[data-recued-data-action="collection-retry"]',
  );
  await expect(retry).toHaveText('Retry');
  const callsAfterInitialFailure = await page.evaluate(
    () => window.__app.rpcCallCount('collection.list'),
  );
  await retry.focus();
  await page.keyboard.press('Enter');

  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('collection.list')),
  ).toBe(callsAfterInitialFailure + 1);

  await expect(alert).toHaveText('Mail records are temporarily unavailable.');
  await expect(retry).toHaveText('Retry');
  await expect(retry).not.toHaveAttribute('aria-disabled');
  await expect(retry).not.toHaveAttribute('aria-busy');
  await expect(retry).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(retry).toHaveText('Retrying…');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('collection.list')),
  ).toBe(callsAfterInitialFailure + 2);
  await expect(page.getByText('Quarterly planning', { exact: true })).toBeVisible();
  await expect(alert).toHaveCount(0);
  await expect(work).toBeFocused();
});

test('Data keeps collection detail recovery focused and retryable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installFileDetailFixture(page, 3);
  await page.goto(`${HARNESS_URL}?file-detail=recovery#data/files`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const record = page.locator(`[data-file-details-id="file:${'1'.repeat(32)}"]`);
  await record.focus();
  await page.keyboard.press('Enter');

  const alert = page.getByRole('alert');
  await expect(alert).toHaveText(
    'File record detail is temporarily unavailable.',
  );
  const retry = page.locator(
    '[data-recued-data-action="collection-detail-retry"]',
  );
  await expect(retry).toHaveText('Retry');
  const callsAfterInitialFailure = await page.evaluate(
    () => window.__app.rpcCallCount('collection.get'),
  );
  await retry.focus();
  await page.keyboard.press('Enter');

  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('collection.get')),
  ).toBe(callsAfterInitialFailure + 1);

  await expect(alert).toHaveText(
    'File record detail is temporarily unavailable.',
  );
  await expect(retry).toHaveText('Retry');
  await expect(retry).not.toHaveAttribute('aria-disabled');
  await expect(retry).not.toHaveAttribute('aria-busy');
  await expect(retry).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(retry).toHaveText('Retrying…');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('collection.get')),
  ).toBe(callsAfterInitialFailure + 2);
  const collections = page.getByRole('combobox', { name: 'Collection', exact: true });
  await collections.focus();
  await expect(collections).toBeFocused();
  await expect(retry).toHaveText('Retry');
  await expect(alert).toHaveText(
    'File record detail is temporarily unavailable.',
  );
  await expect(collections).toBeFocused();

  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(retry).toHaveText('Retrying…');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('collection.get')),
  ).toBe(callsAfterInitialFailure + 3);
  const heading = page.locator(`[${DATA_DETAIL_HEADING}]`);
  await expect(heading).toHaveText('Quarterly planning.txt');
  await expect(heading).toBeFocused();
  await expect(alert).toHaveCount(0);
});

test('Data hands keyboard focus from a record row to its loaded detail', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installFileDetailFixture(page);
  await page.goto(`${HARNESS_URL}?file-detail=focus#data/files`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const record = page.locator(`[data-file-details-id="file:${'1'.repeat(32)}"]`);
  await expect(record).toBeVisible();
  await record.focus();
  await expect(record).toBeFocused();
  await page.keyboard.press('Enter');

  const heading = page.locator(`[${DATA_DETAIL_HEADING}]`);
  await expect(heading).toHaveText('Quarterly planning.txt');
  await expect(heading).toBeFocused();
  await expect(page.getByRole('region', { name: 'Record detail' })
    .locator('dt').filter({ hasText: /^Received$/ })).toHaveCount(1);
});

test('Data returns keyboard focus from record detail to its exact row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installFileDetailFixture(page);
  await page.goto(`${HARNESS_URL}?file-detail=return#data/files`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const record = page.locator(`[data-file-details-id="file:${'1'.repeat(32)}"]`);
  await record.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator(`[${DATA_DETAIL_HEADING}]`)).toBeFocused();

  const back = page.getByRole('button', { name: '← Back', exact: true });
  await back.focus();
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(record).toBeVisible();
  await expect(record).toBeFocused();
});

for (const width of [390, 1280]) {
  for (const action of ['save', 'cancel'] as const) {
    for (const outcome of ['success', 'refused', 'error'] as const) {
      for (const moveAway of [false, true]) {
        test(`Data Reminders ${action} ${outcome} ${moveAway ? 'respects moved' : 'returns owned'} focus at ${width}px`, async ({ page }) => {
          await page.setViewportSize({ width, height: 900 });
          await openReminderFocusFixture(page);
          await startReminderWrite(page, action);
          const notice = page.locator('[data-recued-reminders-focus="notice"]');
          await expect(notice).toHaveText(action === 'save' ? 'Saving reminder…' : 'Cancelling reminder…');
          await expect(notice).toBeFocused();
          const outside = page.locator('[data-recued-account-menu-trigger]');
          if (moveAway) await outside.focus();
          await page.evaluate(outcome => window.__reminderFocus.releaseWrite(outcome), outcome);

          const host = page.locator('[data-recued-reminders]');
          const message = outcome === 'error' ? 'Fixture reminder request interrupted.'
            : action === 'save' ? (outcome === 'success' ? 'Reminder time changed.' : 'Reminder time could not be changed.')
              : outcome === 'success' ? 'Reminder cancelled.' : 'Reminder could not be cancelled.';
          await expect(host).toContainText(message);
          if (moveAway) await expect(outside).toBeFocused();
          else await expect(page.locator(`[data-recued-reminders-focus="${action === 'save' ? (outcome === 'success' ? 'edit:rem_1' : 'at:rem_1') : 'notice'}"]`)).toBeFocused();
          if (action === 'save' && outcome !== 'success') {
            await expect(host.locator('[data-recued-reminders-field="at"]')).toHaveValue('2030-10-17T20:30');
          }
          expect(await page.evaluate(() => window.__reminderFocus.reads)).toBe(outcome === 'error' ? 1 : 2);
          await expectReminderWrite(page, action);
        });
      }
    }
  }
}

for (const action of ['save', 'cancel'] as const) {
  for (const readOutcome of ['current', 'missing', 'error'] as const) {
    for (const moveAway of [false, true]) {
      test(`Data Reminders ${action} keeps ${moveAway ? 'another row’s' : 'owned'} focus through a delayed ${readOutcome} list`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await openReminderFocusFixture(page, true);
        await startReminderWrite(page, action);
        await page.evaluate(() => window.__reminderFocus.releaseWrite('success'));
        await expect.poll(() => page.evaluate(() => window.__reminderFocus.waitingForRead)).toBe(true);
        const notice = page.locator('[data-recued-reminders-focus="notice"]');
        await expect(notice).toHaveText(action === 'save' ? 'Reminder time changed.' : 'Reminder cancelled.');
        await expect(action === 'save' ? page.locator('[data-recued-reminders-focus="edit:rem_1"]') : notice).toBeFocused();
        const neighbor = page.locator('[data-recued-reminders-focus="edit:rem_2"]');
        if (moveAway) await neighbor.focus();
        await page.evaluate(outcome => window.__reminderFocus.releaseRead(outcome), readOutcome);
        const host = page.locator('[data-recued-reminders]');
        await expect(notice).toHaveText(action === 'save' ? 'Reminder time changed.' : 'Reminder cancelled.');
        if (readOutcome === 'error') await expect(host.getByRole('alert')).toHaveText('Fixture reminder list interrupted.');
        if (readOutcome === 'missing' || (action === 'cancel' && readOutcome !== 'error')) {
          await expect(host.locator('.reminders-list[aria-label] [data-reminder-id="rem_1"]')).toHaveCount(0);
        }
        if (moveAway) await expect(neighbor).toBeFocused();
        else await expect(action === 'save'
          ? page.locator(`[data-recued-reminders-focus="${readOutcome === 'missing' ? 'row:rem_2' : 'edit:rem_1'}"]`)
          : notice).toBeFocused();
        expect(await page.evaluate(() => window.__reminderFocus.reads)).toBe(2);
        await expectReminderWrite(page, action);
      });
    }
  }

  test(`Data Reminders ${action} keeps the queue stable if Recent history is requested during its write`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openReminderFocusFixture(page);
    await startReminderWrite(page, action);
    const history = page.locator('[data-recued-reminders-focus="history"]');
    await history.press('Enter');
    await expect(page.locator('[data-recued-reminders-focus="notice"]')).toContainText('Wait for the result');
    await expect(history).toHaveAttribute('aria-pressed', 'false');
    await page.evaluate(() => window.__reminderFocus.releaseWrite('success'));
    await expect(page.locator('[data-recued-reminders-focus="notice"]')).toHaveText(action === 'save' ? 'Reminder time changed.' : 'Reminder cancelled.');
    await history.press('Enter');
    await expect(history).toBeFocused();
    await expect(history).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('list', { name: 'Recent history', exact: true })).toContainText('Stretch');
    await expectReminderWrite(page, action);
  });

  test(`Data Reminders scripted ${action} leaves outside focus throughout the write`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openReminderFocusFixture(page);
    await startReminderWrite(page, action, true);
    const outside = page.locator('[data-recued-account-menu-trigger]');
    await expect(outside).toBeFocused();
    await page.evaluate(() => window.__reminderFocus.releaseWrite('success'));
    await expect(page.locator('[data-recued-reminders-focus="notice"]')).toHaveText(action === 'save' ? 'Reminder time changed.' : 'Reminder cancelled.');
    await expect(outside).toBeFocused();
    await expectReminderWrite(page, action);
  });
}

for (const destination of ['email', 'run'] as const) {
  test(`Data Mail facts desktop restores review after opening the ${destination}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openMailFactsWorkspaceFixture(page, destination);
    const host = page.locator('[data-recued-mail-facts="facts"]');
    const type = host.getByRole('combobox', { name: 'Type', exact: true });
    const rows = host.locator('[data-recued-mail-fact-row]');
    await expect(rows).toHaveCount(20);
    await type.selectOption('shipment');
    await host.getByRole('button', { name: 'Load more', exact: true }).click();
    await expect(rows).toHaveCount(34);
    const first = host.getByRole('button', { name: /Parcel 26\b/ });
    const selected = host.getByRole('button', { name: /Quarterly planning/ });
    const reader = host.getByRole('region', { name: 'Fact details', exact: true });
    await first.click();
    await expect(reader.getByRole('heading', { name: 'Shipment', exact: true })).toBeFocused();
    await expect(reader).toContainText('1Z-shipment-26');
    await selected.click();
    await expect(first).not.toHaveAttribute('aria-current');
    await expect(selected).toHaveAttribute('aria-current', 'true');
    await expect(reader.locator('h4')).toHaveText(['Extracted values', 'Source email', 'Triggered recipes']);
    await expect(reader).toContainText('1Z-shipment-27');
    const rawData = reader.getByText('Raw data', { exact: true });
    await expect(rawData.locator('..')).not.toHaveAttribute('open');
    await rawData.click();
    await expect(reader.getByText('"parcel": "shipment-27"', { exact: false })).toBeVisible();
    const link = destination === 'email'
      ? reader.getByRole('link', { name: 'Quarterly planning', exact: true })
      : reader.getByRole('link', { name: 'Schedule customer review', exact: true });
    await link.scrollIntoViewIfNeeded();
    const readingPosition = () => host.evaluate(node => ({
      pageTop: node.closest('[data-recued-webclient-content]')?.scrollTop,
      listTop: node.querySelector('.mail-facts-workspace-list .mail-facts-list')?.scrollTop,
      readerTop: node.querySelector('[data-mail-fact-reader]')?.scrollTop,
    }));
    const position = await readingPosition();
    expect(position.listTop).toBeGreaterThan(0);
    const listReads = await page.evaluate(() => window.__app.rpcCallCount('mail_fact.facts.list'));
    await link.click();
    if (destination === 'email') {
      await expect(page).toHaveURL(/#data\/mail\/record\/work\/mail-1$/);
      await expect(page.getByText('Please review the quarterly plan before Friday.', { exact: true })).toBeVisible();
    } else {
      await expect(page).toHaveURL(/#logs\/run-verify$/);
      await expect(page.locator('[data-recued-logs-detail="run-verify"]')).toContainText('Schedule customer review');
    }
    await page.goBack();
    await expect(page).toHaveURL(/#data\/mail_fact\/facts$/);
    await expect(type).toHaveValue('shipment');
    await expect(rows).toHaveCount(34);
    await expect(selected).toHaveAttribute('aria-current', 'true');
    await expect(link).toBeFocused();
    await expect(rawData.locator('..')).toHaveAttribute('open', '');
    await expect.poll(readingPosition).toEqual(position);
    expect(await page.evaluate(() => window.__app.rpcCallCount('mail_fact.facts.list'))).toBe(listReads);
    await page.keyboard.press('Escape');
    await expect(reader).toHaveCount(0);
    await expect(selected).toBeFocused();

    if (destination === 'run') {
      await page.goForward();
      await expect(page).toHaveURL(/#logs\/run-verify$/);
      await page.evaluate(() => { window.location.hash = '#data/mail_fact/facts'; });
      await expect(rows).toHaveCount(20);
      await expect(type).toHaveValue('');
      await expect(reader).toHaveCount(0);
    }
  });
}

test('Data Mail facts keeps the selected reader and link focus when switching to desktop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await openMailFactsWorkspaceFixture(page, 'email');
  const host = page.locator('[data-recued-mail-facts="facts"]');
  const selected = host.getByRole('button', { name: /Parcel 1\b/ });
  const reader = host.getByRole('region', { name: 'Fact details', exact: true });
  await expect(selected).toBeInViewport({ ratio: 1 });
  await selected.click();
  await expect(reader.getByRole('heading', { name: 'Shipment', exact: true })).toBeFocused();
  const source = reader.getByRole('link', { name: 'Parcel 1', exact: true });
  await source.focus();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(source).toBeFocused();
  await expect(selected).toHaveAttribute('aria-current', 'true');
  await reader.getByRole('button', { name: 'Close fact', exact: true }).click();
  await expect(reader).toHaveCount(0);
  await expect(selected).toBeFocused();
});

test.describe('Data Mail facts touch reader', () => {
  test.use({ viewport: { width: 390, height: 620 }, hasTouch: true });

  for (const destination of ['email', 'run'] as const) {
    test(`restores a filtered page-two fact after opening the ${destination}`, async ({ page }) => {
      await openMailFactsWorkspaceFixture(page, destination);
      const host = page.locator('[data-recued-mail-facts="facts"]');
      const rows = host.locator('[data-recued-mail-fact-row]');
      const type = host.getByRole('combobox', { name: 'Type', exact: true });
      const state = host.getByRole('combobox', { name: 'State', exact: true });
      const pairing = host.getByRole('combobox', { name: 'Pairing', exact: true });
      const moreFilters = host.getByRole('button', { name: /^More filters/ });
      const scope = host.getByRole('list', { name: 'Applied filters', exact: true });
      const selected = rows.locator('button[data-fact-id="shipment-27"]');
      const reader = host.getByRole('region', { name: 'Fact details', exact: true });
      const heading = reader.getByRole('heading', { name: 'Shipment', exact: true });
      const raw = reader.getByText('Raw data', { exact: true });

      await expect(rows).toHaveCount(20);
      await expect(rows.first()).toBeInViewport({ ratio: 1 });
      await expect(pairing).toHaveCount(0);
      await type.selectOption('shipment');
      await state.selectOption('in_transit');
      await moreFilters.tap();
      await pairing.selectOption('paired');
      await expect(scope).toContainText('Pairing: Paired');
      await expect(moreFilters).toHaveText('More filters (1)');
      await moreFilters.tap();
      await expect(pairing).toHaveCount(0);
      await host.getByRole('button', { name: 'Load more', exact: true }).tap();
      await expect(rows).toHaveCount(34);
      await selected.scrollIntoViewIfNeeded();
      const scroll = () => page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);
      const listTop = await scroll();
      expect(listTop).toBeGreaterThan(0);
      const reads = await page.evaluate(() => window.__app.rpcCallCount('mail_fact.facts.list'));

      await selected.tap();
      await expect(heading).toBeFocused();
      await expect(page).toHaveURL(/#data\/mail_fact\/facts\/review$/);
      await expect(rows).toHaveCount(0);
      await expect(reader).toContainText('1Z-shipment-27');
      await raw.tap();
      const link = destination === 'email'
        ? reader.getByRole('link', { name: 'Quarterly planning', exact: true })
        : reader.getByRole('link', { name: 'Schedule customer review', exact: true });
      await link.scrollIntoViewIfNeeded();
      const readerTop = await scroll();
      await link.tap();
      if (destination === 'email') {
        await expect(page).toHaveURL(/#data\/mail\/record\/work\/mail-1$/);
        await expect(page.getByText('Please review the quarterly plan before Friday.', { exact: true })).toBeVisible();
      } else {
        await expect(page).toHaveURL(/#logs\/run-verify$/);
        await expect(page.locator('[data-recued-logs-detail="run-verify"]')).toContainText('Schedule customer review');
      }

      await page.goBack();
      await expect(page).toHaveURL(/#data\/mail_fact\/facts\/review$/);
      await expect(link).toBeFocused();
      await expect(raw.locator('..')).toHaveAttribute('open', '');
      await expect.poll(scroll).toBe(readerTop);
      if (destination === 'email') await reader.getByRole('button', { name: 'Back to facts', exact: true }).tap();
      else await page.goBack();
      await expect(page).toHaveURL(/#data\/mail_fact\/facts$/);
      await expect(rows).toHaveCount(34);
      await expect(selected).toBeFocused();
      await expect(selected).toBeInViewport({ ratio: 1 });
      await expect.poll(scroll).toBe(listTop);
      await expect(type).toHaveValue('shipment');
      await expect(state).toHaveValue('in_transit');
      await expect(scope).toContainText('Pairing: Paired');
      expect(await page.evaluate(() => window.__app.rpcCallCount('mail_fact.facts.list'))).toBe(reads);
      if (destination === 'email') {
        await host.getByRole('button', { name: 'Clear filters', exact: true }).tap();
        await expect(type).toHaveValue('');
        await expect(state).toHaveValue('');
        await expect(type).toBeFocused();
        await expect(scope).toHaveCount(0);
        await expect(rows).toHaveCount(20);
      }
    });
  }
});

declare global { interface Window {
  __mailTemplateEditor: {
    previews: MailTemplatePreviewRequest[];
    updates: MailTemplateUpdateRequest[];
  };
} }

test('Data Mail facts template edits invalidate the visible preview without interrupting typing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const sender = 'dispatch@example.test';
  const tracking = '1Z999AA10123456784';
  const replacement = '1Z999AA10123456785';
  await page.addInitScript(({ sender }) => {
    const at = Date.UTC(2026, 11, 7);
    let template: MailTemplate = {
      template_id: 'mtpl_warehouse', name: 'Warehouse dispatch', type: 'shipment',
      entrance: { conditions: [{ field: 'from', op: 'is', value: sender }], variables: [] },
      rules: [{ target: { variable: 'carrier' }, source: 'body', find: { kind: 'constant', value: 'ups' } }],
      html: false, ai: { enabled: false }, origin: { kind: 'owner' }, active: true, revision: 1,
      health: { matched: 0, entered: 0, not_entered: 0 }, created_at: at, updated_at: at,
    };
    const calls: Window['__mailTemplateEditor'] = { previews: [], updates: [] };
    window.__mailTemplateEditor = calls;
    Object.assign(window, { __connectionsFixture: (method: string, args: unknown) => {
      if (method === 'mail_fact.facts.list') return { result: { rows: [] } };
      if (method === 'mail_fact.backfill.get') return { result: { job: null, max_days: 1, oldest_at: at } };
      if (method === 'mail_fact.standards.get') return { result: { standards: [] } };
      if (method === 'mail_fact.type.list') return { result: { types: [] } };
      if (method === 'mail_fact.template.list') return { result: { templates: [template] } };
      if (method === 'mail_fact.template.get') return { result: { template } };
      if (method === 'mail_fact.template.update') {
        const request = args as MailTemplateUpdateRequest;
        calls.updates.push(request);
        template = { ...template, ...request.definition, revision: template.revision + 1 };
        return { result: { template } };
      }
      if (method !== 'mail_fact.template.preview') return undefined;
      const request = args as MailTemplatePreviewRequest;
      calls.previews.push(request);
      const sample = request.source && 'sample' in request.source ? request.source.sample : undefined;
      const value = sample?.body.match(/Tracking Number: (\w+)/)?.[1];
      const matches = sample !== undefined && request.definition.entrance.conditions[0]?.value === sample.from;
      const result: MailTemplatePreviewResult = {
        source: matches && value !== undefined
          ? { read: 'sample', outcome: 'entered', facts: [{
            position: 0, variables: { tracking_number: value }, passes: { tracking_number: 'rule' },
            data: {}, missing: [], refused: [], complete: true,
          }] }
          : { read: 'sample', outcome: 'no_match', facts: [] },
        recent: [], scanned: 0,
      };
      return { result };
    } });
  }, { sender });
  await page.goto(`${HARNESS_URL}?mail_facts_paging=1#data/mail_fact/facts`);
  await page.getByRole('group', { name: 'Mail facts views' }).getByRole('button', { name: 'Templates', exact: true }).click();
  await page.getByRole('region', { name: 'Your templates' }).getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.getByRole('region', { name: 'Edit “Warehouse dispatch”' });
  const email = editor.getByRole('region', { name: 'The email', exact: true });
  const reference = editor.getByRole('group', { name: 'Template reference' });
  const previewView = reference.getByRole('button', { name: 'Preview', exact: true });
  const emailView = reference.getByRole('button', { name: 'Email', exact: true });
  const run = editor.getByRole('button', { name: 'Run preview' });
  const save = editor.getByRole('button', { name: 'Save template' });
  const preview = editor.getByRole('region', { name: 'Preview', exact: true });
  const stale = preview.getByRole('status').filter({ hasText: 'The template changed since this preview.' });
  const condition = editor.getByRole('textbox', { name: 'Condition 1: value', exact: true });

  await email.getByRole('textbox', { name: 'From', exact: true }).fill(sender);
  await email.getByRole('textbox', { name: 'Subject', exact: true }).fill('Parcel dispatch');
  await email.getByRole('textbox', { name: 'Text', exact: true }).fill(`Tracking Number: ${tracking}`);
  await email.getByRole('button', { name: 'Use this email' }).click();
  await email.getByRole('button', { name: tracking, exact: true }).click();
  const pick = editor.getByRole('group', { name: 'What this value is' });
  await pick.getByRole('combobox', { name: 'the', exact: true }).selectOption('tracking_number');
  await pick.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(editor.getByRole('heading', { name: 'What it reads' })).toBeFocused();
  await condition.scrollIntoViewIfNeeded();
  await expect(run).toBeInViewport();
  await expect(save).toBeInViewport();
  await run.click();
  await expect(previewView).toHaveAttribute('aria-pressed', 'true');
  await expect(preview.getByText(tracking, { exact: false })).toBeVisible();

  await emailView.click();
  await email.getByText('Edit pasted email', { exact: true }).click();
  await email.getByRole('textbox', { name: 'Text', exact: true }).fill(`Tracking Number: ${replacement}`);
  await previewView.click();
  await expect(preview.getByText(tracking, { exact: false })).toBeVisible();
  await emailView.click();
  await email.getByRole('button', { name: 'Use it again' }).click();
  await previewView.click();
  await expect(stale).toBeVisible();
  await expect(preview.getByText(tracking, { exact: false })).toHaveCount(0);
  await run.click();
  await expect(preview.getByText(replacement, { exact: false })).toBeVisible();

  await condition.focus();
  await condition.evaluate((input: HTMLInputElement) => input.setSelectionRange(0, 0));
  await condition.pressSequentially('review-');
  const updatedSender = `review-${sender}`;
  await expect(condition).toHaveValue(updatedSender);
  await expect(condition).toBeFocused();
  await expect(stale).toBeVisible();
  await expect(preview.getByText(replacement, { exact: false })).toHaveCount(0);
  expect(await condition.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe('review-'.length);

  await page.setViewportSize({ width: 390, height: 740 });
  await expect(reference).toHaveCount(0);
  await expect(email.getByRole('textbox', { name: 'Text', exact: true })).toHaveValue(`Tracking Number: ${replacement}`);
  await expect(condition).toBeFocused();
  expect(await condition.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe('review-'.length);
  await expect(stale).toBeVisible();
  await preview.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(preview.getByText('Not this kind of email', { exact: true })).toBeVisible();
  const calls = await page.evaluate(() => window.__mailTemplateEditor);
  expect(calls.updates).toHaveLength(0);
  expect(calls.previews).toHaveLength(3);
  expect(calls.previews[2]).toMatchObject({
    source: { sample: { body: `Tracking Number: ${replacement}` } },
    definition: { entrance: { conditions: [{ field: 'from', op: 'is', value: updatedSender }] },
      rules: expect.arrayContaining([{ target: { variable: 'tracking_number' }, source: 'body', find: { kind: 'after_label', label: 'Tracking Number:' } }]) },
  });
  await save.click();
  await expect(page.getByRole('region', { name: 'Your templates' }).getByText('Warehouse dispatch', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__mailTemplateEditor.updates)).toEqual([{
    template_id: 'mtpl_warehouse', definition: calls.previews[2]!.definition,
  }]);
});

for (const width of [390, 1280]) {
  for (const failure of ['first-append', 'third-page'] as const) {
    for (const moveAway of [false, true]) {
      test(`Data Mail facts retries ${failure} with ${moveAway ? 'moved' : 'owned'} focus at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await openMailFactsPagingFixture(page, failure);
        const host = page.locator('[data-recued-mail-facts]');
        const rows = host.locator('[data-recued-mail-fact-row]');
        const count = failure === 'third-page' ? 2 : 1;
        const failedQuery = await page.evaluate(() => window.__mailFactsPaging.queries.at(-1));
        const rawData = host.locator('[data-recued-mail-facts-focus="data:a"]');
        if (width === 1280) {
          await host.getByRole('button', { name: /Parcel a/ }).click();
          await rawData.click();
        }
        await retryMailFactsPage(page);
        await expect(rows).toHaveCount(count);
        await page.evaluate(() => window.__mailFactsPaging.release('error'));
        const retry = host.locator('[data-recued-mail-facts-focus="retry"]');
        await expect(retry).toHaveText('Try again');
        await expect(retry).toBeFocused();
        await expect(retry).not.toHaveAttribute('aria-busy');
        await expect(retry).not.toHaveAttribute('aria-disabled');
        await retryMailFactsPage(page);
        const outside = page.locator('[data-recued-account-menu-trigger]');
        if (moveAway) await outside.focus();
        await page.evaluate(() => window.__mailFactsPaging.release('page'));
        await expect(rows).toHaveCount(3);
        expect(await rows.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-recued-mail-fact-row')))).toEqual(['a', 'b', 'c']);
        await expect(host.getByRole('alert')).toHaveCount(0);
        if (width === 1280) await expect(rawData.locator('..')).toHaveAttribute('open', '');
        await expect(host.locator('[data-recued-mail-facts-focus="list-count"]')).toHaveText('3 facts shown');
        if (moveAway) await expect(outside).toBeFocused();
        else await expect(host.locator(`[data-recued-mail-facts-focus="row:${failure === 'third-page' ? 'c' : 'b'}"]`)).toBeFocused();
        const queries = await page.evaluate(() => window.__mailFactsPaging.queries);
        expect(queries.slice(-3)).toEqual([failedQuery, failedQuery, failedQuery]);
        expect(queries).toHaveLength(failure === 'third-page' ? 5 : 4);
      });
    }
  }

  for (const reply of ['page', 'empty'] as const) {
    test(`Data Mail facts retries an initial failure to ${reply} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openMailFactsPagingFixture(page, 'initial');
      await retryMailFactsPage(page);
      await page.evaluate(reply => window.__mailFactsPaging.release(reply), reply);
      const host = page.locator('[data-recued-mail-facts]');
      await expect(host.getByRole('alert')).toHaveCount(0);
      await expect(host.locator('[data-recued-mail-fact-row]')).toHaveCount(reply === 'page' ? 1 : 0);
      await expect(host.locator(`[data-recued-mail-facts-focus="${reply === 'page' ? 'row:a' : 'view:facts'}"]`)).toBeFocused();
      if (reply === 'empty') await expect(host).toContainText('No facts yet.');
      expect(await page.evaluate(() => window.__mailFactsPaging.queries)).toEqual([{ limit: 50 }, { limit: 50 }]);
    });
  }
}

for (const reply of ['page', 'error'] as const) {
  test(`Data Mail facts retires a page retry before its stale ${reply} reply`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openMailFactsPagingFixture(page);
    await retryMailFactsPage(page);
    const type = page.locator('[data-recued-mail-facts-filter="type"]');
    await type.selectOption('bill');
    const host = page.locator('[data-recued-mail-facts]');
    await expect(host.locator('[data-recued-mail-fact-row]')).toHaveAttribute('data-recued-mail-fact-row', 'filtered');
    await type.focus();
    await page.evaluate(reply => window.__mailFactsPaging.release(reply), reply);
    // Let the released transport reply and its route callback finish painting.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(host.getByRole('alert')).toHaveCount(0);
    await expect(host.locator('[data-recued-mail-fact-row]')).toHaveAttribute('data-recued-mail-fact-row', 'filtered');
    await expect(type).toBeFocused();
    await expect(type).toHaveValue('bill');
    expect(await page.evaluate(() => window.__mailFactsPaging.queries.at(-1))).toEqual({ limit: 50, type: 'bill' });
  });
}

for (const reply of ['empty', 'missing-email', 'duplicates'] as const) {
  for (const moveAway of [false, true]) {
    test(`Data Mail facts ends a ${reply} page retry with ${moveAway ? 'moved' : 'owned'} focus`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openMailFactsPagingFixture(page);
      await retryMailFactsPage(page);
      const outside = page.locator('[data-recued-account-menu-trigger]');
      if (moveAway) await outside.focus();
      await page.evaluate(reply => window.__mailFactsPaging.release(reply), reply);
      const host = page.locator('[data-recued-mail-facts]');
      await expect(host.getByRole('alert')).toHaveCount(0);
      const count = host.locator('[data-recued-mail-facts-focus="list-count"]');
      await expect(count).toHaveText(`${reply === 'missing-email' ? 3 : 2} facts shown`);
      await expect(host.getByRole('button', { name: 'Load more', exact: true })).toHaveCount(0);
      if (moveAway) await expect(outside).toBeFocused();
      else if (reply === 'missing-email') await expect(host.locator('[data-recued-mail-facts-focus="row:c"]')).toBeFocused();
      else await expect(count).toBeFocused();
    });
  }
}

for (const width of [390, 1280]) {
  for (const reply of ['populated', 'empty', 'dismissed'] as const) {
    for (const moveAway of [false, true]) {
      test(`Data Mail senders recovers to ${reply} with ${moveAway ? 'moved' : 'owned'} focus at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await openMailSendersRecoveryFixture(page);
        await retryMailSendersRead(page);
        const outside = page.locator('[data-recued-account-menu-trigger]');
        if (moveAway) await outside.focus();
        await page.evaluate(reply => window.__mailSendersRecovery.release(reply), reply);
        const host = page.locator('[data-recued-mail-facts="senders"]');
        await expect(host.getByRole('alert')).toHaveCount(0);
        await expect(host.locator('[data-recued-mail-fact-sender]')).toHaveCount(reply === 'populated' ? 1 : 0);
        if (reply === 'empty') await expect(host).toContainText('No sender without a template');
        if (reply === 'dismissed') await expect(host.locator('[data-recued-mail-facts-focus="snd:dismissed"]')).toHaveText('Dismissed (1)');
        if (moveAway) await expect(outside).toBeFocused();
        else {
          const key = reply === 'populated' ? 'snd:make:news@club.example.test' : reply === 'dismissed' ? 'snd:dismissed' : 'view:senders';
          await expect(host.locator(`[data-recued-mail-facts-focus="${key}"]`)).toBeFocused();
        }
        await expect(page).toHaveURL(/#data\/mail_fact\/senders$/);
        expect(await page.evaluate(() => window.__mailSendersRecovery.reads)).toBe(2);
        expect(await page.evaluate(() => window.__app.rpcCallCount('mail_fact.senders.dismiss'))).toBe(0);
      });
    }
  }

  test(`Data Mail senders keeps repeated read failures retryable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openMailSendersRecoveryFixture(page);
    await retryMailSendersRead(page);
    await page.evaluate(() => window.__mailSendersRecovery.release('error'));
    const host = page.locator('[data-recued-mail-facts="senders"]');
    const retry = host.locator('[data-recued-mail-facts-focus="snd:retry"]');
    await expect(retry).toHaveText('Try again');
    await expect(retry).not.toHaveAttribute('aria-busy');
    await expect(retry).not.toHaveAttribute('aria-disabled');
    await expect(retry).toBeFocused();
    await expect(host.getByText('Loading…', { exact: true })).toHaveCount(0);
    await retryMailSendersRead(page);
    await page.evaluate(() => window.__mailSendersRecovery.release('populated'));
    await expect(host.getByRole('alert')).toHaveCount(0);
    await expect(host.locator('[data-recued-mail-facts-focus="snd:make:news@club.example.test"]')).toBeFocused();
    expect(await page.evaluate(() => window.__mailSendersRecovery.reads)).toBe(3);
    expect(await page.evaluate(() => window.__mailSendersRecovery.writes)).toEqual([]);
  });
}

for (const reply of ['populated', 'error'] as const) {
  test(`Data Mail senders respects a view change before a late ${reply} reply`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openMailSendersRecoveryFixture(page);
    await retryMailSendersRead(page);
    const facts = page.locator('[data-recued-mail-facts-focus="view:facts"]');
    await facts.focus(); await page.keyboard.press('Enter');
    await expect(page.locator('[data-recued-mail-facts="facts"]')).toBeVisible();
    await page.evaluate(reply => window.__mailSendersRecovery.release(reply), reply);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(facts).toBeFocused();
    const senders = page.locator('[data-recued-mail-facts-focus="view:senders"]');
    await senders.focus(); await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__mailSendersRecovery.pending)).toBe(1);
    await page.evaluate(() => window.__mailSendersRecovery.release('populated'));
    const host = page.locator('[data-recued-mail-facts="senders"]');
    await expect(host.locator('[data-recued-mail-fact-sender]')).toHaveCount(1);
    await expect(host.getByRole('alert')).toHaveCount(0);
    await expect(senders).toBeFocused();
    expect(await page.evaluate(() => window.__mailSendersRecovery.reads)).toBe(3);
    expect(await page.evaluate(() => window.__mailSendersRecovery.writes)).toEqual([]);
  });
}

test('Data Mail senders retries the read after dismissal without repeating the write', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMailSendersRecoveryFixture(page, true);
  const host = page.locator('[data-recued-mail-facts="senders"]');
  await host.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(host.getByRole('alert')).toContainText('Fixture sender count interrupted.');
  await retryMailSendersRead(page);
  await page.evaluate(() => window.__mailSendersRecovery.release('populated'));
  await expect(host.locator('[data-recued-mail-fact-sender]')).toHaveCount(0);
  await expect(host.getByRole('alert')).toHaveCount(0);
  await expect(host.locator('[data-recued-mail-facts-focus="snd:dismissed"]')).toBeFocused();
  expect(await page.evaluate(() => window.__mailSendersRecovery.reads)).toBe(3);
  expect(await page.evaluate(() => window.__mailSendersRecovery.writes)).toEqual([{ address: 'news@club.example.test', dismissed: true }]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('mail_fact.senders.dismiss'))).toBe(1);
});


test.describe('Records CSV import', () => {
  const rows = recordsResultRows;
  const ready = async (page: Page) => {
    await page.waitForFunction(() => window.__app?.ready === true);
    await expect(page.locator('[data-recued-data-route]')).toBeVisible();
  };
  const openCsvMapping = async (page: Page) => {
    await page.getByRole('region', { name: 'Import records', exact: true }).getByRole('button', { name: 'Import CSV', exact: true }).click();
    const dialog = page.locator('[data-recued-sheet-import]');
    await dialog.getByRole('combobox').fill('Statement');
    await page.getByRole('option', { name: /Statement.csv/ }).click();
    await dialog.getByRole('button', { name: 'Next: match the columns', exact: true }).click();
    return dialog;
  };
  const checkCsvImport = async (page: Page) => {
    const dialog = await openCsvMapping(page);
    await dialog.locator('[data-var-key="account_label"]').fill('current-account');
    await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Check the file', exact: true }).press('Enter');
    await expect(dialog).toContainText('Check only — nothing recorded');
    return dialog;
  };

  test('Records CSV mapping keeps the edited field and file options in reach before checking', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    await page.addInitScript(() => {
      const csv = 'Date,Description,Amount,Running Balance,Available Balance\n2026-10-01,Coffee,-3.50,148.50,146.75\n';
      Object.assign(window, { __connectionsFixture: (method: string, args: { record_id?: string }) => {
        if (method !== 'data.file.read' || args.record_id !== 'file:statement') return undefined;
        return { result: { bytes_b64: btoa(csv), filename: 'Statement.csv', size_bytes: csv.length } };
      } });
    });
    await page.goto('/full-app-harness.html?data=records-navigation&records_import=1#data/records');
    await ready(page);
    await openRecordsManagement(page);
    const dialog = await openCsvMapping(page);
    const check = dialog.getByRole('button', { name: 'Check the file', exact: true });
    const back = dialog.getByRole('button', { name: 'Back', exact: true });
    const balance = dialog.getByRole('combobox', { name: /column holding the running balance/i });
    const balanceRow = dialog.locator('[data-recued-sheet-import-row="column_balance"]');
    const more = dialog.getByRole('button', { name: /More options/ });
    const decimal = dialog.getByRole('combobox', { name: 'Decimal mark used in the amounts', exact: true });
    await expect(check).toBeInViewport({ ratio: 1 });
    await expect(back).toBeInViewport({ ratio: 1 });
    await dialog.getByRole('textbox', { name: /which account is this/i }).fill('current-account');
    await balance.scrollIntoViewIfNeeded();
    await balance.focus();
    await balance.selectOption('Running Balance');
    await expect(balance).toBeFocused();
    await expect(balanceRow.getByText('148.50', { exact: true })).toBeInViewport();
    await expect(check).toBeInViewport({ ratio: 1 });

    await page.setViewportSize({ width: 390, height: 740 });
    await balance.scrollIntoViewIfNeeded();
    await balance.focus();
    await balance.selectOption('Available Balance');
    await expect(balance).toBeFocused();
    await expect(balance).toBeInViewport({ ratio: 1 });
    await expect(balanceRow.getByText('146.75', { exact: true })).toBeVisible();
    await more.scrollIntoViewIfNeeded();
    await more.press('Enter');
    await expect(more).toBeFocused();
    await expect(more).toBeInViewport({ ratio: 1 });
    await expect(decimal).toBeInViewport({ ratio: 1 });

    await page.setViewportSize({ width: 1280, height: 620 });
    await expect(decimal).toBeVisible();
    await expect(check).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('recued-test-records-import-runs'))).toBeNull();
    await check.click();
    await expect(dialog.getByRole('region', { name: 'Import preview' })).toContainText('Check only — nothing recorded');
    const runs = await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-records-import-runs') ?? '[]'));
    expect(runs).toHaveLength(1);
    expect(runs[0].config).toMatchObject({ account_label: 'current-account', column_balance: 'Available Balance', check_first: true });
  });

  test('Records imports through its pack recipe only after a check, then shows the receipt and new rows', async ({ page }) => {
    await page.goto('/full-app-harness.html?data=records-navigation&records_import=1#data/records');
    await ready(page);
    await openRecordsManagement(page);
    const imports = page.getByRole('region', { name: 'Import records', exact: true });
    const pack = page.getByRole('combobox', { name: 'Pack', exact: true });
    await expect(imports.getByRole('button', { name: 'Import CSV', exact: true })).toBeVisible();
    await pack.selectOption('other-publisher/statement-import');
    await expect(imports).toHaveCount(0);
    await expect(pack).not.toHaveAttribute('aria-disabled', 'true');
    await pack.selectOption('recued-core/statement-import');
    const dialog = await checkCsvImport(page);
    expect(await page.evaluate(() => sessionStorage.getItem('recued-test-records-imported'))).toBeNull();
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Last import result' })).toContainText('Import finished');
    await expect(rows(page)).toContainText('Coffee');
    const runs = await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-records-import-runs') ?? '[]'));
    expect(runs.map((run: { config: { check_first: boolean } }) => run.config.check_first)).toEqual([true, false]);
    expect(runs[1].config).toMatchObject({ file: 'file:statement', account_label: 'current-account',
      column_date: 'Date', column_description: 'Description', column_amount: 'Amount' });
    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-records-import-dishes') ?? '[]'));
    expect(saved[0]).toMatchObject({ recipe_id: 'import-bank-statement', enabled: false });
    expect(saved[0].config_overlay).not.toHaveProperty('file');
    expect(saved[0].config_overlay).not.toHaveProperty('account_label');
  });

  test('Records import undo reviews the exact receipt again when a new reference blocks a row', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/full-app-harness.html?data=records-navigation&records_import=1&records_import_undo=1#data/records');
    await ready(page);
    await openRecordsManagement(page);
    const importer = await checkCsvImport(page);
    await importer.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(importer).toHaveCount(0);
    const receipt = page.getByRole('region', { name: 'Last import result' });
    await receipt.getByRole('button', { name: 'Review undo' }).click();
    const review = page.getByRole('dialog', { name: 'Review import undo' });
    await expect(review).toContainText('1 to restore · 1 to remove · 0 to keep');
    await expect(review.getByRole('listitem').filter({ hasText: 'Tea' })).toContainText('After undo 12');
    await page.setViewportSize({ width: 390, height: 420 });
    const apply = review.getByRole('button', { name: 'Apply undo' });
    await expect(apply).toBeInViewport();
    await expect(review.getByRole('button', { name: 'Cancel' })).toBeInViewport();
    await expect(review.getByRole('status')).toBeInViewport();
    await apply.click();
    await expect(review.getByRole('alert')).toBeVisible();
    await expect(apply).toBeDisabled();
    await review.getByRole('button', { name: 'Reload review' }).click();
    await expect(review).toContainText('1 to restore · 0 to remove · 1 to keep');
    await expect(review).toContainText('Another record uses it');
    await apply.click();
    await expect(review).toHaveCount(0);
    await expect(receipt).toContainText('Undo applied. 1 restored · 0 removed · 1 kept.');
    await expect(rows(page).filter({ hasText: 'Coffee' })).toHaveCount(1);
    await expect(rows(page).filter({ hasText: 'Tea' })).toContainText('12');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await ready(page);
    await openRecordsManagement(page);
    await expect(page.getByRole('region', { name: 'Saved import receipt' })).toContainText('Undo applied.');
  });

  test('Records keeps the full undo scope in reach while paging through a saved import', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    await page.addInitScript(() => {
      sessionStorage.setItem('recued-test-records-imported', '1');
      const summary: RecordsImportUndoSummary = {
        receipt_id: '8cf3c8f0-5a9b-46b0-bb73-647997a2d12c', entity: 'line', started_at: Date.UTC(2026, 11, 2),
        retained_until: Date.UTC(2027, 0, 1), changed_rows: 11, status: 'ready',
      };
      const rows: RecordsImportUndoRow[] = [
        { id: 'existing-line', label: 'Tea', action: 'restore', fields: [
          { field: 'amount', previous: { text: '12' }, current: { text: '13' } },
        ] },
        ...Array.from({ length: 9 }, (_, index): RecordsImportUndoRow => ({
          id: 'imported-' + index, label: 'Statement entry ' + (index + 1), action: 'remove',
        })),
        { id: 'referenced-line', label: 'Linked entry', action: 'keep', reason: 'referenced' },
      ];
      const nextPage = new Promise<void>(resolve => {
        window.addEventListener('release-import-undo-page', () => resolve(), { once: true });
      });
      Object.assign(window, { __connectionsFixture: async (method: string, raw: unknown) => {
        const args = raw as (RecordsImportUndoTarget & { offset?: number }) | undefined;
        if (method === 'records.import_undo.latest' && args?.owner.publisher === 'recued-core') {
          return { result: summary };
        }
        if (method !== 'records.import_undo.review' || args?.receipt_id !== summary.receipt_id) return undefined;
        const offset = args.offset ?? 0;
        if (offset) await nextPage;
        return { result: {
          summary, revision: 'a'.repeat(64), counts: { restored: 1, removed: 9, kept: 1 },
          rows: rows.slice(offset, offset + 10), next_offset: offset ? null : 10,
        } };
      } });
    });
    await page.goto('/full-app-harness.html?data=records-navigation&records_import=1&records_import_undo=1#data/records');
    await ready(page);
    await openRecordsManagement(page);
    const opener = page.getByRole('region', { name: 'Saved import receipt' }).getByRole('button', { name: 'Review undo' });
    await opener.click();
    const review = page.getByRole('dialog', { name: 'Review import undo' });
    const scope = review.getByRole('status');
    const apply = review.getByRole('button', { name: 'Apply undo' });
    const more = review.getByRole('button', { name: 'Show more rows' });
    const totals = '1 to restore · 9 to remove · 1 to keep.';
    await expect(scope).toHaveText(totals + ' 10 of 11 rows shown.');
    await more.scrollIntoViewIfNeeded();
    await expect(scope).toBeInViewport();
    await expect(apply).toBeInViewport();

    await more.click();
    await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('records.import_undo.review'))).toBe(2);
    await expect(scope).toHaveText(totals + ' 10 of 11 rows shown.');
    await expect(scope).toBeInViewport();
    await expect(apply).toBeDisabled();
    await page.evaluate(() => window.dispatchEvent(new Event('release-import-undo-page')));
    await expect(scope).toHaveText(totals + ' 11 of 11 rows shown.');
    await expect(review.getByRole('listitem').filter({ hasText: 'Linked entry' })).toContainText('Another record uses it');
    await expect(scope).toBeInViewport();
    await expect(apply).toBeEnabled();
    await review.getByRole('button', { name: 'Cancel' }).press('Escape');
    await expect(review).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(await page.evaluate(() => window.__app.rpcCallCount('records.import_undo.apply'))).toBe(0);
  });

  test('Records keeps the confirmed import receipt when its refresh fails and recovers without importing again', async ({ page }) => {
    await page.goto('/full-app-harness.html?data=records-navigation&records_import=1#data/records');
    await ready(page);
    await openRecordsManagement(page);
    const dialog = await checkCsvImport(page);
    await page.evaluate(() => sessionStorage.setItem('recued-test-records-import-refresh-failure', '1'));
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const receipt = page.getByRole('region', { name: 'Last import result' });
    await expect(receipt).toContainText('Import finished');
    await expect(page.locator('[role="alert"]').first()).toContainText('Records refresh is temporarily unavailable');
    await page.evaluate(() => sessionStorage.removeItem('recued-test-records-import-refresh-failure'));
    await page.getByRole('button', { name: 'Reload pack', exact: true }).click();
    await expect(rows(page)).toContainText('Coffee');
    await expect(receipt).toContainText('Import finished');
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-records-import-runs') ?? '[]').length)).toBe(2);
  });

  test('Records keeps the CSV review actions in reach and imports the rechecked conflict choice once', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    await page.addInitScript(() => {
      const rows = Array.from({ length: 10 }, (_, index) => ({
        date: `2026-10-${String(index + 1).padStart(2, '0')}`,
        description: `Statement line ${index + 1}`,
        amount: `-${index + 1}.50`,
      }));
      const csv = ['Date,Description,Amount', ...rows.map(row =>
        [row.date, row.description, row.amount].join(','))].join('\n');
      const settingsReleased = new Promise<void>(resolve => {
        window.addEventListener('csv-import-release-settings', () => resolve(), { once: true });
      });
      let firstSettingsRead = true;
      (window as Window & {
        __connectionsFixture?: (method: string, args: unknown) => Promise<unknown>;
      }).__connectionsFixture = async (method, args) => {
        if (method === 'dishes.list' && firstSettingsRead) {
          firstSettingsRead = false;
          await settingsReleased;
        }
        if (method === 'data.file.read' && (args as { record_id?: string }).record_id === 'file:statement') {
          return { result: { bytes_b64: btoa(csv), filename: 'Statement.csv', size_bytes: csv.length } };
        }
        if (method !== 'execute') return undefined;
        const { recipe_id, config } = args as { recipe_id?: string; config?: Record<string, unknown> };
        if (recipe_id !== 'import-bank-statement' || config?.check_first !== true) return undefined;
        return { result: {
          recipe_id, recipe_hash: 'bank-import-hash', success: true, steps: [], errors: [], duration_ms: 1,
          output: { sidebar: [], render: [{
            type: 'summary',
            data: { fields: [{ label: 'Outcome', value: 'Check only — nothing recorded' }] },
          }, {
            type: 'table', label: 'What would be recorded',
            data: {
              columns: [
                { field: 'date', label: 'Date' }, { field: 'description', label: 'Description' },
                { field: 'amount', label: 'Amount' },
              ],
              rows,
            },
          }] },
        }};
      };
    });
    await page.goto('/full-app-harness.html?data=records-navigation&records_import=1#data/records');
    await ready(page);
    await openRecordsManagement(page);
    const entry = page.getByRole('region', { name: 'Import records', exact: true })
      .getByRole('button', { name: 'Import CSV', exact: true });
    await expect(entry).toBeEnabled();
    const dialog = await checkCsvImport(page);
    const importButton = dialog.getByRole('button', { name: 'Import', exact: true });
    const keep = dialog.getByRole('checkbox', { name: /keep what I already have/ });
    await expect(importButton).toBeFocused();
    await expect(importButton).toBeInViewport({ ratio: 1 });
    await expect(keep).toBeChecked();
    await expect(keep).toBeInViewport({ ratio: 1 });

    const preview = dialog.getByRole('region', { name: 'Import preview' });
    const scrollArea = dialog.locator('.sheet-import-body');
    const readScroll = () => scrollArea.evaluate(body => body.scrollTop);
    const scrollEnd = await scrollArea.evaluate(body => body.scrollHeight - body.clientHeight);
    expect(scrollEnd).toBeGreaterThan(0);
    await preview.press('End');
    await expect.poll(readScroll).toBe(scrollEnd);
    await expect(importButton).toBeInViewport({ ratio: 1 });
    await expect(keep).toBeInViewport({ ratio: 1 });
    const scroll = await readScroll();
    const originalPreview = await preview.elementHandle();
    await page.evaluate(() => window.dispatchEvent(new Event('csv-import-release-settings')));
    await expect.poll(() => originalPreview?.evaluate(element => element.isConnected)).toBe(false);
    await expect(preview).toBeFocused();
    expect(await readScroll()).toBe(scroll);

    const runs = () => page.evaluate(() => {
      const requests = JSON.parse(sessionStorage.getItem('recued-test-records-import-runs') ?? '[]') as
        Array<{ config: { check_first: boolean; keep_mine: boolean } }>;
      return requests.map(({ config }) => [config.check_first, config.keep_mine]);
    });
    await page.evaluate(() => window.__app.holdRpcResponses?.('execute'));
    await keep.press('Space');
    await expect(importButton).toHaveCount(0);
    await expect(keep).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Check the file', exact: true })).toHaveAttribute('aria-busy', 'true');
    await expect.poll(runs).toEqual([[true, true], [true, false]]);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execute'))).toBe(1);
    await expect(keep).toBeFocused();
    await expect(keep).not.toBeChecked();
    await expect(importButton).toBeEnabled();

    await page.setViewportSize({ width: 1280, height: 620 });
    await expect(importButton).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.__app.holdRpcResponses?.('execute'));
    await importButton.press('Enter');
    const importing = dialog.getByRole('button', { name: 'Importing…', exact: true });
    await expect(importing).toBeFocused();
    await expect(importing).toHaveAttribute('aria-busy', 'true');
    await expect(importing).toBeInViewport({ ratio: 1 });
    await importing.press('Enter');
    await expect.poll(runs).toEqual([[true, true], [true, false], [false, false]]);
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execute'))).toBe(1);
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Last import result' })).toContainText('Import finished');
    await expect(entry).toBeFocused();
    expect(await runs()).toEqual([[true, true], [true, false], [false, false]]);
  });
});

test.describe('project task triage', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });
  const openProject = async (page: Page) => {
    await page.goto(`${HARNESS_URL}?data=today#data/project`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.locator('[data-entity-id="launch"]').click();
    await expect(page.locator('[data-project-section="task"] [data-project-item-id]')).toHaveCount(10);
  };
  const overview = (page: Page) => page.locator('[data-project-overview="launch"]');
  const tasks = (page: Page) => overview(page).locator('[data-project-section="task"]');
  const change = (page: Page, id: string) => tasks(page).locator(`[data-project-task-id="${id}"]`);
  const status = (page: Page) => tasks(page).locator('[data-project-focus="task-status"]');

  test('completes and reopens inline, filters the entire project and retains the filter through a task visit', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 }); await installProjectOverviewFixture(page); await openProject(page);
    await expect(overview(page)).toContainText('12 open · 2 completed tasks');
    await tasks(page).getByRole('button', { name: 'Open', exact: true }).click();
    await expect(tasks(page).locator('.project-work-count')).toHaveText('12');
    await change(page, 'task-00').click();
    await expect(status(page)).toContainText('Task completed.'); await expect(status(page)).toBeFocused();
    await expect(overview(page)).toContainText('11 open · 3 completed tasks');
    await expect(tasks(page).locator('[data-project-item-id="task-00"]')).toHaveCount(0);
    await tasks(page).getByRole('button', { name: 'Completed', exact: true }).click();
    await expect(tasks(page).locator('[data-project-item-id]')).toHaveCount(3);
    await expect(tasks(page).locator('.project-work-count')).toHaveText('3');
    await page.screenshot({ path: testInfo.outputPath('project-tasks-phone.png'), fullPage: true, animations: 'disabled' });
    await change(page, 'task-00').click();
    await expect(status(page)).toContainText('Task reopened.');
    await expect(overview(page)).toContainText('12 open · 2 completed tasks');
    await expect(tasks(page).locator('[data-project-item-id]')).toHaveCount(2);
    await tasks(page).locator('[data-project-item-id="task-12"]').click();
    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    await expect(tasks(page).getByRole('button', { name: 'Completed', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(tasks(page).locator('[data-project-item-id]')).toHaveCount(2);
    await tasks(page).getByRole('button', { name: 'All', exact: true }).click();
    await expect(tasks(page).locator('[data-project-item-id]')).toHaveCount(10);
    await tasks(page).getByRole('button', { name: 'More tasks', exact: true }).click();
    await expect(tasks(page).locator('[data-project-item-id]')).toHaveCount(14);
    expect(await page.evaluate(() => window.__projectOverview.writes.filter(write => write.method === 'work_entity.task.mark_done')))
      .toEqual([{ method: 'work_entity.task.mark_done', id: 'task-00', done: true }, { method: 'work_entity.task.mark_done', id: 'task-00', done: false }]);
  });

  test('shows overdue only for unfinished tasks whose timed or local-day deadline has passed', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date(1_700_000_000_000));
    await installProjectOverviewFixture(page);
    await page.goto(HARNESS_URL); await page.waitForFunction(() => window.__app?.ready === true);
    await page.evaluate(() => {
      window.__projectOverview.patchTask('task-00', { due_at: 1_700_000_000_000 - 3_600_000 });
      window.__projectOverview.patchTask('task-01', { due_at: Date.parse('2023-11-14T00:00:00Z') });
      window.__projectOverview.patchTask('task-02', { due_at: Date.parse('2023-11-13T00:00:00Z') });
      window.__projectOverview.patchTask('task-12', { due_at: Date.parse('2023-11-13T00:00:00Z') });
      window.__app.setHash('#data/project');
    });
    await page.locator('[data-entity-id="launch"]').click();
    await expect(tasks(page).locator('[data-project-item-id="task-00"]')).toContainText('Overdue');
    await expect(tasks(page).locator('[data-project-item-id="task-01"]')).not.toContainText('Overdue');
    await expect(tasks(page).locator('[data-project-item-id="task-02"]')).toContainText('Overdue');
    await tasks(page).getByRole('button', { name: 'Completed', exact: true }).click();
    await expect(tasks(page).locator('[data-project-item-id="task-12"]')).toContainText('Completed');
    await expect(tasks(page).locator('[data-project-item-id="task-12"]')).not.toContainText('Overdue');
    await page.screenshot({ path: testInfo.outputPath('project-tasks-desktop.png'), fullPage: true, animations: 'disabled' });
  });

  test('checks a lost completion response without sending another write', async ({ page }) => {
    await installProjectOverviewFixture(page); await openProject(page);
    await page.evaluate(() => window.__projectOverview.loseTaskReply());
    await change(page, 'task-00').click();
    await expect(tasks(page).getByRole('button', { name: 'Check task status', exact: true })).toBeVisible();
    await expect(change(page, 'task-01')).toBeDisabled();
    await tasks(page).getByRole('button', { name: 'Check task status', exact: true }).click();
    await expect(status(page)).toContainText('Task is completed.');
    await expect(overview(page)).toContainText('11 open · 3 completed tasks');
    await tasks(page).getByRole('button', { name: 'Completed', exact: true }).click();
    await expect(change(page, 'task-00')).toHaveText('Reopen');
    expect(await page.evaluate(() => window.__projectOverview.writes.length)).toBe(1);
  });

  test('holds browsing and duplicate actions until a completion is confirmed', async ({ page }) => {
    await installProjectOverviewFixture(page); await openProject(page);
    await page.evaluate(() => window.__projectOverview.holdTaskWrite()); await change(page, 'task-00').click();
    await expect.poll(() => page.evaluate(() => window.__projectOverview.writes.length)).toBe(1);
    await expect(change(page, 'task-01')).toBeDisabled();
    await expect(tasks(page).getByRole('button', { name: 'Completed', exact: true })).toBeDisabled();
    await expect(tasks(page).locator('[data-project-item-id="task-01"]')).toBeDisabled();
    await overview(page).getByRole('button', { name: 'Back to projects', exact: true }).click();
    await expect(overview(page)).toBeVisible();
    await page.evaluate(() => window.__projectOverview.releaseTaskWrite());
    await expect(status(page)).toContainText('Task completed.');
    await expect(overview(page)).toContainText('11 open · 3 completed tasks');
    expect(await page.evaluate(() => window.__projectOverview.writes.length)).toBe(1);
  });

  test('refuses a moved task and newly revoked source permission before writing', async ({ page }) => {
    await installProjectOverviewFixture(page); await openProject(page);
    await page.evaluate(() => window.__projectOverview.changeLinks('task', 'task-00', ['other']));
    await change(page, 'task-00').click(); await expect(status(page)).toContainText('project link changed');
    expect(await page.evaluate(() => window.__projectOverview.writes.length)).toBe(0);
    await page.evaluate(() => window.__projectOverview.setSourceWritable('task', false));
    await change(page, 'task-01').click(); await expect(status(page)).toContainText('read-only');
    expect(await page.evaluate(() => window.__projectOverview.writes.length)).toBe(0);
  });

  test('ignores an older unfiltered page after switching to Completed', async ({ page }) => {
    await installProjectOverviewFixture(page); await openProject(page);
    await page.evaluate(() => window.__projectOverview.holdTaskPage());
    await tasks(page).getByRole('button', { name: 'More tasks', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__projectOverview.reads.some(read => read.kind === 'task' && read.offset === 10))).toBe(true);
    await tasks(page).getByRole('button', { name: 'Completed', exact: true }).click();
    await expect(tasks(page).locator('[data-project-item-id]')).toHaveCount(2);
    await page.evaluate(() => window.__projectOverview.releaseTaskPage());
    await expect(tasks(page).locator('[data-project-item-id]')).toHaveCount(2);
    await expect(tasks(page)).not.toContainText('Launch task 0');
    await expect(overview(page)).toContainText('12 open · 2 completed tasks');
  });

  test('keeps an older server readable while explaining unavailable filters and inline changes', async ({ page }) => {
    await installProjectOverviewFixture(page); await page.goto(HARNESS_URL); await page.waitForFunction(() => window.__app?.ready === true);
    await page.evaluate(() => { window.__projectOverview.legacyTaskPages(true); window.__app.setHash('#data/project'); });
    await page.locator('[data-entity-id="launch"]').click();
    await expect(tasks(page).locator('[data-project-item-id]')).toHaveCount(10);
    await expect(tasks(page)).toContainText('Update your Recued server to filter project tasks.');
    await expect(tasks(page).getByRole('button', { name: 'Open', exact: true })).toBeDisabled();
    await expect(change(page, 'task-00')).toBeDisabled();
    expect(await page.evaluate(() => window.__projectOverview.writes.length)).toBe(0);
  });
});

// Projects assemble only explicit links; the existing editors retain their
// mutation and draft guards while the overview owns the return navigation.
test('project commitments expose blockers, preserve closed history, and review new and existing links', async ({ page }, testInfo) => {
  await installProjectOverviewFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=today#data/project`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-entity-id="launch"]').click();
  const overview = page.locator('[data-project-overview="launch"]');
  const blockers = overview.locator('[data-project-section="commitment"]');
  await expect(blockers.locator('[data-project-item-id]')).toHaveCount(3);
  await expect(blockers).toContainText('Acme legal');
  await expect(blockers.locator('[data-project-item-id="approval"]')).toContainText('Overdue');
  await expect(blockers.getByText('Arrange customer training', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('project-blockers-phone.png'), fullPage: true });
  await blockers.locator('[data-project-item-id="approval"]').click();
  const reader = page.locator('.work-entity-commitment-reader');
  await reader.getByRole('button', { name: 'Mark fulfilled', exact: true }).click();
  await expect(reader.locator('[data-commitment-status]')).toHaveText('Fulfilled');
  await reader.getByRole('button', { name: 'Back to project', exact: true }).click();
  await expect(blockers.locator('[data-project-item-id]')).toHaveCount(2);
  await blockers.getByRole('button', { name: 'All', exact: true }).click();
  await expect(blockers.locator('[data-project-item-id]')).toHaveCount(4);
  await expect(blockers.locator('[data-project-item-id="approval"]')).toContainText('Fulfilled');
  await page.setViewportSize({ width: 1280, height: 620 });
  await blockers.getByRole('button', { name: 'New commitment', exact: true }).click();
  const newCommitment = page.getByRole('dialog', { name: 'New Commitment', exact: true });
  await newCommitment.locator('[data-form-field="statement"]').fill('Send the security review');
  await newCommitment.locator('[data-form-field="direction"]').selectOption('outbound');
  await newCommitment.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(blockers).toContainText('Send the security review');
  expect(await page.evaluate(() => window.__projectOverview.writes.find(write => write.statement === 'Send the security review')))
    .toMatchObject({ kind: 'commitment', blocks_project_ids: ['launch'] });
  await page.setViewportSize({ width: 390, height: 844 });

  await blockers.getByRole('button', { name: 'Link existing', exact: true }).click();
  await expect(page.locator('.project-link-context')).toContainText('Kestrel launch');
  const search = page.getByRole('searchbox', { name: 'Search commitments', exact: true });
  await expect(search).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('project-link-chooser-phone.png'), fullPage: true });
  await search.fill('Vendor controls');
  await page.locator('[data-entity-id="readonly"]').click();
  await expect(reader).toContainText('This promise is read-only here.');
  await expect(reader.getByRole('button', { name: 'Link to project', exact: true })).toHaveCount(0);
  await reader.getByRole('button', { name: 'Back to commitments', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 620 });
  await search.fill('Arrange customer training');
  await page.locator('[data-entity-id="unlinked"]').click();
  await page.evaluate(() => window.__projectOverview.failNextCommitmentRead());
  await reader.getByRole('button', { name: 'Link to project', exact: true }).click();
  await expect(reader.locator('[data-commitment-notice]')).toContainText('Could not open the editor.');
  await expect(reader.locator('[data-commitment-notice]')).toBeFocused();
  await reader.getByRole('button', { name: 'Link to project', exact: true }).click();
  const editor = page.locator('.work-entity-dialog[data-kind="commitment"][data-mode="edit"]');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  expect(await page.evaluate(() => window.__projectOverview.writes.filter(write => write.id === 'unlinked'))).toEqual([]);
  await reader.getByRole('button', { name: 'Link to project', exact: true }).click();
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(reader).toContainText('Already linked to Kestrel launch.');
  expect(await page.evaluate(() => window.__projectOverview.writes.find(write => write.id === 'unlinked')))
    .toEqual({ method: 'work_entity.upsert', kind: 'commitment', id: 'unlinked', blocks_project_ids: ['other', 'launch'] });
  await reader.getByRole('button', { name: 'Back to commitments', exact: true }).click();
  await page.getByRole('button', { name: 'Back to project', exact: true }).click();
  await expect(blockers.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(blockers.locator('[data-project-item-id="unlinked"]')).toContainText('Arrange customer training');
  await expect(blockers.getByRole('button', { name: 'Link existing', exact: true })).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: testInfo.outputPath('project-blockers-desktop.png'), fullPage: true });
});

test('projects review task moves and link existing notes without losing their other projects', async ({ page }, testInfo) => {
  await installProjectOverviewFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=today#data/project`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-entity-id="launch"]').click();
  const overview = page.locator('[data-project-overview="launch"]');
  const tasks = overview.locator('[data-project-section="task"]');
  const notes = overview.locator('[data-project-section="note"]');
  await tasks.getByRole('button', { name: 'Link existing', exact: true }).click();
  const taskSearch = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  await expect(taskSearch).toBeFocused();
  await taskSearch.fill('Other project task');
  await page.locator('[data-entity-id="other-task"]').click();
  const review = page.locator('[data-project-link-review]');
  await expect(review).toContainText('Other project');
  await expect(review).toContainText('It will no longer appear in its previous project.');
  await page.screenshot({ path: testInfo.outputPath('project-task-move-phone.png'), fullPage: true });
  await review.getByRole('button', { name: 'Back to tasks', exact: true }).click();
  await expect(taskSearch).toHaveValue('Other project task');
  expect(await page.evaluate(() => window.__projectOverview.writes)).toEqual([]);
  await page.locator('[data-entity-id="other-task"]').click();
  await review.getByRole('button', { name: 'Move task', exact: true }).click();
  await expect(tasks.locator('[data-project-item-id="other-task"]')).toContainText('Other project task');
  await expect(tasks.getByRole('button', { name: 'Link existing', exact: true })).toBeFocused();

  await notes.getByRole('button', { name: 'Link existing', exact: true }).click();
  const noteSearch = page.getByRole('searchbox', { name: 'Search notes', exact: true });
  await noteSearch.fill('Provider reference note');
  await page.locator('[data-entity-id="readonly-note"]').click();
  await expect(review).toContainText('This note is read-only here.');
  await expect(review.getByRole('button', { name: 'Link to project', exact: true })).toHaveCount(0);
  await review.getByRole('button', { name: 'Back to notes', exact: true }).click();
  await noteSearch.fill('Independent launch note');
  await page.locator('[data-entity-id="standalone"]').click();
  // A new relationship added since the review must survive this link.
  await page.evaluate(() => window.__projectOverview.changeLinks('note', 'standalone', ['other']));
  await review.getByRole('button', { name: 'Link to project', exact: true }).click();
  await expect(notes.getByRole('button', { name: 'Link existing', exact: true })).toBeFocused();
  await notes.getByRole('button', { name: 'More notes', exact: true }).click();
  await expect(notes.locator('[data-project-item-id="standalone"]')).toContainText('Independent launch note');
  expect(await page.evaluate(() => window.__projectOverview.writes)).toEqual([
    { method: 'work_entity.upsert', kind: 'task', id: 'other-task', parent_project_id: 'launch' },
    { method: 'work_entity.upsert', kind: 'note', id: 'standalone', related_project_ids: ['other', 'launch'] },
  ]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: testInfo.outputPath('project-existing-links-desktop.png'), fullPage: true });
});

const projectWorkButton = (page: Page, name: 'Tasks' | 'Notes') =>
  page.getByRole('group', { name: 'Project work', exact: true }).getByRole('button', { name, exact: true });

test('desktop project linking keeps the destination and filters in reach and returns to the exact result', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  const fixture = await installTaskNoteSourceFixture(page, { searchable: true });
  try {
    const original = 'Client onboarding', other = 'Operations', query = 'Operations handoff';
    fixture.updateProject('project-one', { title: original, description: 'Coordinate the client handoff and remaining work.' });
    fixture.seedProject('other', { title: other });
    for (let i = 1; i <= 12; i++) {
      fixture.seedTask(`onboarding-${i}`, { title: `Onboarding checklist ${i}`, parent_project_id: 'project-one' });
      fixture.seedTask(`candidate-task-${i}`, { title: `${query} task ${i}`, parent_project_id: 'other' });
      fixture.seedNote(`candidate-note-${i}`, { title: `${query} note ${i}`, body: 'Prepare the handoff.', related_project_ids: ['other'] });
      fixture.seedCommitment(`candidate-commitment-${i}`, { statement: `${query} commitment ${i}`, blocks_project_ids: ['other'] });
    }
    fixture.seedCommitment('inbound-handoff', { statement: `${query} from the client`, direction: 'inbound' });
    fixture.seedCommitment('fulfilled-handoff', { statement: `${query} already delivered`, lifecycle_state: 'fulfilled' });
    fixture.seedNote('original-note', { title: 'Client intake notes', body: 'Confirm the contract dates.', related_project_ids: ['project-one'] });
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple&settle_reads=1#data/project/project-one`);
    const overview = page.locator('[data-project-overview="project-one"]');
    for (const kind of ['task', 'note', 'commitment'] as const) {
      if (kind === 'note') await projectWorkButton(page, 'Notes').click();
      const opener = overview.locator(`[data-project-section="${kind}"]`).getByRole('button', { name: 'Link existing', exact: true });
      await opener.click();
      const header = page.getByLabel(`Link existing ${kind}s`, { exact: true });
      const back = header.getByRole('button', { name: 'Back to project', exact: true });
      const destination = header.getByText(original, { exact: true });
      const search = page.getByRole('searchbox', { name: `Search ${kind}s`, exact: true });
      const source = header.getByRole('combobox', { name: 'Source', exact: true });
      const expectHeaderInView = async () => {
        for (const control of [destination, back, search, source]) await expect(control).toBeInViewport({ ratio: 1 });
      };
      await expect(search).toBeFocused();
      await expectHeaderInView();
      const sourceId = `recued.${kind}`;
      await source.selectOption(sourceId);
      await expect.poll(() => fixture.queries.some(({ method, args }) =>
        method === 'work_entity.list' && args.kind === kind && args.source_id === sourceId)).toBe(true);
      await search.fill(query);
      const candidates = page.locator('.work-entity-list-row-button');
      const direction = page.getByRole('combobox', { name: 'Who owes', exact: true });
      const status = page.getByRole('combobox', { name: 'Commitment status', exact: true });
      if (kind === 'commitment') {
        await expect(candidates).toHaveCount(14);
        await direction.selectOption('outbound');
        await expect(candidates).toHaveCount(13);
        await status.selectOption('open');
      }
      await expect(candidates).toHaveCount(12);
      if (kind === 'note') {
        await search.evaluate((input: HTMLInputElement) => input.setSelectionRange(0, 4));
        for (const size of [{ width: 390, height: 844 }, desktop]) {
          await page.setViewportSize(size);
          await expect(search).toBeFocused();
          await expect(search).toHaveValue(query);
          expect(await search.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([0, 4]);
        }
      }
      const chosenId = await candidates.last().getAttribute('data-entity-id');
      expect(chosenId).toMatch(new RegExp(`^candidate-${kind}-`));
      const chosen = page.locator(`.work-entity-list-row-button[data-entity-id="${chosenId}"]`);
      // The picker can repaint results during a search or a layout change.
      await page.locator('[data-recued-webclient-content]').evaluate(host => { host.scrollTop = host.scrollHeight; });
      await expect(chosen).toBeInViewport({ ratio: 1 });
      await expectHeaderInView();
      await chosen.press('Enter');
      const review = page.locator(kind === 'commitment' ? '.work-entity-commitment-reader' : '[data-project-link-review]');
      await expect(review).toContainText(original);
      if (kind === 'task') await expect(review).toContainText(other);
      await review.getByRole('button', { name: `Back to ${kind}s`, exact: true }).click();
      await expect(review).toHaveCount(0);
      await expect(search).toHaveValue(query);
      await expect(source).toHaveValue(sourceId);
      if (kind === 'commitment') {
        await expect(direction).toHaveValue('outbound');
        await expect(status).toHaveValue('open');
      }
      await expect(chosen).toBeFocused();
      await expect(chosen).toBeInViewport({ ratio: 1 });
      await expectHeaderInView();
      await back.press('Enter');
      await expect(opener).toBeFocused();
      await expect(opener).toBeInViewport();
      expect(fixture.writes).toEqual([]);
    }
  } finally { fixture.dispose(); }
});

test('project linking rechecks task moves and source permissions and requires confirmed writes', async ({ page }) => {
  await installProjectOverviewFixture(page);
  await page.goto(`${HARNESS_URL}?data=today#data/project`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-entity-id="launch"]').click();
  const overview = page.locator('[data-project-overview="launch"]');
  await overview.locator('[data-project-section="task"]').getByRole('button', { name: 'Link existing', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('Other project task');
  await expect(page.locator('[data-entity-id]')).toHaveCount(1);
  await page.locator('[data-entity-id="other-task"]').click();
  const review = page.locator('[data-project-link-review]');
  await page.evaluate(() => window.__projectOverview.changeLinks('task', 'other-task', []));
  await review.getByRole('button', { name: 'Move task', exact: true }).click();
  await expect(review.getByRole('alert')).toContainText('This task’s project changed.');
  await expect(review.getByRole('button', { name: 'Link to project', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__projectOverview.writes)).toEqual([]);
  await page.evaluate(() => window.__projectOverview.setSourceWritable('task', false));
  await review.getByRole('button', { name: 'Link to project', exact: true }).click();
  await expect(review.getByRole('alert')).toContainText('This item can no longer be changed here.');
  await expect(review.getByRole('button', { name: 'Link to project', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__projectOverview.writes)).toEqual([]);
  await review.getByRole('button', { name: 'Back to tasks', exact: true }).click();
  await page.getByRole('button', { name: 'Back to project', exact: true }).click();

  await projectWorkButton(page, 'Notes').click();
  await overview.locator('[data-project-section="note"]').getByRole('button', { name: 'Link existing', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search notes', exact: true }).fill('Independent launch note');
  await page.locator('[data-entity-id="standalone"]').click();
  await page.evaluate(() => window.__projectOverview.omitNextLinkConfirmation());
  await review.getByRole('button', { name: 'Link to project', exact: true }).click();
  await expect(review.getByRole('alert')).toContainText('The source did not confirm the project link.');
  expect(await page.evaluate(() => window.__projectOverview.writes)).toHaveLength(1);
  // A retry first reads the source: the earlier write landed despite its reply.
  await review.getByRole('button', { name: 'Link to project', exact: true }).click();
  await expect(overview).toBeVisible();
  expect(await page.evaluate(() => window.__projectOverview.writes)).toHaveLength(1);
});

test('project linking holds navigation during a save and distinguishes pending from confirmed links', async ({ page }, testInfo) => {
  await installProjectOverviewFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?data=today#data/project`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-entity-id="launch"]').click();
  await page.locator('[data-project-section="task"]').getByRole('button', { name: 'Link existing', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('Other project task');
  await page.locator('[data-entity-id="other-task"]').click();
  const review = page.locator('[data-project-link-review]');
  await page.evaluate(() => window.__projectOverview.holdNextLinkWrite());
  await review.getByRole('button', { name: 'Move task', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__projectOverview.writes.length)).toBe(1);
  // Exercise the host guards even when an alternate navigation or duplicate
  // activation reaches them while the source has not replied.
  await review.getByRole('button', { name: 'Saving…', exact: true }).dispatchEvent('click');
  await page.getByRole('group', { name: 'Data or Memory', exact: true }).getByRole('button', { name: 'Memory', exact: true }).dispatchEvent('click');
  await expect(review).toBeVisible();
  await expect(page.getByRole('group', { name: 'Data or Memory', exact: true }).getByRole('button', { name: 'Data', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(review).toBeVisible();
  expect(await page.evaluate(() => window.__projectOverview.writes.length)).toBe(1);
  await page.evaluate(() => window.__projectOverview.releaseLinkWrite());
  await expect(review.locator('#project-link-description')).toContainText('waiting for source confirmation');
  await expect(review.getByRole('status')).toContainText('Reopen this task after source confirmation');
  await expect(review.getByRole('alert')).toHaveCount(0);
  await expect(review.getByRole('button', { name: /Move task|Link to project/ })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('project-link-pending-phone.png'), fullPage: true });
  await review.getByRole('button', { name: 'Back to tasks', exact: true }).click();
  await page.evaluate(() => window.__projectOverview.confirmLink('other-task'));
  await page.locator('[data-entity-id="other-task"]').click();
  await expect(review.locator('#project-link-description')).toHaveText('Already linked to Kestrel launch.');
  expect(await page.evaluate(() => window.__projectOverview.writes.length)).toBe(1);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: testInfo.outputPath('project-link-confirmed-desktop.png'), fullPage: true });
});

test('project overview pages linked work and returns from editing and creating tasks and notes', async ({ page }) => {
  await installProjectOverviewFixture(page);
  await page.goto(`${HARNESS_URL}?data=today#data/project`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-entity-id="launch"]').click();
  const overview = page.locator('[data-project-overview="launch"]');
  const tasks = overview.locator('[data-project-section="task"]');
  const notes = overview.locator('[data-project-section="note"]');
  await expect(overview.getByRole('heading', { name: 'Kestrel launch', exact: true })).toBeVisible();
  await expect(overview).toContainText('12 open · 2 completed tasks');
  await expect(tasks.locator('[data-project-item-id]')).toHaveCount(10);
  await tasks.getByRole('button', { name: 'More tasks', exact: true }).click();
  await expect(tasks.locator('[data-project-item-id]')).toHaveCount(14);
  await projectWorkButton(page, 'Notes').click();
  await expect(notes.locator('[data-project-item-id]')).toHaveCount(10);
  await expect(overview.getByText('Independent launch note', { exact: true })).toHaveCount(0);
  await notes.getByRole('button', { name: 'More notes', exact: true }).click();
  await expect(notes.locator('[data-project-item-id]')).toHaveCount(12);
  const lastNote = notes.locator('[data-project-item-id="note-11"]');
  await lastNote.scrollIntoViewIfNeeded();
  const scroll = await page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);
  await lastNote.click();
  const reader = page.locator('.work-entity-note-reader');
  await expect(reader.getByRole('heading', { name: 'Launch note 11', exact: true })).toBeVisible();
  await reader.getByRole('button', { name: 'Back to project', exact: true }).click();
  await expect(lastNote).toBeFocused();
  expect(await page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop)).toBe(scroll);
  await expect(notes.locator('[data-project-item-id]')).toHaveCount(12);
  await projectWorkButton(page, 'Tasks').click();
  await expect(tasks.locator('[data-project-item-id]')).toHaveCount(14);
  await tasks.locator('[data-project-item-id="task-00"]').click();
  const taskView = page.locator('.work-entity-task-reader');
  await taskView.getByRole('button', { name: 'Edit', exact: true }).click();
  const task = page.getByRole('dialog', { name: 'Edit Task', exact: true });
  await task.getByRole('textbox', { name: /^Title/ }).fill('Revised launch task');
  await task.getByRole('button', { name: 'Save', exact: true }).click();
  await taskView.getByRole('button', { name: 'Back to project', exact: true }).click();
  await expect(tasks.locator('[data-project-item-id="task-00"]')).toContainText('Revised launch task');
  await tasks.locator('[data-project-item-id="task-00"]').click();
  await taskView.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(taskView).toContainText('Task completed.');
  await taskView.getByRole('button', { name: 'Back to project', exact: true }).click();
  await expect(overview).toContainText('11 open · 3 completed tasks');
  await tasks.getByRole('button', { name: 'New task', exact: true }).click();
  const newTask = page.getByRole('dialog', { name: 'New Task', exact: true });
  await newTask.getByRole('textbox', { name: /^Title/ }).fill('Another launch task');
  await newTask.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(overview).toContainText('Another launch task');
  await projectWorkButton(page, 'Notes').click();
  await notes.getByRole('button', { name: 'New note', exact: true }).click();
  const newNote = page.getByRole('dialog', { name: 'New Note', exact: true });
  await newNote.getByRole('textbox', { name: /^Title/ }).fill('Decisions');
  await newNote.getByRole('textbox', { name: /^Note text/ }).fill('Approved release details.');
  await newNote.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(overview).toContainText('Decisions');
  const writes = await page.evaluate(() => window.__projectOverview.writes);
  expect(writes.find(write => write.title === 'Another launch task')).toMatchObject({ parent_project_id: 'launch' });
  expect(writes.find(write => write.title === 'Decisions')).toMatchObject({ related_project_ids: ['launch'] });
  await overview.getByRole('button', { name: 'Edit project', exact: true }).click();
  const project = page.getByRole('dialog', { name: 'Edit Project', exact: true });
  await project.getByRole('textbox', { name: /^Title/ }).fill('Revised Kestrel launch');
  await project.getByRole('textbox', { name: /^Description/ }).fill('Updated project brief.');
  await project.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(overview).toContainText('Updated project brief.');
  await overview.getByRole('button', { name: 'Edit project', exact: true }).click();
  await project.getByRole('textbox', { name: /^Description/ }).fill('');
  await project.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(overview.getByText('Updated project brief.', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__projectOverview.writes.at(-1)?.description)).toBe('');
  await overview.getByRole('button', { name: 'Back to projects', exact: true }).click();
  await expect(page.locator('[data-entity-id="launch"]')).toContainText('Revised Kestrel launch');
  await expect(page.locator('[data-entity-id="other"]')).toBeVisible();
});

test('project section retry preserves other work and late pages cannot replace another project', async ({ page }) => {
  await installProjectOverviewFixture(page, true);
  await page.goto(`${HARNESS_URL}?data=today#data/project`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-entity-id="launch"]').click();
  const overview = page.locator('[data-project-overview="launch"]');
  const tasks = overview.locator('[data-project-section="task"]');
  const notes = overview.locator('[data-project-section="note"]');
  await expect(tasks.locator('[data-project-item-id]')).toHaveCount(10);
  await projectWorkButton(page, 'Notes').click();
  await expect(notes.getByRole('alert')).toContainText('Notes read interrupted');
  await page.evaluate(() => window.__projectOverview.failNotes(false));
  await notes.getByRole('button', { name: 'Try notes again', exact: true }).click();
  await expect(notes.locator('[data-project-item-id]')).toHaveCount(10);
  await expect(notes.getByRole('alert')).toHaveCount(0);
  await projectWorkButton(page, 'Tasks').click();
  await page.evaluate(() => window.__projectOverview.holdTaskPage());
  await tasks.getByRole('button', { name: 'More tasks', exact: true }).focus();
  await page.evaluate(() => { for (let i = 0; i < 2; i++) document.querySelector<HTMLButtonElement>('[data-action="project-work-more"][data-project-kind="task"]')!.click(); });
  await expect.poll(() => page.evaluate(() => window.__projectOverview.reads.filter(read => read.kind === 'task' && read.offset === 10).length)).toBe(1);
  await overview.getByRole('button', { name: 'Back to projects', exact: true }).click();
  await page.locator('[data-entity-id="other"]').click();
  const other = page.locator('[data-project-overview="other"]');
  await expect(other.getByRole('heading', { name: 'Other project', exact: true })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Edit project', exact: true })).toHaveCount(0);
  await expect(other).toContainText('Other project task');
  await expect(other.getByText('May be out of date', { exact: true })).toBeVisible();
  await page.evaluate(() => window.__projectOverview.releaseTaskPage());
  await expect(other).toBeVisible();
  await expect(other.getByText('Launch task 10', { exact: true })).toHaveCount(0);
});

test('project creation keeps a draft after an unconfirmed link and prevents a duplicate submission', async ({ page }) => {
  await installProjectOverviewFixture(page);
  await page.goto(`${HARNESS_URL}?data=today#data/project`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-entity-id="launch"]').click();
  await page.locator('[data-project-overview="launch"]').getByRole('button', { name: 'New task', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New Task', exact: true });
  await dialog.getByRole('textbox', { name: /^Title/ }).fill('Check project association');
  await page.evaluate(() => window.__projectOverview.changeNextCreateLink());
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('source did not confirm');
  await expect(dialog.getByRole('textbox', { name: /^Title/ })).toHaveValue('Check project association');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('source already returned an item');
  expect(await page.evaluate(() => window.__projectOverview.writes.filter(write => write.method === 'work_entity.upsert').length)).toBe(1);
});

test('project live refresh preserves focus and drafts, and editing rechecks source permissions', async ({ page }) => {
  await installProjectOverviewFixture(page);
  await page.goto(`${HARNESS_URL}?data=today#data/project`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-entity-id="launch"]').click();
  const overview = page.locator('[data-project-overview="launch"]');
  await expect(overview).toContainText('12 open · 2 completed tasks');
  const notesView = projectWorkButton(page, 'Notes');
  await notesView.click();
  const owner = overview.getByRole('button', { name: 'New note', exact: true });
  await owner.focus();
  await page.evaluate(() => {
    window.__projectOverview.updateFromServer('Refreshed launch');
    window.__app.fireMessage({ type: 'server_event', event: { kind: 'warehouse', collection: 'task', op: 'update', id: 'task-00', cursor: Date.now() + 10_000 } });
  });
  await expect(overview.getByRole('heading', { name: 'Refreshed launch', exact: true })).toBeVisible();
  await expect(overview).toContainText('11 open · 3 completed tasks');
  await expect(notesView).toHaveAttribute('aria-pressed', 'true');
  await expect(owner).toBeFocused();
  await overview.locator('[data-project-item-id="note-00"]').click();
  const reader = page.locator('.work-entity-note-reader');
  await expect(reader.getByRole('heading', { name: 'Launch note 0', exact: true })).toBeVisible();
  await page.evaluate(() => window.__projectOverview.updateFromServer('Changed while reading'));
  await reader.getByRole('button', { name: 'Back to project', exact: true }).click();
  await expect(overview.getByRole('heading', { name: 'Changed while reading', exact: true })).toBeVisible();
  await expect(overview.locator('[data-project-section][aria-busy="true"]')).toHaveCount(0);
  await overview.getByRole('button', { name: 'Edit project', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit Project', exact: true });
  await editor.getByRole('textbox', { name: /^Description/ }).fill('Unfinished project brief');
  const before = await page.evaluate(() => window.__app.rpcCallCount('work_entity.list'));
  await page.evaluate(() => {
    window.__projectOverview.updateFromServer('Changed elsewhere');
    window.__app.fireMessage({ type: 'server_event', event: { kind: 'warehouse', collection: 'project', op: 'update', id: 'launch', cursor: Date.now() + 20_000 } });
  });
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('work_entity.list'))).toBeGreaterThan(before);
  await expect(editor.getByRole('textbox', { name: /^Description/ })).toHaveValue('Unfinished project brief');
  await editor.getByRole('button', { name: 'Back to project', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(overview.getByRole('heading', { name: 'Changed elsewhere', exact: true })).toBeVisible();
  await expect(overview.locator('[data-project-section][aria-busy="true"]')).toHaveCount(0);
  const beforePermissionRead = await page.evaluate(() => window.__app.rpcCallCount('work_entity.source.list'));
  await page.evaluate(() => window.__projectOverview.setProjectWritable(false));
  await overview.getByRole('button', { name: 'Edit project', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('work_entity.source.list'))).toBeGreaterThan(beforePermissionRead);
  await expect(page.getByRole('dialog', { name: 'Edit Project', exact: true })).toHaveCount(0);
  await expect(overview.getByRole('button', { name: 'Edit project', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__projectOverview.writes)).toEqual([]);
});


test('saved contact lookup is shared by Contacts, global Search and task contact pickers', async ({ page }, testInfo) => {
  const db = new Database(':memory:');
  const store = createContactStore(db);
  const alex = store.upsertManual({ email: 'alex@example.test', name: 'Alex Example',
    phone: '+14155550123', company: 'Northwind' }, 1);
  store.upsertContactAlias({ contact_id: alex.contact_id!, kind: 'chat_alias', alias_pattern: 'The desk', source: 'manual' }, 2);
  for (let index = 0; index < 7; index++)
    store.upsertManual({ email: `person${index}@example.test`, name: `Person ${index}`, company: 'Northwind' }, 1);
  const aliases = db.prepare('SELECT * FROM contact_alias ORDER BY id').all();
  let holdBrowse = false;
  let holdNextGet = false;
  let getHeld = false;
  const release: { browse?: () => void; get?: () => void } = {};
  const browseRead = new Promise<void>(resolve => { release.browse = resolve; });
  const profileRead = new Promise<void>(resolve => { release.get = resolve; });
  try {
    await page.route('**/__contact-search-fixture', async route => {
      const { method, args } = route.request().postDataJSON();
      const result = method === 'recipe.list' ? { recipes: [] } : method === 'packs.list' ? { packs: [] }
        : method === 'contact.search.local' ? await handleContactSearchLocal({ store }, args)
        : method === 'contact.get' ? await handleContactGet({ store }, args)
          : await handleContactList({ store }, args);
      if (holdBrowse && (method === 'contact.list' || method === 'contact.search.local' && args.with_rollups))
        await browseRead;
      if (method === 'contact.get' && holdNextGet) {
        holdNextGet = false; getHeld = true;
        await profileRead;
      }
      await route.fulfill({ json: { result } });
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: async (method: string, args: unknown) => {
      if (!['contact.search.local', 'contact.get', 'contact.list', 'recipe.list', 'packs.list'].includes(method)) return undefined;
      return await (await fetch('/__contact-search-fixture', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, args }) })).json();
    } }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${HARNESS_URL}?data=contacts&settle_reads=1#data/contact`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const rows = page.locator('[data-recued-data-contact-row]');
    const contactQuery = page.getByRole('searchbox', { name: 'Search contacts' });
    for (const query of ['alex@example', '(415) 555-0123', 'The desk']) {
      await contactQuery.fill(query);
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText(alex.email);
    }
    await page.evaluate(() => window.__app.setHash('#data/search'));
    const search = page.getByRole('searchbox', { name: 'Search everything' });
    await search.fill('Northwind');
    const group = page.getByRole('region', { name: 'Contact search results' });
    const results = group.locator('[data-search-contact-email]');
    await expect(results).toHaveCount(5);
    await group.getByRole('button', { name: 'More contacts', exact: true }).click();
    await expect(results).toHaveCount(8);
    await expect(group.getByRole('button', { name: 'More contacts', exact: true })).toHaveCount(0);
    const result = group.locator('[data-search-contact-email="person6@example.test"]');
    // Opening an addressed profile must not depend on the list behind it.
    holdBrowse = true;
    await result.click();
    const heading = page.locator('[data-recued-data-contact-detail-heading]');
    await expect(heading).toContainText('Person 6');
    await expect(heading).toBeFocused();
    await page.getByRole('button', { name: /Back to search/ }).click();
    await expect(search).toHaveValue('Northwind');
    await expect(results).toHaveCount(8);
    await expect(result).toBeFocused();

    // Return and reopen the same identity while its older profile read is held.
    holdNextGet = true;
    await result.click();
    await expect.poll(() => getHeld).toBe(true);
    await page.getByRole('button', { name: /Back to search/ }).click();
    db.prepare('UPDATE contacts SET name=?, updated_at=? WHERE email=?').run('Person 6 updated', 2, 'person6@example.test');
    await result.click();
    await expect(heading).toHaveText('Person 6 updated');
    const staleRead = page.waitForResponse(response => response.url().endsWith('/__contact-search-fixture')
      && response.request().postDataJSON().method === 'contact.get');
    release.get?.();
    await staleRead;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    await expect(heading).toHaveText('Person 6 updated');
    await page.goBack();
    await expect(search).toHaveValue('Northwind');
    await expect(result).toBeFocused();
    await search.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('contact-search-mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: testInfo.outputPath('contact-search-desktop.png'), fullPage: true });

    await page.goto(`${HARNESS_URL}?data=work-entities-paged&settle_reads=1#data/task`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.getByRole('button', { name: '+ New Task', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New Task', exact: true });
    await dialog.getByRole('button', { name: 'More details', exact: true }).click();
    const picker = dialog.locator('[data-ref-picker="form-ref-assigned_contact"]');
    await picker.getByRole('combobox').fill('The desk');
    await picker.getByRole('option').filter({ hasText: alex.email }).click();
    await expect(picker.locator('[data-ref-picker-value]')).toHaveValue(alex.email);
    expect(db.prepare('SELECT * FROM contact_alias ORDER BY id').all()).toEqual(aliases);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    release.browse?.(); release.get?.(); db.close();
  }
});

test('VCF import selects contact-linked dates, retains a failed review, and edits a one-time Occasion', async ({ page }, testInfo) => {
  const db = new Database(':memory:');
  const store = createContactStore(db);
  const history = createProactiveHistoryStore(db, createProactiveProposalStore(db));
  const deps = { store, history, transaction: <T>(work: () => T): T => db.transaction(work)() };
  let failApply = true;
  const desktop = { width: 1280, height: 620 };
  const phone = { width: 390, height: 844 };
  try {
    store.upsertManual({ email: 'pat@example.test', name: 'Pat', company: 'Current Company' });
    store.upsertManual({ email: 'sam@example.test', name: 'Sam', company: 'Sam Company' });
    store.upsertManual({ email: 'lee@example.test', name: 'Lee', company: 'Lee Company' });
    const fixtureRpc = async (method: string, raw: unknown) => {
      if (method === 'contact.get') return { result: await handleContactGet({ store }, raw as { email: string }) };
      if (method === 'contact.list') return { result: { contacts: store.list(), total: store.list().length } };
      if (method === 'contact.import.file_preview') return { result: planContactFileImport(deps, (raw as { text: string }).text) };
      if (method === 'contact.import.file_apply') {
        if (failApply) { failApply = false; return { error: { code: 'unavailable', message: 'The import was interrupted. Try again.' } }; }
        const args = raw as { text: string; apply_changes: ContactImportFileApplyChanges; occasions?: ContactImportOccasionSelection[] };
        try {
          return { result: applyContactFileImport(deps, args.text, args.apply_changes, args.occasions) };
        } catch (cause) {
          return { error: { code: (cause as { code?: string }).code ?? 'bad_request',
            message: cause instanceof Error ? cause.message : String(cause) } };
        }
      }
      if (method === 'yours.read') {
        const snapshot: YoursSnapshot = { assets: [], related_assets: [], total_assets: 0, classes: [], proposals: [], total_proposals: 0,
          occurrences: [], occasions: history.occasions(), episodes: [], sources: [], suppressions: [],
          occasion_context: Object.fromEntries(history.occasions().map(row => [row.id, { revision: JSON.stringify(row), rules: {} }])),
          intake: { emails_read: 0, receipts_found: 0, likely_assets: 0, last_scan_at: null }, unmatched_replies: [], phone_ready: false,
          settings: { digest: 'off', last_time: 'off', measures: false }, sphere_placements: [] };
        return { result: snapshot };
      }
      if (method === 'yours.change') {
        const args = raw as YoursCommand;
        if (args.action === 'occasion.save') {
          if (args.occasion.id && args.expected_revision !== JSON.stringify(history.occasion(args.occasion.id))) {
            return { error: { code: 'resource_changed', message: 'Reopen the occasion.' } };
          }
          const saved = history.saveOccasion(args.occasion, Date.now());
          return { result: { id: saved.id, message: 'Occasion saved.' } };
        }
        return { result: { message: 'Recorded.' } };
      }
      return undefined;
    };
    await page.route('**/__vcf-import-fixture', async route => {
      const { method, args } = route.request().postDataJSON() as { method: string; args: unknown };
      await route.fulfill({ json: await fixtureRpc(method, args) ?? null });
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: async (method: string, args: unknown) => {
      if (!['contact.get', 'contact.list', 'contact.import.file_preview', 'contact.import.file_apply', 'yours.read', 'yours.change'].includes(method)) return undefined;
      const response = await fetch('/__vcf-import-fixture', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, args }) });
      return await response.json();
    } }));
    await page.setViewportSize(desktop);
    await page.goto(`${HARNESS_URL}?data=contact-import&vcf_import=1&settle_reads=1#data/contact/import`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const upload = { name: 'alex.vcf', mimeType: 'text/vcard',
      buffer: Buffer.from(['BEGIN:VCARD', 'VERSION:4.0', 'FN:Alex', 'EMAIL;PREF=2:work@example.test', 'EMAIL;PREF=1:home@example.test',
        'TEL;PREF=1:+15550101', 'TEL:+15550102', 'item1.X-ABDATE:2030-06-01', 'item1.X-ABLabel:Graduation',
        'item2.X-ABDATE:--04-15', 'item2.X-ABLabel:First met',
        'item3.X-ABDATE:2030-06-02', 'item3.X-ABLabel:Start date',
        'item4.X-ABDATE:2030-06-03', 'item4.X-ABLabel:Certification',
        'item5.X-ABDATE:2030-06-04', 'item5.X-ABLabel:Milestone',
        'item6.X-ABDATE:2030-06-05', 'item6.X-ABLabel:Move-in date',
        'END:VCARD', 'BEGIN:VCARD', 'VERSION:4.0', 'FN:Pat', 'EMAIL:pat@example.test', 'ORG:Imported Company', 'END:VCARD',
        'BEGIN:VCARD', 'VERSION:4.0', 'FN:Sam', 'EMAIL:sam@example.test', 'ORG:New Sam Company', 'END:VCARD',
        'BEGIN:VCARD', 'VERSION:4.0', 'FN:Lee', 'EMAIL:lee@example.test', 'ORG:Outdated Lee Company', 'END:VCARD'].join('\n')) };
    const picker = page.getByLabel('Choose a vCard or CSV file');
    const decision = page.getByRole('complementary', { name: 'Import decision', exact: true });
    const apply = decision.locator('[data-recued-data-action="contact-import-file-apply"]');
    const cancel = decision.getByRole('button', { name: 'Cancel', exact: true });
    await picker.setInputFiles(upload);
    await expect(decision.getByText('alex.vcf · VCARD · 1 new · 3 changes · 0 already up to date')).toBeVisible();
    await expect(apply).toBeInViewport({ ratio: 1 });
    await expect(cancel).toBeInViewport({ ratio: 1 });
    const lastDate = page.getByLabel('Remind Move-in date for Alex', { exact: true });
    await lastDate.scrollIntoViewIfNeeded();
    await expect(lastDate).toBeInViewport({ ratio: 1 });
    await expect(apply).toBeInViewport({ ratio: 1 });
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await cancel.click();
    await expect(decision).toHaveCount(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('contact.import.file_apply'))).toBe(0);
    await picker.setInputFiles(upload);

    const allUpdates = page.getByRole('checkbox', { name: 'Select all updates', exact: true });
    const pat = page.getByRole('checkbox', { name: /^Update Pat from line / });
    const sam = page.getByRole('checkbox', { name: /^Update Sam from line / });
    const lee = page.getByRole('checkbox', { name: /^Update Lee from line / });
    await expect(pat).not.toBeChecked();
    await expect(sam).not.toBeChecked();
    await expect(lee).not.toBeChecked();
    await allUpdates.check();
    await expect(pat).toBeChecked();
    await expect(sam).toBeChecked();
    await lee.uncheck();
    await expect(lee).toBeFocused();
    const graduation = page.getByRole('group', { name: 'Alex · Graduation', exact: true });
    const firstMet = page.getByRole('group', { name: 'Alex · First met', exact: true });
    await expect(graduation.getByRole('checkbox')).not.toBeChecked();
    await page.getByRole('button', { name: 'Select all dates', exact: true }).click();
    await expect(graduation.getByRole('checkbox')).toBeChecked();
    await expect(firstMet.getByRole('checkbox')).toBeChecked();
    await page.getByRole('button', { name: 'Clear dates', exact: true }).click();
    await expect(graduation.getByRole('checkbox')).not.toBeChecked();
    await expect(firstMet.getByRole('checkbox')).not.toBeChecked();
    await expect(firstMet.getByRole('combobox', { name: 'Repeat First met for Alex' }).locator('option[value="once"]')).toHaveAttribute('disabled', '');
    await graduation.getByRole('checkbox').check();
    await graduation.getByLabel('Repeat Graduation for Alex').selectOption('once');
    await graduation.getByLabel('Remind Graduation for Alex').selectOption('1');
    await page.setViewportSize(phone);
    await expect(graduation.getByRole('checkbox')).toBeChecked();
    await expect(pat).toBeChecked();
    await expect(sam).toBeChecked();
    await expect(lee).not.toBeChecked();
    await page.setViewportSize(desktop);
    await expect(apply).toHaveText('Import 1 new and 2 changes · 1 occasion');
    await page.screenshot({ path: testInfo.outputPath('vcf-import-review.png'), fullPage: true });
    await apply.click();
    await expect(page.getByText('The import was interrupted. Try again.', { exact: true })).toBeVisible();
    await expect(graduation.getByRole('checkbox')).toBeChecked();
    await expect(graduation.getByLabel('Repeat Graduation for Alex')).toHaveValue('once');
    await expect(graduation.getByLabel('Remind Graduation for Alex')).toHaveValue('1');
    await expect(pat).toBeChecked();
    await expect(sam).toBeChecked();
    expect(store.get('home@example.test')).toBeNull();
    expect(store.get('pat@example.test')?.company).toBe('Current Company');

    store.upsertManual({ email: 'pat@example.test', company: 'New owner edit' });
    await apply.click();
    await expect(page.getByText(/Review that update again/)).toBeVisible();
    await expect(pat).not.toBeChecked();
    await expect(sam).toBeChecked();
    await expect(lee).not.toBeChecked();
    await expect(graduation.getByRole('checkbox')).toBeChecked();
    expect(store.get('home@example.test')).toBeNull();
    expect(store.get('sam@example.test')?.company).toBe('Sam Company');

    await pat.check();
    await apply.click();
    await expect(page.locator(`[${DATA_CONTACT_IMPORT_RESULT}]`)).toContainText('1 added · 2 changed · 1 occasion saved');
    expect(store.get('pat@example.test')?.company).toBe('Imported Company');
    expect(store.get('sam@example.test')?.company).toBe('New Sam Company');
    expect(store.get('lee@example.test')?.company).toBe('Lee Company');
    const contact = store.get('home@example.test')!;
    expect(contact.phone).toBe('+15550101');
    expect(store.resolveCanonicalEmail('work@example.test').canonical_email).toBe(contact.email);
    expect(store.listContactAliases(contact.contact_id!).filter(alias => alias.kind === 'phone_alias')).toHaveLength(2);
    expect(history.occasions()).toHaveLength(1);
    expect(history.occasions()[0]).toMatchObject({ people: [contact.contact_id], source_next_on: '2030-06-01' });

    await page.getByRole('button', { name: 'Back to contacts', exact: true }).click();
    await page.locator('[data-recued-data-contact-row]').filter({ hasText: 'home@example.test' }).click();
    const identifiers = page.getByRole('region', { name: 'Additional contact details' });
    await expect(identifiers).toContainText('work@example.test');
    await expect(identifiers).toContainText('+15550102');
    await page.setViewportSize(phone);
    await page.goto(`${HARNESS_URL}?yours=demo&vcf_import=2&settle_reads=1#yours/occasions`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const occasions = page.getByRole('group', { name: 'Occasion list', exact: true });
    await occasions.getByRole('button', { name: history.occasions()[0]!.title, exact: true }).click();
    await page.getByRole('region', { name: 'Occasion preview', exact: true }).getByRole('button', { name: 'Edit occasion', exact: true }).click();
    const form = page.locator('[data-yours-editor]');
    await expect(form.getByLabel('Repeat', { exact: true })).toHaveValue('once');
    await expect(form.getByLabel('Date', { exact: true })).toHaveValue('2030-06-01');
    await expect(form.getByLabel('Annual date (MM-DD)', { exact: true })).toBeHidden();
    await form.getByLabel('Date', { exact: true }).fill('2031-06-02');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);
    expect(history.occasions()[0]).toMatchObject({ month_day: '06-02', source_next_on: '2031-06-02', people: [contact.contact_id] });
    await page.goto(`${HARNESS_URL}?data=contact-import&vcf_import=3&settle_reads=1#data/contact/import`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.getByLabel('Choose a vCard or CSV file').setInputFiles(upload);
    await expect(graduation).toContainText('2031-06-02');
    await expect(graduation.getByRole('checkbox')).not.toBeChecked();
    await graduation.getByRole('checkbox').check();
    await expect(apply).toHaveText('Import 1 occasion');
    await apply.click();
    await expect(page.locator(`[${DATA_CONTACT_IMPORT_RESULT}]`)).toContainText('1 occasion saved');
    expect(history.occasions()).toHaveLength(1);
    expect(history.occasions()[0]).toMatchObject({ source_next_on: '2030-06-01', people: [contact.contact_id] });
    expect(history.occasions()[0]?.rules[0]?.schedule).toEqual({ before: [{ amount: 1, unit: 'days' }], on_day: true });
  } finally { db.close(); }
});

test.describe('Commitment workspace', () => {
  test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });
  const listRows = (page: Page) => page.locator('.work-entity-list-view[data-kind="commitment"] .work-entity-list-row');
  const filters = (page: Page) => page.getByRole('button', { name: 'Commitment filters', exact: true });
  const selectView = async (page: Page, direction: string, status: string) => {
    if (await filters(page).getAttribute('aria-expanded') === 'false') await filters(page).click();
    await page.getByRole('combobox', { name: 'Who owes', exact: true }).focus();
    await page.getByRole('combobox', { name: 'Who owes', exact: true }).selectOption(direction);
    await page.getByRole('combobox', { name: 'Commitment status', exact: true }).focus();
    await page.getByRole('combobox', { name: 'Commitment status', exact: true }).selectOption(status);
  };

  test('the desktop commitment reader keeps loaded rows and focuses the next open promise after fulfillment', async ({ page }) => {
    await page.setViewportSize({ width: 1536, height: 900 });
    const f = await installCommitmentWorkspaceFixture(page);
    try {
      await page.goto(`${HARNESS_URL}?data=contacts#data/commitment`);
      await expect(listRows(page)).toHaveCount(100);
      const search = page.getByRole('searchbox', { name: 'Search commitments', exact: true });
      await selectView(page, 'outbound', 'open');
      await search.fill('ordinary-');
      await expect(page.locator('button[data-entity-id="maya-outbound"]')).toHaveCount(0);
      await page.getByRole('button', { name: 'Load more', exact: true }).click();
      await expect(listRows(page)).toHaveCount(200);
      const row = page.locator('button[data-entity-id="ordinary-125"]');
      const next = page.locator('button[data-entity-id="ordinary-126"]');
      await row.click();
      const pane = page.getByRole('region', { name: 'Review promise ordinary-125', exact: true });
      await expect(pane).toBeVisible();
      await expect(row).toHaveAttribute('aria-current', 'true');
      const listReads = f.reads.length;
      await pane.getByRole('button', { name: 'Mark fulfilled', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Commitment marked fulfilled.' })).toBeVisible();
      await expect(pane).toHaveCount(0);
      await expect(row).toHaveCount(0);
      await expect(listRows(page)).toHaveCount(199);
      await expect(next).toBeFocused();
      await expect(next).toBeInViewport();
      await expect(search).toHaveValue('ordinary-');
      await expect(page.getByRole('combobox', { name: 'Who owes', exact: true })).toHaveValue('outbound');
      await expect(page.getByRole('combobox', { name: 'Commitment status', exact: true })).toHaveValue('open');
      expect(f.reads).toHaveLength(listReads);
      expect(f.writes).toEqual([{ method: 'work_entity.commitment.fulfill', args: { id: 'ordinary-125' } }]);
      // D-343 §10.64 — it has left this list, so its Undo is beside the message.
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: '“Review promise ordinary-125” is open again.' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
      expect(f.writes.slice(1)).toEqual([{ method: 'work_entity.commitment.reopen', args: { id: 'ordinary-125' } }]);
      await search.fill('ordinary-125'); await expect(listRows(page)).toHaveCount(1); await expect(row).toBeVisible();
    } finally { f.close(); }
  });

  test('Commitment workspace searches the complete set and restores saved direction and status filters', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    const f = await installCommitmentWorkspaceFixture(page);
    try {
      await page.goto(`${HARNESS_URL}?data=contacts#data/commitment`);
      await expect(listRows(page)).toHaveCount(100);
      await expect(page.getByRole('button', { name: /Prepare École_100% release/ })).toHaveCount(0);
      const search = page.getByRole('searchbox', { name: 'Search commitments', exact: true });
      await search.fill('ÉCOLE_100%');
      await expect(listRows(page)).toHaveCount(1);
      await expect(listRows(page)).toContainText('Prepare École_100% release');
      expect(f.reads.at(-1)?.search).toBe('ÉCOLE_100%');
      await search.fill('');
      await expect(listRows(page)).toHaveCount(100);
      await selectView(page, 'inbound', 'overdue');
      await expect(listRows(page)).toHaveCount(1);
      await expect(listRows(page)).toContainText('Maya will send the signed agreement');
      await expect(listRows(page)).toContainText('Maya Chen');
      await expect(listRows(page)).toContainText('Due Oct 28, 2026');
      await expect(page.getByRole('combobox', { name: 'Commitment status', exact: true })).toBeFocused();
      await page.screenshot({ path: testInfo.outputPath('commitments-desktop.png'), fullPage: true });
      const views = page.locator('[data-saved-data-views]');
      await views.getByRole('button', { name: 'Save current view', exact: true }).click();
      const dialog = views.getByRole('dialog', { name: 'Save current view', exact: true });
      await expect(dialog.locator('[data-view-create-settings]')).toContainText('Promises to you · Overdue');
      await dialog.getByLabel('View name', { exact: true }).fill('Waiting on Maya');
      await dialog.getByRole('button', { name: 'Save view', exact: true }).click();
      await expect(views.locator('[data-view-notice]')).toContainText('Saved “Waiting on Maya”');
      await selectView(page, 'outbound', 'open');
      await expect(listRows(page).filter({ hasText: 'Send Maya the revised proposal' })).toHaveCount(1);
      await page.getByRole('link', { name: 'Saved views', exact: true }).click();
      await page.getByRole('link', { name: /Waiting on Maya/ }).click();
      await expect(filters(page)).toHaveAccessibleDescription(/Waiting for others.*Overdue/);
      await filters(page).click();
      await expect(page.getByRole('combobox', { name: 'Who owes', exact: true })).toHaveValue('inbound');
      await expect(page.getByRole('combobox', { name: 'Commitment status', exact: true })).toHaveValue('overdue');
      await expect(listRows(page)).toHaveCount(1);
      expect(f.writes).toEqual([]);
    } finally { f.close(); }
  });

  test.describe('on touch', () => {
    test.use({ viewport: { width: 390, height: 620 }, isMobile: true, hasTouch: true });

    test('both Back actions keep the applied scope and exact list position', async ({ page }) => {
      const fixture = await installCommitmentWorkspaceFixture(page);
      try {
        await page.goto(`${HARNESS_URL}?data=contacts#data/commitment`);
        const rows = listRows(page);
        const search = page.getByRole('searchbox', { name: 'Search commitments', exact: true });
        const source = page.getByRole('combobox', { name: 'Source', exact: true });
        await expect(rows).toHaveCount(100);
        await expect(rows.first()).toBeInViewport({ ratio: 1 });
        await expect(source).toBeHidden();
        await selectView(page, 'outbound', 'open');
        await source.selectOption('recued.commitment');
        await search.fill('ordinary-0');
        await expect.poll(() => fixture.reads.at(-1)).toMatchObject({
          search: 'ordinary-0', source_id: 'recued.commitment', commitment_filter: { direction: 'outbound', status: 'open' },
        });
        await expect(page.getByRole('button', { name: /Send Maya the revised proposal/ })).toHaveCount(0);
        await filters(page).tap();
        await expect(filters(page)).toHaveAccessibleDescription(/I owe.*Open.*Recued/);
        const row = rows.filter({ hasText: 'Review promise ordinary-035' }).getByRole('button');
        const reader = page.locator('.work-entity-commitment-reader');
        const top = () => page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);
        for (const back of [() => page.goBack(), () => reader.getByRole('button', { name: 'Back to commitments', exact: true }).tap()]) {
          await row.scrollIntoViewIfNeeded();
          const before = await top();
          expect(before).toBeGreaterThan(0);
          await row.tap();
          await expect(reader).toContainText('Review promise ordinary-035');
          await back();
          await expect(page).toHaveURL(/#data\/commitment$/);
          await expect(search).toHaveValue('ordinary-0');
          await expect(filters(page)).toHaveAccessibleDescription(/I owe.*Open.*Recued/);
          await expect(row).toBeFocused();
          await expect.poll(top).toBe(before);
        }
        expect(fixture.writes).toEqual([]);
      } finally { fixture.close(); }
    });
  });

  test('Commitment workspace reader preserves drafts, confirms deadline edits and closes only writable promises', async ({ page }, testInfo) => {
    const f = await installCommitmentWorkspaceFixture(page);
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${HARNESS_URL}?data=contacts#data/commitment`);
      await listRows(page).filter({ hasText: 'Send Maya the revised proposal' }).getByRole('button').click();
      const reader = page.locator('.work-entity-commitment-reader'), editor = page.locator('.work-entity-dialog[data-mode="edit"]');
      await expect(reader).toContainText('Maya Chen');
      await expect(reader).toContainText('Oct 28, 2026');
      await page.screenshot({ path: testInfo.outputPath('commitments-mobile.png'), fullPage: true });
      await reader.getByRole('button', { name: 'Edit', exact: true }).click();
      await editor.locator('[data-form-field="statement"]').fill('Unfinished promise edit');
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
      await expect(editor.locator('[data-form-field="statement"]')).toHaveValue('Unfinished promise edit');
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
      await expect(reader).toContainText('Send Maya the revised proposal');
      expect(f.writes).toEqual([]);
      await reader.getByRole('button', { name: 'Edit', exact: true }).click();
      await editor.locator('[data-form-field="promised_for_at"]').fill('2026-11-02T14:30');
      await editor.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(reader).toContainText('Commitment saved.');
      expect(f.store.readCommitment('maya-outbound')?.promised_for_at).toBe(Date.parse('2026-11-02T14:30:00-08:00'));
      await reader.getByRole('button', { name: 'Edit', exact: true }).click();
      await editor.locator('[data-form-field="promised_for_at"]').fill('');
      await editor.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(reader).toContainText('No deadline');
      expect(f.store.readCommitment('maya-outbound')?.promised_for_at).toBeUndefined();
      await reader.getByRole('button', { name: 'Back to commitments', exact: true }).click();
      await selectView(page, 'outbound', 'open');
      await page.getByRole('searchbox', { name: 'Search commitments', exact: true }).fill('revised proposal');
      await listRows(page).filter({ hasText: 'Send Maya the revised proposal' }).getByRole('button').click();
      await reader.getByRole('button', { name: 'Mark fulfilled', exact: true }).click();
      await expect(reader.locator('[data-commitment-status]')).toHaveText('Fulfilled');
      await expect(reader.locator('[data-commitment-status]')).toBeFocused();
      expect(f.writes.filter(row => row.method === 'work_entity.commitment.fulfill')).toHaveLength(1);
      // D-343 §10.64 — closed by mistake: open again, on the same page.
      await reader.getByRole('button', { name: 'Reopen', exact: true }).click();
      await expect(reader.locator('[data-commitment-status]')).toHaveText('Open');
      await expect(reader.locator('[data-commitment-status]')).toBeFocused();
      await expect(reader.locator('[data-commitment-notice]')).toHaveText('“Send Maya the revised proposal” is open again.');
      await expect(reader.getByRole('button', { name: 'Reopen', exact: true })).toHaveCount(0);
      expect(f.store.readCommitment('maya-outbound')).toMatchObject({ lifecycle_state: 'pending' });
      await reader.getByRole('button', { name: 'Mark fulfilled', exact: true }).click();
      await expect(reader.locator('[data-commitment-status]')).toHaveText('Fulfilled');
      await reader.getByRole('button', { name: 'Back to commitments', exact: true }).click();
      await expect(listRows(page).filter({ hasText: 'Send Maya the revised proposal' })).toHaveCount(0);
      await expect(page.getByRole('combobox', { name: 'Commitment status', exact: true })).toHaveValue('open');
      await page.getByRole('searchbox', { name: 'Search commitments', exact: true }).fill('');
      await selectView(page, 'inbound', 'all');
      await listRows(page).filter({ hasText: 'Imported promise' }).getByRole('button').click();
      await expect(reader).toContainText('This promise is read-only here.');
      await expect(reader.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
      await expect(reader.getByRole('button', { name: 'Mark fulfilled', exact: true })).toHaveCount(0);
      await expect(reader.getByRole('button', { name: 'Cancel commitment', exact: true, includeHidden: true })).toHaveCount(0);
      expect(f.writes).toHaveLength(5);
    } finally { f.close(); }
  });

  test('Commitment workspace admits cancellation of strict expired promises and blocks pending changes', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    const f = await installCommitmentWorkspaceFixture(page);
    try {
      f.store.stagePendingWrite('commitment', 'maya-outbound', { staged_at: Date.now(), operation: 'update', dirty_fields: ['statement'], state: 'awaiting_verify' });
      f.store.writeCommitment({ ...f.store.readCommitment('maya-inbound')!, lifecycle_state: 'expired', expiry_policy: 'strict_expire' });
      await page.goto(`${HARNESS_URL}?data=contacts#data/commitment`);
      await listRows(page).filter({ hasText: 'Send Maya the revised proposal' }).getByRole('button').click();
      const reader = page.locator('.work-entity-commitment-reader');
      await expect(reader).toContainText('A change is waiting for source confirmation.');
      await expect(reader.getByRole('button', { name: 'Mark fulfilled', exact: true })).toHaveCount(0);
      await expect(reader.getByRole('button', { name: 'Cancel commitment', exact: true, includeHidden: true })).toHaveCount(0);
      await expect(reader.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
      expect(f.writes).toEqual([]);
      await reader.getByRole('button', { name: 'Close', exact: true }).click();
      await selectView(page, 'inbound', 'closed');
      await listRows(page).filter({ hasText: 'Maya will send the signed agreement' }).getByRole('button').click();
      await expect(reader.locator('[data-commitment-status]')).toHaveText('Expired');
      await expect(reader.getByRole('button', { name: 'Mark fulfilled', exact: true })).toHaveCount(0);
      await reader.getByRole('button', { name: 'Edit', exact: true }).click();
      const editor = page.locator('.work-entity-dialog[data-mode="edit"]');
      await expect(editor.getByRole('button', { name: 'Mark fulfilled', exact: true })).toHaveCount(0);
      await expect(editor.getByRole('button', { name: 'Cancel commitment', exact: true })).toBeVisible();
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
      await reader.getByText('More actions', { exact: true }).press('Enter');
      await reader.getByRole('button', { name: 'Cancel commitment', exact: true }).click();
      await expect(reader.locator('[data-commitment-status]')).toHaveText('Cancelled');
      expect(f.writes).toEqual([{ method: 'work_entity.commitment.cancel', args: { id: 'maya-inbound' } }]);
      expect(f.store.readCommitment('maya-inbound')?.lifecycle_state).toBe('cancelled');
    } finally { f.close(); }
  });
});

test('Document contents search continues through saved files and returns from the original viewer with results intact', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await installDocumentSearchFixture(page);
  await page.goto(`${HARNESS_URL}?document-search=1#views/document-search`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const query = page.getByRole('searchbox', { name: 'Search everything' });
  await query.fill('renewal');
  const panel = page.getByRole('region', { name: 'Document contents', exact: true });
  await expect(panel.getByRole('button', { name: 'Search file contents', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__documentSearchDrive.searches)).toEqual([]);
  await panel.getByRole('button', { name: 'Search file contents', exact: true }).click();
  await expect(page.locator('[data-recued-data-action="universal-search-open-record"][data-search-record="renewal-mail"]')).toHaveAccessibleName(/Renewal email/);
  const hits = panel.locator('[data-document-search-file]');
  await expect(hits).toHaveCount(2);
  await expect(panel).toContainText('1 file needs an installed and authorized');
  expect(await page.evaluate(() => window.__documentSearchDrive.searches[1]?.cursor)).toBe('prepare-next');
  await page.screenshot({ path: testInfo.outputPath('document-search-desktop.png'), fullPage: true });
  await hits.first().click();
  const preview = page.getByRole('dialog', { name: 'File preview', exact: true });
  await expect(preview.getByLabel('File text', { exact: true })).toContainText('Read the complete terms before cancelling.');
  await page.goBack();
  await expect(preview).toHaveCount(0);
  await expect(query).toHaveValue('renewal');
  await expect(panel.locator('[data-document-search-file]')).toHaveCount(2);
  await expect(panel.locator('[data-document-search-file]').first()).toBeFocused();
  expect(await page.evaluate(() => window.__documentSearchDrive.searches.length)).toBe(2);
});

test('Document contents search retires a file handoff after the owner changes sources and opens another file', async ({ page }) => {
  await installDocumentSearchFixture(page, false, true);
  await page.goto(`${HARNESS_URL}?document-search=navigation#data/search`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('searchbox', { name: 'Search everything' }).fill('renewal');
  const panel = page.getByRole('region', { name: 'Document contents', exact: true });
  await panel.getByRole('button', { name: 'Search file contents', exact: true }).click();
  await panel.locator('[data-document-search-file]').first().click();
  await page.waitForFunction(() => window.__documentSearchDrive.fileLists.length === 1);
  await page.locator('[data-collection-slug="other"]').click();
  await page.locator('[data-collection-slug="received"]').click();
  const secondFile = `file:${String(2).padStart(32, '0')}`;
  await page.locator(`[data-file-details-id="${secondFile}"]`).click();
  const heading = page.locator('[data-recued-collection-detail-heading]');
  await expect(heading).toHaveText('Service agreement.txt');
  await page.evaluate(() => window.__documentSearchDrive.releaseFiles());
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(await page.evaluate(() => window.__documentSearchDrive.fileGets)).toEqual([secondFile]);
  await expect(heading).toHaveText('Service agreement.txt');
  await expect(page.getByRole('dialog', { name: 'File preview', exact: true })).toHaveCount(0);
});

test('Document contents search on a phone collects an approved result without starting another search', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installDocumentSearchFixture(page, true);
  await page.goto(`${HARNESS_URL}?document-search=held#data/search`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('searchbox', { name: 'Search everything' }).fill('renewal');
  const panel = page.getByRole('region', { name: 'Document contents', exact: true });
  await panel.getByRole('button', { name: 'Search file contents', exact: true }).click();
  await expect(panel).toContainText('waiting for approval');
  const review = panel.getByRole('link', { name: 'Review waiting action (new tab)' });
  await expect(review).toHaveAttribute('href', /#logs\/11111111-2222-4333-8444-555555555555/);
  await review.focus();
  const checks = await page.evaluate(() => window.__documentSearchDrive.checks.length);
  await page.waitForFunction(count => window.__documentSearchDrive.checks.length > count, checks);
  await expect(review).toBeFocused();
  await panel.screenshot({ path: testInfo.outputPath('document-search-phone.png') });
  await page.evaluate(() => window.__documentSearchDrive.approve());
  await expect(panel.locator('[data-document-search-file]')).toHaveCount(2);
  await expect(panel.getByRole('heading', { name: 'Document contents', exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__documentSearchDrive.searches.length)).toBe(1);
  await panel.screenshot({ path: testInfo.outputPath('document-search-phone-results.png') });
  const request = await page.evaluate(() => window.__documentSearchDrive.searches[0]!.request_id);
  expect(await page.evaluate(() => window.__documentSearchDrive.checks)).toContain(request);
});


test('Data recovers a merged contact from current state without repeating an unconfirmed write', async ({ page }, testInfo) => {
  const db = new Database(':memory:');
  const store = createContactStore(db);
  const deps = { contactStore: store };
  let finishWrite: (() => void) | undefined;
  let writes = 0;
  let changeOwnershipAfterWrite = false;
  const desktop = { width: 1280, height: 620 };
  const phone = { width: 390, height: 844 };
  try {
    for (const [email, name] of [['alice.work@example.test', 'Alice Work'], ['alice.personal@example.test', 'Alice Personal'], ['carol@example.test', 'Carol'], ['dave@example.test', 'Dave']]) store.upsertManual({ email: email!, name: name! });
    for (const id of [42, 44, 45, 46, 47, 48]) {
      store.linkPlatformId({ canonical_email: 'alice.personal@example.test', vendor: 'hubspot', platform_id: `person-${id}`, state: 'auto', linked_at: 1, linked_by: 'sync', connection_name: 'work' });
    }
    store.linkPlatformId({ canonical_email: 'carol@example.test', vendor: 'hubspot', platform_id: 'person-43', state: 'auto', linked_at: 1, linked_by: 'sync', connection_name: 'work' });
    for (const [id, email_a, email_b] of [['alice', 'alice.personal@example.test', 'alice.work@example.test'], ['other', 'carol@example.test', 'dave@example.test']]) {
      store.enqueueMergeCandidate({ id: id!, email_a: email_a!, email_b: email_b!, matched_fields: ['name', 'company'], detected_at: id === 'alice' ? 2 : 1, detected_by: 'housekeeping' });
      await handleContactMergeConfirm(deps, { candidate_ids: [id!], survivor_email: email_b! });
    }
    await page.exposeFunction('__contactRecoveryRpc', async (method: string, raw: unknown) => {
      try {
        if (method === 'contact.merge.list') return { result: await handleContactMergeList(deps, { ...(raw as Parameters<typeof handleContactMergeList>[1]), limit: 1 }) };
        if (method === 'contact.get') return { result: { contact: store.get((raw as { email: string }).email) } };
        if (method === 'contact.merge.split_preview') {
          try { return { result: store.inspectMergeSplit(raw as { merged_email: string; other_email?: string }) }; }
          catch (value) { return { error: { code: 'conflict', message: (value as Error).message } }; }
        }
        if (method === 'contact.merge.split') {
          writes++;
          if (writes > 1) await new Promise<void>(resolve => { finishWrite = resolve; });
          try {
            await handleContactMergeSplit(deps, raw as ContactMergeSplitRequest);
            if (changeOwnershipAfterWrite) store.linkPlatformId({ canonical_email: 'dave@example.test', vendor: 'hubspot', platform_id: 'person-43', state: 'confirmed', linked_at: 1, linked_by: 'concurrent-owner' });
            // The write committed, but its reply was lost. The UI must verify by reading.
            return { error: { code: 'unavailable', message: 'Reply interrupted after commit.' } };
          } catch (value) { return { error: { code: 'conflict', message: (value as Error).message } }; }
        }
        return null;
      } catch (value) { return { error: { code: 'internal', message: String(value) } }; }
    });
    await page.addInitScript(() => {
      Object.assign(window, { __connectionsFixture: async (method: string, args: unknown) => {
        if (!['contact.merge.list', 'contact.get', 'contact.merge.split_preview', 'contact.merge.split'].includes(method)) return undefined;
        const result = await (window as unknown as { __contactRecoveryRpc(method: string, args: unknown): Promise<unknown> }).__contactRecoveryRpc(method, args);
        return result ?? undefined;
      } });
    });
    await page.setViewportSize(phone);
    await page.goto(`${HARNESS_URL}?data=contacts#data/contact/scan`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.evaluate(() => window.__app.setHash('#data/contact/scan'));
    await page.getByRole('button', { name: 'Merged history', exact: true }).click();
    const recovery = page.getByRole('region', { name: 'Contact merge recovery' });
    await expect(recovery.getByRole('heading', { name: 'Merged history' })).toBeFocused();
    await expect(recovery.getByRole('button', { name: 'Load more merges' })).toBeVisible();
    await recovery.getByRole('button', { name: 'Load more merges' }).click();
    const review = () => recovery.locator('.contact-merge-history li').filter({ hasText: 'alice.personal@example.test' }).getByRole('button', { name: 'Review separation' });
    const decision = recovery.getByRole('complementary', { name: 'Separation decision', exact: true });
    const keep = decision.getByRole('button', { name: 'Keep merged', exact: true });
    const separate = decision.getByRole('button', { name: 'Separate contacts', exact: true });
    const owner = (id: number) => recovery.getByRole('combobox', { name: `HubSpot · work · person-${id}`, exact: true });
    await review().click();
    await expect(recovery.getByRole('heading', { name: 'Review separation' })).toBeFocused();
    await expect(owner(42)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('contact-merge-recovery-phone.png'), fullPage: true });
    await separate.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('contact-merge-recovery-phone-actions.png'), fullPage: true });
    await page.setViewportSize(desktop);
    await recovery.getByRole('heading', { name: 'Review separation' }).scrollIntoViewIfNeeded();
    await expect(keep).toBeInViewport({ ratio: 1 });
    await expect(separate).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath('contact-merge-recovery-desktop.png'), fullPage: true });
    await owner(48).scrollIntoViewIfNeeded();
    await expect(owner(48)).toBeInViewport({ ratio: 1 });
    await expect(keep).toBeInViewport({ ratio: 1 });
    await expect(separate).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath('contact-merge-recovery-desktop-actions.png'), fullPage: true });
    await keep.click();
    expect(writes).toBe(0);
    await review().click();
    store.upsertManual({ email: 'alice.work@example.test', name: 'Alice corrected after preview' });
    await separate.click();
    await expect(recovery.getByRole('alert')).toContainText('changed since the preview');
    expect(store.get('alice.personal@example.test')!.merged_into).toBe('alice.work@example.test');
    await review().click();
    await owner(42).selectOption('alice.personal@example.test');
    await owner(48).selectOption('alice.personal@example.test');
    await page.setViewportSize(phone);
    await expect(owner(42)).toHaveValue('alice.personal@example.test');
    await expect(owner(48)).toHaveValue('alice.personal@example.test');
    await page.setViewportSize(desktop);
    await separate.click();
    await expect(recovery.getByRole('button', { name: 'Separating…' })).toBeDisabled();
    await page.setViewportSize(phone);
    await expect(page.getByRole('combobox', { name: 'Collection', exact: true })).toBeDisabled();
    await page.getByRole('combobox', { name: 'Collection', exact: true }).evaluate(select => { (select as HTMLSelectElement).value = 'task'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await expect(page.getByRole('combobox', { name: 'Collection', exact: true })).toHaveValue('contact');
    await keep.dispatchEvent('click');
    await page.locator(`[${DATA_TAB}="task"]`).dispatchEvent('click');
    await expect(page.getByRole('heading', { name: 'Merged contacts', exact: true })).toBeVisible();
    await recovery.getByRole('button', { name: 'Separating…' }).dispatchEvent('click');
    await expect.poll(() => !!finishWrite).toBe(true);
    finishWrite!();
    await expect(recovery.getByRole('heading', { name: 'Contacts are separate' })).toBeFocused();
    await expect(recovery.getByRole('alert')).toHaveCount(0);
    expect(writes).toBe(2); // One stale refusal, then one committed write; no automatic retry.
    expect(store.lookupPlatformLink('hubspot', 'person-42')).toBe('alice.personal@example.test');
    expect(store.lookupPlatformLink('hubspot', 'person-48')).toBe('alice.personal@example.test');
    expect(store.lookupPlatformLink('hubspot', 'person-44')).toBe('alice.work@example.test');
    expect(store.isPairRejected('alice.personal@example.test', 'alice.work@example.test')).toBe(true);
    expect(store.get('alice.work@example.test')!.name).toBe('Alice corrected after preview');
    await expect(recovery.getByRole('link', { name: 'Alice corrected after preview' })).toBeVisible();
    await recovery.getByRole('button', { name: 'Back to merged history' }).click();
    await recovery.locator('.contact-merge-history li').filter({ hasText: 'carol@example.test' }).getByRole('button', { name: 'Review separation' }).click();
    await recovery.getByRole('combobox').selectOption('carol@example.test');
    changeOwnershipAfterWrite = true; finishWrite = undefined;
    await recovery.getByRole('button', { name: 'Separate contacts', exact: true }).click();
    await expect.poll(() => !!finishWrite).toBe(true); finishWrite!();
    await expect(recovery.getByRole('heading', { name: 'Contacts are separate' })).toBeFocused();
    await expect(recovery.getByRole('alert')).toContainText('ownership no longer matches your choices');
    expect(writes).toBe(3); // Readback never retries a competing ownership change.
    await recovery.getByRole('button', { name: 'Back to merged history' }).click();
    await review().click();
    await recovery.getByRole('link', { name: 'Alice Personal', exact: true }).click();
    await expect(page.locator(`[${DATA_CONTACT_DETAIL_HEADING}]`)).toHaveText('Alice Personal');
  } finally { finishWrite?.(); db.close(); }
});
