import Database from 'better-sqlite3';
import { expect, test as base } from '@playwright/test';
import type { YoursCommand, YoursDeletionSave, YoursReadRequest, YoursSnapshot } from '@recued/contracts';
import { createAssetOccurrenceService } from '../../../backend/server/src/situations/asset-occurrence-service.js';
import { createAssetDeletions } from '../../../backend/server/src/situations/asset-deletions.js';
import { createAssetLoanStore } from '../../../backend/server/src/storage/asset-loan-store.js';
import { createAssetOccurrenceStore } from '../../../backend/server/src/storage/asset-occurrence-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../../../backend/server/src/work-entity-source-boot.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

declare global { interface Window {
  __assetDeletionRpc(method: string, args: unknown): Promise<unknown>;
} }

interface Scenario {
  open(): Promise<void>;
  lend(): Promise<void>;
  deliver(): Promise<unknown>;
  deleted(): number | null | undefined;
  fault?: 'lost' | 'delayed' | 'refresh';
  writes: YoursDeletionSave[];
}

const test = base.extend<{ asset: Scenario }>({
  asset: async ({ page }, use) => {
    const db = new Database(':memory:');
    const now = () => Date.parse('2026-12-18T18:00Z');
    const timeZone = () => 'UTC';
    ensureWorkEntitySchema(db);
    const work = createWorkEntityStore(db);
    autoRegisterRecuedBuiltinSources(work);
    const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now });
    const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone, now });
    const today = '2026-12-18';
    const loans = createAssetLoanStore(db, work, contact_id => ({ contact_id, name: 'Alex Reed', email: 'alex@example.test' }), () => today);
    const deletions = createAssetDeletions({ db, work, occurrences, dispatchers }, loans, createAssetOccurrenceStore(db), () => today);
    const id = 'projector';
    const source = { kind: 'owner', ref: 'fixture' } as const;
    work.writeAsset({ id, name: 'Studio projector', serial_number: 'AV-41', source_id: 'recued.asset', source }, now());
    const snapshot = (request: YoursReadRequest): YoursSnapshot => {
      const item = work.readAsset(id);
      const selected = item && !item.deleted_at ? item : undefined;
      return {
        assets: selected ? [selected] : [], total_assets: selected ? 1 : 0, related_assets: [],
        ...(selected && { asset_loans: loans.snapshot(selected, today) }),
        ...(selected && request.review_return && { return_plan: loans.returnPlan(selected, today, 'owner') }),
        ...(selected && request.review_deletion && { deletion_review: deletions.review(id, 'owner', now()) }),
        classes: [], proposals: [], total_proposals: 0, occurrences: [], occasions: [], episodes: [], sources: [],
        suppressions: [], unmatched_replies: [], sphere_placements: [], phone_ready: false,
        intake: { emails_read: 0, receipts_found: 0, likely_assets: 0, last_scan_at: null },
        settings: { digest: 'off', last_time: 'off', measures: false },
      };
    };
    const asset: Scenario = {
      writes: [],
      async open() {
        await page.goto(`${HARNESS_URL}?server_profiles=multiple&yours=absent&chat=session#yours/asset/${id}`);
        await page.getByLabel('More actions for Studio projector', { exact: true }).click();
        await page.getByRole('button', { name: 'Delete asset', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Delete AV-41' })).toBeVisible();
      },
      async lend() {
        loans.lend({ action: 'asset.lend', id, borrower_id: 'alex@example.test', request_id: 'loan:new-projector', due_on: '2026-12-23' }, source, now());
      },
      deleted: () => work.readAsset(id)?.deleted_at,
      deliver: async () => deletions.change(asset.writes[0]!, 'owner', now()),
    };
    const timeout = { error: { code: 'timeout', message: 'Reply interrupted.' } };
    await page.exposeFunction('__assetDeletionRpc', async (method: string, args: unknown) => {
      try {
        if (method === 'yours.read') {
          if (asset.fault === 'refresh' && asset.writes.length) { asset.fault = undefined; return timeout; }
          return { result: snapshot(args as YoursReadRequest) };
        }
        if (method !== 'yours.change') return undefined;
        const input = args as YoursCommand;
        if (input.action === 'asset.delete.save') {
          asset.writes.push(input);
          if (asset.fault === 'delayed') return timeout;
        }
        if (input.action !== 'asset.delete.save' && input.action !== 'asset.delete.resolve') throw new Error('Unexpected write');
        const result = await deletions.change(input, 'owner', now());
        return input.action === 'asset.delete.save' && asset.fault === 'lost' ? timeout : { result };
      } catch (error) {
        return { error: { code: (error as { code?: string }).code ?? 'unavailable', message: String(error) } };
      }
    });
    await page.addInitScript(() => { Object.assign(window, { __connectionsFixture: window.__assetDeletionRpc }); });
    try { await use(asset); } finally { db.close(); }
  },
});

installFullAppHooks();
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('a checkout during review blocks deletion and leads to a separate return decision', async ({ page, asset }) => {
  await asset.open();
  await asset.lend();
  await page.getByRole('button', { name: 'Delete AV-41' }).click();
  const review = page.locator('[data-yours-delete]');
  await expect(review).toContainText('alex@example.test');
  await expect(review.getByRole('button', { name: /^Delete / })).toHaveCount(0);
  await review.getByRole('button', { name: 'Review return' }).click();
  await expect(page.locator('[data-yours-return]')).toContainText('Alex Reed');
  expect(asset.deleted()).toBeFalsy();
});

for (const fault of ['lost', 'delayed'] as const) {
  test(`checks a ${fault === 'lost' ? 'lost reply' : 'delayed request'} after reload without resubmitting`, async ({ page, asset }) => {
    asset.fault = fault;
    await asset.open();
    await page.getByRole('button', { name: 'Delete AV-41' }).click();
    const check = page.getByRole('button', { name: 'Check deletion' });
    await expect(check).toBeVisible();
    const before = asset.deleted();
    await page.reload();
    await check.click();
    const receipt = page.locator('[data-yours-delete-receipt]');
    if (fault === 'lost') {
      await expect(receipt).toContainText('Asset deleted');
      await expect(receipt).toContainText('Studio projector · AV-41');
      expect(before).toBeTruthy();
    } else {
      await expect(receipt).toContainText('Deletion stopped');
      await expect(asset.deliver()).rejects.toMatchObject({ code: 'resource_changed' });
      expect(before).toBeFalsy();
    }
    expect(asset.writes).toHaveLength(1);
    expect(asset.deleted()).toBe(before);
  });
}

test('a failed refresh keeps the confirmed deletion visible and the old asset controls hidden', async ({ page, asset }) => {
  asset.fault = 'refresh';
  await asset.open();
  await page.getByRole('button', { name: 'Delete AV-41' }).click();
  await expect(page.locator('[data-yours-delete-receipt]')).toContainText('Asset deleted');
  await expect(page.getByRole('button', { name: 'Edit asset' })).toHaveCount(0);
  const refresh = page.getByRole('button', { name: 'Refresh assets' });
  await refresh.click();
  await expect(refresh).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View assets' })).toBeVisible();
  expect(asset.writes).toHaveLength(1);
});
