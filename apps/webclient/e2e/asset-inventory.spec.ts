import Database from 'better-sqlite3';
import { expect, test, type Page } from '@playwright/test';
import { assetDateAt, assetInventoryHref, inventoryIdentity, RpcError, type AssetInventoryChoiceQuery, type AssetInventoryFinish, type AssetInventoryMark, type AssetInventoryStart,
  type YoursReadRequest, type YoursSnapshot } from '@recued/contracts';
import { createAssetInventoryStore } from '../../../backend/server/src/storage/asset-inventory-store.js';
import { createAssetLoanStore } from '../../../backend/server/src/storage/asset-loan-store.js';
import { createContactStore } from '../../../backend/server/src/storage/contact-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../../../backend/server/src/work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../../../backend/server/src/work-entity-source-boot.js';
import { webclientCaller } from './helpers/handler-fixtures.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 620 }, timezoneId: 'UTC' });

const installInventoryFixture = async (page: Page) => {
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  let instant = Date.parse('2026-12-06T14:00:00Z');
  const now = () => instant;
  const resolver = createWorkEntityResolver(work);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver, now });
  const contacts = createContactStore(db);
  const ana = contacts.upsertManual({ email: 'ana@example.test', name: 'Ana' });
  const borrower = { contact_id: ana.contact_id ?? ana.email, name: 'Ana' };
  const loans = createAssetLoanStore(db, work, id => id === borrower.contact_id ? borrower : null, at => assetDateAt(at, 'UTC'));
  const inventoryStore = createAssetInventoryStore(db, work, loans.inventoryCustody);
  const handlers = makeWorkEntityCrudHandlers({ store: work, resolver, dispatchers, contactDisplay: contacts, now })!.handlers;
  const client = webclientCaller('inventory-browser');
  const owner = { kind: 'owner', ref: 'inventory-browser' } as const;
  const put = (id: string, name: string, serial_number: string) => work.writeAsset({ id, source_id: 'recued.asset',
    source: owner, name, serial_number }, now());
  let loseFinishReply = true;
  let loseStartReply = false;
  let heldRead: Promise<void> | undefined;

  try {
    await page.exposeFunction('__inventoryRpc', async (method: string, args: unknown) => {
      try {
        if (method === 'collection.listInstances') return { result: { instances: [] } };
        if (method === 'work_entity.source.list') return { result: { sources: work.listSources() } };
        if (method === 'yours.read') {
          const { search, limit, offset } = args as YoursReadRequest;
          const result: YoursSnapshot = {
            assets: work.listAssets({ search, limit, offset }), total_assets: work.countAssets({ search }), related_assets: [],
            classes: [], proposals: [], total_proposals: 0, occurrences: [], occasions: [], episodes: [], sources: [],
            suppressions: [], unmatched_replies: [], sphere_placements: [], phone_ready: false,
            intake: { emails_read: 0, receipts_found: 0, likely_assets: 0, last_scan_at: null },
            settings: { digest: 'off', last_time: 'off', measures: false },
          };
          return { result };
        }
        if (method === 'yours.inventory.choices') return { result: inventoryStore.choices(args as AssetInventoryChoiceQuery) };
        if (method === 'yours.inventory.list') return { result: inventoryStore.list((args as { offset: number }).offset) };
        if (method === 'yours.inventory.read') {
          const result = inventoryStore.read((args as { id: string }).id);
          await heldRead;
          return { result };
        }
        if (method === 'yours.inventory.start') {
          const result = inventoryStore.start(args as AssetInventoryStart, now());
          if (!loseStartReply) return { result };
          loseStartReply = false;
          return { error: { code: 'timeout', message: 'The start reply was lost.' } };
        }
        if (method === 'yours.inventory.mark') return { result: inventoryStore.mark(args as AssetInventoryMark, now()) };
        if (method === 'yours.inventory.finish') {
          const { count, tasks } = inventoryStore.finish(args as AssetInventoryFinish, now());
          for (const task of tasks) dispatchers.ownerTaskWritten(task);
          if (loseFinishReply) {
            loseFinishReply = false;
            return { error: { code: 'connection_lost', message: 'The finish reply was lost.' } };
          }
          return { result: count };
        }
        const handle = handlers[method as keyof typeof handlers];
        return handle ? { result: await handle(args as never, client) } : undefined;
      } catch (error) {
        return { error: { code: error instanceof RpcError ? error.code : 'internal_error',
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => {
      const rpc = (window as unknown as { __inventoryRpc(method: string, args: unknown): Promise<unknown> }).__inventoryRpc;
      Object.assign(window, { __connectionsFixture: rpc });
    });
    return { work, loans, inventoryStore, owner, borrower, put, now,
      dropStartReply() { loseStartReply = true; },
      holdRead(pending: Promise<void>) { heldRead = pending; },
      advance: (ms: number) => { instant += ms; }, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
};

test('resumes an equipment count on a phone, reviews a changed loan, and creates one linked follow-up', async ({ page }) => {
  const { work, loans, owner, borrower, put, now, advance, close } = await installInventoryFixture(page);
  try {
    put('studio-camera', 'Studio camera', 'CAM-220');
    put('field-recorder', 'Field recorder', 'AUD-470');
    put('wireless-mic', 'Wireless mic', 'MIC-221');
    const loan_id = 'inventory-browser-loan';
    loans.lend({ action: 'asset.lend', id: 'wireless-mic', request_id: loan_id,
      borrower_id: borrower.contact_id, due_on: '2026-12-08' }, owner, now());

    await page.goto(HARNESS_URL + '?journey=verification&server_profiles=multiple&settle_reads=1#yours/assets');
    await page.locator('summary[aria-label="More actions for Assets"]').click();
    await page.getByRole('link', { name: 'Equipment inventory', exact: true }).click();
    const inventory = page.getByRole('region', { name: 'Equipment inventory' });
    await inventory.getByRole('link', { name: 'New count' }).click();
    await inventory.getByRole('searchbox', { name: 'Find equipment' }).fill('AUD-470');
    await inventory.getByRole('button', { name: 'Search', exact: true }).click();
    await inventory.getByRole('checkbox', { name: /Field recorder.*AUD-470/ }).check();
    await expect(inventory.getByRole('checkbox', { name: /Studio camera/ })).toHaveCount(0);
    await inventory.getByRole('searchbox', { name: 'Find equipment' }).fill('');
    await inventory.getByRole('button', { name: 'Search', exact: true }).click();
    await inventory.getByRole('checkbox', { name: /Studio camera/ }).check();
    await inventory.getByRole('checkbox', { name: /Wireless mic/ }).check();
    await inventory.getByRole('textbox', { name: 'Count name' }).fill('Studio count');
    await inventory.getByRole('button', { name: 'Start count' }).click();
    await expect(inventory.getByRole('heading', { name: 'Studio count' })).toBeVisible();
    const countHref = new URL(page.url()).hash;

    await inventory.getByRole('searchbox', { name: 'Find in count' }).fill('CAM-220');
    await expect(inventory.getByRole('heading', { name: 'Field recorder' })).toBeHidden();
    await inventory.getByRole('button', { name: 'Mark Studio camera seen' }).click();
    await expect(inventory.getByRole('button', { name: 'Mark Studio camera seen' })).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(inventory.getByRole('button', { name: 'Mark Studio camera seen' })).toHaveAttribute('aria-pressed', 'true');
    await expect(inventory.getByText(/On loan to Ana.*Due back/)).toBeVisible();
    await inventory.getByRole('button', { name: 'Mark Field recorder not found' }).click();
    await expect(inventory.getByRole('button', { name: 'Mark Field recorder not found' })).toHaveAttribute('aria-pressed', 'true');
    await inventory.getByRole('button', { name: 'Review count' }).click();
    await inventory.getByRole('checkbox', { name: 'Create follow-up for Field recorder' }).check();
    await inventory.getByRole('checkbox', { name: 'Leave 1 item unchecked' }).check();
    advance(1000);
    loans.changeReturnDate({ action: 'asset.change_return_date', id: 'wireless-mic', loan_id,
      expected_due_on: '2026-12-08', due_on: '2026-12-09' }, now());
    await inventory.getByRole('button', { name: 'Finish count' }).click();
    const changedRecords = inventory.getByRole('checkbox', { name: 'I reviewed the changes' });
    await expect(changedRecords).toBeVisible();
    await expect(inventory.getByRole('button', { name: 'Finish count' })).toBeDisabled();
    await expect(inventory.getByText(/On loan to Ana.*Dec.*9/).first()).toBeVisible();
    expect(work.listTasks()).toHaveLength(0);
    await expect(inventory.getByRole('checkbox', { name: 'Create follow-up for Field recorder' })).toBeChecked();
    await changedRecords.check();
    await inventory.getByRole('checkbox', { name: 'Leave 1 item unchecked' }).check();
    await inventory.getByRole('button', { name: 'Finish count' }).click();
    await expect(inventory.getByText('Count finished.')).toBeInViewport();
    const task = inventory.getByRole('link', { name: 'Open follow-up for Field recorder' });
    await expect(task).toBeInViewport({ ratio: 1 });
    expect(work.listTasks()).toHaveLength(1);
    await task.click();
    await expect(page.getByRole('heading', { name: 'Follow up on Field recorder', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: countHref, exact: true })).toHaveAttribute('href', countHref);
  } finally { close(); }
});

test('keeps desktop count and review actions in reach, then finishes the selected follow-up after resizing', async ({ page }) => {
  const f = await installInventoryFixture(page);
  try {
    const assets = Array.from({ length: 18 }, (_, index) => {
      const number = String(index + 1).padStart(2, '0');
      return f.put('equipment-' + number, 'Equipment ' + number, 'STUDIO-' + number);
    });
    const borrowed = assets[3]!;
    const loan_id = 'desktop-inventory-loan';
    f.loans.lend({ action: 'asset.lend', id: borrowed.id, request_id: loan_id,
      borrower_id: f.borrower.contact_id, due_on: '2026-12-08' }, f.owner, f.now());
    const id = crypto.randomUUID();
    let count = f.inventoryStore.start({ id, title: 'Warehouse count',
      assets: assets.map(asset => ({ asset_id: asset.id, asset_created_at: asset.created_at, ...inventoryIdentity(asset) })) }, f.now());
    for (const index of [0, 1, 5, 7, 9, 11, 15]) {
      count = f.inventoryStore.mark({ id, expected_version: count.version,
        asset_id: assets[index]!.id, expected_identity: inventoryIdentity(assets[index]!), finding: 'not_found' }, f.now());
    }
    f.advance(1000);
    f.loans.changeReturnDate({ action: 'asset.change_return_date', id: borrowed.id, loan_id,
      expected_due_on: '2026-12-08', due_on: '2026-12-09' }, f.now());

    const desktop = { width: 1280, height: 620 };
    await page.setViewportSize(desktop);
    await page.goto(HARNESS_URL + '?journey=verification&server_profiles=multiple&settle_reads=1' + assetInventoryHref(id));
    const inventory = page.getByRole('region', { name: 'Equipment inventory' });
    const equipment = inventory.locator('[data-inventory-item]');
    await expect(equipment.nth(3)).toBeInViewport({ ratio: 0.99 });
    const search = inventory.getByRole('searchbox', { name: 'Find in count' });
    await search.fill('STUDIO-18');
    await expect(equipment.last()).toBeVisible();
    await expect(equipment.first()).toBeHidden();
    await search.clear();
    await equipment.last().getByRole('heading').scrollIntoViewIfNeeded();
    const scroller = page.locator('[data-recued-webclient-content]');
    const countScrollTop = await scroller.evaluate(element => element.scrollTop);
    expect(countScrollTop).toBeGreaterThan(0);
    await expect(search).toBeInViewport({ ratio: 1 });
    const review = inventory.getByRole('button', { name: 'Review count', exact: true });
    await expect(review).toBeInViewport({ ratio: 1 });
    await review.press('Enter');

    const list = inventory.locator('[data-inventory-review-items]');
    const first = list.locator('[data-inventory-item]').first().getByRole('heading');
    await expect(first).toHaveText('Equipment 04');
    await expect(inventory.getByRole('heading', { name: 'Review count' })).toBeFocused();
    const acknowledge = inventory.getByRole('checkbox', { name: 'I reviewed the changes' });
    const finish = inventory.getByRole('button', { name: 'Finish count', exact: true });
    const back = inventory.getByRole('button', { name: 'Back to count', exact: true });
    await expect(finish).toBeDisabled();
    await expect(finish).toBeInViewport({ ratio: 1 });
    await list.getByRole('heading', { name: 'Equipment 16' }).scrollIntoViewIfNeeded();
    await expect(acknowledge).toBeInViewport({ ratio: 1 });
    await expect(finish).toBeInViewport({ ratio: 1 });
    await expect(back).toBeInViewport({ ratio: 1 });

    await back.press('Enter');
    await expect(review).toBeFocused();
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(countScrollTop);
    await review.press('Enter');
    const followUp = inventory.getByRole('checkbox', { name: 'Create follow-up for Equipment 16' });
    await acknowledge.check();
    await followUp.check();
    await followUp.focus();
    await page.setViewportSize({ width: 390, height: 620 });
    await expect(first).toHaveText('Equipment 04');
    await expect(followUp).toBeFocused();
    await expect(followUp).toBeChecked();
    await page.setViewportSize(desktop);
    await expect(first).toHaveText('Equipment 04');
    await expect(followUp).toBeFocused();
    await expect(acknowledge).toBeChecked();
    await expect(finish).toBeDisabled();
    await inventory.getByRole('checkbox', { name: 'Leave 11 items unchecked' }).check();
    await expect(finish).toBeEnabled();
    expect(f.work.listTasks()).toHaveLength(0);

    await list.getByRole('heading', { name: 'Equipment 16' }).scrollIntoViewIfNeeded();
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await finish.press('Enter');
    await expect(inventory.getByText('Count finished.')).toBeInViewport({ ratio: 1 });
    await expect(inventory.getByRole('link', { name: 'Open follow-up for Equipment 16' })).toBeInViewport({ ratio: 1 });
    const heading = inventory.getByRole('heading', { name: 'Warehouse count' });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 1 });
    expect(f.work.listTasks().map(task => task.title)).toEqual(['Follow up on Equipment 16']);
  } finally { f.close(); }
});

test('keeps serials through selection, rechecks a corrected camera and recovers lost start and finish replies', async ({ page }) => {
  const f = await installInventoryFixture(page);
  try {
    f.put('camera', 'Studio camera', 'CAM-220');
    f.put('other', 'Studio camera', 'CAM-120');
    await page.goto(HARNESS_URL + '?settle_reads=1' + assetInventoryHref('new'));
    const inventory = page.getByRole('region', { name: 'Equipment inventory' });
    const check = (name: string) => inventory.getByRole('checkbox', { name });
    const button = (name: string) => inventory.getByRole('button', { name });
    const title = inventory.getByRole('textbox', { name: 'Count name' });
    await title.fill('Studio equipment');
    await button('Select this page').click();
    await inventory.getByText('Selected equipment (2)').click();
    await button('Remove Studio camera · CAM-120').click();
    await expect(button('Remove Studio camera · CAM-220')).toBeVisible();
    f.put('camera', 'Studio camera', 'CAM-330');
    await button('Start count').click();
    await expect(button('Start count')).toBeDisabled();
    await expect(title).toHaveValue('Studio equipment');
    await button('Use current details for Studio camera · CAM-330').click();
    expect(f.inventoryStore.list().counts).toHaveLength(0);
    // Production also listens to popstate, which can run synchronously inside the
    // hash assignment. Forward that event to the harness's hashchange-only listener.
    await page.evaluate(() => {
      window.addEventListener('popstate', () => window.dispatchEvent(new HashChangeEvent('hashchange')), { once: true });
    });
    const prompts: string[] = [];
    page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.dismiss(); });
    f.dropStartReply();
    await button('Start count').click();
    await expect(inventory.locator('[data-inventory-progress]')).toBeVisible();
    expect(prompts).toEqual([]);
    await button('Mark Studio camera not found · CAM-330').click();
    await button('Review count').click();
    await check('Create follow-up for Studio camera · CAM-330').check();
    await button('Back to count').click();
    await button('Review count').click();
    await expect(check('Create follow-up for Studio camera · CAM-330')).toBeChecked();
    f.put('camera', 'Studio camera', 'CAM-752');
    await button('Finish count').click();
    await expect(button('Recheck 1 item')).toBeVisible();
    await expect(button('Finish count')).toBeDisabled();
    await expect(check('Create follow-up for Studio camera · CAM-752')).not.toBeChecked();
    expect(f.work.listTasks()).toHaveLength(0);
    await button('Mark Studio camera not found · CAM-752').click();
    await check('I reviewed the changes').check();
    await check('Create follow-up for Studio camera · CAM-752').check();
    await button('Finish count').click();
    await expect(inventory.getByRole('link', { name: 'Open follow-up for Studio camera · CAM-752' })).toBeInViewport();
    expect(f.inventoryStore.list().counts).toHaveLength(1);
    const tasks = f.work.listTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.body).toContain('Serial CAM-752');
    expect(tasks[0]?.body).toContain('Serial at count start · CAM-330');
  } finally { f.close(); }
});

