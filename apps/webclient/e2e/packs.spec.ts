import { expect, test, type Page } from '@playwright/test';
import type {
  BulkPackManifest,
  InvoiceHoursApplyRequest, InvoiceHoursReviewRequest, InvoiceHoursRow, UnbilledHoursOverview,
  PackRemovalApply, PackRemovalPlan, PackRemovalReview,
  PackRepairApply, PackRepairApplyResult, PackRepairEntry, PackRepairPlan, PackRepairReview,
  PackRestoreStage, PackUpdateTestResult, PackUpdateView, RecipeDefinition,
} from '@recued/contracts';
import { HARNESS_URL, LIST_PREVIEW, SHARED_REFERENCE_ID, installFullAppHooks } from './helpers/full-app.js';

/** Packs browser journeys against the deterministic full-app harness. */
const PACKS_ADD_INPUT = 'data-recued-packs-surface-add-input';
const PACKS_INSTALLED_ONLY = 'data-recued-packs-surface-installed-only';
const LIST_PREVIEW_CLOSE = 'data-recued-list-preview-close';
const LIST_PREVIEW_OPEN = 'data-recued-list-preview-open';
const managePacks = (page: Page) => page.getByRole('button', { name: 'Manage', exact: true });
const packFilters = (page: Page) => page.getByRole('button', { name: /^Filters(?: \(\d+\))?$/u });

installFullAppHooks();

for (const width of [390]) {
  test(`Packs retains an edited Use result and Manage selection through release history at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(
      `${HARNESS_URL}?packs=installed&recipe_result=editable-grid#packs/installed-mail`,
    );
    await page.waitForFunction(() => window.__app?.ready === true);
    const app = page.locator('[data-recued-pack-app="installed-mail"]');
    const amount = app.locator('[data-recued-recipes-result-grid-cell="0:amount"]');
    await amount.fill('125.00');
    const executions = await page.evaluate(() => window.__app.rpcCallCount('execute'));

    await page.locator(
      '[data-recued-packs-detail-tab-group="primary"][data-recued-packs-detail-tab="detail"]',
    ).click();
    const permissions = page.locator(
      '[data-recued-packs-detail-tab-group="manage"][data-recued-packs-detail-tab="permissions"]',
    );
    await permissions.click();
    await page.getByRole('button', { name: 'Release history', exact: true }).click();
    await expect(page.getByRole('region', {
      name: 'Release history for Installed Mail',
    })).toBeVisible();
    await page.getByRole('button', { name: 'Close release history', exact: true }).click();
    await expect(permissions).toHaveAttribute('aria-selected', 'true');

    await page.locator(
      '[data-recued-packs-detail-tab-group="primary"][data-recued-packs-detail-tab="use"]',
    ).click();
    await expect(amount).toHaveValue('125.00');
    expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(executions);
    await page.locator(
      '[data-recued-packs-detail-tab-group="primary"][data-recued-packs-detail-tab="detail"]',
    ).click();
    await expect(permissions).toHaveAttribute('aria-selected', 'true');
  });
}

test('Desktop Pack update keeps the heading and decisions in reach through testing and expiry', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.clock.install();
  await page.addInitScript(() => {
    const slug = 'installed-mail';
    const hash = 'a'.repeat(64);
    const recipes = ['installed-mail-digest', 'installed-mail-archive', 'installed-mail-folders']
      .map(recipe => ({ slug: recipe, version: 2 }));
    const manifest: BulkPackManifest = {
      manifest_version: 1, slug, publisher: 'recued-core', version: 2,
      name: 'Installed Mail', description: 'Sort mail into focused views and prepare replies.',
      pack_kind: 'recipe_pack', service_kind: 'workflow', tags: ['mail'],
      requires: ['install_bulk_pack'], recipes,
      contents: recipes.map(recipe => ({ type: 'recipe', ...recipe })),
    };
    const view: PackUpdateView = {
      pack_slug: slug, managed: true, revision: 1, installed_version: 1,
      candidate: null, qualification: null, applied: false,
    };
    const recipe = (recipe_id: string, version: number): RecipeDefinition => ({
      recipe_id, version, ttl: 0, variables: {}, prefetch_steps: [], steps: [], output: { render: [] },
      metadata: { name: recipe_id, description: 'Reads mail for review.', author: 'owner', supported_platforms: [] },
    });
    let testRuns = 0;
    window.__connectionsFixture = async (method) => {
      if (method === 'packs.tool_status') return { result: { packs: [] } };
      if (method === 'packs.list') return { result: {
        packs: [{
          ...manifest, manifest, pre_install: false, installed: false, installed_any_version: true,
          recipe_count: recipes.length, recipe_refs: recipes, body_visibility_grant_keys: [],
          body_visibility_grant_count: 0,
        }],
        installed_versions: [{ slug, version: 1 }],
      } };
      if (method === 'packs.resolveBySlug') return { result: { manifest, manifest_review_hash: hash } };
      if (method === 'packs.install_preview') return { result: {
        resolved: true, hidden_count: 0, will_enable: [],
        update_tests: { managed: true, manifest_hash: hash },
        vendor_permissions: { fingerprint: hash, resolved: true, changes: [
          {
            pack_slug: slug, pack_name: manifest.name, slot: 'outlook',
            required_scopes: ['Mail.Read', 'Mail.Send', 'Mail.ReadWrite'],
            current_connections: ['work-outlook'], connections: [],
          },
          {
            pack_slug: slug, pack_name: manifest.name, slot: 'onedrive', required_scopes: ['Files.Read'],
            current_connections: ['work-onedrive'], connections: [],
          },
        ] },
      } };
      if (method === 'recipe.regression.get') return { result: { head_revision: 0, versions: [], version: null } };
      if (method === 'packs.update.get') return { result: structuredClone(view) };
      if (method === 'packs.update.stage') {
        view.revision++;
        view.candidate = {
          version: 2, name: manifest.name, source: 'bundled', manifest_hash: hash, digest: 'candidate',
          recipes: recipes.map(({ slug: id }) => ({ recipe_id: id, before: recipe(id, 1), after: recipe(id, 2) })),
        };
        return { result: structuredClone(view) };
      }
      if (method === 'packs.update.test') {
        testRuns++;
        if (testRuns === 1) {
          const result: PackUpdateTestResult = { ...view, comparisons: [{
            recipe_id: 'installed-mail-digest', revision: 1, suite_digest: 'suite',
            baseline_hash: 'before', candidate_hash: 'candidate', passed: 0, failed: 1, changed: 1, cases: [{
              case_id: 'unread', name: 'Unread count', changes: [],
              baseline: { passed: true, simulation: { status: 'passed', steps: [] }, assertions: [] },
              candidate: { passed: false, simulation: { status: 'passed', steps: [] }, assertions: [{
                index: 0, passed: false, present: true, actual: 0, message: 'Expected two unread messages.',
              }] },
            }],
          }] };
          return { result };
        }
        view.qualification = {
          review_id: 'passing-update', expires_at: Date.now() + 900_000, passed: 3,
          suites: recipes.map(({ slug: id }) => ({ recipe_id: id, revision: 1, digest: 'suite-' + id })),
        };
        return { result: { ...view, comparisons: [] } };
      }
    };
  });
  await page.goto(`${HARNESS_URL}?packs=installed&settle_reads=1#packs/installed-mail`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const read = 'packs.update.get';
  const testRpc = 'packs.update.test';
  await page.evaluate((methods) => {
    for (const method of methods) window.__app.holdRpcResponses?.(method);
  }, [read, testRpc]);
  const release = (method: string) => page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc), method);
  const calls = (method: string) => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method);
  const content = page.locator('[data-recued-webclient-content]');
  const scrollTop = () => content.evaluate(el => el.scrollTop);
  const opener = page.locator('[data-recued-packs-row-install="installed-mail"]');
  await opener.focus();
  await content.evaluate(el => { el.scrollTop = 65; });
  const origin = await scrollTop();

  const review = page.getByRole('region', { name: 'Update Installed Mail?' });
  const heading = review.getByRole('heading', { name: 'Update Installed Mail?' });
  const sidebar = review.locator('.packs-dialog-decision');
  const status = review.locator('[data-pack-update-status]');
  const update = sidebar.locator('[data-recued-packs-dialog-install]');
  const cancel = sidebar.getByRole('button', { name: 'Cancel', exact: true });
  const testSaved = review.getByRole('button', { name: 'Test staged update', exact: true });
  const acknowledgement = review.getByRole('checkbox', { name: /I reviewed the tested recipe changes/ });
  await page.keyboard.press('Enter');
  await expect(review).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(status).toContainText('Loading or staging');
  const reviewTop = await scrollTop();
  await cancel.focus();
  await expect.poll(() => release(read)).toBe(1);
  await expect(status).toContainText('Loaded staged update protection');
  await expect(cancel).toBeFocused();
  await expect.poll(scrollTop).toBe(reviewTop);

  const stage = review.getByRole('button', { name: 'Restage current update', exact: true });
  await expect(stage).toBeInViewport({ ratio: 1 });
  await expect(update).toBeDisabled();
  await stage.press('Enter');
  await expect(status).toContainText('Update staged.');
  await expect(status).toBeFocused();
  await expect(testSaved).toBeInViewport({ ratio: 1 });
  await testSaved.press('Enter');
  await expect(status).toContainText('Testing staged pack recipes');
  await expect(status).toBeFocused();
  await expect(update).toBeDisabled();
  await expect.poll(() => release(testRpc)).toBe(1);
  await expect(status).toContainText('The staged update did not pass');
  await expect(update).toBeDisabled();
  await expect(acknowledgement).toHaveCount(0);
  const failed = review.locator('.packs-dialog-review').getByText('installed-mail-digest: 0 passed, 1 failed');
  await failed.press('Enter');
  await expect(review.getByText('Expected two unread messages.', { exact: true })).toBeVisible();

  await testSaved.press('Enter');
  await expect.poll(() => release(testRpc)).toBe(1);
  await expect(status).toContainText('The staged update passed');
  await expect(update).toBeDisabled();
  const vendor = review.getByRole('checkbox', { name: /I reviewed vendor permissions/ });
  await vendor.press('Space');
  await expect(vendor).toBeChecked();
  await expect(update).toBeDisabled();
  await acknowledgement.press('Space');
  await expect(acknowledgement).toBeChecked();
  await expect(update).toBeEnabled();

  const changes = review.getByText('Recipe changes: installed-mail-digest', { exact: true });
  await changes.press('Enter');
  await acknowledgement.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(review.locator('.packs-dialog-review').locator('[data-pack-update-ack]')).toBeFocused();
  await expect(acknowledgement).toBeInViewport({ ratio: 0.99 });
  await expect(acknowledgement).toBeChecked();
  await expect(changes.locator('..')).toHaveAttribute('open', '');
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(sidebar.locator('[data-pack-update-ack]')).toBeFocused();
  await expect(acknowledgement).toBeInViewport({ ratio: 0.99 });
  await expect(acknowledgement).toBeChecked();
  await expect(changes.locator('..')).toHaveAttribute('open', '');

  await page.clock.fastForward(900_002);
  await expect(status).toContainText('The passing result expired');
  await expect(status).toBeFocused();
  await expect(acknowledgement).toHaveCount(0);
  await expect(update).toBeDisabled();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  expect(await calls('packs.install')).toBe(0);
  await cancel.press('Enter');
  await expect(review).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect.poll(scrollTop).toBe(origin);
});

