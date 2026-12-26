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
    id, name, belongs_to, serial_number: id === 'lens' ? 'L-041' : id === 'spare-lens' ? 'L-082' : undefined, source_id: 'recued.asset', source,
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
    await files.ingest({ filename: 'Lens damage.png', mime_type: 'image/png', source_id: 'photo-browser',
      bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Z1sAAAAASUVORK5CYII=', 'base64'),
      origin: 'webclient_upload', scan_status: 'clean' });

    let delayed: Extract<YoursCommand, { action: 'asset.repair.save' }> | undefined;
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
              reservation_move: request.reservation_move ? loans.reviewMove(request.reservation_move, now()) : undefined,
              assets, total_assets: assets.length, related_assets: asset ? work.listAssetChildren(asset.id) : [],
              asset_contents_checks: asset ? checks.snapshot(asset.id, request.contents_check_offset ?? 0) : undefined,
              asset_loans: asset ? loans.snapshot(asset, today) : undefined,
              repair_review: asset && request.review_repair ? loans.reviewRepair(asset, today, 'owner') : undefined,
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
              const { check } = loans.recordCheckedReturn(input, source, now(), 'owner');
              repairRequestIds.push(input.repair.request_id);
              if (loseReply) {
                loseReply = false;
                return { error: { code: 'connection_lost', message: 'Connection dropped after the return.' } };
              }
              return { result: { id: input.id, contents_resolution: { status: 'saved', check }, message: 'Return and damage recorded.' } };
            }
            if (input.action === 'asset.contents.resolve') {
              return { result: { id: input.asset_id, contents_resolution: checks.resolve(input, 'owner'), message: 'Return checked.' } };
            }
            if (input.action === 'asset.repair.save' || input.action === 'asset.repair.resolve') {
              if (input.action === 'asset.repair.save' && input.mode === 'report') {
                delayed = input;
                return { error: { code: 'timeout', message: 'Report delayed.' } };
              }
              const { resolution } = loans.changeRepair(input, source, now(), 'owner');
              if (input.action === 'asset.repair.save') return { error: { code: 'timeout', message: 'Lost recheck reply.' } };
              return { result: { id: input.asset_id, repair_resolution: resolution,
                message: resolution.state === 'stopped' ? 'Repair request stopped.' : 'Recheck recorded.' } };
            }
            if (input.action === 'asset.reservation.move') {
              loans.moveReservation(input, now(), 'owner', true);
              return { error: { code: 'timeout', message: 'Lost move reply.' } };
            }
            if (input.action === 'asset.reservation.move.resolve') {
              return { result: { id: input.request_id, message: 'Move checked.', reservation_move_resolution: loans.resolveMove(input.request_id, 'owner') } };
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
    await page.goto(`${HARNESS_URL}?server_profiles=multiple&repair_hold#yours/asset/camera-kit`);
    const yours = page.locator('[data-recued-yours]');
    await yours.getByRole('button', { name: 'Record return', exact: true }).click();
    const returning = yours.locator('[data-yours-contents]');
    const selected = returning.getByRole('group', { name: 'Original lens · L-041' });
    const found = selected.getByRole('radio', { name: 'Found' });
    await found.check();
    await selected.getByRole('button', { name: 'Report damage' }).click();
    await returning.getByLabel('Describe the damage').fill('The focus ring is jammed.');
    await returning.getByRole('button', { name: 'Choose photo from Files' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose a damage photo' });
    await picker.getByRole('radio', { name: /^Lens damage\.png/ }).check();
    await picker.getByRole('button', { name: 'Use this file' }).click();
    const review = returning.getByRole('button', { name: 'Review return' });
    const save = returning.getByRole('button', { name: 'Return and hold L-041' });
    await selected.getByRole('radio', { name: 'Missing' }).check();
    await expect(review).toBeDisabled();
    await found.check();
    await review.click();
    reserve(upcoming, '2026-12-07', '2026-12-08');
    await save.click();
    await returning.getByRole('button', { name: 'Refresh return' }).click();
    await expect(found).not.toBeChecked();
    await expect(review).toBeDisabled();
    await expect(selected.getByLabel('Describe the damage')).toHaveValue('The focus ring is jammed.');
    await expect(selected).toContainText('Lens damage.png');
    await found.check();
    await expect(returning.getByRole('region', { name: 'Affected reservations' })).toContainText(/Camera kit.*Ana/);
    await review.click();
    await expect(selected).toContainText('Lens damage.png');
    await save.click();
    await expect(returning.getByRole('button', { name: 'Check return' })).toBeVisible();
    await page.reload();
    await yours.getByRole('button', { name: 'Check kit save' }).click();
    const receipt = yours.locator('[data-yours-contents-receipt]');
    await expect(receipt).toBeFocused();
    await receipt.getByRole('link', { name: 'View Original lens · L-041' }).click();
    await expect(page).toHaveURL(/#yours\/asset\/lens$/);
    expect(repairRequestIds).toHaveLength(1);

    const hold = yours.getByRole('region', { name: 'Repair hold' });
    await expect(hold).toContainText('The focus ring is jammed.');
    await expect(hold.getByRole('button', { name: /Open damage photo.*Lens damage.png/ })).toBeVisible();
    await expect(hold).toContainText(/Camera kit · Ana/);
    await hold.getByRole('button', { name: 'Move reservation' }).click();
    const move = yours.locator('[data-yours-move]');
    await move.getByRole('searchbox').fill('L-082');
    await move.getByRole('radio', { name: /Spare camera kit.*L-082/ }).check();
    await expect(move.getByRole('radio', { name: /Keep booked parts.*focus ring is jammed/ })).toBeDisabled();
    const reviewMove = move.getByRole('button', { name: 'Review move' });
    await expect(reviewMove).toBeDisabled();
    await move.getByRole('radio', { name: /Use destination parts/ }).check();
    await reviewMove.click();
    await expect(move).toContainText('L-041');
    await expect(move).toContainText('L-082');
    await move.getByRole('button', { name: 'Move to Spare camera kit' }).click();
    await move.getByRole('button', { name: 'Leave and check later' }).click();
    await page.reload();
    await yours.getByRole('button', { name: 'Check move' }).click();
    const moveReceipt = yours.locator('[data-yours-move-receipt]');
    await expect(moveReceipt).toBeFocused();
    await expect(moveReceipt).toContainText('L-082');
    await expect(moveReceipt).not.toContainText('L-041');
    await expect(hold).toContainText('No upcoming reservations.');
    const moved = loans.snapshot(work.readAsset(spareKit.id)!, today);
    expect(moved?.reservations?.entries).toMatchObject([{ id: upcoming, included_parts: [{ id: spareLens.id }] }]);

    await hold.getByRole('button', { name: 'Return to service…' }).click();
    const editor = yours.locator('[data-yours-repair]');
    await expect(editor).toContainText('The focus ring is jammed.');
    await expect(editor.getByRole('button', { name: /Open damage photo.*Lens damage.png/ })).toBeVisible();
    const clear = editor.getByRole('button', { name: 'Clear hold on L-041' });
    await expect(clear).toBeDisabled();
    await editor.getByLabel('What did you check?').fill('Cleaned the focus ring and verified its full range.');
    await clear.click();
    await editor.getByRole('button', { name: 'Leave and check later' }).click();
    await page.reload();
    await yours.getByRole('button', { name: 'Check repair' }).click();
    const repairReceipt = yours.locator('[data-yours-repair-receipt]');
    await expect(repairReceipt).toBeFocused();
    await expect(repairReceipt).toContainText('Recheck recorded.');
    await expect(hold).toHaveCount(0);
    await yours.getByText('Repair history', { exact: true }).click();
    await expect(yours.getByText('Cleaned the focus ring and verified its full range.')).toBeVisible();
    await expect(yours.getByRole('button', { name: 'Reserve', exact: true })).toBeVisible();

    await yours.getByRole('button', { name: 'Report damage…' }).click();
    await editor.getByLabel('Describe the damage').fill('Cracked filter.');
    await editor.getByRole('button', { name: 'Pause lending on L-041' }).click();
    await editor.getByRole('button', { name: 'Check repair' }).click();
    await expect(repairReceipt).toContainText('Repair request stopped.');
    expect(delayed).toBeDefined();
    expect(() => loans.changeRepair(delayed!, source, now(), 'owner')).toThrow(/stopped/);
    expect(loans.repairSnapshot(lens, today, 0)?.active).toBeFalsy();
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
