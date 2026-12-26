import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, test, type BrowserContext } from '@playwright/test';
import {
  DAY_MS, RECUED_BUILTIN_SOURCE_ID, WORK_ENTITY_KINDS,
  type NoteProcedureAcknowledgment, type NoteProcedureApproveRequest, type NoteProcedureReadRequest, type NoteShareCreateRequest,
} from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createInboundFileCollection } from '../../../backend/server/src/collections/file/inbound-file-collection.js';
import { createCollectionRegistry } from '../../../backend/server/src/collections/registry.js';
import { createFileDownloadLinks } from '../../../backend/server/src/file-download-links.js';
import { readFileVersionText } from '../../../backend/server/src/file-version-text.js';
import { createFileDownloadHandler } from '../../../backend/server/src/ports/reception/handlers/file-download.js';
import { createProcedureAcknowledgments } from '../../../backend/server/src/procedure-acknowledgments.js';
import { createProcedureAcknowledgmentHandler } from '../../../backend/server/src/ports/reception/handlers/procedure-acknowledgment.js';
import { lookupReceptionStaticAsset } from '../../../backend/server/src/ports/reception/static-assets.js';
import { createAnnotationStore } from '../../../backend/server/src/storage/annotation-store.js';
import { createEncryptedBlobStore } from '../../../backend/server/src/storage/blob-store.js';
import { ensureReceptionSchema } from '../../../backend/server/src/storage/reception-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../../../backend/server/src/work-entity-crud-handler.js';
import { createNoteFiles } from '../../../backend/server/src/work-entity-files.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { handleWorkEntitySourceList } from '../../../backend/server/src/work-entity-source-handler.js';
import type { WsClient } from '../../../backend/server/src/ws-server.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { createLoopbackTlsOptions } from './helpers/loopback-tls.js';
import { showSecretLink } from './helpers/secret-link.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 560 } });