test('Desktop release history reveals an older restore and returns to the previous tab and scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.addInitScript(() => {
    const releases = Array.from({ length: 6 }, (_, index) => {
      const sequence = 6 - index;
      return {
        release_id: `retained-${sequence}`,
        sequence,
        created_at: 1_770_000_000_000 + sequence * 86_400_000,
        digest: `release-${sequence}`,
        current: index === 0,
        packs: [
          { pack_slug: 'shared-mail-provider', name: 'Shared Mail Provider', version: sequence + 1 },
          { pack_slug: 'installed-mail', name: 'Installed Mail', version: sequence },
        ],
      };
    });
    let view: PackUpdateView = {
      pack_slug: 'installed-mail',
      managed: true,
      revision: 6,
      installed_version: 6,
      candidate: null,
      qualification: null,
      applied: false,
      releases,
    };
    const recipe = (recipe_id: string, version: number): RecipeDefinition => ({
      recipe_id, version, ttl: 0,
      metadata: { name: recipe_id, description: 'Reads the mailbox.', author: 'owner', supported_platforms: [] },
      variables: {}, prefetch_steps: [], steps: [], output: { render: [] },
    });
    window.__connectionsFixture = async (method, input) => {
      if (method === 'packs.tool_status') return { result: { packs: [] } };
      if (method === 'recipe.regression.get') return { result: { head_revision: 0, versions: [], version: null } };
      if (method === 'packs.update.get') return { result: view };
      if (method === 'packs.update.restore') {
        const request = input as PackRestoreStage;
        const release = releases.find((candidate) => candidate.release_id === request.release_id);
        if (!release) return { error: { code: 'INVALID_ARGUMENT', message: 'Unknown retained release.' } };
        view = {
          ...view,
          revision: view.revision + 1,
          qualification: null,
          candidate: {
            version: release.sequence, name: 'Installed Mail', manifest_hash: 'a'.repeat(64),
            digest: release.digest, source: 'bundled',
            packs: release.packs.map((pack, index) => ({
              ...pack, installed_version: index === 0 ? 7 : 6,
              dependencies: index === 0 ? [] : ['shared-mail-provider'],
            })),
            recipes: [{
              recipe_id: 'installed-mail-digest', pack_slug: 'installed-mail',
              before: recipe('installed-mail-digest', 6), after: recipe('installed-mail-digest', release.sequence),
            }],
            restore: release,
          },
        };
        return { result: view };
      }
      if (method === 'packs.update.test' && view.candidate?.restore) {
        view = { ...view, qualification: {
          review_id: 'restore-review',
          expires_at: Date.now() + 120_000,
          passed: 1,
          suites: [{ recipe_id: 'installed-mail-digest', revision: 1, digest: 'suite-1' }],
        } };
        return { result: { ...view, comparisons: [] } };
      }
    };
  });
  await page.goto(`${HARNESS_URL}?packs=installed&settle_reads=1#packs/installed-mail`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const panel = page.locator('[data-recued-packs-panel]');
  await panel.getByRole('tab', { name: 'Manage', exact: true }).click();
  const permissions = panel.locator('[data-recued-packs-detail-tab-group="manage"][data-recued-packs-detail-tab="permissions"]');
  await permissions.click();
  const content = page.locator('[data-recued-webclient-content]');
  const scrollTop = () => content.evaluate((element) => element.scrollTop);
  const opener = page.getByRole('button', { name: 'Release history', exact: true });
  await opener.focus();
  await content.evaluate((element) => { element.scrollTop = 58; });
  const origin = await scrollTop();
  expect(origin).toBeGreaterThan(0);
  await page.keyboard.press('Enter');

  const history = page.getByRole('region', { name: 'Release history for Installed Mail' });
  const close = history.getByRole('button', { name: 'Close release history' });
  const stage = history.getByRole('button', { name: 'Stage release 1', exact: true });
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(stage).toBeEnabled();
  await expect(history).toBeFocused();
  const historyTop = await scrollTop();
  await stage.focus();
  await expect.poll(scrollTop).toBeGreaterThan(historyTop);
  await expect(close).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');

  const status = history.locator('[data-pack-update-status]');
  const plan = history.locator('[data-pack-update-plan]');
  await expect(plan).toContainText('Installed Mail: version 6 → 1');
  await expect(plan).toBeInViewport({ ratio: 1 });
  await expect(status).toBeFocused();
  await expect(history.locator('[data-pack-release="retained-1"]')).toContainText('Staged for restore');
  const testRestore = history.getByRole('button', { name: 'Test staged restore', exact: true });
  const apply = history.getByRole('button', { name: 'Apply reviewed restore', exact: true });
  await expect(testRestore).toBeInViewport({ ratio: 1 });
  await expect(apply).toBeDisabled();
  await testRestore.press('Enter');
  await expect(status).toContainText('The staged restore passed');
  await expect(apply).toBeDisabled();
  const acknowledge = history.locator('[data-pack-update-ack]');
  await acknowledge.press('Space');
  await expect(acknowledge).toBeFocused();
  await expect(apply).toBeEnabled();
  await close.press('Enter');

  await expect(history).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(permissions).toHaveAttribute('aria-selected', 'true');
  await expect.poll(scrollTop).toBe(origin);
  expect(await page.evaluate(() => window.__app.rpcCallCount('packs.update.apply'))).toBe(0);
});

test('Packs reaches installation repair during a catalog failure and recovers the same cleanup', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.route('https://recued.com/catalog/**', (route) => route.fulfill({ status: 503 }));
  await page.clock.install();
  await page.addInitScript(() => {
    const entries: PackRepairEntry[] = Array.from({ length: 6 }, (_, index) => ({
      pack: {
        inventory_key: 'local-pack-' + (index + 1),
        pack_slug: 'local-pack-' + (index + 1),
        publisher: 'fixture-publisher',
      },
      inventory: false,
      recipes: [],
      ingredients: [],
      metadata: { grants: 1, body_grants: 0, bindings: 1, defaults: 0, holders: 0, templates: 0, protection: false, history: true },
      removal: 'unconfirmed',
      findings: [{ code: 'orphaned_metadata', message: 'Local metadata remains after an interrupted removal.' }],
      next_step: 'review_cleanup',
    }));
    let plan: PackRepairPlan | undefined;
    let completed: { request: PackRepairApply; result: PackRepairApplyResult } | undefined;
    const attempts: PackRepairApply[] = [];
    let writes = 0;
    window.__connectionsFixture = async (method, input) => {
      if (method === 'packs.list') return { result: { packs: [], installed_versions: [] } };
      if (method === 'packs.tool_status') return { result: { packs: [] } };
      if (method === 'packs.repair.inspect') {
        return { result: {
          inspected_at: Date.now(), entries, unattributed_manifests: [],
          recent_repairs: completed ? [{ request: completed.request, receipt: completed.result.receipt }] : [],
          unavailable_receipts: 0,
        } };
      }
      if (method === 'packs.repair.review') {
        const request = input as PackRepairReview;
        const entry = entries.find((item) => item.pack.inventory_key === request.inventory_key);
        if (!entry) return { error: { code: 'INVALID_ARGUMENT', message: 'Unknown local installation.' } };
        plan = {
          review_id: request.request_id,
          expires_at: Date.now() + 60_000,
          entry,
          action: 'retire_orphaned_metadata',
          blockers: [],
          changes: ['Revoke one pack-owned grant and remove one catalog binding.'],
          manifests_removed: [], ingredients_removed: [], ingredients_kept: [],
          connections: [], would_disable: [], would_degrade: [],
          unknown_dependencies: [entries[0]!.pack],
        };
        return { result: plan };
      }
      if (method !== 'packs.repair.apply') return;
      const request = input as PackRepairApply;
      attempts.push(request);
      if (completed && JSON.stringify(request) === JSON.stringify(completed.request)) {
        sessionStorage.setItem('pack-repair-writes', JSON.stringify({ attempts, writes }));
        return { result: completed.result };
      }
      if (completed || !plan || plan.review_id !== request.review_id || plan.expires_at <= Date.now()
        || !request.acknowledge_local_cleanup || !request.acknowledge_unknown_dependencies) {
        return { error: { code: 'INVALID_ARGUMENT', message: 'An active review and both acknowledgements are required.' } };
      }
      writes += 1;
      completed = {
        request,
        result: {
          receipt: {
            review_id: request.review_id, request_id: request.request_id, completed_at: Date.now(),
            pack: plan.entry.pack, action: 'retire_orphaned_metadata', changes: plan.changes,
          },
          reconciliation_pending: false,
        },
      };
      sessionStorage.setItem('pack-repair-writes', JSON.stringify({ attempts, writes }));
      return { error: { code: 'INTERNAL', message: 'The cleanup reply was lost.' } };
    };
  });
  await page.goto(HARNESS_URL + '?packs=installed&settle_reads=1#packs');
  await page.waitForFunction(() => window.__app?.ready === true);
  const browse = page.locator('[data-recued-packs-surface-list]');
  const catalogRetry = browse.locator('[data-recued-discover-retry]');
  await expect(catalogRetry).toBeVisible();
  await managePacks(page).press('Enter');
  const opener = browse.getByRole('button', { name: 'Installation health and repair', exact: true });
  const panel = browse.getByRole('region', { name: 'Installation health and repair', exact: true });
  await opener.press('Enter');
  await expect(opener).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.getByRole('heading', { name: 'Installation health and repair' })).toBeFocused();
  await panel.getByRole('button', { name: 'Inspect local installations' }).press('Enter');
  await expect(panel).toContainText('6 local pack identities inspected');

  const installation = panel.locator('[data-pack-repair-entry="local-pack-6"]');
  const reviewAction = installation.getByRole('button', { name: 'Review local cleanup' });
  const status = panel.locator('[data-pack-repair-status]');
  const review = panel.locator('[data-pack-repair-review]');
  const confirm = review.getByRole('button', { name: 'Confirm reviewed local cleanup' });
  const approve = review.getByRole('checkbox', { name: /I inspected the current state/ });
  const unknown = review.getByRole('checkbox', { name: /I understand these installations/ });
  await reviewAction.press('Enter');
  await expect(review.getByRole('heading', { name: 'Review repair for local-pack-6' })).toBeInViewport({ ratio: 1 });
  await expect(reviewAction).toHaveAttribute('aria-current', 'true');
  await expect(status).toBeFocused();
  await expect(confirm).toBeDisabled();
  await approve.check();
  await expect(confirm).toBeDisabled();
  await unknown.check();
  await expect(confirm).toBeEnabled();
  await page.clock.fastForward(60_001);
  await expect(status).toContainText('The repair review expired');
  await expect(confirm).toBeDisabled();
  expect(await page.evaluate(() => window.__app.rpcCallCount('packs.repair.apply'))).toBe(0);

  await review.getByRole('button', { name: 'Review current state again' }).press('Enter');
  await expect(status).toContainText('Review the exact local changes');
  await expect(approve).not.toBeChecked();
  await expect(unknown).not.toBeChecked();
  await approve.check();
  await unknown.check();
  await confirm.press('Enter');
  await expect(status).toContainText('The cleanup reply was lost');
  const written = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('pack-repair-writes')!));
  const first = await written();
  expect(first).toMatchObject({ writes: 1, attempts: [{ acknowledge_local_cleanup: true, acknowledge_unknown_dependencies: true }] });

  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await expect(catalogRetry).toBeVisible();
  await opener.press('Enter');
  await panel.getByRole('button', { name: 'Recover repair receipt', exact: true }).press('Enter');
  await expect(panel).toContainText('Local cleanup completed; receipt');
  expect(await written()).toEqual({ writes: 1, attempts: [first.attempts[0], first.attempts[0]] });
});

test('A late catalog read preserves focus in installation repair', async ({ page }) => {
  await page.route('https://recued.com/catalog/**', (route) => route.fulfill({ status: 503 }));
  await page.goto(HARNESS_URL + '?packs=installed&settle_reads=1#packs');
  await page.waitForFunction(() => window.__app?.ready === true);
  const browse = page.locator('[data-recued-packs-surface-list]');
  const installed = browse.locator('[data-recued-discover-card][data-id="installed-mail"]');
  const search = browse.getByRole('searchbox', { name: 'Search packs…' });
  await expect(installed).toBeVisible();
  await search.fill('Installed Mail');
  await page.evaluate(() => window.__app.setHash('#settings'));
  await expect(page.locator('[data-recued-settings-route]')).toBeVisible();
  await page.evaluate(() => {
    window.__app.holdRpcResponses?.('packs.list');
    window.__app.setHash('#packs');
  });

  await managePacks(page).press('Enter');
  await browse.getByRole('button', { name: 'Installation health and repair', exact: true }).press('Enter');
  const heading = browse.getByRole('heading', { name: 'Installation health and repair', exact: true });
  await expect(heading).toBeFocused();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('packs.list'))).toBeGreaterThan(0);
  await expect(installed).toBeVisible();
  await expect(search).toHaveValue('Installed Mail');
  await expect(heading).toBeFocused();
});

/** Delete opens a reviewed removal (e72489a86): the impact loads into the
 *  strip and its status takes focus, and Confirm stays disabled until the owner
 *  acknowledges that impact. Acknowledges by keyboard and returns Confirm,
 *  focused. */
const acknowledgeRemoval = async (page: Page, slug: string) => {
  const review = page.locator('[data-pack-removal-review]');
  await expect(review.locator('[data-pack-removal-status]')).toBeFocused();
  const acknowledge = review.locator('[data-pack-removal-ack]');
  await acknowledge.focus();
  await page.keyboard.press('Space');
  await expect(acknowledge).toBeChecked();
  const confirm = page.locator(`[data-recued-packs-row-delete-confirm="${slug}"]`);
  await expect(confirm).toHaveText('Confirm reviewed removal');
  await expect(confirm).toBeEnabled();
  // Establish ownership before checking keyboard activation and its repaint.
  // WebKit's native Tab policy can skip buttons on macOS.
  await confirm.focus();
  await expect(confirm).toBeFocused();
  return confirm;
};

// D-404 slice B2 (D-323's P6) — a pack page opened from a chat answer's install offer offers the way back.
test('D-404 slice B2 — a pack page opened from a chat answer offers Back to chat; opened from Packs, none', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?packs=installed#packs/installed-mail/return/chat/chat_1/message_9`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const back = page.locator('[data-packs-back-to-chat]');
  await expect(back).toHaveAttribute('href', '#chat/session/chat_1/answer/message_9');
  await expect(back).toHaveText('Back to chat');
  await page.goto(`${HARNESS_URL}?packs=installed#packs/installed-mail`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.locator('[data-recued-packs-detail-tab="use"]').first()).toBeVisible();
  await expect(page.locator('[data-packs-back-to-chat]')).toHaveCount(0);
});

