import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { assetDateAt, RpcError, type FileAttachmentListRequest, type YoursCommand, type YoursSnapshot,
  type YoursKitReservationReviewRequest, type YoursReadRequest } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createInboundFileCollection } from '../../../backend/server/src/collections/file/inbound-file-collection.js';
import { createAssetContentsCheckStore } from '../../../backend/server/src/storage/asset-contents-check-store.js';
import { createAssetLoanStore } from '../../../backend/server/src/storage/asset-loan-store.js';
import { createBlobStore } from '../../../backend/server/src/storage/blob-store.js';
import { createContactStore } from '../../../backend/server/src/storage/contact-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../../../backend/server/src/work-entity-source-boot.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 580 }, timezoneId: 'UTC' });

test('returns a damaged kit part, moves the next booking, and records the recheck', async ({ page }) => {
  const db = new Database(':memory:');
  const folder = mkdtempSync(join(tmpdir(), 'repair-hold-browser-'));
  const now = () => Date.parse('2026-12-06T16:00Z');
  const blobs = createBlobStore(folder);
  const files = createInboundFileCollection({ db, blobs, slug: 'received', now, bus: createWarehouseEventBus(),
    gate: createStorageGate({ quota: 1024 * 1024, reservePct: 10, surface: 'collection:file:received' }) });
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  const checks = createAssetContentsCheckStore(db, work);
  const borrower = createContactStore(db).upsertManual({ email: 'ana@example.test', name: 'Ana' });
  const dayAt = (at: number) => assetDateAt(at, 'UTC');
  const today = dayAt(now());
  const loans = createAssetLoanStore(db, work, id => id === borrower.email || id === borrower.contact_id ? {
    contact_id: borrower.contact_id ?? borrower.email, name: 'Ana',
  } : null, dayAt, checks, files.attachmentLifecycle);
  const source = { kind: 'owner', ref: 'fixture' } as const;
  const add = (id: string, name: string, belongs_to?: string) => work.writeAsset({
    id, name, belongs_to, source_id: 'recued.asset', source,
  }, now());
  try {
    const kit = add('camera-kit', 'Camera kit');
    const lens = add('lens', 'Original lens', kit.id);
    const spareKit = add('replacement-kit', 'Spare camera kit');
    const spareLens = add('spare-lens', 'Spare lens', 'replacement-kit');
    const ids = [kit.id, lens.id, spareKit.id, spareLens.id];
    const reserve = (request_id: string, pickup_on: string, due_on: string) => {
      const { revision } = loans.reviewKitReservation({
        asset_id: kit.id, asset_created_at: kit.created_at, pickup_on, due_on,
      }, now());
      loans.reserve({ action: 'asset.reserve', id: kit.id, request_id, pickup_on, due_on,
        kit_review_revision: revision, borrower_id: borrower.email }, now());
    };
    const current = 'reserve:repair-browser-current';
    const upcoming = 'reserve:repair-browser-upcoming';
    reserve(current, '2026-12-06', '2026-12-06');
    loans.checkoutReservation({ action: 'asset.reservation.checkout', id: kit.id, reservation_id: current,
      expected_revision: 1 }, source, now());
    reserve(upcoming, '2026-12-07', '2026-12-08');
    await files.ingest({ filename: 'Lens damage.png', mime_type: 'image/png', source_id: 'photo-browser',
      bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Z1sAAAAASUVORK5CYII=', 'base64'),
      origin: 'webclient_upload', scan_status: 'clean' });

    let loseReply = true;
    const repairRequestIds: string[] = [];
    await page.exposeFunction('__repairHoldRpc', async (method: string, args: unknown) => {
      try {
        switch (method) {
          case 'yours.read': {
            const request = args as YoursReadRequest;
            const asset = request.asset_id ? work.readAsset(request.asset_id) : undefined;
            const assets = asset ? [asset] : ids.map(id => work.readAsset(id)!);
            const dates = request.asset_lending_dates;
            const entries = dates ? assets.flatMap(item => loans.reservationAvailability(item, dates, today) ?? []) : [];
            const counts = { available: 0, due_back: 0, blocked: 0 };
            for (const entry of entries) counts[entry.status]++;
            const result: YoursSnapshot = {
              assets, total_assets: assets.length, related_assets: asset ? work.listAssetChildren(asset.id) : [],
              asset_contents_checks: asset ? checks.snapshot(asset.id, request.contents_check_offset ?? 0) : undefined,
              asset_loans: asset ? loans.snapshot(asset, today) : undefined,
              asset_repairs: asset ? loans.repairSnapshot(asset, today, request.repair_offset ?? 0) : undefined,
              asset_lending_availability: { today, ...(dates ? { search: { dates, entries, counts } } : {}) },
              classes: [], proposals: [], total_proposals: 0, occurrences: [], occasions: [], episodes: [], sources: [],
              suppressions: [], unmatched_replies: [], sphere_placements: [], phone_ready: false,
              intake: { emails_read: 0, receipts_found: 0, likely_assets: 0, last_scan_at: null },
              settings: { digest: 'off', last_time: 'off', measures: false },
            };
            return { result };
          }
          case 'yours.asset.kit_reservation.review':
            return { result: loans.reviewKitReservation(args as YoursKitReservationReviewRequest, now()) };
          case 'yours.change': {
            const input = args as YoursCommand;
            if (input.action === 'asset.return_with_check' && input.repair) {
              loans.recordCheckedReturn(input, source, now());
              repairRequestIds.push(input.repair.request_id);
              if (loseReply) {
                loseReply = false;
                return { error: { code: 'connection_lost', message: 'Connection dropped after the return.' } };
              }
              return { result: { id: input.id, message: 'Return and damage recorded.' } };
            }
            if (input.action === 'asset.repair.recheck') {
              loans.recheckRepair(input, now());
              return { result: { id: input.asset_id, message: 'Recheck recorded.' } };
            }
            if (input.action === 'asset.reservation.move') {
              loans.moveReservation(input, now());
              return { result: { id: input.target_asset_id, message: 'Reservation moved.' } };
            }
            return { result: { message: '' } };
          }
          case 'data.file.attachments.list':
            return { result: files.attachmentLifecycle!.listSelections(args as FileAttachmentListRequest) };
          default: return undefined;
        }
      } catch (error) {
        return { error: { code: error instanceof RpcError ? error.code : 'internal_error',
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => {
      const rpc = (window as unknown as { __repairHoldRpc(method: string, args: unknown): Promise<unknown> }).__repairHoldRpc;
      Object.assign(window, { __connectionsFixture: rpc });
    });
    await page.goto(`${HARNESS_URL}?repair_hold#yours/asset/camera-kit`);
    const yours = page.locator('[data-recued-yours]');
    await yours.getByRole('button', { name: 'Record return', exact: true }).click();
    const returning = page.getByRole('dialog', { name: 'Return kit' });
    await returning.getByRole('group', { name: 'Original lens' }).getByRole('radio', { name: 'Found' }).check();
    await returning.getByText('Report damage', { exact: true }).click();
    await returning.getByLabel('Damaged item').selectOption('lens');
    await returning.getByLabel('Describe the damage').fill('The focus ring is jammed.');
    await returning.getByRole('button', { name: 'Choose photo from Files' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose a damage photo' });
    await picker.getByRole('radio', { name: /^Lens damage\.png/ }).check();
    await picker.getByRole('button', { name: 'Use this file' }).click();
    const pause = returning.getByRole('button', { name: 'Return and pause lending' });
    await expect(pause).toBeInViewport();
    await expect(returning.getByRole('button', { name: 'Cancel' })).toBeInViewport();
    await pause.click();
    await returning.getByRole('button', { name: 'Retry save' }).click();
    await expect(page).toHaveURL(/#yours\/asset\/lens$/);
    expect(repairRequestIds).toHaveLength(2);
    expect(new Set(repairRequestIds).size).toBe(1);

    const hold = yours.getByRole('region', { name: 'Repair hold' });
    await expect(hold).toContainText('The focus ring is jammed.');
    await expect(hold.getByRole('button', { name: /Open damage photo.*Lens damage.png/ })).toBeVisible();
    await expect(hold).toContainText(/Camera kit · Ana/);
    await hold.getByRole('button', { name: 'Move reservation' }).click();
    const move = page.getByRole('dialog', { name: 'Move reservation' });
    await move.getByRole('radio', { name: /Spare camera kit/ }).check();
    await expect(move.getByRole('listitem').filter({ hasText: 'Spare lens · Available' })).toBeVisible();
    await move.getByRole('button', { name: 'Move reservation', exact: true }).click();
    await expect(hold).toContainText('No upcoming reservations.');
    const moved = loans.snapshot(work.readAsset(spareKit.id)!, today);
    expect(moved?.reservations?.entries).toMatchObject([{ id: upcoming, included_parts: [{ id: spareLens.id }] }]);

    await hold.getByRole('button', { name: 'Return to service…' }).click();
    const recheck = page.getByRole('dialog', { name: 'Return to service' });
    await expect(recheck.getByRole('button', { name: 'Save recheck and clear hold' })).toBeDisabled();
    await recheck.getByLabel('Recheck notes').fill('Cleaned the focus ring and verified its full range.');
    await recheck.getByRole('button', { name: 'Save recheck and clear hold' }).click();
    await expect(hold).toHaveCount(0);
    await yours.getByText('Repair history', { exact: true }).click();
    await expect(yours.getByText('Cleaned the focus ring and verified its full range.')).toBeVisible();
    await expect(yours.getByRole('button', { name: 'Reserve', exact: true })).toBeVisible();
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