test('emails the approved procedure, records explicit acknowledgment and resends only to selected pending recipients', async ({ page, browser }) => {
  const temporary = mkdtempSync(join(tmpdir(), 'recued-procedure-acknowledgments-'));
  const db = new Database(':memory:');
  const bus = createWarehouseEventBus();
  let server: HttpsServer | undefined;
  let guestContext: BrowserContext | undefined;
  try {
    server = createHttpsServer(createLoopbackTlsOptions(temporary));
    ensureWorkEntitySchema(db);
    const store = createWorkEntityStore(db), resolver = createWorkEntityResolver(store);
    const source_id = RECUED_BUILTIN_SOURCE_ID('note');
    for (const kind of WORK_ENTITY_KINDS) store.registerSource({
      id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued', write_capable: true,
    });
    const approvedText = 'Record the part number on each return.';
    const draftText = 'Working draft with different instructions.';
    const note = store.writeNote({ id: 'returns-note', source_id, title: 'Shift returns procedure', body: approvedText });
    const seen = store.noteProcedures.review({ note_id: note.id });
    store.noteProcedures.approve({
      note_id: note.id, expected_revision: seen.draft.revision, expected_approval_id: null,
      review_on: new Date(Date.now() + 7 * DAY_MS).toISOString().slice(0, 10), time_zone: 'UTC',
    }, 'fixture-owner');
    store.writeNote({ id: note.id, source_id, title: note.title, body: draftText });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const listener = server.address();
    if (!listener || typeof listener === 'string') throw new Error('Guest listener is unavailable.');
    const base = 'https://127.0.0.1:' + listener.port;
    const invitations: Array<{ email: string; url: string }> = [];
    let emailCode = '';
    const service = createProcedureAcknowledgments({
      db, procedures: store.noteProcedures, getPepper: () => Buffer.alloc(32, 5),
      now: Date.now, getShareBaseUrl: () => base, isPaused: () => false,
      mailer: {
        senders: () => [{ slug: 'studio', email: 'studio@example.test' }],
        senderIdentity: slug => slug === 'studio' ? 'fixture-connection' : null,
        sendInvitation: async (recipient, url, _attempt, check) => { check(); invitations.push({ email: recipient.email, url }); },
        sendCode: async (recipient, code, check) => {
          check();
          expect(recipient.email).toBe('maya@example.test');
          emailCode = code;
        },
      },
    });
    const serve = createProcedureAcknowledgmentHandler(service, {
      now: Date.now, isPaused: () => false, trustProxy: false, retryAfterSeconds: () => undefined,
    });
    server.on('request', (req, res) => {
      const asset = lookupReceptionStaticAsset((req.url ?? '').split('?')[0]!);
      if (asset) {
        res.writeHead(200, { 'content-type': asset.content_type });
        res.end(asset.bytes);
      } else void serve(req, res);
    });
    const dispatchers = createWorkEntityDispatchers({ store, resolver, bus });
    const handlers = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, procedureAcknowledgments: service })!.handlers;
    const owner: WsClient = { ws: null, realm: 'local', instance_id: 'fixture-owner',
      client_kind: 'webclient', display_name: 'Owner', connected_at: 0 };
    await page.exposeFunction('__procedureRpc', async (method: string, input: never) => {
      if (method === 'work_entity.source.list') return { result: await handleWorkEntitySourceList({ resolver }) };
      const handler = handlers[method as keyof typeof handlers];
      if (!handler) return undefined;
      try {
        return { result: await handler(input, owner) };
      } catch (error) {
        return { error: { code: (error as { code?: string }).code ?? 'unavailable',
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, {
      __connectionsFixture: (method: string, input: unknown) =>
        (window as unknown as { __procedureRpc(method: string, input: unknown): Promise<unknown> }).__procedureRpc(method, input),
    }));
    await page.goto(HARNESS_URL + '?journey=verification#data/note/' + note.id + '/procedure');
    const manage = page.getByRole('region', { name: 'Approved text' }).getByRole('button', { name: 'Manage acknowledgments' });
    await manage.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Procedure acknowledgments' });
    await dialog.getByLabel('New recipient emails').fill('maya@example.test\nalex@example.test');
    const send = dialog.getByRole('button', { name: 'Email requests' });
    const close = dialog.getByRole('button', { name: 'Close' });
    await expect(send).toBeInViewport({ ratio: 1 });
    await expect(close).toBeInViewport({ ratio: 1 });
    await send.click();
    await expect(dialog.getByText('0 of 2 acknowledged')).toBeVisible();
    await service.deliver();
    expect(invitations).toHaveLength(2);

    guestContext = await browser.newContext({ viewport: { width: 390, height: 560 }, ignoreHTTPSErrors: true });
    const guest = await guestContext.newPage();
    await guest.goto(invitations.find(item => item.email === 'maya@example.test')!.url);
    await expect(guest.getByText(approvedText)).toHaveCount(0);
    await guest.getByRole('button', { name: 'Email a code' }).click();
    await guest.getByLabel('Verification code').fill(emailCode);
    await guest.getByRole('button', { name: 'Verify code' }).click();
    await expect(guest.getByText(approvedText)).toBeVisible();
    await expect(guest.getByText(draftText)).toHaveCount(0);
    const refresh = dialog.getByRole('button', { name: 'Refresh status' });
    await refresh.click();
    await expect(dialog.getByText('0 of 2 acknowledged')).toBeVisible();
    await guest.getByRole('button', { name: 'Acknowledge', exact: true }).click();
    await expect(guest.getByText('Acknowledgment recorded.')).toBeVisible();
    await guest.close();
    await refresh.click();
    await expect(dialog.getByText('1 of 2 acknowledged')).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: /maya@example.test/ })).toHaveCount(0);
    await dialog.getByRole('checkbox', { name: /alex@example.test/ }).check();
    await dialog.getByRole('button', { name: 'Resend selected' }).click();
    await expect(dialog.getByText('Requests queued for sending.')).toBeVisible();
    await service.deliver();
    expect(invitations.filter(row => row.email === 'alex@example.test')).toHaveLength(2);
    expect(invitations.filter(row => row.email === 'maya@example.test')).toHaveLength(1);
    await close.click();
    await expect(manage).toBeFocused();
  } finally {
    try {
      await guestContext?.close();
    } finally {
      server?.closeAllConnections();
      const listener = server;
      try {
        if (listener?.listening) await new Promise<void>((resolve, reject) => listener.close(err => err ? reject(err) : resolve()));
      } finally {
        db.close();
        rmSync(temporary, { recursive: true, force: true });
      }
    }
  }
});