test('D-404 slice E — an installed pack with nothing in Yours to work on: Needs attention and its page say so, with Yours\' form', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?packs=installed&pack_things=1#packs`);
  await page.waitForFunction(() => window.__app?.ready === true);
  // The row's badge, and Needs attention once opened (it starts closed).
  await expect(page.getByText('Needs a thing in Yours', { exact: true }).first()).toBeVisible();
  const needs = page.locator('[data-recued-packs-needs]');
  await needs.getByText('Needs attention (1)').click();
  await expect(needs.getByText('Needs a thing in Yours')).toBeVisible();
  await page.goto(`${HARNESS_URL}?packs=installed&pack_things=1#packs/installed-mail`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const things = page.locator('[data-recued-packs-things]');
  await expect(things.getByRole('heading', { name: 'Things in Yours', exact: true })).toBeVisible();
  await expect(things).toContainText('No Passport or ID card in Yours yet. One of them is enough.');
  await expect(things.getByRole('link', { name: 'Add an ID card', exact: true })).toHaveAttribute('href', '#yours/new/travel_id_card');
  await things.getByRole('link', { name: 'Add a Passport', exact: true }).click();
  await expect(page).toHaveURL(/#yours\/new\/travel_passport$/u);
});

test('Packs Add preserves IME composition and restores focus during a slow catalogue read', async ({ page }) => {
  await page.goto(HARNESS_URL + '?packs=installed&hold_rpc=packs.list&settle_reads=1#packs');
  await page.waitForFunction(() => window.__app?.ready === true);

  const addPack = page.getByRole('button', { name: 'Add pack', exact: true });
  const input = page.locator(`[${PACKS_ADD_INPUT}]`);
  await expect(input).toBeHidden();
  await addPack.press('Enter');
  await expect(input).toBeFocused();
  await input.fill('日本語パック');
  await input.focus();
  const composingEnter = await input.evaluate((field) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    const dispatched = field.dispatchEvent(event);
    return { dispatched, defaultPrevented: event.defaultPrevented };
  });
  expect(composingEnter).toEqual({
    dispatched: true,
    defaultPrevented: false,
  });
  await expect(page).toHaveURL(/#packs$/);
  await expect(input).toHaveValue('日本語パック');
  await input.press('Escape');
  await expect(addPack).toBeFocused();
  await expect(input).toBeHidden();
  await addPack.press('Enter');
  await expect(input).toHaveValue('日本語パック');

  await page.keyboard.press('Enter');
  await expect.poll(
    () => page.evaluate(() => location.hash),
  ).toBe(`#packs/${encodeURIComponent('日本語パック')}`);
  await expect(input).toHaveValue('');
  await page.goBack();
  await expect(page).toHaveURL(/#packs$/u);
  await expect(addPack).toBeFocused();
  await expect(page.locator('[data-recued-discover-status]')).toHaveText('Loading packs…');
  await page.evaluate(() => window.__app.releaseRpcResponses?.('packs.list'));
});

test('Packs keeps both catalogue scope controls keyboard-owned during a source read', async ({ page }) => {
  let releaseCatalogSearch!: () => void;
  const catalogSearch = new Promise<void>((resolve) => { releaseCatalogSearch = resolve; });
  let catalogSearchCalls = 0;
  await page.route('https://recued.com/catalog/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/catalog/versions')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ versions: { 'installed-mail': 1 } }),
      });
      return;
    }
    if (url.pathname.endsWith('/catalog/search')) {
      catalogSearchCalls += 1;
      await catalogSearch;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          rows: [
            {
              slug: 'installed-mail',
              publisher_id: 'recued-core',
              name: 'Installed Mail',
              description: 'An installed mail workflow pack.',
              version: 1,
              pack_kind: 'capability',
              service_kind: 'workflow',
              tags: ['mail'],
              download_count: 12,
              item_count: 1,
              recipe_refs: [],
              created_at: '2026-01-01T00:00:00.000Z',
            },
            {
              slug: 'available-crm',
              publisher_id: 'acme',
              name: 'Available CRM',
              description: 'A marketplace CRM pack.',
              version: 2,
              pack_kind: 'capability',
              service_kind: 'entity_platform',
              tags: ['crm'],
              download_count: 8,
              item_count: 2,
              recipe_refs: [],
              created_at: '2026-02-01T00:00:00.000Z',
            },
          ],
          total: 2,
          totalPages: 1,
          page: 1,
          facets: {},
        }),
      });
      return;
    }
    await route.abort();
  });
  await page.goto(`${HARNESS_URL}?packs=installed`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#packs'));

  const installed = page.getByRole('button', { name: 'Installed', exact: true });
  const all = page.getByRole('button', { name: 'All packs', exact: true });
  await expect(page.getByText('Installed Mail', { exact: true })).toBeVisible();
  await expect(installed).toHaveAttribute('aria-pressed', 'true');
  await expect(all).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Available CRM', { exact: true })).toHaveCount(0);
  expect(catalogSearchCalls).toBe(0);
  await all.press('Enter');
  await expect(installed).toHaveAttribute('aria-pressed', 'false');
  await expect(installed).toHaveAttribute('aria-disabled', 'true');
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(all).toHaveAttribute('aria-busy', 'true');
  await expect(all).toBeFocused();
  await all.press('Enter');
  await expect.poll(() => catalogSearchCalls).toBe(1);

  releaseCatalogSearch();
  await expect(page.getByText('Available CRM', { exact: true })).toBeVisible();
  await expect(all).not.toHaveAttribute('aria-disabled', 'true');
  await expect(all).not.toHaveAttribute('aria-busy', 'true');
  await expect(all).toBeFocused();

  await installed.press('Enter');
  await expect(installed).toHaveAttribute('aria-pressed', 'true');
  await expect(all).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Installed Mail', { exact: true })).toBeVisible();
  await expect(page.getByText('Available CRM', { exact: true })).toHaveCount(0);
  await expect(installed).not.toHaveAttribute('aria-disabled', 'true');
  await expect(installed).not.toHaveAttribute('aria-busy', 'true');
  await expect(installed).toBeFocused();
  expect(catalogSearchCalls).toBe(1);
});

test('Packs preserves the catalogue through preview and both ways back from detail on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 340 });
  await page.route('https://recued.com/catalog/versions**', route => route.fulfill({
    json: { versions: { 'installed-mail': 1 } },
  }));
  await page.goto(`${HARNESS_URL}?packs=installed#packs`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const card = page.locator(
    '[data-recued-discover-card][data-id="installed-mail"]',
  );
  await expect(card).toBeVisible();
  const search = page.locator('[data-recued-discover-search]');
  const filter = page.locator('[data-facet="service_kind"][data-value="workflow"]');
  const toggle = page.locator(`[${PACKS_INSTALLED_ONLY}]`);
  const content = page.locator('[data-recued-webclient-content]');
  await packFilters(page).press('Enter');
  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  // Observe both debounced results before measuring the list's scroll position.
  await search.fill('a pack that does not exist');
  await expect(card).toHaveCount(0);
  await search.fill('Installed Mail');
  await expect(card).toBeVisible();
  await card.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await expect(card).toBeInViewport({ ratio: 1 });
  const scroll = await content.evaluate(node => node.scrollTop);
  expect(scroll).toBeGreaterThan(0);

  const expectRestoredCatalogue = async () => {
    await expect(page).toHaveURL(/#packs$/);
    await expect(search).toHaveValue('Installed Mail');
    await expect(filter).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(card).toBeFocused();
    await expect.poll(() => content.evaluate(node => node.scrollTop)).toBe(scroll);
  };

  await card.click();

  const preview = page.locator(`[${LIST_PREVIEW}]`);
  await expect(preview).toBeVisible();
  await expect(preview.getByRole('heading', { name: 'Installed Mail' }))
    .toBeVisible();
  await expect(page).toHaveURL(/#packs$/);
  await expect(preview.locator(`[${LIST_PREVIEW_CLOSE}]`)).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await expectRestoredCatalogue();

  await page.keyboard.press('Space');
  await expect(preview).toBeVisible();
  await preview.locator(`[${LIST_PREVIEW_OPEN}]`).click();
  await expect(page).toHaveURL(/#packs\/installed-mail$/);
  const back = page.locator('[data-recued-packs-detail-back]');
  await back.press('Enter');
  await expectRestoredCatalogue();

  await card.press('Enter');
  await expect(page).toHaveURL(/#packs\/installed-mail$/);
  await page.goBack();
  await expectRestoredCatalogue();
});

const mockMailCatalogue = async (page: Page): Promise<void> => {
  const catalogue = Array.from({ length: 48 }, (_, index) => {
    const installed = index === 41;
    return {
      slug: installed ? 'installed-mail' : 'mail-tool-' + (index + 1),
      name: installed ? 'Installed Mail' : 'Mail tool ' + (index + 1),
      publisher_id: 'recued-core',
      description: 'A mail workflow pack for the catalogue.',
      version: 1,
      pack_kind: 'capability',
      service_kind: 'workflow',
      tags: ['mail'],
      download_count: 48 - index,
      item_count: 1,
      recipe_refs: [],
      created_at: '2026-01-01T00:00:00.000Z',
    };
  });
  await page.route('https://recued.com/catalog/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/catalog/versions')) {
      return route.fulfill({ json: { versions: { 'installed-mail': 1 } } });
    }
    if (!url.pathname.endsWith('/catalog/search')) return route.abort();
    const query = url.searchParams.get('q')?.toLowerCase() ?? '';
    const kind = url.searchParams.get('f.service_kind');
    const rows = catalogue.filter((row) => row.name.toLowerCase().includes(query)
      && (kind === null || row.service_kind === kind));
    const currentPage = Number(url.searchParams.get('page') ?? 1);
    const pageSize = Number(url.searchParams.get('per_page') ?? 24);
    return route.fulfill({ json: {
      rows: rows.slice((currentPage - 1) * pageSize, currentPage * pageSize),
      total: rows.length,
      totalPages: Math.ceil(rows.length / pageSize),
      page: currentPage,
      facets: { service_kind: [{ value: 'workflow', count: rows.length }] },
    } });
  });
};

test('Desktop Packs switches previews in place and returns to the same filtered catalogue page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await mockMailCatalogue(page);

  await page.goto(HARNESS_URL + '?packs=installed&settle_reads=1#packs');
  await page.waitForFunction(() => window.__app?.ready === true);
  const installed = page.locator('[data-recued-discover-card][data-id="installed-mail"]');
  await expect(installed).toBeVisible();
  const installedOnly = page.getByRole('button', { name: 'Installed', exact: true });
  await expect(installedOnly).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'All packs', exact: true }).click();
  await expect(page.getByText('Page 1 of 2', { exact: true })).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Search packs…' });
  const filter = page.locator('[data-facet="service_kind"][data-value="workflow"]');
  const searchResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith('/catalog/search')
      && new URL(response.url()).searchParams.get('q') === 'Mail');
  await search.fill('Mail');
  await searchResponse;
  await packFilters(page).press('Enter');
  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await packFilters(page).press('Enter');
  await page.getByRole('button', { name: 'Next ›', exact: true }).click();
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  const sibling = page.locator('[data-recued-discover-card][data-id="mail-tool-41"]');
  await sibling.evaluate((card) => card.scrollIntoView({ block: 'center' }));
  await expect(sibling).toBeInViewport({ ratio: 1 });
  const main = page.locator('[data-recued-webclient-content]');
  const scrollTop = () => main.evaluate((element) => element.scrollTop);
  const position = await scrollTop();
  expect(position).toBeGreaterThan(0);

  const preview = page.locator(`[${LIST_PREVIEW}]`);
  const close = preview.locator(`[${LIST_PREVIEW_CLOSE}]`);
  await sibling.press('Space');
  await expect(preview.getByRole('heading', { name: 'Mail tool 41', exact: true })).toBeInViewport();
  await expect(close).toBeFocused();
  await expect(installed).toBeInViewport({ ratio: 1 });
  await installed.getByText('Installed Mail', { exact: true }).click();
  await expect(preview.getByRole('heading', { name: 'Installed Mail', exact: true })).toBeInViewport();

  await preview.getByRole('button', { name: 'Open pack', exact: true }).press('Enter');
  await expect(page).toHaveURL(/#packs\/installed-mail$/u);
  await page.goBack();
  await expect(page).toHaveURL(/#packs$/u);
  await expect(search).toHaveValue('Mail');
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(installedOnly).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await expect(preview).toBeHidden();
  await expect(installed).toBeFocused();
  await expect.poll(scrollTop).toBe(position);

  await installed.press('Space');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await expect(installed).toBeFocused();
  await expect.poll(scrollTop).toBe(position);
});

