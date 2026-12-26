import Database from 'better-sqlite3';
import { expect, test, type Page } from '@playwright/test';
import type { AssetCreateInput, AssetReplacementReviewRequest, YoursCommand, YoursReadRequest, YoursSnapshot } from '@recued/contracts';
import { createAssetOccurrenceService } from '../../../backend/server/src/situations/asset-occurrence-service.js';
import { createAssetLoanStore } from '../../../backend/server/src/storage/asset-loan-store.js';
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
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

async function fixture(page: Page, fault: 'lost reply' | 'late request') {
  const db = new Database(':memory:');
  const now = Date.parse('2026-11-30T16:00:00Z');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => now });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone: () => 'UTC', now: () => now });
  const source = { kind: 'owner', ref: 'paired-owner' } as const;
  const loans = createAssetLoanStore(db, work, id => ({ contact_id: id, name: 'Mira' }), () => '2026-11-30');
  const replacements = createAssetReplacementStore(db, work, asset => loans.replacementLending(asset, '2026-11-30'));
  const writes: Array<Extract<YoursCommand, { action: 'asset.replace' }>> = [];
  const timeout = { error: { code: 'timeout', message: 'The confirmation reply was interrupted.' } };
  let interrupted = false;
  const add = (id: string, name: string, patch: Partial<AssetCreateInput> = {}) => work.writeAsset({
    id, name, source_id: 'recued.asset', source: { kind: 'owner', ref: 'test' }, ...patch,
  }, now);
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
      if (command.action === 'asset.replace.resolve') return { result: {
        id: command.asset_id, replacement_resolution: replacements.resolve(command), message: 'Replacement checked.',
      } };
      if (command.action !== 'asset.replace') return { result: { message: '' } };
      writes.push(command);
      if (!interrupted && fault === 'late request') { interrupted = true; return timeout; }
      const changes = replacements.apply(command, source, now);
      for (const { after } of changes) if (after.status === 'retired') await occurrences.retireAsset(after.id);
      if (!interrupted && fault === 'lost reply') { interrupted = true; return timeout; }
      return { result: { id: command.asset_id, message: 'Asset replaced.' } };
    } catch (error) { return { error: {
      code: (error as { code?: string }).code ?? 'unavailable', message: error instanceof Error ? error.message : String(error),
    } }; }
  });
  await page.addInitScript(() => {
    Object.assign(window, { __connectionsFixture: window.__assetReplacementRpc });
  });
  const route = page.locator('[data-recued-yours]');
  const editor = route.locator('[data-yours-editor]');
  const open = async (id: string, name: string) => {
    await page.goto(`${HARNESS_URL}?asset_replacement&server_profiles=multiple#yours/asset/${id}`);
    await route.getByLabel(`More actions for ${name}`, { exact: true }).click();
    await route.getByRole('button', { name: 'Replace asset', exact: true }).click();
  };
  const choice = (item: RegExp, name: string) => editor.getByRole('group', { name: item }).getByRole('button', { name, exact: true });
  return {
    db, add, work, writes, route, editor, open, choice,
    picker: editor.getByRole('combobox', { name: 'Replacement asset' }),
    review: editor.getByRole('button', { name: 'Review replacement', exact: true }),
    replace: editor.getByRole('button', { name: 'Replace asset', exact: true }),
    check: route.getByRole('button', { name: 'Check replacement' }),
    lend: (id: string) => loans.lend({ action: 'asset.lend', id, request_id: 'loan:mic-on-loan', borrower_id: 'mira' }, source, now),
    deliver: () => replacements.apply(writes[0]!, source, now),
  };
}