test('keeps a selected procedure recipient in view and preserves the request draft through a status refresh', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const now = Date.parse('2026-12-07T12:00:00Z');
  const note_id = 'status-refresh-procedure';
  const approval_id = '60fecbde-36b2-4fbf-988e-520ed5032011';
  const title = 'Equipment handover procedure';
  const body = 'Record the equipment condition at shift handover.';
  const approval = {
    note_id, approval_id, title, body, approved_at: now - DAY_MS, state: 'current',
    expires_at: now + 28 * DAY_MS, review_on: '2027-01-04',
  };
  const recipients: NoteProcedureAcknowledgment[] = Array.from({ length: 24 }, (_, index) => ({
    id: 'shift-lead-' + (index + 1), email: `shift-lead-${index + 1}@example.test`,
    requested_at: now - DAY_MS, expires_at: now + DAY_MS, acknowledged_at: index < 4 ? now - 1000 : null, delivery: 'sent',
  }));
  let reads = 0;
  let writes = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await page.clock.setFixedTime(new Date(now));
    await page.exposeFunction('__procedureStatusFixture', async (method: string) => {
      if (method === 'work_entity.note.procedures.read') return { result: {
        approval, current_approval_id: approval_id, acknowledgments_available: true, draft: { title, body, revision: 'reviewed' },
      } };
      if (method === 'work_entity.note.procedures.acknowledgments.send') {
        writes++;
        return { error: { code: 'unavailable', message: 'This fixture only reads recipient status.' } };
      }
      if (method !== 'work_entity.note.procedures.acknowledgments.list') return undefined;
      const initial = ++reads === 1;
      if (!initial) await held;
      return { result: {
        recipients: initial ? recipients : recipients.map((row, index) => index === 4 ? { ...row, acknowledged_at: now } : row),
        history: [], senders: [{ slug: 'studio', email: 'studio@example.test' }], revision_state: 'current', can_send: true,
      } };
    });
    await page.addInitScript(() => Object.assign(window, {
      __connectionsFixture: (method: string) => (window as unknown as { __procedureStatusFixture(method: string): Promise<unknown> })
        .__procedureStatusFixture(method),
    }));
    await page.goto(HARNESS_URL + '?journey=verification#data/note/' + note_id + '/procedure');
    await page.getByRole('button', { name: 'Manage acknowledgments', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Procedure acknowledgments', exact: true });
    const roster = dialog.getByRole('region', { name: 'Recipients', exact: true });
    const compose = dialog.getByRole('region', { name: 'New requests', exact: true });
    const draft = compose.getByLabel('New recipient emails', { exact: true });
    await draft.fill('next-shift-lead@example.test');
    await expect(compose.getByRole('button', { name: 'Email requests', exact: true })).toBeEnabled();
    const recipient = roster.getByRole('checkbox', { name: /^shift-lead-23@example\.test/ });
    await recipient.check();
    await expect(recipient).toBeInViewport({ ratio: 1 });
    await expect(roster.getByRole('button', { name: 'Resend selected', exact: true })).toBeEnabled();

    const refresh = dialog.getByRole('button', { name: 'Refresh status', exact: true });
    await refresh.click();
    await expect(refresh).toBeDisabled();
    release();
    await expect(dialog.getByText('5 of 24 acknowledged', { exact: true })).toBeVisible();
    await expect(recipient).toBeChecked();
    await expect(recipient).toBeInViewport({ ratio: 1 });
    await expect(draft).toHaveValue('next-shift-lead@example.test');
    await expect(refresh).toBeFocused();
    expect(reads).toBe(2);
    expect(writes).toBe(0);
  } finally { release(); }
});