test('Phone Packs keeps Open and Install in reach and returns to the exact action on a filtered page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await mockMailCatalogue(page);
  await page.goto(HARNESS_URL + '?packs=installed&settle_reads=1#packs');
  await page.waitForFunction(() => window.__app?.ready === true);
  const installedCard = page.locator('[data-recued-discover-card][data-id="installed-mail"]');
  const open = installedCard.getByRole('button', { name: 'Open', exact: true });
  const signIns = page.locator('[data-authentication-repairs-summary]');
  await expect(open).toBeInViewport({ ratio: 1 });
  await expect(signIns).toHaveText('Authentication status · No recorded problems');
  await expect(signIns).toBeHidden();
  await managePacks(page).press('Enter');
  await expect(signIns).toBeVisible();
  await signIns.press('Escape');
  await expect(managePacks(page)).toBeFocused();
  await expect(signIns).toBeHidden();

  const all = page.getByRole('button', { name: 'All packs', exact: true });
  await all.press('Enter');
  const pageOne = page.getByText('Page 1 of 2', { exact: true });
  await expect(pageOne).toBeVisible();
  const install = page.locator('[data-recued-discover-card][data-id="mail-tool-1"]')
    .getByRole('button', { name: 'Install', exact: true });
  await expect(install).toBeInViewport({ ratio: 1 });

  const search = page.getByRole('searchbox', { name: 'Search packs…' });
  const searchResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/catalog/search') && url.searchParams.get('q') === 'Mail';
  });
  await search.fill('Mail');
  await searchResponse;
  await packFilters(page).press('Enter');
  const kind = page.locator('[data-facet="service_kind"][data-value="workflow"]');
  await kind.press('Enter');
  await expect(packFilters(page)).toHaveText('Filters (1)');
  await kind.press('Escape');
  await expect(packFilters(page)).toBeFocused();

  await page.getByRole('button', { name: 'Next ›', exact: true }).press('Enter');
  const pageTwo = page.getByText('Page 2 of 2', { exact: true });
  await expect(pageTwo).toBeVisible();
  await open.evaluate(button => button.scrollIntoView({ block: 'center' }));
  const scroll = () => page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);
  const position = await scroll();
  expect(position).toBeGreaterThan(0);
  await open.press('Space');
  await expect(page).toHaveURL(/#packs\/installed-mail$/u);
  await page.goBack();
  await expect(pageTwo).toBeVisible();
  await expect(search).toHaveValue('Mail');
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(kind).toHaveAttribute('aria-pressed', 'true');
  await expect(open).toBeFocused();
  await expect.poll(scroll).toBe(position);
});

test('Packs exposes sign-in problems beside the catalogue while Manage is closed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.addInitScript(() => {
    Object.assign(window, { __connectionsFixture: async (method: string, args: { action?: string }) => {
      if (method !== 'collection.connection.managedOAuth' || args?.action !== 'authentication_worklist') return;
      return { result: { action: args.action, worklist: {
        observed_at: Date.now(), unavailable: [], groups: [{
          id: '1'.repeat(64), kind: 'account', label: 'Work mail', authentication: 'other', connection_names: [],
          issues: [{ id: '2'.repeat(64), code: 'credential_rejected', message: 'The saved login needs attention.' }],
          uses: [], usage_available: true, targets: [{ kind: 'collection', platform: 'mail', slug: 'work-mail' }],
        }],
      } } };
    } });
  });
  await page.goto(HARNESS_URL + '?packs=installed&pack_things=1&settle_reads=1#packs');
  await page.waitForFunction(() => window.__app?.ready === true);
  const alerts = page.locator('.packs-catalogue-attention');
  await expect(managePacks(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(alerts.getByText('Needs attention (1)', { exact: true })).toBeInViewport({ ratio: 1 });
  const signIns = alerts.getByText('Sign-ins and permissions (1)', { exact: true });
  await expect(signIns).toBeInViewport({ ratio: 1 });
  await signIns.press('Enter');
  const fix = alerts.getByRole('link', { name: 'Fix in Mail: work-mail', exact: true });
  await expect(fix).toBeVisible();
  await expect(fix).toHaveAttribute('href', '#connections/mail/work-mail');
});

test('Packs keeps a failed detail Retry focused and single-flight', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?packs=installed&packs_response=detail-fail-once-slow-retry#packs/installed-mail`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const retry = page.locator('[data-recued-packs-retry]');
  await expect(retry).toBeVisible();
  await retry.focus();
  await page.keyboard.press('Enter');

  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.dispatchEvent('click');
  await retry.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('packs.list')),
  ).toBe(3);

  const back = page.locator('[data-recued-packs-detail-back]');
  await expect(back).toBeVisible();
  await expect(back).toBeFocused();
  await expect(retry).toHaveCount(0);
});

test('Packs recovers its Use roster without retrying or losing focus on its own', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?packs=installed&packs_recipe_response=fail-once-slow-retry#packs/installed-mail`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const status = page.locator('[data-recued-packs-detail-recipes-status]');
  await expect(status).toHaveText('Loading what this Pack can do…');

  const error = page.locator('[data-recued-packs-detail-recipes-error]');
  await expect(error).toHaveText(
    'Recued could not load what this Pack can do. Pack actions are temporarily unavailable.',
  );
  await expect(status).toHaveCount(0);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('recipe.list')),
  ).toBe(1);
  // The old failure finalizer repainted and immediately started recipe.list
  // again. Give it enough time to prove the error is stable and user-owned.
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.__app.rpcCallCount('recipe.list'))).toBe(1);

  const retry = page.locator('[data-recued-packs-detail-recipes-retry]');
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.dispatchEvent('click');
  await retry.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('recipe.list')),
  ).toBe(2);

  const use = page.locator(
    '[data-recued-packs-detail-tab-group="primary"][data-recued-packs-detail-tab="use"]',
  );
  await expect(use).toBeVisible();
  await expect(use).toBeFocused();
  await expect(retry).toHaveCount(0);
  await expect(error).toHaveCount(0);
  await expect(
    page.locator('[data-recued-packs-detail-tab-panel="use"]'),
  ).toBeVisible();
});

test('Packs detail tabs name, own, and expose full mobile targets', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?packs=installed#packs/installed-mail`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const use = page.locator(
    '[data-recued-packs-detail-tab-group="primary"]'
      + '[data-recued-packs-detail-tab="use"]',
  );
  const manage = page.locator(
    '[data-recued-packs-detail-tab-group="primary"]'
      + '[data-recued-packs-detail-tab="detail"]',
  );
  const panel = page.locator('[data-recued-packs-detail-tab-panel]');
  await expect(use).toHaveAttribute(
    'aria-controls',
    'recued-packs-detail-tab-panel',
  );
  await expect(panel).toHaveAttribute(
    'aria-labelledby',
    'recued-packs-detail-primary-use-tab',
  );
  await expect(page.getByRole('tabpanel', { name: 'Use' })).toBeVisible();

  await use.focus();
  await page.keyboard.press('ArrowRight');
  await expect(manage).toHaveAttribute('aria-selected', 'true');
  await expect(manage).toBeFocused();
  const detail = page.locator(
    '[data-recued-packs-detail-tab-group="manage"]'
      + '[data-recued-packs-detail-tab="detail"]',
  );
  const permissions = page.locator(
    '[data-recued-packs-detail-tab-group="manage"]'
      + '[data-recued-packs-detail-tab="permissions"]',
  );
  await expect(detail).toHaveAttribute('aria-selected', 'true');
  await expect(panel).toHaveAttribute(
    'aria-labelledby',
    'recued-packs-detail-primary-detail-tab '
      + 'recued-packs-detail-manage-detail-tab',
  );
  await expect(page.getByRole('tabpanel', { name: 'Manage Detail' })).toBeVisible();

  await detail.focus();
  await page.keyboard.press('ArrowRight');
  await expect(permissions).toHaveAttribute('aria-selected', 'true');
  await expect(permissions).toBeFocused();
  await expect(panel).toHaveAttribute(
    'aria-labelledby',
    'recued-packs-detail-primary-detail-tab '
      + 'recued-packs-detail-manage-permissions-tab',
  );
  await expect(page.getByRole('tabpanel', {
    name: 'Manage Permissions',
  })).toBeVisible();

  const visibleTabs = page.locator('[data-recued-packs-detail-tab]:visible');
  await expect(visibleTabs).toHaveCount(5);
  const tabHeights = await visibleTabs.evaluateAll((tabs) =>
    tabs.map((tab) => tab.getBoundingClientRect().height)
  );
  expect(Math.min(...tabHeights)).toBeGreaterThanOrEqual(44);

  await page.keyboard.press('ArrowRight');
  const contractsHandoff = page.getByRole('link', { name: 'Open Contracts →' });
  await expect(contractsHandoff).toHaveAttribute('href', '#contracts');
  expect((await contractsHandoff.boundingBox())?.height)
    .toBeGreaterThanOrEqual(44);
  await contractsHandoff.focus();
  await expect(contractsHandoff).toBeFocused();
});

test('Packs contains long installed identity throughout its narrow detail', async ({ page }) => {
  const slug = `pack-${'identity'.repeat(7)}`;
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?packs=installed&connection_text=long#packs/${slug}`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator('[data-recued-packs-route]');
  const surface = route.locator('[data-recued-packs-surface]');
  const panel = surface.locator('[data-recued-packs-panel]');
  await panel.getByRole('tab', { name: 'Manage', exact: true }).click();
  // The identity line; the recipe-reference line below it shares the class.
  const facts = panel.locator('.packs-detail-facts:not([data-recued-packs-detail-recipe-reference])');
  await expect(facts).toContainText(slug);
  const owners = panel.locator(
    ':scope, [data-recued-packs-detail-section="identity"], '
    + '.packs-detail-header, .packs-detail-name, .packs-detail-facts, '
    + '[data-recued-packs-detail-tab-panel], .packs-detail-section',
  );
  expect(await owners.evaluateAll((elements) => elements.every(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  ))).toBe(true);
  expect(await surface.evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  )).toBe(true);
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  )).toBe(true);
  expect(await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  )).toBe(true);
  const tabs = panel.locator('[data-recued-packs-detail-tabs]').first();
  const tabBounds = await tabs.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const owner = element.closest('[data-recued-packs-panel]')
      ?.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      ownerLeft: owner?.left ?? Number.NEGATIVE_INFINITY,
      ownerRight: owner?.right ?? Number.POSITIVE_INFINITY,
    };
  });
  expect(tabBounds.left).toBeGreaterThanOrEqual(tabBounds.ownerLeft - 1);
  expect(tabBounds.right).toBeLessThanOrEqual(tabBounds.ownerRight + 1);
  expect((await panel.locator('[data-recued-packs-detail-back]').boundingBox())?.height)
    .toBeGreaterThanOrEqual(36);
});

/** What a pack needs sits above its tabs, on Use as well as under Manage
 *  (D-321, e5ea0b425). Installed, its Connections block is the pack's own list
 *  (fca6b1580): the default, and what a set-up connection is missing for this
 *  pack, with the fix. Before install there is no list, and the readiness rows
 *  say whether a connection the install could use is set up. Each carries the
 *  long connection and its Re-authorize link inside a 280px detail. */
