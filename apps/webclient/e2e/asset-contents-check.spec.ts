import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { assetDateAt, RpcError, type YoursAssetLendingPauseReviewRequest, type YoursCommand, type YoursReadRequest, type YoursSnapshot } from '@recued/contracts';
import { createAssetContentsCheckStore } from '../../../backend/server/src/storage/asset-contents-check-store.js';
import { createAssetLoanStore } from '../../../backend/server/src/storage/asset-loan-store.js';
import { createContactStore } from '../../../backend/server/src/storage/contact-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../../../backend/server/src/work-entity-source-boot.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 560 }, timezoneId: 'UTC' });

test('checks kit contents on a short screen and keeps bookings through a lending pause and return', async ({ page }) => {
  const db = new Database(':memory:');
  const now = () => Date.parse('2026-11-30T16:00Z');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  const checks = createAssetContentsCheckStore(db, work);
  const contacts = createContactStore(db);
  const borrower = contacts.upsertManual({ email: 'ana@example.test', name: 'Ana' });
  const source = { kind: 'owner', ref: 'fixture' } as const;
  const loans = createAssetLoanStore(db, work, id => id === borrower.email || id === borrower.contact_id ? {
    contact_id: borrower.contact_id ?? borrower.email, name: 'Ana',
  } : null, time => assetDateAt(time, 'UTC'), checks);
  const names = ['Camera', 'Cable', 'Spare lens', 'Tripod', 'Strap', 'Lighting panel', 'Charger', 'Rain cover'];
  const writes: string[] = [];
  let loseSaveReply = true;
  let losePauseReply = true;
  const returnWrites: string[] = [];
  let loseReturnReply = true;
  try {
    const add = (id: string, name: string, belongs_to?: string) => work.writeAsset({
      id, name, belongs_to, source_id: 'recued.asset', source,
    }, now());
    add('camera-kit', 'Camera kit');
    names.forEach((name, index) => add(`part-${index}`, name, 'camera-kit'));
    loans.reserve({ action: 'asset.reserve', id: 'camera-kit', request_id: 'reserve:camera-kit-ana', borrower_id: borrower.email,
      pickup_on: '2026-11-30', due_on: '2026-12-01' }, now());
    await page.exposeFunction('__kitContentsRpc', async (method: string, args: unknown) => {
      try {
        if (method === 'yours.read') {
          const request = args as YoursReadRequest;
          const asset = request.asset_id ? work.readAsset(request.asset_id) : undefined;
          const result: YoursSnapshot = {
            assets: asset ? [asset] : [], total_assets: asset ? 1 : 0, related_assets: asset ? work.listAssetChildren(asset.id) : [],
            asset_contents_checks: asset ? checks.snapshot(asset.id, request.contents_check_offset ?? 0) : undefined,
            asset_contents_check: asset && request.contents_check_id ? checks.get(asset, request.contents_check_id) : undefined,
            ...(asset && request.review_pickup ? { pickup_review: loans.reviewPickup(asset, request.review_pickup, assetDateAt(now(), 'UTC'), 'owner') } : {}),
            asset_loans: asset ? loans.snapshot(asset, assetDateAt(now(), 'UTC')) : undefined,
            classes: [], proposals: [], total_proposals: 0, occurrences: [], occasions: [], episodes: [], sources: [],
            suppressions: [], unmatched_replies: [], sphere_placements: [], phone_ready: false,
            intake: { emails_read: 0, receipts_found: 0, likely_assets: 0, last_scan_at: null },
            settings: { digest: 'off', last_time: 'off', measures: false },
          };
          return { result };
        }
        if (method === 'yours.asset.lending_pause.review') {
          return { result: loans.reviewPause(args as YoursAssetLendingPauseReviewRequest, now()) };
        }
        if (method !== 'yours.change') return undefined;
        const command = args as YoursCommand;
        if (command.action === 'asset.lending.pause') {
          loans.savePause(command, now());
          if (losePauseReply) {
            losePauseReply = false;
            return { error: { code: 'connection_lost', message: 'Connection dropped after pausing.' } };
          }
          return { result: { id: command.asset_id, message: 'Lending paused.' } };
        }
        if (command.action === 'asset.lending.resume') {
          loans.resume(command, now());
          return { result: { id: command.asset_id, message: 'Lending resumed.' } };
        }
        if (command.action === 'asset.reservation.checkout') {
          const pickup_resolution = loans.checkoutReservation(command, source, now(), 'owner').resolution;
          return { result: { id: command.id, message: 'Pickup recorded.', pickup_resolution } };
        }
        if (command.action === 'asset.return_with_check') {
          const result = loans.recordCheckedReturn(command, source, now(), 'owner');
          returnWrites.push(command.request_id);
          if (loseReturnReply) {
            loseReturnReply = false;
            return { error: { code: 'connection_lost', message: 'Connection dropped after return.' } };
          }
          return { result: { id: command.id, contents_resolution: { status: 'saved', check: result.check },
            message: result.paused ? 'Return recorded. Lending is paused.' : 'Return recorded.' } };
        }
        if (command.action !== 'asset.check_contents') return { result: { message: '' } };
        const check = checks.save(command, now(), undefined, 'owner');
        writes.push(command.request_id);
        if (loseSaveReply) {
          loseSaveReply = false;
          return { error: { code: 'connection_lost', message: 'Connection dropped after saving.' } };
        }
        return { result: { id: command.asset_id, message: 'Contents check saved.', contents_resolution: { status: 'saved', check } } };
      } catch (error) {
        return { error: { code: error instanceof RpcError ? error.code : 'internal_error',
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => {
      const rpc = (window as unknown as { __kitContentsRpc(method: string, args: unknown): Promise<unknown> }).__kitContentsRpc;
      Object.assign(window, { __connectionsFixture: rpc });
    });
    await page.goto(`${HARNESS_URL}?kit_contents#yours/asset/camera-kit`);
    const yours = page.locator('[data-recued-yours]');
    const launch = yours.getByRole('button', { name: 'Check contents' });
    await launch.click();

    const dialog = yours.locator('[data-yours-contents]');
    const cancel = dialog.getByRole('button', { name: 'Cancel' });
    const review = dialog.getByRole('button', { name: 'Review check' });
    const save = async () => {
      await review.click();
      await dialog.getByRole('button', { name: 'Save check' }).click();
    };
    const choice = (part: string, outcome: string) => dialog.getByRole('group', { name: part, exact: true })
      .getByRole('radio', { name: outcome });
    await expect(dialog.getByRole('heading', { name: 'Check contents' })).toBeFocused();
    await expect(review).toBeDisabled();
    for (const name of names) await choice(name, 'Found').check();
    loans.lend({ action: 'asset.lend', id: 'part-2', request_id: 'loan:kit-spare-lens',
      borrower_id: borrower.email, due_on: '2026-12-03' }, source, now());
    add('camera-kit', 'Studio camera kit');
    await save();
    await expect(dialog.getByRole('status').filter({ hasText: 'The kit or its loans changed' })).toContainText('The kit or its loans changed');
    await dialog.getByRole('button', { name: 'Refresh parts' }).click();
    await expect(dialog.getByText('Studio camera kit', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('group', { name: 'Spare lens' })).toContainText('On loan, due back Dec 3, 2026');
    await expect(choice('Camera', 'Found')).not.toBeChecked();
    await expect(choice('Spare lens', 'Missing')).toHaveCount(0);

    for (const name of names.filter(name => name !== 'Spare lens' && name !== 'Rain cover')) {
      await choice(name, name === 'Cable' ? 'Missing' : 'Found').check();
    }
    const last = choice('Rain cover', 'Found');
    await last.press('Space');
    await expect(last).toBeFocused();
    await expect(last).toBeChecked();
    await expect(last).toBeInViewport();
    await review.scrollIntoViewIfNeeded();
    await expect(review).toBeInViewport({ ratio: 1 });
    await expect(cancel).toBeEnabled();
    await save();
    await expect(dialog.getByRole('button', { name: 'Check save' })).toBeVisible();
    await expect(choice('Camera', 'Found')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Retry save' }).click();
    await expect(dialog).toBeHidden();
    await expect(yours.locator('[data-yours-contents-receipt]')).toBeFocused();
    expect(writes).toHaveLength(2);
    expect(writes[0]).toBe(writes[1]);

    await yours.getByRole('link', { name: 'Activity', exact: true }).click();
    await page.reload();
    const history = yours.getByRole('region', { name: 'Contents checks' });
    const check = history.getByText(/Nov 30, 2026.*1 missing.*6 found.*1 on loan/);
    await expect(check).toHaveCount(1);
    await check.click();
    await expect(history.getByText('Camera · Found', { exact: true })).toBeVisible();
    await expect(history.getByText('Cable · Missing', { exact: true })).toBeVisible();
    await expect(history.getByText('Spare lens · On loan', { exact: true })).toBeVisible();

    await yours.getByRole('link', { name: 'Overview', exact: true }).click();
    const lending = yours.getByRole('region', { name: 'Lending', exact: true });
    const checkout = lending.getByRole('button', { name: 'Review pickup', exact: true });
    await expect(checkout).toBeEnabled();
    await yours.getByRole('button', { name: 'Pause lending', exact: true }).click();
    const pauseDialog = page.getByRole('dialog', { name: 'Pause lending' });
    await expect(pauseDialog.getByRole('listitem').filter({ hasText: 'Cable' })).toBeVisible();
    await expect(pauseDialog.getByRole('listitem').filter({ hasText: /Reserved for Ana.*Nov 30, 2026.*Dec 1, 2026/ })).toBeVisible();
    const confirm = pauseDialog.getByRole('button', { name: 'Pause lending', exact: true });
    await expect(pauseDialog.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await confirm.click();
    await pauseDialog.getByRole('button', { name: 'Retry pause' }).click();
    await expect(pauseDialog).toBeHidden();
    await expect(launch).toBeFocused();
    await expect(lending.getByText('Checkout is paused for this kit.')).toBeVisible();
    const pickup = page.locator('[data-yours-pickup]');
    const expectPausedPickup = async () => {
      await checkout.click();
      await expect(pickup).toContainText('Lending is paused');
      await expect(pickup.getByRole('button', { name: /Check out/ })).toHaveCount(0);
      await pickup.getByRole('button', { name: 'Back to Lending' }).click();
    };
    await expectPausedPickup();
    await expect(lending.getByRole('button', { name: 'Reserve', exact: true })).toHaveCount(0);

    await launch.click();
    for (const name of names.filter(name => name !== 'Spare lens')) await choice(name, 'Found').check();
    await save();
    const resume = yours.getByRole('button', { name: 'Resume lending', exact: true });
    await expect(resume).toBeVisible();
    await expectPausedPickup();
    await resume.click();
    await expect(launch).toBeFocused();
    await checkout.click();
    await pickup.getByRole('button', { name: 'Check out item' }).click();
    await expect(lending.getByRole('button', { name: 'Record return' })).toBeVisible();
    const loan = loans.snapshot(work.readAsset('camera-kit')!, assetDateAt(now(), 'UTC'));
    expect(loan).toMatchObject({ current: { borrower: { name: 'Ana' }, due_on: '2026-12-01' }, reservations: { entries: [] } });

    loans.reserve({ action: 'asset.reserve', id: 'camera-kit', request_id: 'reserve:camera-kit-next', borrower_id: borrower.email,
      pickup_on: '2026-12-02', due_on: '2026-12-04' }, now());
    await page.reload();
    await lending.getByRole('button', { name: 'Record return', exact: true }).click();
    await expect(dialog.getByRole('group', { name: 'Spare lens' })).toContainText('On loan');
    const reviewReturn = dialog.getByRole('button', { name: 'Review return' });
    await expect(reviewReturn).toBeDisabled();
    for (const name of names.filter(name => name !== 'Spare lens')) {
      await choice(name, name === 'Lighting panel' ? 'Missing' : 'Found').check();
    }
    await expect(dialog.getByRole('region', { name: 'Affected reservations' })).toContainText(/Reserved for Ana.*Dec 2, 2026.*Dec 4, 2026/);
    await reviewReturn.click();
    const returnAndPause = dialog.getByRole('button', { name: 'Return and pause kit', exact: true });
    await returnAndPause.scrollIntoViewIfNeeded();
    await expect(returnAndPause).toBeInViewport({ ratio: 1 });
    await returnAndPause.click();
    await dialog.getByRole('button', { name: 'Retry save', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(returnWrites).toHaveLength(2);
    expect(returnWrites[0]).toBe(returnWrites[1]);
    await expect(lending).toContainText('Lending is paused.');
    await expect(lending).toContainText('Reserved for Ana');
    await expect(lending.getByRole('button', { name: 'Record return' })).toHaveCount(0);

    const current = checks.snapshot('camera-kit', 0)!.review!;
    checks.save({ asset_id: 'camera-kit', request_id: randomUUID(), expected_revision: current.revision,
      findings: current.parts.filter(part => !part.loan).map(part => ({ part_id: part.id, outcome: 'found' })) }, now());
    await lending.getByText('Loan history', { exact: true }).click();
    await lending.getByRole('button', { name: 'View return check' }).click();
    const receipt = page.getByRole('dialog', { name: 'Return contents check' });
    await expect(receipt.getByText('Lighting panel · Missing', { exact: true })).toBeVisible();
    await expect(receipt.getByText('Spare lens · On loan', { exact: true })).toBeVisible();
  } finally {
    db.close();
  }
});