test('keeps only current link choices and checks a lost reply after reload without resubmitting', async ({ page }) => {
  const { db, add, work, writes, route, editor, open, choice, picker, review, replace, check } = await fixture(page, 'lost reply');
  try {
    add('old-van', 'Old work van', { serial_number: 'old-van-serial', dates: { last_serviced_on: '2026-11-01' } });
    add('new-van', 'New work van', { serial_number: 'new-van-serial' });
    add('dashcam', 'Dashcam', { belongs_to: 'old-van' });
    add('fuel-card', 'Fuel card', { belongs_to: 'old-van', retirement: 'cancel_or_transfer' });
    add('rack', 'Roof rack', { belongs_to: 'old-van' });
    await open('old-van', 'Old work van');
    await expect(picker).toBeFocused();
    await picker.fill('New work van');
    await editor.getByRole('option', { name: /New work van/ }).tap();
    await review.click();
    await expect(editor.getByRole('heading', { name: 'Replace asset', exact: true })).toBeFocused();
    const effects = editor.getByRole('region', { name: 'Replacement effects' });
    await choice(/Dashcam/, 'Move').click();
    await choice(/Fuel card/, 'Move').click();
    await expect(replace).toBeDisabled();
    await choice(/Roof rack/, 'Retire').click();
    await expect(effects).toContainText('Roof rack');
    expect(work.readAsset('old-van')?.status).toBe('active');
    expect(writes).toEqual([]);

    add('spare-tire', 'Spare tire', { belongs_to: 'old-van' });
    await replace.click();
    await expect(editor.getByRole('status').filter({ hasText: /assets or their links changed/ })).toBeVisible();
    await expect(choice(/Dashcam/, 'Move')).toHaveAttribute('aria-pressed', 'true');
    await expect(replace).toBeDisabled();
    expect(work.readAsset('dashcam')?.belongs_to).toBe('old-van');
    await choice(/Spare tire/, 'Retire').click();
    await replace.click();
    await expect(check).toBeVisible();
    expect(work.readAsset('old-van')?.status).toBe('retired');
    page.once('dialog', dialog => dialog.accept());
    await editor.getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await page.reload();
    await check.click();
    const forward = route.getByRole('link', { name: 'Replaced by New work van · new-van-serial', exact: true });
    await expect(forward).toBeVisible();
    await expect(check).toHaveCount(0);
    expect(writes).toHaveLength(2);
    expect(work.readAsset('dashcam')).toMatchObject({ status: 'active', belongs_to: 'new-van' });
    expect(work.readAsset('fuel-card')).toMatchObject({ status: 'active', belongs_to: 'new-van', rules: [] });
    expect(work.readAsset('rack')?.status).toBe('retired');
    expect(work.readAsset('spare-tire')?.status).toBe('retired');
    await forward.click();
    await expect(route.getByRole('link', { name: 'Replaces Old work van · old-van-serial', exact: true })).toBeVisible();
    await route.getByRole('link', { name: 'Replaces Old work van · old-van-serial', exact: true }).click();
    await expect(forward).toBeVisible();
    expect(work.readAsset('old-van')?.dates.last_serviced_on).toBe('2026-11-01');
  } finally { db.close(); }
});

test('distinguishes identical names, confirms ending a loan and stops a delayed save before changing the decision', async ({ page }) => {
  const { db, add, work, writes, route, editor, open, choice, picker, review, replace, check, lend, deliver } = await fixture(page, 'late request');
  try {
    add('studio', 'Studio kit');
    add('first', 'Field kit', { serial_number: 'FK-210' });
    add('second', 'Field kit', { serial_number: 'FK-730' });
    add('spare', 'Wireless mic', { serial_number: 'WM-17', belongs_to: 'studio' });
    add('lent', 'Wireless mic', { serial_number: 'WM-46', belongs_to: 'studio' });
    lend('lent');
    await open('studio', 'Studio kit');
    await picker.fill('Field kit');
    await editor.getByRole('option', { name: /FK-210/ }).tap();
    await expect(review).toBeEnabled();
    await picker.fill('Another kit');
    await picker.press('Tab');
    await expect(review).toBeDisabled();
    await picker.fill('Field kit');
    await editor.getByRole('option', { name: /FK-730/ }).tap();
    await review.click();
    await expect(editor.getByText(/On loan to Mira/)).toBeVisible();
    await choice(/WM-17/, 'Retire').tap();
    await choice(/WM-46/, 'Retire').tap();
    await expect(replace).toBeDisabled();
    await editor.getByRole('checkbox', { name: /WM-46.*ends lending/ }).check();
    await replace.click();
    await expect(check).toBeVisible();
    await expect(editor.getByRole('group')).toHaveCount(0);
    await check.click();
    await expect(editor.getByText(/request was stopped/)).toBeVisible();
    expect(deliver).toThrow(/stopped/);
    expect(work.readAsset('studio')?.status).toBe('active');
    await expect(replace).toBeDisabled();
    await choice(/WM-46/, 'Move').tap();
    await replace.click();
    const receipt = route.getByText('Replacement details', { exact: true });
    await expect(receipt).toBeFocused();
    await receipt.click();
    await expect(route.getByRole('link', { name: 'Replaced by Field kit · FK-730' })).toBeVisible();
    await expect(route.getByText('Lending kept open', { exact: true })).toBeVisible();
    expect(writes[0]!.end_lending_ids).toEqual(['lent']);
    expect(writes[1]!.end_lending_ids).toEqual([]);
    expect(writes[1]!.request_id).not.toBe(writes[0]!.request_id);
    expect(work.readAsset('lent')).toMatchObject({ status: 'lent', belongs_to: 'second' });
    expect(work.readAsset('spare')?.status).toBe('retired');
  } finally { db.close(); }
});