for (const stage of [
  {
    name: 'an installed pack\'s own list',
    query: '',
    block: '[data-recued-pack-connections]',
    parts: '[data-recued-pack-connection], .pc-slot, .pc-list, .pc-name, .pc-problem, .pc-actions',
  },
  {
    name: 'the readiness before install',
    query: '&packs_installed=0',
    block: '[data-recued-connections-readiness]',
    parts: '.packs-connection-row, .packs-connection-status',
  },
]) {
  test(`Packs contains a long connection in ${stage.name} throughout its narrow detail`, async ({ page }) => {
    const slug = `pack-${'identity'.repeat(7)}`;
    await page.setViewportSize({ width: 280, height: 844 });
    await page.goto(
      `${HARNESS_URL}?packs=installed${stage.query}&connection_text=long#packs/${slug}`,
    );
    await page.waitForFunction(() => window.__app?.ready === true);

    const route = page.locator('[data-recued-packs-route]');
    const surface = route.locator('[data-recued-packs-surface]');
    const panel = surface.locator('[data-recued-packs-panel]');
    const block = panel.locator(`[data-recued-packs-detail-section="needs"] ${stage.block}`);
    await expect(block).toContainText('crm.objects.deals.write');
    // Every box that holds the long text, named when it overflows: a list that
    // matched nothing would pass, so the block's own parts must be there first.
    const owners = panel.locator(
      `:scope, [data-recued-packs-detail-tab-panel], .packs-detail-section, ${stage.block}, ${stage.parts}`,
    );
    expect(await block.locator(stage.parts).count()).toBeGreaterThan(0);
    expect(await owners.evaluateAll((elements) => elements
      .filter((element) => element.scrollWidth > element.clientWidth + 1)
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}: `
        + `${element.scrollWidth} > ${element.clientWidth}`))).toEqual([]);
    for (const owner of [surface, route]) {
      expect(await owner.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      )).toBe(true);
    }
    expect(await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    )).toBe(true);
    const recovery = block.getByRole('link', { name: 'Re-authorize →' });
    expect((await recovery.boundingBox())?.height).toBeGreaterThanOrEqual(36);
    const recoveryBounds = await recovery.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const owner = element.closest('[data-recued-packs-panel]')
        ?.getBoundingClientRect();
      return { right: rect.right, ownerRight: owner?.right ?? 0 };
    });
    expect(recoveryBounds.right).toBeLessThanOrEqual(recoveryBounds.ownerRight + 1);
  });
}

test('Packs exposes Use and Manage beside readiness and keeps the open result through a connection repair', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.addInitScript(() => {
    let defaultName: string | undefined;
    window.__connectionsFixture = async (method, input) => {
      if (method !== 'packs.connections.list' && method !== 'packs.connections.set_default') return;
      const request = input as { pack_slug: string; slot?: string; connection_name?: string };
      if (request.pack_slug !== 'installed-mail') return;
      if (method === 'packs.connections.set_default') {
        if (request.slot !== 'onedrive' || request.connection_name !== 'work-onedrive') {
          return { error: { code: 'INVALID_ARGUMENT', message: 'Unexpected pack connection.' } };
        }
        defaultName = request.connection_name;
      }
      return { result: {
        pack_slug: request.pack_slug,
        slots: [{
          slot: 'onedrive',
          vendor: 'onedrive',
          catalogs: ['recued-core/onedrive'],
          connections: [
            { connection_name: 'work-onedrive', display_name: 'Work OneDrive', enrolled: true },
            { connection_name: 'team-onedrive', display_name: 'Team OneDrive', enrolled: true },
          ].map((connection) => ({
            ...connection,
            is_default: connection.connection_name === defaultName,
          })),
          candidates: [],
        }],
      } };
    };
  });
  await page.goto(
    `${HARNESS_URL}?packs=installed&packs_install_connection=reuse&pack_things=1`
      + '&packs_app_views=multi&recipe_result=paged-filter#packs/installed-mail',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const detail = page.locator('[data-recued-packs-panel]');
  const readiness = detail.locator('[data-recued-pack-connections]');
  const warning = readiness.getByText(/^No default:/);
  await expect(warning).toBeVisible();
  await expect(readiness.getByRole('heading', { name: 'Connections' })).toBeInViewport();
  const use = detail.getByRole('tab', { name: 'Use', exact: true });
  const manage = detail.getByRole('tab', { name: 'Manage', exact: true });
  await expect(use).toBeInViewport({ ratio: 1 });
  await expect(manage).toBeInViewport({ ratio: 1 });
  await use.focus();
  await page.keyboard.press('ArrowRight');
  await expect(manage).toBeFocused();
  await expect(manage).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(use).toBeFocused();

  const app = detail.locator('[data-recued-pack-app="installed-mail"]');
  await app.getByRole('tab', { name: 'Mail digest' }).focus();
  await page.keyboard.press('ArrowRight');
  const archive = app.getByRole('tab', { name: 'Mail archive' });
  await expect(archive).toBeFocused();
  const result = app.getByRole('tabpanel', { name: 'Mail archive' })
    .getByText('page-one-row', { exact: true });
  await expect(result).toBeVisible();
  const viewUrl = page.url();
  const executions = await page.evaluate(() => window.__app.rpcCallCount('execute'));

  const method = 'packs.connections.set_default';
  await page.evaluate((rpc) => window.__app.holdRpcResponses?.(rpc), method);
  const work = readiness.locator('[data-recued-pack-connection="work-onedrive"]');
  const makeDefault = work.getByRole('button', { name: 'Make default' });
  await makeDefault.focus();
  await page.keyboard.press('Enter');
  await expect(makeDefault).toBeDisabled();
  await expect(makeDefault).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await page.evaluate((rpc) => window.__app.releaseRpcResponses?.(rpc), method)).toBe(1);
  await expect(warning).toHaveCount(0);
  await expect(work.getByText('Default', { exact: true })).toBeFocused();
  await expect(archive).toHaveAttribute('aria-selected', 'true');
  await expect(result).toBeVisible();
  await expect(page).toHaveURL(viewUrl);
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(executions);
});

test('Desktop Pack Use shows the first result and preserves view focus through the attention sections', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(
    HARNESS_URL + '?packs=installed&settle_reads=1&packs_install_connection=reuse&pack_things=1'
    + '&packs_app_views=multi&recipe_result=paged-filter#packs/installed-mail',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator('[data-recued-packs-route]');
  const app = route.locator('[data-recued-pack-app="installed-mail"]');
  const current = app.getByRole('tabpanel', { name: 'Mail digest' });
  const firstRow = current.getByText('page-one-row', { exact: true });
  const signIns = route.locator('[data-authentication-repairs-summary]');
  await expect(signIns).toHaveText('Authentication status · No recorded problems');
  await expect(firstRow).toBeInViewport({ ratio: 0.99 });
  const executeCount = () => page.evaluate(() => window.__app.rpcCallCount('execute'));
  const originalExecutions = await executeCount();

  const needs = route.locator('[data-recued-packs-needs]');
  const disclosures = [
    { summary: needs.locator('summary'), content: needs.getByRole('link', { name: 'Installed Mail' }) },
    { summary: signIns, content: route.getByRole('heading', { name: 'Authentication repairs', exact: true }) },
  ];
  for (const { summary, content } of disclosures) {
    await summary.press('Enter');
    await expect(content).toBeVisible();
    await expect(summary).toBeFocused();
    await summary.press('Enter');
    await expect(content).toBeHidden();
    await expect(summary).toBeFocused();
  }
  await expect(firstRow).toBeInViewport({ ratio: 0.99 });
  expect(await executeCount()).toBe(originalExecutions);

  await app.getByRole('tab', { name: 'Mail digest' }).focus();
  await page.keyboard.press('ArrowRight');
  const archive = app.getByRole('tab', { name: 'Mail archive' });
  await expect(archive).toBeFocused();
  await expect(archive).toHaveAttribute('aria-selected', 'true');
  await expect(app.getByRole('tabpanel', { name: 'Mail archive' })
    .getByText('page-one-row', { exact: true })).toBeInViewport({ ratio: 0.99 });
  await expect(archive).toBeFocused();
  expect(await executeCount()).toBe(originalExecutions + 1);
});

test('Pack app views form one keyboard stop and retain focus through load', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?packs=installed&recipe_result=paged-filter`
      + '&packs_app_views=multi#packs/installed-mail',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const app = page.locator('[data-recued-pack-app="installed-mail"]');
  const tabs = app.locator('[data-recued-pack-app-view]');
  const digest = app.locator(
    '[data-recued-pack-app-view="installed-mail-digest"]',
  );
  const archive = app.locator(
    '[data-recued-pack-app-view="installed-mail-archive"]',
  );
  const panel = app.locator('[data-recued-pack-app-view-panel]');
  const busy = app.locator('[data-recued-pack-app-status="busy"]');

  await expect(tabs).toHaveCount(2);
  await expect(app.getByRole('tablist', {
    name: 'Installed Mail views',
  })).toBeVisible();
  await expect(busy).toHaveCount(0);
  await expect(app.getByText('page-one-row', { exact: true })).toBeVisible();
  await expect(app.locator(
    '[data-recued-pack-app-view][tabindex="0"]',
  )).toHaveCount(1);
  await expect(digest).toHaveAttribute('aria-selected', 'true');
  await expect(digest).toHaveAttribute('tabindex', '0');
  await expect(archive).toHaveAttribute('tabindex', '-1');
  await expect(panel).toHaveAttribute(
    'aria-labelledby',
    'recued-pack-app-view-tab-installed-mail-digest',
  );
  await expect(page.getByRole('tabpanel', { name: 'Mail digest' })).toBeVisible();

  const desktopTabHeights = await tabs.evaluateAll((items) =>
    items.map((tab) => tab.getBoundingClientRect().height)
  );
  expect(Math.min(...desktopTabHeights)).toBeGreaterThanOrEqual(36);
  await page.setViewportSize({ width: 390, height: 844 });
  const phoneTabHeights = await tabs.evaluateAll((items) =>
    items.map((tab) => tab.getBoundingClientRect().height)
  );
  expect(Math.min(...phoneTabHeights)).toBeGreaterThanOrEqual(44);

  await digest.focus();
  await page.keyboard.press('ArrowRight');
  await expect(archive).toHaveAttribute('aria-selected', 'true');
  await expect(archive).toHaveAttribute('tabindex', '0');
  await expect(digest).toHaveAttribute('tabindex', '-1');
  await expect(archive).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('execute')),
  ).toBe(2);
  await expect(busy).toHaveCount(0);
  await expect(archive).toBeFocused();
  await expect(panel).toHaveAttribute(
    'aria-labelledby',
    'recued-pack-app-view-tab-installed-mail-archive',
  );
  await expect(page.getByRole('tabpanel', { name: 'Mail archive' })).toBeVisible();

  await page.keyboard.press('Home');
  await expect(digest).toHaveAttribute('aria-selected', 'true');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('execute')),
  ).toBe(3);
  await expect(busy).toHaveCount(0);
  await expect(digest).toBeFocused();
  await expect(app.locator(
    '[data-recued-pack-app-view][tabindex="0"]',
  )).toHaveCount(1);

  await page.setViewportSize({ width: 280, height: 720 });
  const narrowTabs = await app.getByRole('tablist', {
    name: 'Installed Mail views',
  }).evaluate((tablist) => ({
    contained: tablist.scrollWidth <= tablist.clientWidth,
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
  }));
  expect(narrowTabs.contained).toBe(true);
  expect(narrowTabs.documentWidth).toBeLessThanOrEqual(narrowTabs.viewportWidth);
});

test('Pack search and automation updates leave the current result draft intact', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    let reads = 0;
    window.__connectionsFixture = async method => {
      if (method === 'packs.tool_status') return { result: { packs: [] } };
      if (method === 'dishes.defaults') return { result: { first_setup_supported: true, config_overlay: {} } };
      if (method !== 'dishes.list') return undefined;
      return { result: { first_setup_supported: true, dishes: reads++ === 0 ? [] : [{
        recipe_id: 'installed-mail-digest', dish_id: 'dsh_mail', enabled: false, starts: { enabled: 0, total: 1 },
      }] } };
    };
  });
  await page.goto(`${HARNESS_URL}?packs=installed&settle_reads=1&packs_recipe_reactive=1&packs_app_views=multi&recipe_result=editable-grid#packs/installed-mail`);
  const app = page.locator('[data-recued-pack-app]');
  const amount = app.locator('[data-recued-recipes-result-grid-cell="0:amount"]');
  await amount.fill('18.60');
  const calls = await page.evaluate(() => window.__app.rpcCallCount('execute'));
  const query = app.getByRole('searchbox');
  await query.fill('digest');
  await app.getByRole('button', { name: 'Review Mail digest' }).click();
  await expect(app.getByText('Review automations')).toBeVisible();
  await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: { kind: 'automation_rule_changed', cursor: 47 } }));
  await expect(app.getByText('Setup changed. Review in Automation.')).toBeVisible();
  await expect(app.locator('[data-pack-confirm-starts]')).toBeDisabled();
  await app.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(app.getByText('Off', { exact: true })).toBeVisible();
  await expect(query).toHaveValue('digest');
  await expect(amount).toHaveValue('18.60');
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(calls);
  expect(await page.evaluate(() => window.__app.rpcCallCount('dishes.create'))).toBe(0);
});


test('Pack Use manages trigger recipes without running them outside their precondition', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?packs=installed&packs_recipe_reactive=1`
      + '#packs/installed-mail',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const app = page.locator('[data-recued-pack-app="installed-mail"]');
  const manage = app.locator(
    '[data-recued-pack-app-automation="installed-mail-digest"]',
  );
  await expect(app.locator('[data-recued-pack-app-view]')).toHaveCount(0);
  await expect(app.locator(
    '[data-recued-pack-app-operation="installed-mail-digest"]',
  )).toHaveCount(0);
  await expect(manage).toHaveText('Manage');
  await expect(manage).toHaveAttribute(
    SHARED_REFERENCE_ID,
    'installed-mail-digest',
  );
  await expect(manage).toHaveAttribute(
    'href',
    '#automation/installed-mail-digest',
  );
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(0);

  await manage.click();
  await expect(page).toHaveURL(/#automation\/installed-mail-digest$/);
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(0);
});

test('Pack Use keeps editable result Save focused through its repaint', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?packs=installed&recipe_result=editable-grid`
    + '&recipe_execute_delay_ms=2500#packs/installed-mail',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const app = page.locator('[data-recued-pack-app="installed-mail"]');
  const amount = app.locator(
    '[data-recued-recipes-result-grid-cell="0:amount"]',
  );
  const status = app.locator('.recipes-result-grid-status');
  const save = app.locator(
    '[data-recued-recipes-action="result-grid-submit"]',
  );
  await expect(amount).toBeVisible();
  await amount.fill('125.00');
  await expect(status).toHaveText('1 row · Unsaved changes');

  await page.evaluate(() => {
    document.documentElement.setAttribute('data-audit-confirm-count', '0');
    window.confirm = (message?: string): boolean => {
      const root = document.documentElement;
      const count = Number(root.getAttribute('data-audit-confirm-count') ?? '0');
      root.setAttribute('data-audit-confirm-count', String(count + 1));
      root.setAttribute('data-audit-confirm-message', message ?? '');
      return false;
    };
    document.querySelector<HTMLElement>('[data-recued-packs-detail-back]')?.click();
  });
  const html = page.locator('html');
  await expect(html).toHaveAttribute(
    'data-audit-confirm-message',
    'You have changes you have not saved. Leave anyway?',
  );
  await expect(page).toHaveURL(
    /#packs\/installed-mail\/use\/installed-mail-digest$/,
  );
  await expect(amount).toHaveValue('125.00');
  await expect(amount).toBeFocused();

  await page.evaluate(() => window.__app.setHash('#data'));
  await expect(html).toHaveAttribute(
    'data-audit-confirm-message',
    'This pack result has unsaved table changes. Leave Packs anyway?',
  );
  await expect(page).toHaveURL(
    /#packs\/installed-mail\/use\/installed-mail-digest$/,
  );
  await expect(amount).toHaveValue('125.00');
  await expect(amount).toBeFocused();

  const executeCallsBeforeSave = await page.evaluate(
    () => window.__app.rpcCallCount('execute'),
  );
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(status).toHaveText('1 row · Saving changes…');
  await expect(save).toHaveText('Saving…');
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await expect(save).toHaveAttribute('aria-busy', 'true');
  await expect(save).not.toHaveAttribute('disabled');
  await expect(save).toBeFocused();
  await save.evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('execute')),
  ).toBe(executeCallsBeforeSave + 1);

  await expect(status).toHaveText('1 row · No changes yet');
  await expect(amount).toHaveValue('125.00');
  await expect(save).toBeDisabled();
  await expect(save).not.toHaveAttribute('disabled');
  await expect(save).toHaveAttribute('tabindex', '-1');
  await expect(save).not.toHaveAttribute('aria-busy');
  await expect(save).toBeFocused();

  await page.evaluate(() => window.__app.setHash('#data'));
  await expect(page).toHaveURL(/#data$/);
  await expect(app).toHaveCount(0);
  await expect(html).toHaveAttribute('data-audit-confirm-count', '2');
});

