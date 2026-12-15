import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import type { AssetReadingCorrectionCommand, AssetReadingCorrectionReviewRequest, AssetReadingHistoryRequest, YoursCommand, YoursReadRequest, YoursSnapshot } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../../../backend/server/src/work-entity-source-boot.js';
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
  const id = 'service-van';
  const attempts: AssetReadingCorrectionCommand[] = [];
  let loseReply = true;
  try {
    const add = (value: number, daysAgo: number, evidence: Array<{ collection: string; id: string }> = []) => work.writeAsset({
      id, name: 'Service van', source_id: 'recued.asset', source: { kind: 'owner', ref: 'paired-owner' },
      readings: { odometer: { value, unit: 'km', as_of: now - daysAgo * 86_400_000, evidence } },
    }, now);
    add(42_500, 4);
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
        if (method === 'yours.asset.readings.review') return { result: work.readingCorrections.review(args as AssetReadingCorrectionReviewRequest) };
        if (method !== 'yours.change') return undefined;
        const input = args as YoursCommand;
        if (input.action !== 'asset.reading.correct') return { result: { message: '' } };
        attempts.push(input);
        work.readingCorrections.apply(input, now);
        const result = { id, message: 'correction_id' in input.target ? 'Reading restored.' : 'Reading marked incorrect.' };
        if (!loseReply) return { result };
        loseReply = false;
        return { error: { code: 'unavailable', message: 'The confirmation reply was interrupted.' } };
      } catch (error) { return { error: {
        code: (error as { code?: string }).code ?? 'bad_request', message: error instanceof Error ? error.message : String(error),
      } }; }
    });
    await page.addInitScript(() => { Object.assign(window, { __connectionsFixture: window.__assetReadingHistoryRpc }); });
    await page.goto(`${HARNESS_URL}?asset_reading_history#yours/asset/${id}`);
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
    await expect(editor).toContainText('After · 43000 km');
    expect(work.readAsset(id)?.readings.odometer?.value).toBe(430_000);

    const confirm = editor.getByRole('button', { name: 'Confirm correction', exact: true });
    await confirm.click();
    await expect(editor.getByRole('alert')).toContainText('The confirmation reply was interrupted.');
    await confirm.click();
    await expect(typo).toContainText('Marked incorrect');
    await expect(typo).toContainText('inspection-note');
    await expect(editor).toContainText('Current reading · 43000 km');
    expect(attempts[1]).toEqual(attempts[0]);

    await typo.getByRole('button', { name: 'Undo correction', exact: true }).click();
    await expect(editor).toContainText('After · 430000 km');
    await editor.getByRole('button', { name: 'Restore reading', exact: true }).click();
    await expect(editor).toContainText('Current reading · 430000 km');
    await editor.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(reading).toContainText('430000 km');
    await expect(open).toBeFocused();
  } finally { db.close(); }
});
