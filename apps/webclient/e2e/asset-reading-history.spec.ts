import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import type { AssetReadingCorrectionCommand, AssetReadingCorrectionReviewRequest, AssetReadingHistoryRequest, YoursCommand, YoursReadRequest, YoursSnapshot } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../../../backend/server/src/work-entity-source-boot.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createAssetOccurrenceStore } from '../../../backend/server/src/storage/asset-occurrence-store.js';
import { createAssetOccurrenceService } from '../../../backend/server/src/situations/asset-occurrence-service.js';
import { createReadingCorrections } from '../../../backend/server/src/situations/asset-reading-corrections.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

declare global {
  interface Window { __assetReadingHistoryRpc(method: string, args: unknown): Promise<unknown> }
}

installFullAppHooks();
test.use({ viewport: { width: 390, height: 560 } });

test('reviews, retries, and undoes a correction to one asset reading', async ({ page }) => {
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  const now = Date.parse('2026-11-30T16:00Z');
  const time = { now: () => now, timeZone: () => 'UTC' };
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: time.now });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, ...time });
  const corrections = createReadingCorrections({ db, work, dispatchers, occurrences, timeZone: time.timeZone },
    createAssetOccurrenceStore(db), time.now);
  const id = 'service-van';
  const attempts: AssetReadingCorrectionCommand[] = [];
  let loseReply = true;
  try {
    const add = (value: number, daysAgo: number, evidence: Array<{ collection: string; id: string }> = []) => work.writeAsset({
      id, name: 'Service van', source_id: 'recued.asset', source: { kind: 'owner', ref: 'paired-owner' },
      readings: { odometer: { value, unit: 'km', as_of: now - daysAgo * 86_400_000, evidence } },
    }, now);
    add(42_500, 4);
    work.writeAsset({ id, name: 'Service van', source_id: 'recued.asset', source: { kind: 'owner', ref: 'paired-owner' },
      rules: [{ id: 'service', title: '45,000 km service', enabled: true, muted: false, pinned: false,
        consequence: 'routine', expiry_policy: 'escalate_overdue',
        when: { kind: 'objective', field: 'odometer', target: 45_000, unit: 'km', direction: 'rising', mode: 'usage', lead_days: 0 },
        reaction: { notify: true, occurrence: 'action', emit: false }, schedule: { before: [], on_day: true } }] }, now);
    add(43_000, 2);
    add(430_000, 1, [{ collection: 'note', id: 'inspection-note' }]);
    await page.exposeFunction('__assetReadingHistoryRpc', async (method: string, args: unknown) => {
      try {
        if (method === 'yours.read') {
          const requested = (args as YoursReadRequest).asset_id;
          const assets = requested ? work.listAssets().filter(asset => asset.id === requested) : work.listAssets();
          const result: YoursSnapshot = {
            assets, total_assets: assets.length, related_assets: [], classes: [], proposals: [], total_proposals: 0, occurrences: [],
            occasions: [], episodes: [], sources: [], suppressions: [], unmatched_replies: [], sphere_placements: [],
            phone_ready: false, intake: { emails_read: 0, receipts_found: 0, likely_assets: 0, last_scan_at: null },
            settings: { digest: 'off', last_time: 'off', measures: false },
          };
          return { result };
        }
        if (method === 'yours.asset.readings.history') return { result: work.readingCorrections.list(args as AssetReadingHistoryRequest) };
        if (method === 'yours.asset.readings.review') return { result: corrections.review(args as AssetReadingCorrectionReviewRequest) };
        if (method !== 'yours.change') return undefined;
        const input = args as YoursCommand;
        if (input.action === 'asset.reading.resolve') return { result: corrections.resolve(input, 'owner') };
        if (input.action !== 'asset.reading.correct') return { result: { message: '' } };
        attempts.push(input);
        const result = await corrections.apply(input, 'owner');
        if (!loseReply) return { result };
        loseReply = false;
        return { error: { code: 'unavailable', message: 'The confirmation reply was interrupted.' } };
      } catch (error) { return { error: {
        code: (error as { code?: string }).code ?? 'bad_request', message: error instanceof Error ? error.message : String(error),
      } }; }
    });
    await page.addInitScript(() => { Object.assign(window, { __connectionsFixture: window.__assetReadingHistoryRpc }); });
    await page.goto(`${HARNESS_URL}?server_profiles=multiple&asset_reading_history#yours/asset/${id}`);
    const yours = page.locator('[data-recued-yours]');
    const reading = yours.locator('[data-yours-reading="odometer"]');
    const editor = yours.locator('[data-yours-reading-history]');
    const open = reading.getByRole('button', { name: 'Reading history', exact: true });
    await reading.getByLabel('More actions for Odometer reading', { exact: true }).click();
    await open.click();
    const title = editor.getByRole('heading', { name: 'Reading history · Odometer', exact: true });
    await expect(title).toBeFocused();
    const typo = editor.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /^430000 km/ }) });
    await typo.getByRole('button', { name: 'Mark incorrect', exact: true }).click();
    const after = editor.getByText('After', { exact: true }).locator('..');
    await expect(after).toContainText('43000 km');
    expect(work.readAsset(id)?.readings.odometer?.value).toBe(430_000);

    const confirm = editor.getByRole('button', { name: 'Confirm correction', exact: true });
    await confirm.click();
    await expect(editor.getByRole('alert')).toContainText('Change unconfirmed');
    await editor.getByRole('button', { name: 'Retry same request' }).click();
    await expect(typo).toContainText('Marked incorrect');
    await expect(typo).toContainText('inspection-note');
    await expect(editor).toContainText('Current reading · 43000 km');
    expect(attempts[1]).toEqual(attempts[0]);

    await typo.getByRole('button', { name: 'Undo correction', exact: true }).click();
    await expect(after).toContainText('430000 km');
    await expect(editor).toContainText('Opens a task');
    loseReply = true;
    await editor.getByRole('button', { name: 'Restore reading', exact: true }).click();
    await editor.getByRole('button', { name: 'Leave and check later' }).click();
    await page.reload();
    await expect(reading).toContainText('unconfirmed');
    await reading.getByLabel('More actions for Odometer reading', { exact: true }).click();
    await open.click();
    await editor.getByRole('button', { name: 'Check correction' }).click();
    await expect(editor.getByRole('status')).toContainText('Reading restored.');
    await expect(editor.getByRole('status')).toContainText('45,000 km service');
    expect(attempts).toHaveLength(3);
    await expect(editor).toContainText('Current reading · 430000 km');
    await editor.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(reading).toContainText('430000 km');
    await expect(open).toBeFocused();
  } finally { db.close(); }
});