test('Pack Use keeps result paging owned across its repaint', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?packs=installed&recipe_result=paged-filter`
    + '&recipe_execute_delay_ms=2000#packs/installed-mail',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const app = page.locator('[data-recued-pack-app="installed-mail"]');
  const next = app.locator(
    '[data-recued-recipes-result-filter-page="next"]',
  );
  const refresh = app.locator('[data-recued-pack-app-refresh]');
  await expect(next).toBeVisible();
  await expect(refresh).toBeVisible();
  const executeCallsBeforePage = await page.evaluate(
    () => window.__app.rpcCallCount('execute'),
  );
  await next.focus();
  await page.keyboard.press('Enter');

  await expect(next).toHaveText('Loading next page…');
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await expect(next).toHaveAttribute('aria-busy', 'true');
  await expect(next).not.toHaveAttribute('disabled');
  await expect(next).toBeFocused();
  await expect(refresh).toBeDisabled();
  await next.evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await refresh.dispatchEvent('click');
  await refresh.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('execute')),
  ).toBe(executeCallsBeforePage + 1);

  await page.evaluate(() => {
    document.documentElement.setAttribute('data-audit-confirm-count', '0');
    window.confirm = (message?: string): boolean => {
      const root = document.documentElement;
      const count = Number(root.getAttribute('data-audit-confirm-count') ?? '0');
      root.setAttribute('data-audit-confirm-count', String(count + 1));
      root.setAttribute('data-audit-confirm-message', message ?? '');
      return false;
    };
    document.querySelector<HTMLElement>('[data-recued-packs-detail-back]')?.click();
  });
  const html = page.locator('html');
  await expect(html).toHaveAttribute(
    'data-audit-confirm-message',
    'Something is still happening. Leave anyway?',
  );
  await expect(page).toHaveURL(
    /#packs\/installed-mail\/use\/installed-mail-digest$/,
  );
  await expect(next).toBeFocused();

  await page.evaluate(() => window.__app.setHash('#data'));
  await expect(html).toHaveAttribute(
    'data-audit-confirm-message',
    'A pack action is still in progress. Leave Packs anyway?',
  );
  await expect(page).toHaveURL(
    /#packs\/installed-mail\/use\/installed-mail-digest$/,
  );
  await expect(next).toBeFocused();

  await expect(app.getByText('page-two-row', { exact: true })).toBeVisible();
  const previous = app.locator(
    '[data-recued-recipes-result-filter-page="previous"]',
  );
  await expect(previous).toBeFocused();
  await expect(refresh).toBeEnabled();

  const executeCallsBeforeRefresh = await page.evaluate(
    () => window.__app.rpcCallCount('execute'),
  );
  await refresh.focus();
  await page.keyboard.press('Enter');
  await expect(refresh).toHaveText('Refreshing…');
  await expect(refresh).toHaveAttribute('aria-disabled', 'true');
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await expect(refresh).not.toHaveAttribute('disabled');
  await expect(refresh).toBeFocused();
  await refresh.dispatchEvent('click');
  await refresh.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('execute')),
  ).toBe(executeCallsBeforeRefresh + 1);
  await expect(app.getByText('page-one-row', { exact: true })).toBeVisible();
  await expect(refresh).toHaveText('Refresh');
  await expect(refresh).not.toHaveAttribute('aria-disabled');
  await expect(refresh).not.toHaveAttribute('aria-busy');
  await expect(refresh).toBeFocused();

  await page.evaluate(() => window.__app.setHash('#data'));
  await expect(page).toHaveURL(/#data$/);
  await expect(app).toHaveCount(0);
  await expect(html).toHaveAttribute('data-audit-confirm-count', '2');
});

test('Packs hands a failed post-uninstall relist to Retry', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?packs=installed&packs_response=uninstall-relist-fail-once#packs/installed-mail`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  await page.getByRole('tab', { name: 'Manage', exact: true }).click();
  const remove = page.locator(
    '[data-recued-packs-row-delete="installed-mail"]',
  );
  await expect(remove).toBeVisible();
  await remove.focus();
  await page.keyboard.press('Enter');

  const confirm = await acknowledgeRemoval(page, 'installed-mail');
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).toHaveAttribute('aria-busy', 'true');
  await expect(confirm).not.toHaveAttribute('disabled');
  await expect(confirm).toBeFocused();

  const retry = page.locator('[data-recued-packs-retry]');
  await expect(retry).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText(
    'Pack inventory is temporarily unavailable after uninstall.',
  );
  await expect(retry).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('packs.removal.apply')),
  ).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('packs.uninstall')))
    .toBe(0);

  await page.keyboard.press('Enter');
  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toBeFocused();
  await expect(
    page.locator('[data-recued-packs-row-install="installed-mail"]'),
  ).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(
    page.locator('[data-recued-packs-detail-back]'),
  ).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('packs.list')),
  ).toBe(4);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('recipe.list')),
  ).toBe(2);
  await expect(
    page.locator('[data-recued-packs-detail-tab="use"]'),
  ).toHaveCount(0);
});

test('Desktop pack review keeps Install and Cancel in reach through approval and retry', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.addInitScript(() => {
    const fingerprint = 'a'.repeat(64);
    let attempts = 0;
    window.__connectionsFixture = async (method, input) => {
      if (method === 'packs.tool_status') return { result: { packs: [] } };
      if (method === 'packs.install_preview') {
        return { result: {
          resolved: true,
          hidden_count: 0,
          will_enable: [],
          vendor_permissions: {
            fingerprint,
            resolved: true,
            changes: [{
              pack_slug: 'installed-mail',
              pack_name: 'Installed Mail',
              slot: 'onedrive',
              required_scopes: ['Files.Read'],
              current_connections: ['work-onedrive'],
              connections: [],
            }],
          },
        } };
      }
      if (method !== 'packs.install') return;
      const request = input as {
        chosen_connection?: string;
        vendor_permission_consent?: { fingerprint: string; reconnect_later: boolean };
      };
      if (request.chosen_connection !== 'work-onedrive'
        || request.vendor_permission_consent?.fingerprint !== fingerprint
        || !request.vendor_permission_consent.reconnect_later) {
        return { error: { code: 'INVALID_ARGUMENT', message: 'The reviewed account and permission acknowledgement are required.' } };
      }
      attempts += 1;
      return { result: { result: {
        ok: false,
        failure: { code: 'unexpected', message: `The installer was unavailable on attempt ${attempts}.` },
      } } };
    };
  });
  await page.goto(
    `${HARNESS_URL}?packs=installed&packs_installed=0&settle_reads=1`
      + '&packs_install_connection=reuse#packs/installed-mail',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const preview = 'packs.install_preview';
  const write = 'packs.install';
  const calls = (method: string) => page.evaluate((rpc) => window.__app.rpcCallCount(rpc), method);
  const release = (method: string) => page.evaluate((rpc) => window.__app.releaseRpcResponses?.(rpc), method);
  await page.evaluate((methods) => {
    for (const method of methods) window.__app.holdRpcResponses?.(method);
  }, [preview, write]);

  const content = page.locator('[data-recued-webclient-content]');
  const scrollTop = () => content.evaluate((element) => element.scrollTop);
  const opener = page.locator('[data-recued-packs-row-install="installed-mail"]');
  const review = page.getByRole('region', { name: 'Install Installed Mail?' });
  const heading = review.getByRole('heading', { name: 'Install Installed Mail?' });
  const decision = review.locator('.packs-dialog-decision');
  const install = decision.locator('[data-recued-packs-dialog-install]');
  const cancel = decision.getByRole('button', { name: 'Cancel', exact: true });
  await opener.focus();
  const origin = await scrollTop();
  await page.keyboard.press('Enter');
  await expect(review).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(decision.getByText('Checking vendor permissions…')).toBeInViewport({ ratio: 1 });
  await expect(install).toBeDisabled();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  expect(await release(preview)).toBe(1);
  const consent = review.getByRole('checkbox', { name: /I reviewed vendor permissions/ });
  await expect(consent).toBeVisible();
  await expect(decision.getByText('Complete the vendor permission review to continue.'))
    .toBeInViewport({ ratio: 1 });
  await expect(install).toBeDisabled();
  expect(await calls(write)).toBe(0);

  await content.evaluate((element) => { element.scrollTop += 410; });
  await expect(heading).not.toBeInViewport();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await expect(install).toBeInViewport({ ratio: 1 });
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(review).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(opener).toBeInViewport({ ratio: 1 });
  await expect.poll(scrollTop).toBe(origin);

  await page.keyboard.press('Enter');
  await expect(consent).not.toBeChecked();
  await consent.focus();
  await page.keyboard.press('Space');
  await expect(consent).toBeFocused();
  await expect(consent).toBeChecked();
  await expect(install).toBeEnabled();
  const tabModifier = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+' : '';
  await install.focus();
  await page.keyboard.press(`${tabModifier}Tab`);
  await expect(cancel).toBeFocused();
  await page.keyboard.press(`${tabModifier}Shift+Tab`);
  await expect(install).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(install).toHaveText('Installing…');
  await expect(install).toBeFocused();
  await expect(cancel).toBeDisabled();
  await page.keyboard.press('Enter');
  expect(await release(write)).toBe(1);
  await expect(review.getByRole('alert')).toContainText('unavailable on attempt 1');
  await expect(decision.getByText('The install failed. See the error in the review.'))
    .toBeInViewport({ ratio: 1 });
  await expect(consent).toBeChecked();
  await expect(install).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(install).toHaveText('Installing…');
  expect(await release(write)).toBe(1);
  await expect(review.getByRole('alert')).toContainText('unavailable on attempt 2');
  await expect(install).toBeEnabled();
  await expect(install).toBeFocused();
  expect(await calls(write)).toBe(2);
});

test('Packs install keeps account customization touch-sized and keyboard-owned', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto(
    `${HARNESS_URL}?packs=installed&packs_installed=0&settle_reads=1`
      + '&packs_install_connection=reuse#packs/installed-mail',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const install = page.locator(
    '[data-recued-packs-row-install="installed-mail"]',
  );
  await expect(install).toBeVisible();
  await install.focus();
  await page.keyboard.press('Enter');

  const customize = page.locator(
    '[data-recued-install-connect-customize]',
  );
  await expect(customize).toBeVisible();
  const box = await customize.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(36);

  await customize.focus();
  await page.keyboard.press('Enter');
  const candidate = page.locator(
    '[data-recued-install-connect-candidate="work-onedrive"]',
  );
  await expect(candidate).toBeVisible();
  await expect(candidate).toBeChecked();
  await expect(candidate).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
});

