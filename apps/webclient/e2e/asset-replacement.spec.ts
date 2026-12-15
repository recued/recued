import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import type { AssetCreateInput, AssetReplacementReviewRequest, YoursCommand, YoursReadRequest, YoursSnapshot } from '@recued/contracts';
import { createAssetOccurrenceService } from '../../../backend/server/src/situations/asset-occurrence-service.js';
import { createAssetReplacementStore } from '../../../backend/server/src/storage/asset-replacement-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../../../backend/server/src/work-entity-source-boot.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

declare global { interface Window {
  __assetReplacementRpc(method: string, args: unknown): Promise<unknown>;
} }

installFullAppHooks();
test.use({ viewport: { width: 390, height: 844 } });

test('reviews the current links before replacing an asset and recovers a lost confirmation', async ({ page }) => {
  const db = new Database(':memory:');
  const now = Date.parse('2026-11-30T16:00:00Z');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => now });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone: () => 'UTC', now: () => now });
  const replacements = createAssetReplacementStore(db, work);
  const writes: Array<Extract<YoursCommand, { action: 'asset.replace' }>> = [];
  let loseReply = true;
  const add = (id: string, name: string, patch: Partial<AssetCreateInput> = {}) => work.writeAsset({
    id, name, source_id: 'recued.asset', source: { kind: 'owner', ref: 'test' }, ...patch,
  }, now);
  try {
    add('old-van', 'Old work van', { serial_number: 'old-van-serial', dates: { last_serviced_on: '2026-11-01' } });
    add('new-van', 'New work van', { serial_number: 'new-van-serial' });
    add('dashcam', 'Dashcam', { belongs_to: 'old-van' });
    add('fuel-card', 'Fuel card', { belongs_to: 'old-van', retirement: 'cancel_or_transfer' });
    add('rack', 'Roof rack', { belongs_to: 'old-van' });
    await page.exposeFunction('__assetReplacementRpc', async (method: string, args: unknown) => {
      try {
        if (method === 'yours.read') {
          const request = args as YoursReadRequest;
          const selected = request.asset_id ? work.readAsset(request.asset_id) : null;
          const assets = selected ? [selected] : work.listAssets().filter(asset =>
            asset.name.toLowerCase().includes(request.search?.toLowerCase() ?? ''));
          const result: YoursSnapshot = {
            assets, total_assets: assets.length, related_assets: selected ? work.listAssetChildren(selected.id) : [],
            ...(selected ? { asset_replacement: replacements.status(selected) } : {}),
            classes: [], proposals: [], total_proposals: 0, occurrences: [], occasions: [], episodes: [], sources: [],
            suppressions: [], unmatched_replies: [], sphere_placements: [], phone_ready: false,
            intake: { emails_read: 0, receipts_found: 0, likely_assets: 0, last_scan_at: null },
            settings: { digest: 'off', last_time: 'off', measures: false },
          };
          return { result };
        }
        if (method === 'yours.asset.replace.review') return { result: replacements.review(args as AssetReplacementReviewRequest) };
        if (method !== 'yours.change') return undefined;
        const command = args as YoursCommand;
        if (command.action !== 'asset.replace') return { result: { message: '' } };
        writes.push(command);
        const changes = replacements.apply(command, { kind: 'owner', ref: 'paired-owner' }, now);
        if (changes.length) await occurrences.retireAsset(command.asset_id);
        if (!loseReply) return { result: { id: command.asset_id, message: 'Asset replaced.' } };
        loseReply = false;
        return { error: { code: 'unavailable', message: 'The confirmation reply was interrupted.' } };
      } catch (error) { return { error: {
        code: (error as { code?: string }).code ?? 'unavailable', message: error instanceof Error ? error.message : String(error),
      } }; }
    });
    await page.addInitScript(() => {
      Object.assign(window, { __connectionsFixture: window.__assetReplacementRpc });
    });
    await page.goto(`${HARNESS_URL}?asset_replacement#yours/asset/old-van`);
    const route = page.locator('[data-recued-yours]');
    const editor = route.locator('[data-yours-editor]');
    await route.getByLabel('More actions for Old work van', { exact: true }).click();
    await route.getByRole('button', { name: 'Replace asset', exact: true }).click();
    const picker = editor.getByRole('combobox', { name: 'Replacement asset' });
    await expect(picker).toBeFocused();
    await picker.fill('New work van');
    await editor.getByRole('option', { name: /New work van/ }).click();
    const review = editor.getByRole('button', { name: 'Review replacement' });
    await review.click();
    await expect(editor.getByRole('heading', { name: 'Replacement is New work van' })).toBeFocused();
    const effects = editor.getByRole('region', { name: 'Retirement effects' });
    const moveDashcam = editor.getByRole('checkbox', { name: 'Move Dashcam' });
    const moveCard = editor.getByRole('checkbox', { name: 'Move Fuel card' });
    const replace = editor.getByRole('button', { name: 'Replace asset' });
    await expect(effects).toContainText('Fuel card');
    await moveDashcam.check();
    await moveCard.check();
    await expect(effects).not.toContainText(/Dashcam|Fuel card/);
    await expect(effects).toContainText('Roof rack');
    expect(work.readAsset('old-van')?.status).toBe('active');
    expect(writes).toEqual([]);

    add('spare-tire', 'Spare tire', { belongs_to: 'old-van' });
    await replace.click();
    await expect(editor.getByRole('alert')).toContainText('Review the replacement again');
    await expect(review).toBeEnabled();
    expect(work.readAsset('dashcam')?.belongs_to).toBe('old-van');
    await review.click();
    await expect(effects).toContainText('Spare tire');
    await moveDashcam.check();
    await moveCard.check();
    await replace.click();
    await expect(editor.getByRole('alert')).toContainText('The confirmation reply was interrupted.');
    expect(work.readAsset('old-van')?.status).toBe('retired');
    await replace.click();
    const forward = route.getByRole('link', { name: 'Replaced by New work van' });
    await expect(forward).toBeVisible();
    expect(writes).toHaveLength(3);
    expect(writes[1]).toEqual(writes[2]);
    expect(work.readAsset('dashcam')).toMatchObject({ status: 'active', belongs_to: 'new-van' });
    expect(work.readAsset('fuel-card')).toMatchObject({ status: 'active', belongs_to: 'new-van', rules: [] });
    expect(work.readAsset('rack')?.status).toBe('retired');
    expect(work.readAsset('spare-tire')?.status).toBe('retired');
    await forward.click();
    await expect(route.getByRole('link', { name: 'Replaces Old work van' })).toBeVisible();
    await route.getByRole('link', { name: 'Replaces Old work van' }).click();
    await expect(forward).toBeVisible();
    expect(work.readAsset('old-van')?.dates.last_serviced_on).toBe('2026-11-01');
  } finally { db.close(); }
});