test('compares procedure passages and requires a fresh review after the draft changes', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  const db = new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const store = createWorkEntityStore(db);
    const source_id = RECUED_BUILTIN_SOURCE_ID('note');
    store.registerSource({ id: source_id, top_tier_kind: 'note', source_kind: 'builtin',
      source_label: 'Recued', write_capable: true });
    const title = 'Project handoff procedure';
    const opening = Array.from({ length: 12 }, (_, index) => `Section ${index + 1}\nRecord the owner and confirm the handoff is ready.\n\n`).join('');
    const removed = 'Send a paper copy.';
    const oldDeadline = 'Send the receipt within one business day.';
    const changedDeadline = 'Send the receipt within four business hours.';
    const refreshedDeadline = 'Send the receipt within two business hours.';
    const approvedBody = opening + `${removed}\nVerify the recipient.\n${oldDeadline}\nFile the receipt.`;
    const draftBody = approvedBody.replace(removed + '\n', '').replace(oldDeadline, changedDeadline);
    const note = store.writeNote({ id: 'project-handoff', source_id, title, body: approvedBody });
    const reviewDate = new Date(Date.now() + 14 * DAY_MS).toISOString().slice(0, 10);
    const previous = store.noteProcedures.approve({ note_id: note.id, expected_approval_id: null,
      expected_revision: store.noteProcedures.review({ note_id: note.id }).draft.revision,
      review_on: reviewDate, time_zone: 'UTC' }, 'fixture-owner');
    store.writeNote({ id: note.id, source_id, title, body: draftBody });
    const reviewed = store.noteProcedures.review({ note_id: note.id });
    const approvals: NoteProcedureApproveRequest[] = [];
    const reads: NoteProcedureReadRequest[] = [];
    await page.exposeFunction('__procedureReviewRpc', (method: string, input: NoteProcedureReadRequest | NoteProcedureApproveRequest) => {
      try {
        if (method === 'work_entity.note.procedures.read') {
          reads.push(input);
          return { result: store.noteProcedures.review(input) };
        }
        if (method === 'work_entity.note.procedures.approve' && 'expected_revision' in input) {
          approvals.push(input);
          return { result: store.noteProcedures.approve(input, 'fixture-owner') };
        }
        return undefined;
      } catch (error) {
        return { error: { code: (error as { code?: string }).code ?? 'unavailable',
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, {
      __connectionsFixture: (method: string, input: unknown) =>
        (window as unknown as { __procedureReviewRpc(method: string, input: unknown): Promise<unknown> }).__procedureReviewRpc(method, input),
    }));
    const reviewUrl = HARNESS_URL + '?journey=verification#data/note/' + note.id + '/procedure';
    await page.goto(reviewUrl);
    const panel = page.getByRole('region', { name: 'Note procedure' });
    const approved = panel.getByRole('region', { name: 'Approved text' });
    const working = panel.getByRole('region', { name: 'Working copy' });
    const approve = panel.getByRole('button', { name: 'Approve this revision', exact: true });
    const date = panel.getByLabel('Review by', { exact: true });
    await expect(working.locator('pre')).toBeVisible();
    expect(await approved.locator('pre').textContent()).toBe(approvedBody);
    expect(await working.locator('pre').textContent()).toBe(draftBody);
    await expect(date).toBeInViewport({ ratio: 1 });
    await expect(approve).toBeInViewport({ ratio: 1 });
    await working.getByRole('button', { name: 'Jump to first change' }).press('Enter');
    await expect(approved.locator('mark').filter({ hasText: removed })).toBeFocused();
    await expect(approved.getByRole('heading', { name: 'Current procedure' })).toBeInViewport({ ratio: 1 });
    await expect(working.getByRole('heading', { name: 'Working copy' })).toBeInViewport({ ratio: 1 });
    await expect(approved.locator('mark').filter({ hasText: oldDeadline })).toBeInViewport({ ratio: 1 });
    await expect(working.locator('mark').filter({ hasText: changedDeadline })).toBeInViewport({ ratio: 1 });
    await expect(approve).toBeInViewport({ ratio: 1 });

    await date.fill(reviewDate);
    store.writeNote({ id: note.id, source_id, title, body: draftBody.replace(changedDeadline, refreshedDeadline) });
    await approve.press('Enter');
    const reload = panel.getByRole('button', { name: 'Reload for review', exact: true });
    await expect(reload).toBeFocused();
    await expect(panel.getByRole('alert')).toBeInViewport({ ratio: 1 });
    await expect(date).toHaveValue(reviewDate);
    await expect(approve).toBeDisabled();
    await expect(working.locator('mark').filter({ hasText: changedDeadline })).toBeInViewport({ ratio: 1 });
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ expected_revision: reviewed.draft.revision, expected_approval_id: previous.approval_id, review_on: reviewDate });
    expect(store.noteProcedures.review({ note_id: note.id }).current_approval_id).toBe(previous.approval_id);

    await page.setViewportSize({ width: 390, height: 640 });
    await expect(reload).toBeFocused();
    await expect(date).toHaveValue(reviewDate);
    await page.setViewportSize(desktop);
    await reload.press('Enter');
    await expect(working.locator('mark').filter({ hasText: refreshedDeadline })).toHaveCount(1);
    await expect(date).toHaveValue(reviewDate);
    await expect(approve).toBeEnabled();
    expect(approvals).toHaveLength(1);
    expect(reads).toEqual([{ note_id: note.id }, { note_id: note.id }]);
    const refreshed = store.noteProcedures.review({ note_id: note.id });
    await approve.press('Enter');
    await expect(panel.getByRole('status')).toHaveText('Procedure approved.');
    await expect(working).toHaveCount(0);
    expect(approvals).toHaveLength(2);
    expect(approvals[1]).toMatchObject({ expected_revision: refreshed.draft.revision, expected_approval_id: previous.approval_id, review_on: reviewDate });
    expect(store.noteProcedures.review({ note_id: note.id }).approval?.body).toContain(refreshedDeadline);

    await page.goto(reviewUrl + '/' + previous.approval_id);
    await expect(approved.getByRole('heading', { name: 'Previous approval' })).toBeVisible();
    expect(await approved.locator('pre').textContent()).toBe(approvedBody);
    await expect(approve).toHaveCount(0);
  } finally {
    db.close();
  }
});