test('Packs contains long install consent throughout its narrow detail', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?packs=installed&packs_installed=0&pack_text=long`
    + '&packs_install_connection=reuse&settle_reads=1#packs/installed-mail',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const panel = page.locator('[data-recued-packs-panel]');
  await expect(panel.locator('.packs-detail-name')).toContainText('PackNN');
  await panel.locator('[data-recued-packs-row-install="installed-mail"]').click();
  const dialog = panel.locator('[data-recued-packs-dialog]');
  await expect(dialog.locator('.packs-dialog-heading')).toContainText('PackNN');
  // By their words: the slug and the code are in the closed "Technical details".
  await expect(dialog.locator('.packs-dialog-list > li')).toContainText(/recipe identity/i);
  await expect(dialog.locator('.packs-dialog-perm-label', {
    hasText: 'permission identity',
  })).toBeVisible();
  await expect(dialog.locator('[data-recued-install-connect]')).toBeVisible();
  await dialog.locator('[data-recued-install-connect-customize]').click();
  await expect(dialog.locator(
    '[data-recued-install-connect-candidate="work-onedrive"]',
  )).toBeChecked();
  const owners = dialog.locator(
    ':scope, :scope > *, .packs-dialog-list, .packs-dialog-list > li, '
    + '.packs-dialog-perm-list, .packs-dialog-perm-row, '
    + '.packs-dialog-perm-row label, .packs-dialog-perm-label, '
    + '[data-recued-install-grant-picker], .igp-access-list, '
    + '.igp-access-row, .igp-scope-list, .igp-scope-row, '
    + '[data-recued-install-connect], .packs-dialog-connect-list, '
    + '.packs-dialog-connect-row, .packs-dialog-connect-row label, '
    + '.packs-dialog-actions',
  );
  expect(await owners.evaluateAll((elements) => elements.every(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  ))).toBe(true);
  expect(await panel.evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  )).toBe(true);
  expect(await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  )).toBe(true);
  const actions = dialog.locator('.packs-dialog-actions .rx-btn');
  const actionSizes = await actions.evaluateAll((buttons) => buttons.map((button) => {
    const rect = button.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }));
  expect(actionSizes).toHaveLength(2);
  expect(Math.min(...actionSizes.map(({ width }) => width)))
    .toBeGreaterThanOrEqual(36);
  expect(Math.min(...actionSizes.map(({ height }) => height)))
    .toBeGreaterThanOrEqual(40);
});

test('Desktop pack removal keeps its actions in reach through expiry and receipt recovery', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.addInitScript(() => {
    let firstRemoval: PackRemovalApply | undefined;
    window.__connectionsFixture = async (method, input) => {
      if (method === 'packs.tool_status') return { result: { packs: [] } };
      if (method === 'packs.removal.review') {
        const request = input as PackRemovalReview;
        const plan: PackRemovalPlan = {
          review_id: `review-${request.request_id}`,
          expires_at: Date.now() + 30_000,
          pack: {
            inventory_key: request.pack_slug,
            pack_slug: request.pack_slug,
            publisher: 'recued-core',
            version: 1,
          },
          publisher_choices: ['recued-core'],
          blockers: [],
          dependants: [],
          unknown_dependencies: [],
          dependencies_kept: [],
          ingredients: { removed: [], shared: ['shared-mail-catalog'] },
          recipes: Array.from({ length: 18 }, (_, index) => `Mail workflow ${index + 1}`),
          bundled_recipes_kept: [],
          owned: { schedules: 2, automations: 1, recipes_with_settings: 3 },
          runtime: { would_disable: ['Team digest'], would_degrade: [] },
          protection: { roots: [], release_history: false },
          prior_attempt_unconfirmed: false,
        };
        return { result: plan };
      }
      if (method !== 'packs.removal.apply') return;
      const request = input as PackRemovalApply;
      if (firstRemoval === undefined) {
        firstRemoval = request;
        return { error: { code: 'UNAVAILABLE', message: 'The removal reply was lost.' } };
      }
      if (JSON.stringify(request) !== JSON.stringify(firstRemoval)) {
        return { error: { code: 'INVALID_ARGUMENT', message: 'Recovery changed the original removal request.' } };
      }
      // The harness recorded the removal before the first reply was lost.
      // Return its receipt only for the original request.
      return undefined;
    };
  });
  await page.goto(`${HARNESS_URL}?packs=installed&settle_reads=1#packs/installed-mail`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.clock.install();

  const content = page.locator('[data-recued-webclient-content]');
  const scrollTop = () => content.evaluate((element) => element.scrollTop);
  const summary = page.getByRole('region', { name: 'Pack summary' });
  await page.getByRole('tab', { name: 'Manage', exact: true }).click();
  const opener = summary.locator('[data-recued-packs-row-delete="installed-mail"]');
  const review = page.getByRole('region', { name: 'Review pack removal' });
  const heading = review.getByRole('heading', { name: 'Review pack removal' });
  const status = review.locator('[data-pack-removal-status]');
  const guidance = review.locator('.packs-removal-guidance');
  const confirm = review.locator('[data-recued-packs-row-delete-confirm="installed-mail"]');
  const cancel = review.getByRole('button', { name: 'Cancel', exact: true });
  const acknowledge = review.locator('[data-pack-removal-ack]');

  await opener.focus();
  await content.evaluate((element) => { element.scrollTop = 58; });
  const origin = await scrollTop();
  expect(origin).toBeGreaterThan(0);
  await page.keyboard.press('Enter');
  await expect(status).toBeFocused();
  await expect(summary.getByRole('region', { name: 'Review pack removal' })).toHaveCount(0);
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(confirm).toBeDisabled();
  const recipes = review.locator('summary', { hasText: 'Recipes whose stored installation will be removed' });
  await recipes.press('Enter');
  await expect(review.getByText('Mail workflow 18', { exact: true })).toBeVisible();
  await content.evaluate((element) => { element.scrollTop += 380; });
  await expect(heading).not.toBeInViewport();
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await cancel.press('Enter');
  await expect(review).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect.poll(scrollTop).toBe(origin);

  await page.keyboard.press('Enter');
  await expect(status).toBeFocused();
  await acknowledge.press('Space');
  await expect(confirm).toBeEnabled();
  await confirm.focus();
  await page.clock.fastForward(31_000);
  await expect(status).toContainText('The removal review expired');
  await expect(guidance).toHaveText('Review the current installation again before confirming.');
  await expect(status).toBeFocused();
  await expect(confirm).toBeDisabled();
  await expect(acknowledge).not.toBeChecked();

  await review.getByRole('button', { name: 'Review current installation' }).press('Enter');
  await expect(status).toContainText('Review the affected packs');
  await expect(confirm).toBeDisabled();
  await expect(acknowledge).not.toBeChecked();
  await acknowledge.press('Space');
  await expect(confirm).toBeEnabled();
  await confirm.press('Enter');
  await expect(status).toContainText('The removal reply was lost.');
  await expect(confirm).toHaveText('Recover removal receipt');
  await expect(confirm).toBeFocused();

  await cancel.press('Enter');
  await expect(review).toHaveCount(0);
  await expect(opener).toHaveText('Recover removal receipt');
  await expect(opener).toBeFocused();
  await expect.poll(scrollTop).toBe(origin);
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Recover removal receipt');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-pack-removal-completed]')).toContainText('Removal completed');
  await expect(page.locator('[data-recued-packs-row-install="installed-mail"]')).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('packs.removal.apply'))).toBe(2);
});

test('Packs contains long removal disclosure and retains keyboard ownership', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?packs=installed&pack_text=long#packs/installed-mail`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator('[data-recued-packs-route]');
  const surface = route.locator('[data-recued-packs-surface]');
  const panel = surface.locator('[data-recued-packs-panel]');
  await panel.locator('[data-recued-packs-row-delete="installed-mail"]').click();
  const footer = panel.locator('.packs-row-footer');
  // Before anything is removed, the review states the long impact, every list
  // opened, inside the 280px strip.
  const review = footer.locator('[data-pack-removal-review]');
  await expect(review.locator('[data-pack-removal-ack]')).toBeVisible();
  await expect(review).toContainText('publisher-identity');
  for (const summary of await review.locator('summary').all()) await summary.click();
  await expect(review.getByText(/^dependent-identity/)).toBeVisible();
  await expect(review.getByText(/^optional-capability/)).toBeVisible();
  expect(await review.locator(':scope, :scope *').evaluateAll((elements) => elements.every(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  ))).toBe(true);
  expect(await footer.evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  )).toBe(true);
  // ⚠ Named, not counted: this pinned two buttons, and the review added one.
  for (const name of ['Review current installation', 'Confirm reviewed removal', 'Cancel']) {
    await expect(footer.getByRole('button', { name, exact: true })).toHaveCount(1);
  }
  const confirmActions = footer.getByRole('button');
  const confirmSizes = await confirmActions.evaluateAll((buttons) =>
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    })
  );
  expect(confirmSizes.length).toBeGreaterThanOrEqual(3);
  expect(Math.min(...confirmSizes.map(({ width }) => width)))
    .toBeGreaterThanOrEqual(36);
  expect(Math.min(...confirmSizes.map(({ height }) => height)))
    .toBeGreaterThanOrEqual(40);

  await review.locator('[data-pack-removal-ack]').check();
  await panel.locator(
    '[data-recued-packs-row-delete-confirm="installed-mail"]',
  ).click();
  const notice = panel.locator('[data-recued-packs-disclosure]');
  await expect(notice).toBeVisible();
  await expect(notice.locator('.packs-disclosure-title')).toContainText('PackNN');
  await expect(notice.locator('[data-recued-packs-disclosure-block]'))
    .toHaveCount(2);
  await expect(notice.locator('[data-recued-packs-disclosure-item]').first())
    .toContainText('dependent-identity');
  await expect(notice.locator('[data-recued-packs-disclosure-item]').last())
    .toContainText('optional-capability');

  const owners = notice.locator(
    ':scope, :scope > *, .packs-disclosure-head, .packs-disclosure-title, '
    + '.packs-disclosure-block, .packs-disclosure-headline, '
    + '.packs-disclosure-list, .packs-disclosure-list > li',
  );
  expect(await owners.evaluateAll((elements) => elements.every(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  ))).toBe(true);
  for (const owner of [panel, surface, route]) {
    expect(await owner.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    )).toBe(true);
  }
  expect(await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  )).toBe(true);

  const dismiss = notice.locator('[data-recued-packs-disclosure-dismiss]');
  const dismissSize = await dismiss.boundingBox();
  expect(dismissSize?.width).toBeGreaterThanOrEqual(36);
  expect(dismissSize?.height).toBeGreaterThanOrEqual(44);
  await dismiss.focus();
  await page.keyboard.press('Enter');
  await expect(notice).toHaveCount(0);
  await expect(panel.locator(
    '[data-recued-packs-row-install="installed-mail"]',
  )).toBeFocused();
});

test('Packs keeps long uninstall failures readable and retry-owned', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?packs=installed&pack_text=long`
    + '&packs_uninstall_response=cleanup-required#packs/installed-mail',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator('[data-recued-packs-route]');
  const surface = route.locator('[data-recued-packs-surface]');
  const panel = surface.locator('[data-recued-packs-panel]');
  const remove = panel.locator('[data-recued-packs-row-delete="installed-mail"]');
  await remove.focus();
  await page.keyboard.press('Enter');
  const confirm = await acknowledgeRemoval(page, 'installed-mail');
  await page.keyboard.press('Enter');

  const footer = panel.locator('.packs-row-footer');
  const status = footer.locator('[data-pack-removal-status]');
  const error = panel.locator('[data-recued-packs-row-delete-error]');
  await expect(error).toContainText('has to stay so it can tidy up');
  await expect(error).toContainText('no proof that has happened');
  await expect(error).toHaveAttribute('role', 'alert');
  // A failed reviewed removal is spent: Confirm stays disabled until the owner
  // reviews the installation again, so focus lands on the status that says
  // so. ⛔ It used to fall to the page: the review redrew the focused button
  // away and nothing put focus back (`focusKey` in `pack-removal-review.ts`).
  await expect(confirm).toBeDisabled();
  await expect(status).toContainText('Review the remaining installation');
  await expect(status).toBeFocused();
  expect(await footer.evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  )).toBe(true);
  const footerGeometry = await footer.evaluate((element) => {
    const errorElement = element.querySelector<HTMLElement>(
      '[data-recued-packs-row-delete-error]',
    );
    const footerRect = element.getBoundingClientRect();
    const errorRect = errorElement?.getBoundingClientRect();
    return {
      footerWidth: footerRect.width,
      errorWidth: errorRect?.width ?? 0,
    };
  });
  expect(footerGeometry.errorWidth).toBeGreaterThanOrEqual(
    footerGeometry.footerWidth - 1,
  );
  for (const name of ['Review current installation', 'Confirm reviewed removal', 'Cancel']) {
    await expect(footer.getByRole('button', { name, exact: true })).toHaveCount(1);
  }
  const actionSizes = await footer.getByRole('button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    })
  );
  expect(actionSizes.length).toBeGreaterThanOrEqual(3);
  expect(Math.min(...actionSizes.map(({ width }) => width)))
    .toBeGreaterThanOrEqual(36);
  expect(Math.min(...actionSizes.map(({ height }) => height)))
    .toBeGreaterThanOrEqual(40);
  expect(Math.max(...actionSizes.map(({ height }) => height)))
    .toBeLessThanOrEqual(44);
  for (const owner of [error, panel, surface, route]) {
    expect(await owner.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    )).toBe(true);
  }

  // The retry is a fresh review, acknowledged again, then one more request.
  const reviewAgain = footer.getByRole('button', {
    name: 'Review current installation',
    exact: true,
  });
  await reviewAgain.focus();
  await expect(reviewAgain).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(status).toBeFocused();
  await expect(footer.locator('[data-pack-removal-ack]')).not.toBeChecked();
  await acknowledgeRemoval(page, 'installed-mail');
  await page.keyboard.press('Enter');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('packs.removal.apply')),
  ).toBe(2);
  await expect(error).toBeVisible();
  await expect(status).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('packs.uninstall')))
    .toBe(0);
});

test('Packs contains marketplace resolve retry and preserves keyboard ownership', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?packs=installed&pack_text=long`
    + '&packs_resolve_response=fail-once-slow-retry#packs',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const slug = `market-${'identity'.repeat(30)}`;
  const route = page.locator('[data-recued-packs-route]');
  const surface = route.locator('[data-recued-packs-surface]');
  await route.getByRole('button', { name: 'Add pack', exact: true }).press('Enter');
  const input = surface.locator('[data-recued-packs-surface-add-input]');
  await expect(input).toBeFocused();
  await input.fill(slug);
  await input.focus();
  await page.keyboard.press('Enter');

  const panel = surface.locator('[data-recued-packs-panel]');
  const error = panel.locator('[data-recued-packs-detail-resolve-error]');
  await expect(error).toContainText(
    'Marketplace pack resolution is temporarily unavailable',
  );
  expect(await error.evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  )).toBe(true);
  const retry = panel.locator('[data-recued-packs-detail-resolve-retry]');
  expect((await retry.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('packs.resolveBySlug')),
  ).toBe(1);

  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.dispatchEvent('click');
  await retry.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('packs.resolveBySlug')),
  ).toBe(2);

  const install = panel.locator(
    `[data-recued-packs-row-install="${slug}"]`,
  );
  await expect(install).toBeVisible();
  await expect(install).toBeFocused();
  await expect(retry).toHaveCount(0);
  await expect(panel.locator('.packs-detail-name')).toContainText('PackNN');
  for (const owner of [panel, surface, route]) {
    expect(await owner.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    )).toBe(true);
  }
});