test('distinguishes swapped serials, locks findings during review and exposes unchecked equipment', async ({ page }) => {
  const f = await installInventoryFixture(page);
  let resume!: () => void;
  try {
    const assets = [f.put('one', 'Camera', 'CAM-220'), f.put('two', 'Camera', 'CAM-752'), f.put('mic', 'Mic', 'MIC-1')];
    const id = crypto.randomUUID();
    f.inventoryStore.start({ id, title: 'Camera check', assets: assets.map(asset => ({
      asset_id: asset.id, asset_created_at: asset.created_at, ...inventoryIdentity(asset),
    })) }, f.now());
    f.put('one', 'Camera', 'CAM-752');
    f.put('two', 'Camera', 'CAM-220');
    await page.goto(HARNESS_URL + '?settle_reads=1' + assetInventoryHref(id));
    const inventory = page.getByRole('region', { name: 'Equipment inventory' });
    const search = inventory.getByRole('searchbox', { name: 'Find in count' });
    await search.fill('CAM-220');
    await expect(inventory.getByRole('heading', { name: 'Camera', exact: true })).toHaveCount(2);
    await expect(inventory.getByRole('button', { name: 'Mark Camera seen · CAM-752' })).toHaveCount(0);
    await expect(inventory.getByRole('button', { name: 'Show current equipment' })).toBeVisible();
    await inventory.getByRole('button', { name: 'Mark Camera seen · CAM-220' }).click();
    await expect(inventory.getByText('Finding saved.')).toBeVisible();
    expect(f.inventoryStore.read(id).items.map(item => item.finding)).toEqual([null, 'seen', null]);
    await search.clear();
    await inventory.getByRole('combobox', { name: 'Show equipment' }).selectOption('unchecked');
    await expect(inventory.getByRole('heading', { name: 'Camera', exact: true })).toHaveCount(1);
    f.holdRead(new Promise<void>(resolve => { resume = resolve; }));
    await inventory.getByRole('button', { name: 'Review count' }).click();
    await expect(inventory.getByRole('button', { name: 'Mark Mic not found' })).toBeDisabled();
    resume();
    await expect(inventory.getByRole('heading', { name: 'Mic', exact: true })).toBeVisible();
    await inventory.getByRole('checkbox', { name: 'I reviewed the changes' }).check();
    await expect(inventory.getByRole('button', { name: 'Finish count' })).toBeDisabled();
    await inventory.getByRole('checkbox', { name: 'Leave 2 items unchecked' }).check();
    await expect(inventory.getByRole('button', { name: 'Finish count' })).toBeEnabled();
  } finally { resume?.(); f.close(); }
});