test('shares a reviewed note after a lost reply, compares its frozen copy and replaces it with explicit revocation', async ({ page, context }) => {
  const temp = mkdtempSync(join(tmpdir(), 'recued-note-share-e2e-'));
  const db = new Database(':memory:');
  const bus = createWarehouseEventBus();
  const server = createServer();
  try {
    ensureWorkEntitySchema(db);
    ensureReceptionSchema(db);
    const store = createWorkEntityStore(db), resolver = createWorkEntityResolver(store);
    const source_id = RECUED_BUILTIN_SOURCE_ID('note');
    for (const kind of WORK_ENTITY_KINDS) store.registerSource({
      id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued', write_capable: true,
    });
    const text = 'Signed handover.\n\n' + 'Confirm the shift checklist.\n\n'.repeat(25);
    const note = store.writeNote({ id: 'shift-note', source_id, title: 'Friday handover', body: text }, 1000);
    const address = { note_id: note.id, note_created_at: note.created_at };
    const blobs = createEncryptedBlobStore(join(temp, 'cas'), () => new Uint8Array(32).fill(6));
    const files = createInboundFileCollection({ db, bus, blobs, slug: 'received',
      gate: createStorageGate({ quota: 1_000_000, reservePct: 10, surface: 'collection:file:received' }) });
    const lifecycle = files.attachmentLifecycle!;
    const registry = createCollectionRegistry();
    registry.register(files);
    const noteFiles = createNoteFiles({ db, store, links: createAnnotationStore({ db, blobs }), files: lifecycle })!;
    for (const filename of ['Signed handover.txt', 'Working notes.txt']) {
      const { record_id: file_id } = await files.ingest({ bytes: Buffer.from(filename), filename, mime_type: 'text/plain',
        origin: 'webclient_upload', source_id: filename, scan_status: 'clean' });
      noteFiles.attach({ ...address, file_id, selection_revision: lifecycle.selection(file_id).selection_revision });
    }
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const listener = server.address();
    if (!listener || typeof listener === 'string') throw new Error('Guest listener is unavailable.');
    const shares = createFileDownloadLinks({ db, blobs, getFiles: () => lifecycle, getPepper: () => Buffer.alloc(32, 5),
      now: Date.now, getShareBaseUrl: () => 'http://127.0.0.1:' + listener.port,
      auditLog: { logActivity: async () => {} }, notes: { read: store.readNote, listFiles: noteFiles.list } });
    const serve = createFileDownloadHandler(shares, { retryAfterSeconds: () => undefined, isPaused: () => false });
    server.on('request', (req, res) => {
      const asset = lookupReceptionStaticAsset((req.url ?? '').split('?')[0]!);
      if (asset) {
        res.writeHead(200, { 'content-type': asset.content_type });
        res.end(asset.bytes);
      } else void serve(req, res);
    });
    const dispatchers = createWorkEntityDispatchers({ store, resolver, bus });
    const handlers = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, noteShares: shares })!.handlers;
    const owner: WsClient = { ws: null, realm: 'local', instance_id: 'note-share-browser',
      client_kind: 'webclient', display_name: 'Owner', connected_at: 0 };
    const writes: NoteShareCreateRequest[] = [];
    await page.exposeFunction('__noteShareRpc', async (method: string, input: never) => {
      if (method === 'collection.listInstances') return { result: { instances: [{ platform: 'file', slug: 'received',
        adapter_type: 'received', auth_state: 'healthy', last_synced_at: Date.now(),
        caps: { read: 'yes', write: 'no', delete: 'no', watch: 'none', mirror: 'full', auth: 'none', path_style: 'posix' } }] } };
      if (method === 'collection.list') return { result: { records: files.list({ platform: 'file', slug: 'received', limit: 100 }) } };
      if (method === 'data.file.download_links.list_active') return { result: shares.listActive(input) };
      if (method === 'data.file.usage') return { result: lifecycle.preview((input as { record_id: string }).record_id) };
      if (method === 'data.file.versions.text') return { result: await readFileVersionText(input,
        { files: lifecycle, read: { registry, blobs }, conversions: undefined }, owner) };
      if (method === 'work_entity.source.list') return { result: await handleWorkEntitySourceList({ resolver, noteSharingAvailable: true }) };
      const handler = handlers[method as keyof typeof handlers];
      if (!handler) return undefined;
      try {
        if (method === 'work_entity.note.share.create') writes.push(input);
        const result = await handler(input, owner);
        if (method === 'work_entity.note.share.create' && writes.length === 1)
          return { error: { code: 'timeout', message: 'The create reply was lost.' } };
        return { result };
      } catch (error) {
        return { error: { code: (error as { code?: string }).code ?? 'unavailable',
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, {
      __connectionsFixture: (method: string, input: unknown) =>
        (window as unknown as { __noteShareRpc(method: string, input: unknown): Promise<unknown> }).__noteShareRpc(method, input),
    }));
    await page.goto(HARNESS_URL + '?journey=verification#data/note/' + note.id);
    const share = page.locator('.work-entity-note-reader').getByRole('button', { name: 'Share a copy', exact: true });
    await share.click();
    const dialog = page.getByRole('dialog', { name: 'Share a copy', exact: true });
    await expect(dialog.getByRole('region', { name: 'Guest preview' })).toContainText('Signed handover.');
    const signed = dialog.getByRole('checkbox', { name: /^Signed handover\.txt/ });
    const working = dialog.getByRole('checkbox', { name: /^Working notes\.txt/ });
    await expect(working).not.toBeChecked();
    await signed.check();
    const create = dialog.getByRole('button', { name: 'Create link', exact: true });
    await expect(create).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
    await create.click();
    await expect(dialog.getByRole('alert')).toContainText('Retry to check whether the link was created.');
    await expect(signed).toBeDisabled();
    await dialog.getByRole('button', { name: 'Retry create link', exact: true }).click();
    const link = dialog.getByRole('textbox', { name: 'Share link' });
    await expect(link).toBeFocused();
    const url = await showSecretLink(link, dialog.getByRole('button', { name: 'Show the link', exact: true }));
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(share).toBeFocused();

    store.writeNote({ ...store.readNote(note.id)!, body: 'New private revision.' }, 2000);
    const guest = await context.newPage();
    await guest.goto(url);
    await expect(guest.getByRole('heading', { name: 'Friday handover', exact: true })).toBeVisible();
    await expect(guest.locator('article')).toHaveText(/Signed handover/);
    await expect(guest.locator('article')).toHaveCSS('white-space', 'pre-wrap');
    await expect(guest.locator('article')).not.toContainText('New private revision.');
    const download = await guest.getByRole('link', { name: 'Signed handover.txt' }).getAttribute('href');
    await expect(guest.getByRole('link', { name: 'Working notes.txt' })).toHaveCount(0);
    const downloadUrl = new URL(download!, url).href;
    expect(await (await guest.request.get(downloadUrl)).text()).toBe('Signed handover.txt');

    const record_id = files.list({ platform: 'file', slug: 'received', limit: 10 })
      .find(file => file.hot_fields.filename === 'Signed handover.txt')!.record_id;
    const update = Buffer.from('Updated instructions');
    await files.updateLibraryFile!({ record_id, revision: lifecycle.preview(record_id).version_history!.revision,
      mode: 'add_version' }, { upload_id: crypto.randomUUID(), filename: 'Updated handover.txt', mime_type: 'text/plain',
      content_hash: await blobs.put(update), size_bytes: update.length }, () => {});
    noteFiles.detach({ ...address, link_id: writes[0]!.attachment_ids[0]! });
    await page.goto(HARNESS_URL + '?journey=verification#data/files');
    await page.getByLabel('More file actions', { exact: true }).click();
    await page.getByRole('button', { name: 'Active download links', exact: true }).click();
    const inventory = page.getByRole('dialog', { name: 'Active download links', exact: true });
    const row = inventory.getByRole('button', { name: /Note · Friday handover Text changed/ });
    await expect(row).toContainText('1 file to review');
    await row.click();
    await inventory.getByRole('button', { name: 'Compare copy' }).click();
    const comparison = page.getByRole('dialog', { name: 'Compare shared copy' });
    await expect(comparison.getByRole('region', { name: 'Guest copy' }).locator('mark')).toContainText('Signed handover.');
    const saved = comparison.getByRole('region', { name: 'Saved note' });
    await expect(saved.locator('mark')).toContainText('New private revision.');
    const guestFiles = comparison.getByRole('region', { name: 'Guest attachments' });
    await comparison.getByRole('button', { name: /Review guest attachments/ }).click();
    await expect(guestFiles).toBeFocused();
    await expect(guestFiles).toContainText('Signed handover.txt');
    await expect(guestFiles).toContainText('No longer attached');
    await expect(guestFiles).not.toContainText('Working notes.txt');
    const compareFile = guestFiles.getByRole('button', { name: 'Compare versions of Signed handover.txt' });
    await compareFile.click();
    const versions = page.getByRole('dialog', { name: 'Compare versions', exact: true });
    await versions.getByRole('button', { name: 'Compare text' }).click();
    const changes = versions.getByRole('region', { name: 'Text changes' });
    await expect(changes).toContainText('− Signed handover.txt');
    await expect(changes).toContainText('+ Updated instructions');
    await versions.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(compareFile).toBeFocused();
    const prepare = comparison.getByRole('button', { name: 'Prepare replacement' });
    await expect(prepare).toBeInViewport({ ratio: 1 });
    await prepare.click();
    const replacement = page.getByRole('dialog', { name: 'Share a replacement' });
    const publish = replacement.getByRole('button', { name: 'Create replacement link' });
    await replacement.getByRole('checkbox', { name: /^Working notes/ }).check();
    store.writeNote({ ...store.readNote(note.id)!, body: 'Public handover update.' }, 3000);
    await publish.click();
    await expect(saved.locator('mark')).toContainText('Public handover update.');
    await prepare.click();
    await expect(replacement.getByRole('checkbox', { name: /^Working notes/ })).not.toBeChecked();
    await publish.click();
    const newUrl = await showSecretLink(replacement.getByRole('textbox', { name: 'Share link' }),
      replacement.getByRole('button', { name: 'Show the link' }));
    expect(newUrl).not.toBe(url);
    expect(await (await guest.request.get(downloadUrl)).text()).toBe('Signed handover.txt');
    await guest.goto(newUrl);
    await expect(guest.locator('article')).toHaveText('Public handover update.');
    await expect(guest.getByRole('link')).toHaveCount(0);
    await replacement.getByRole('button', { name: 'Revoke previous link' }).click();
    await expect(replacement.getByRole('status')).toContainText('Link revoked.');
    expect((await guest.request.get(url)).status()).toBe(404);
    expect((await guest.request.get(downloadUrl)).status()).toBe(404);
    expect((await guest.request.get(newUrl)).status()).toBe(200);
    await replacement.getByRole('button', { name: 'Close' }).click();
    await expect(inventory.getByRole('button', { name: /Note · Friday handover Text matches/ })).toBeVisible();
    await expect(row).toHaveCount(0);
    await page.goto(HARNESS_URL + '?journey=verification#data/note/' + note.id);
    await share.click();
    await dialog.getByRole('button', { name: 'Compare copy' }).click();
    await expect(comparison).toContainText('The note title and text match.');
    await comparison.getByRole('button', { name: 'Revoke link', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Link revoked.');
    expect((await guest.request.get(newUrl)).status()).toBe(404);
    await guest.close();
  } finally {
    server.closeAllConnections(); server.close();
    bus.dispose(); db.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