const installInvoiceHoursFixture = async (page: Page, entries: InvoiceHoursRow[], next: InvoiceHoursRow[] = []) => {
  const refs = ['pull-billable-hours', 'list-pending-items'].map(slug => ({ slug, version: 1 }));
  const manifest = { manifest_version: 1, slug: 'invoice-book', publisher: 'recued-core', name: 'Invoice Book',
    description: 'Prepare and issue invoices.', version: 9, recipes: refs,
    contents: refs.map(ref => ({ ...ref, type: 'recipe' })), service_kind: 'workflow' };
  const pack = { ...manifest, manifest, installed: true, installed_any_version: true, pre_install: false,
    requires: [], recipe_count: 2, recipe_refs: refs, body_visibility_grant_keys: [], body_visibility_grant_count: 0 };
  const recipes = refs.map(({ slug, version }) => {
    const pending = slug === 'list-pending-items';
    return { recipe_id: slug, version, pack_slug: pack.slug, publisher_id: pack.publisher, recipe_hash: 'a'.repeat(64),
      provably_read_only: pending, spends_per_run: false, recipe: { recipe_id: slug, steps: [], variables: {},
        metadata: { name: pending ? 'Pending items' : 'Pull hours into pending items' },
        ...(pending ? { output: { render: [{ type: 'table', rows: [] }] } } : {}) } };
  });
  const engagement = { id: 'support', label: 'Client support', client: 'Acme', currency: 'USD',
    rate_per_hour: 100, revision: 'a'.repeat(64) };
  const reviews: InvoiceHoursReviewRequest[] = [];
  const submissions: InvoiceHoursApplyRequest[] = [];
  const prepared = new Set<string>();
  await page.exposeFunction('__invoiceHoursRpc', (method: string, input: unknown) => {
    if (method === 'packs.list') return { result: { packs: [pack], installed_versions: [{ slug: pack.slug, version: pack.version }] } };
    if (method === 'recipe.list') return { result: { recipes } };
    if (method === 'records.invoice_hours.unbilled') {
      const available = [...entries, ...next].filter(entry => !prepared.has(entry.id));
      const amount_cents = available.reduce((sum, row) => sum + row.amount_cents, 0);
      const minutes = available.reduce((sum, row) => sum + row.minutes, 0);
      const date = available[0]?.worked_on;
      const totals = { currency: 'USD', amount_cents, prior_months_cents: 0 };
      return { result: {
        through: (input as { through: string }).through, has_retainer_time: false, unpriced_entries: 0,
        totals: date ? [totals] : [],
        engagements: date ? [{ engagement_id: engagement.id, client: engagement.client, label: engagement.label,
          from: date, through: available.at(-1)!.worked_on, minutes, ...totals }] : [],
      } satisfies UnbilledHoursOverview };
    }
    if (method === 'records.invoice_hours.engagements') return { result: { engagements: [engagement] } };
    if (method === 'records.invoice_hours.review') {
      const request = input as InvoiceHoursReviewRequest;
      reviews.push(request);
      return { result: { engagement, entries: request.cursor ? next : entries,
        ...(!request.cursor && next.length ? { next_cursor: 'next-hours' } : {}) } };
    }
    if (method === 'records.invoice_hours.apply') {
      const request = input as InvoiceHoursApplyRequest;
      submissions.push(request);
      if (submissions.length === 1) return { error: { code: 'connection_lost', message: 'Acknowledgement lost.' } };
      const selected = [...entries, ...next].filter(row => request.entries.some(entry => entry.id === row.id));
      for (const row of selected) prepared.add(row.id);
      return { result: { items: selected.map(row => ({ entry_id: row.id, item_id: 'pending-' + row.id })),
        currency: 'USD', total_cents: selected.reduce((sum, row) => sum + row.amount_cents, 0) } };
    }
    if (method === 'execute' && (input as { recipe_id?: string }).recipe_id === 'pull-billable-hours') {
      return { result: { recipe_id: 'pull-billable-hours', recipe_hash: 'h', success: true, output: { render: [], sidebar: [] },
        steps: [], errors: [], duration_ms: 5 } };
    }
    return undefined;
  });
  await page.addInitScript(() => {
    const bridge = window as unknown as { __invoiceHoursRpc(method: string, input: unknown): Promise<unknown> };
    Object.assign(window, { __connectionsFixture: (method: string, input: unknown) => bridge.__invoiceHoursRpc(method, input) });
  });
  await page.goto(`${HARNESS_URL}?packs=installed#packs/invoice-book`);
  const operation = page.locator('[data-recued-pack-app-operation="pull-billable-hours"]');
  const dialog = page.getByRole('dialog', { name: 'Review hours before billing' });
  return { operation, dialog, engagement, reviews, submissions };
};

test('Invoice Book reviews specific hours and retries the same selection after a lost response', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  const entries = [
    { id: 'am', revision: 'b'.repeat(64), worked_on: '2026-12-02', task: 'Workshop',
      description: 'Morning work', minutes: 45, amount_cents: 7500 },
    { id: 'pm', revision: 'c'.repeat(64), worked_on: '2026-12-02', task: 'Workshop',
      description: 'Afternoon work', minutes: 30, amount_cents: 5000 },
  ];
  const { operation, dialog, engagement, submissions, reviews } = await installInvoiceHoursFixture(page, entries);
  const overview = page.getByRole('region', { name: 'Unbilled hours' });
  const shortcut = overview.getByRole('button', { name: /Review hours for Acme/ });
  await expect(overview).toContainText(/USD\s+125\.00/);
  expect(await overview.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await shortcut.click();
  await expect(dialog.getByRole('checkbox', { name: /Morning work/ })).toBeFocused();
  expect(reviews[0]).toEqual({ engagement_id: 'support', from: '2026-12-02', through: '2026-12-02' });
  await expect(dialog.getByRole('button', { name: 'Create pending items' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(shortcut).toBeFocused();
  await operation.click();
  await dialog.getByRole('button', { name: 'Use recipe options' }).click();
  const recipeModal = page.locator('[data-recued-run-modal]');
  await expect(recipeModal).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(recipeModal).toHaveCount(0);
  // Run from that window instead: "View result" closes it and leads to the result on the pack's page behind it.
  await operation.click();
  await dialog.getByRole('button', { name: 'Use recipe options' }).click();
  await recipeModal.getByRole('button', { name: 'Run', exact: true }).click();
  await recipeModal.getByRole('button', { name: 'View result', exact: true }).first().click();
  await expect(recipeModal).toHaveCount(0);
  await expect(page.getByLabel('Current result', { exact: true })).toBeFocused();
  await operation.click();
  await dialog.getByLabel('Engagement').selectOption('support');
  await dialog.getByLabel('From', { exact: true }).fill('2026-12-01');
  await dialog.getByLabel('Through', { exact: true }).fill('2026-12-31');
  await dialog.getByRole('button', { name: 'Review hours', exact: true }).click();
  const morning = dialog.getByRole('checkbox', { name: /Morning work/ });
  const afternoon = dialog.getByRole('checkbox', { name: /Afternoon work/ });
  const create = dialog.getByRole('button', { name: 'Create pending items' });
  await expect(morning).toBeVisible();
  await expect(create).toBeDisabled();
  await morning.check();
  await expect(afternoon).not.toBeChecked();
  await expect(dialog.getByText(/1 selected.*75\.00/)).toBeVisible();
  await expect(create).toBeInViewport();
  expect(submissions).toHaveLength(0);
  await create.click();
  await expect(dialog.getByRole('alert')).toContainText('connection dropped');
  await expect(morning).toBeChecked();
  await create.click();
  await expect(dialog.getByRole('status')).toContainText(/Created 1 pending item for USD\s+75\.00/);
  await expect(overview).toContainText(/USD\s+50\.00/);
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toEqual(submissions[1]);
  expect(submissions[0]).toMatchObject({ engagement_id: 'support', engagement_revision: engagement.revision,
    from: '2026-12-01', through: '2026-12-31', entries: [{ id: 'am', revision: entries[0]!.revision }] });
  const pending = dialog.getByRole('link', { name: 'View pending items' });
  await expect(pending).toHaveAttribute('href', '#packs/invoice-book/use/list-pending-items');
  await pending.click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#packs\/invoice-book\/use\/list-pending-items$/);
  await expect(page.getByRole('tab', { name: 'Pending items' })).toHaveAttribute('aria-selected', 'true');
});

test('Invoice Book keeps billing scope and retry feedback in view while reviewing more hours', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  const entries: InvoiceHoursRow[] = Array.from({ length: 12 }, (_, index) => ({
    id: 'work-' + index, revision: String(index).padStart(64, '0'), worked_on: '2026-12-02',
    task: 'Client rollout', description: 'Session ' + (index + 1), minutes: 45, amount_cents: 7500,
  }));
  const next: InvoiceHoursRow[] = [{
    id: 'handoff', revision: 'd'.repeat(64), worked_on: '2026-12-03', task: 'Handoff',
    description: 'Final review', minutes: 30, amount_cents: 5000,
  }];
  const { dialog, engagement, reviews, submissions } = await installInvoiceHoursFixture(page, entries, next);
  await page.getByRole('button', { name: /Review hours for Acme/ }).press('Enter');
  const from = dialog.getByLabel('From', { exact: true });
  const through = dialog.getByLabel('Through', { exact: true });
  await expect(from).toHaveValue('2026-12-02');
  await expect(through).toHaveValue('2026-12-03');
  const first = dialog.getByRole('checkbox', { name: 'Select Session 1 on 2026-12-02', exact: true });
  await first.check();
  await dialog.getByRole('button', { name: 'Load more hours', exact: true }).scrollIntoViewIfNeeded();
  await dialog.getByRole('button', { name: 'Load more hours', exact: true }).press('Enter');
  const last = dialog.getByRole('checkbox', { name: 'Select Final review on 2026-12-03', exact: true });
  await expect(last).toBeFocused();
  await last.check();
  await expect(first).toBeChecked();
  expect(reviews[1]).toEqual({ ...reviews[0], cursor: 'next-hours' });
  const scroller = dialog.locator('.file-picker-body');
  expect(await scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect(from).toBeInViewport({ ratio: 1 });
  await expect(through).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('columnheader', { name: 'Work', exact: true })).toBeInViewport({ ratio: 1 });
  const billing = dialog.getByRole('complementary', { name: 'Billing summary', exact: true });
  await expect(billing.getByText('2026-12-02 to 2026-12-03', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(billing.getByText(/2 selected.*125\.00/u)).toBeInViewport({ ratio: 1 });
  expect(submissions).toHaveLength(0);

  const create = dialog.getByRole('button', { name: 'Create pending items', exact: true });
  await create.press('Enter');
  const error = dialog.getByRole('alert');
  await expect(billing.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(error).toBeFocused();
  for (const compact of [{ width: 1280, height: 500 }, { width: 390, height: 640 }]) {
    await page.setViewportSize(compact);
    await expect(billing).toBeHidden();
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(error).toBeFocused();
    await expect(first).toBeChecked();
    await expect(last).toBeChecked();
    await page.setViewportSize(desktop);
    await expect(billing.getByRole('alert')).toBeFocused();
    await expect(create).toBeInViewport({ ratio: 1 });
  }
  await create.press('Enter');
  await expect(dialog.getByRole('status')).toContainText(/Created 2 pending items for USD\s+125\.00/u);
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toMatchObject({ engagement_id: 'support', engagement_revision: engagement.revision,
    from: '2026-12-02', through: '2026-12-03', entries: [
      { id: entries[0]!.id, revision: entries[0]!.revision }, { id: next[0]!.id, revision: next[0]!.revision },
    ] });
  expect(submissions[1]).toEqual(submissions[0]);
  const overview = page.getByRole('region', { name: 'Unbilled hours' });
  await expect(overview).toContainText(/USD\s+825\.00/u);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(overview.getByRole('button', { name: /Review hours for Acme/ })).toBeFocused();
});
