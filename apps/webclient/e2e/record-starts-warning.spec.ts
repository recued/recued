import { expect, test, type Page } from '@playwright/test';
import type {
  AiAutomationRecordStartsPreview, BulkPackManifest, EventTrigger, PackUpdateView, RecipeDefinition,
  TriggerPreapprovalView,
} from '@recued/contracts';
import { HARNESS_URL, SHELL_CONTENT, installFullAppHooks } from './helpers/full-app.js';
import { openDiscoveredRecipe } from './helpers/recipes.js';
import { untilRead } from './helpers/second-click.js';

/**
 * D-410 ruling 17, part 4c's second step — the warning before a change, through the real bootstrap and the real
 * Automation page. A paused rule resumed is previewed first, and while the dialog is open nothing has changed. It
 * names the recipe an AI automation's tasks would start and its Always allow, with both choices, the owner's own
 * first. Ask me first turns that Always allow off before the rule goes on; Cancel and Esc leave the rule paused and
 * the page quiet. The words and the wrapper's every branch: `src/__tests__/d-410-slice-4c-record-starts-warning.test.ts`
 * and contracts' test of the same name. Every other spec meets the harness's older-server answer, so its changes go
 * at once. Slice 2b: an ask answered "Always allow for this trigger" on the Approvals page, on a rule an AI
 * automation's tasks start, is warned of the same way; Cancel leaves the card answerable and saying nothing. Slice 2d:
 * a recipe installed from Discover, whose rule an AI automation's tasks would start; Cancel leaves its card to install,
 * with nothing said. And a reviewed dependency update applied from Packs: Cancel keeps the review as the owner left
 * it, saying nothing; and a protected pack's reviewed update installed from Packs, whose Cancel keeps its review too.
 */
installFullAppHooks();

const AUTOMATION_ROW = 'data-recued-automation-row';
const ALWAYS = 'Always allow: when its trigger runs, it may create tasks without asking.';
const TITLE = 'This lets an AI automation start your recipes';
const RESUMED = { trigger_id: 'brief-on-tasks', enabled: true };

interface Call { readonly method: string; readonly args: unknown }

/** One paused rule of the owner's on tasks, whose recipe acts without asking, and an AI automation that makes them. */
const openRule = async (page: Page, address: string): Promise<void> => {
  await page.addInitScript((always) => {
    const now = Date.UTC(2026, 11, 5, 12);
    let rule: EventTrigger = {
      trigger_id: 'brief-on-tasks', recipe_id: 'daily-brief', publisher_id: 'recued-core',
      pattern: 'data.work.task.item.created', enabled: false, created_at: now - 86_400_000,
      last_fired_at: null, last_error: null, origin: 'user',
    };
    const preview: AiAutomationRecordStartsPreview = { automations: [{
      automation_id: 'dsh_front_desk', name: 'Front desk', kinds: ['task', 'note'], deeper: false,
      recipes: [{ trigger_id: 'brief-on-tasks', name: 'Daily brief', kinds: ['task'], gained: 'starts',
        preapprovals: [{ id: 'tpa_brief', description: always }] }],
    }] };
    const calls: Array<{ method: string; args: unknown }> = [];
    Object.assign(window, {
      __recordStartsCalls: calls,
      __connectionsFixture: async (method: string, args: unknown) => {
        if (method === 'triggers.list') return { result: { triggers: [rule] } };
        if (method === 'ai_automation.record_starts.preview') {
          calls.push({ method, args });
          return { result: preview };
        }
        if (method === 'collection.contract.revokeTriggerPreapproval') {
          calls.push({ method, args });
          const view: TriggerPreapprovalView = {
            id: 'tpa_brief', trigger: { kind: 'event_trigger', trigger_id: 'brief-on-tasks' }, recipe_id: 'daily-brief',
            recipe_sha256: 'e2e', writes: ['*'], max_per_run: 1, uses: 0, created_at: now - 3_600_000, revoked_at: now,
            state: 'revoked', recipe_name: 'Daily brief', write_labels: ['Add a task'], ai_steps: [], description: always,
          };
          return { result: { preapproval: view } };
        }
        if (method === 'triggers.update') {
          calls.push({ method, args });
          const { enabled } = args as { enabled?: unknown };
          rule = { ...rule, ...(typeof enabled === 'boolean' ? { enabled } : {}) };
          return { result: { trigger: rule } };
        }
        return undefined;
      },
    });
  }, ALWAYS);
  await page.goto(`${HARNESS_URL}?automation=rules${address}`);
  await page.waitForFunction(() => window.__app?.ready === true);
};

const callsOf = (page: Page): Promise<Call[]> =>
  page.evaluate(() => (window as unknown as { __recordStartsCalls: Call[] }).__recordStartsCalls);

test('a paused rule resumed: the warning names the recipe its tasks would start, and Ask me first turns its Always allow off first', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openRule(page, '#automation/triggers');
  const workspace = page.locator('[data-recued-trigger-workspace]');
  await workspace.locator(`[${AUTOMATION_ROW}="event_trigger:brief-on-tasks"] button`).click();
  const inspector = workspace.getByRole('region', { name: 'Trigger details', exact: true });
  await inspector.getByRole('button', { name: /^Resume\b.*\bbrief-on-tasks\b/ }).click();

  const dialog = page.getByRole('dialog', { name: TITLE });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '“Front desk” can make tasks and notes.', exact: true })).toBeVisible();
  await expect(dialog).toContainText(`Tasks it makes will start “Daily brief”, which acts without asking. ${ALWAYS}`);
  const keep = dialog.getByRole('radio', { name: 'Keep acting without asking', exact: true });
  const ask = dialog.getByRole('radio', { name: 'Ask me first', exact: true });
  await expect(keep).toBeChecked();
  await expect(ask).not.toBeChecked();
  // Open, it has changed nothing: only the preview was asked.
  expect(await callsOf(page)).toEqual([
    { method: 'ai_automation.record_starts.preview', args: { method: 'triggers.update', request: RESUMED } },
  ]);
  // Continue is the app's primary button wherever the change was made: the Automation page loads no shared button
  // styles, so the dialog carries its own.
  const accent = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--accent)';
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  expect(accent).not.toBe('rgba(0, 0, 0, 0)');
  expect(await dialog.getByRole('button', { name: 'Continue', exact: true })
    .evaluate((button) => getComputedStyle(button).backgroundColor)).toBe(accent);
  await page.screenshot({ path: test.info().outputPath('record-starts-warning-desktop.png') });

  await ask.check();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(inspector.getByRole('button', { name: /^Pause\b.*\bbrief-on-tasks\b/ })).toBeVisible();
  // Its Always allow went off before the rule went on.
  expect(await callsOf(page)).toEqual([
    { method: 'ai_automation.record_starts.preview', args: { method: 'triggers.update', request: RESUMED } },
    { method: 'collection.contract.revokeTriggerPreapproval', args: { id: 'tpa_brief' } },
    { method: 'triggers.update', args: RESUMED },
  ]);
});

test('on a phone, the warning fits the screen; Cancel and Esc leave the rule paused, with nothing to say', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRule(page, '#automation/triggers/brief-on-tasks');
  const resume = page.getByRole('button', { name: /^Resume\b.*\bbrief-on-tasks\b/ });
  await resume.click();

  const dialog = page.getByRole('dialog', { name: TITLE });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  for (const control of [
    dialog.getByRole('button', { name: 'Cancel', exact: true }),
    dialog.getByRole('button', { name: 'Continue', exact: true }),
    dialog.locator('label', { hasText: 'Ask me first' }),
  ]) {
    expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: test.info().outputPath('record-starts-warning-phone.png') });

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(resume).toBeVisible();
  const content = page.locator(`[${SHELL_CONTENT}]`);
  await expect(content).not.toContainText('Cancelled.');
  await expect(content).not.toContainText('Nothing was changed.');

  await resume.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(resume).toBeVisible();
  await expect(content).not.toContainText('Cancelled.');
  // Asked twice, changed never.
  expect((await callsOf(page)).map(({ method }) => method)).toEqual([
    'ai_automation.record_starts.preview', 'ai_automation.record_starts.preview',
  ]);
});

test('an ask answered "Always allow for this trigger": the warning names what would act without asking; Cancel keeps '
  + 'the card as it was, Continue sends the answer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const NAME = 'Approve: Add a note';
  await page.addInitScript((name) => {
    let asks = [{
      ask_id: 'ask-triage', title: name, created_at: Date.UTC(2026, 11, 5, 12),
      text: 'Triage wants to add a note.\nWrite actions change your data in Recued, so Recued held it for you.\n\nApprove?',
      options: [{ id: 'approve', label: 'Approve' }, { id: 'allow_trigger', label: 'Always allow for this trigger' },
        { id: 'deny', label: 'Deny' }],
    }];
    const preview: AiAutomationRecordStartsPreview = { automations: [{
      automation_id: 'dsh_front_desk', name: 'Front desk', kinds: ['task', 'note'], deeper: false,
      recipes: [{ trigger_id: 'triage-on-tasks', name: 'Triage', kinds: ['task'], gained: 'acts', preapprovals: [] }],
    }] };
    const calls: Array<{ method: string; args: unknown }> = [];
    Object.assign(window, {
      __recordStartsCalls: calls,
      __connectionsFixture: async (method: string, args: unknown) => {
        if (method === 'notification.pending_asks') return { result: { asks } };
        if (method === 'ai_automation.record_starts.preview') {
          calls.push({ method, args });
          return { result: preview };
        }
        if (method === 'notification.submitAnswer') {
          calls.push({ method, args });
          asks = asks.filter((ask) => ask.ask_id !== (args as { ask_id?: unknown }).ask_id);
          return { result: { ok: true } };
        }
        return undefined;
      },
    });
  }, NAME);
  // A new document, so the app starts with these answers: the hooks opened it already, and a new hash alone would
  // only change its route.
  await page.goto('about:blank');
  await page.goto(`${HARNESS_URL}#approvals`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const card = page.locator('[data-recued-approvals-focus="ask-triage"]');
  const always = card.getByRole('button', { name: `Always allow for this trigger: ${NAME}`, exact: true });
  // It allows more than this one time, so it takes a second click before anything is asked of the server.
  const confirmed = async () => {
    await untilRead(page);
    await always.click();
    expect((await callsOf(page)).filter(({ method }) => method === 'notification.submitAnswer')).toEqual([]);
    await untilRead(page);
    await card.getByRole('button', { name: `Confirm: Always allow for this trigger: ${NAME}`, exact: true }).click();
  };
  await confirmed();

  const dialog = page.getByRole('dialog', { name: 'This lets a recipe act on an AI automation\'s records' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '“Front desk” can make tasks and notes.', exact: true })).toBeVisible();
  await expect(dialog).toContainText('Tasks it makes start “Triage”. With Always allow on, it will act on them without asking.');
  // Named, with nothing to choose: Cancel is how it keeps asking.
  await expect(dialog.getByRole('radio')).toHaveCount(0);
  const ANSWER = { ask_id: 'ask-triage', option_id: 'allow_trigger' };
  expect(await callsOf(page)).toEqual([
    { method: 'ai_automation.record_starts.preview', args: { method: 'notification.submitAnswer', request: ANSWER } },
  ]);
  await page.screenshot({ path: test.info().outputPath('record-starts-warning-ask.png') });

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // The card as it was: every answer offered, none busy, nothing said.
  await expect(always).toBeVisible();
  await expect(always).not.toHaveAttribute('aria-disabled');
  await expect(card.getByRole('button', { name: `Approve: ${NAME}`, exact: true })).not.toHaveAttribute('aria-disabled');
  await expect(card.locator('[data-recued-ask-error]')).toBeHidden();
  // As it is shown: the card keeps its error line, hidden, until an answer fails.
  const content = page.locator(`[${SHELL_CONTENT}]`);
  await expect(content).not.toContainText('Recued could not send that', { useInnerText: true });
  await expect(content).not.toContainText('Cancelled.', { useInnerText: true });

  await confirmed();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toHaveCount(0);
  // Asked twice, answered once, and only once the owner went on.
  expect(await callsOf(page)).toEqual([
    { method: 'ai_automation.record_starts.preview', args: { method: 'notification.submitAnswer', request: ANSWER } },
    { method: 'ai_automation.record_starts.preview', args: { method: 'notification.submitAnswer', request: ANSWER } },
    { method: 'notification.submitAnswer', args: ANSWER },
  ]);
});

test('a recipe installed from Discover: the warning names the rule its tasks would start; Cancel leaves the card to '
  + 'install, saying nothing, and Continue installs it', async ({ page }) => {
  await page.route('https://recued.com/catalog/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/catalog/versions')) {
      await route.fulfill({ json: { versions: {} } });
      return;
    }
    if (url.pathname.endsWith('/catalog/search')) {
      await route.fulfill({ json: {
        rows: [{ recipe_id: 'task-digest', publisher_id: 'recued-core', name: 'Task digest',
          description: 'Sums up each new task.', version: 1, platforms: [], tags: ['tasks'] }],
        total: 1, totalPages: 1, page: 1, facets: {},
      } });
      return;
    }
    await route.fulfill({ status: 503, json: { error: 'Marketplace catalogue unavailable.' } });
  });
  await page.addInitScript(() => {
    const preview: AiAutomationRecordStartsPreview = { automations: [{
      automation_id: 'dsh_front_desk', name: 'Front desk', kinds: ['task', 'note'], deeper: false,
      recipes: [{ trigger_id: 'task-digest-on-tasks', name: 'Task digest', kinds: ['task'], gained: 'starts',
        preapprovals: [] }],
    }] };
    const calls: Array<{ method: string; args: unknown }> = [];
    Object.assign(window, {
      __recordStartsCalls: calls,
      __connectionsFixture: async (method: string, args: unknown) => {
        if (method === 'ai_automation.record_starts.preview') {
          calls.push({ method, args });
          return { result: preview };
        }
        if (method === 'recipe.installBySlug') {
          calls.push({ method, args });
          return { result: { result: { ok: true, recipe_id: 'task-digest', version: 1, name: 'Task digest',
            publisher_id: 'recued-core' } } };
        }
        return undefined;
      },
    });
  });
  await page.goto('about:blank');
  await page.goto(HARNESS_URL);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#recipes'));
  await page.locator('[data-recued-discovery-tab="discover"]').click();
  const preview = await openDiscoveredRecipe(page, 'Task digest');
  const action = preview.getByRole('button', { name: 'Install', exact: true });
  await expect(action).toHaveText('Install');
  await action.click();

  const dialog = page.getByRole('dialog', { name: TITLE });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '“Front desk” can make tasks and notes.', exact: true })).toBeVisible();
  await expect(dialog).toContainText('Tasks it makes will start “Task digest”, whose changes ask you.');
  const INSTALL = { slug: 'task-digest' };
  expect(await callsOf(page)).toEqual([
    { method: 'ai_automation.record_starts.preview', args: { method: 'recipe.installBySlug', request: INSTALL } },
  ]);
  await page.screenshot({ path: test.info().outputPath('record-starts-warning-discover.png') });

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // The preview keeps the install action available without announcing a failure.
  await expect(action).toHaveText('Install');
  const panel = page.locator('[data-recued-discover-panel]').filter({ has: action });
  await expect(panel.locator('[data-recued-discover-status]')).toBeHidden();
  const content = page.locator(`[${SHELL_CONTENT}]`);
  await expect(content).not.toContainText('Nothing was changed.', { useInnerText: true });
  await expect(content).not.toContainText('Cancelled.', { useInnerText: true });
  await expect(content).not.toContainText('Install failed.', { useInnerText: true });

  await action.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // Asked twice, installed once, and only once the owner went on.
  await expect.poll(() => callsOf(page)).toEqual([
    { method: 'ai_automation.record_starts.preview', args: { method: 'recipe.installBySlug', request: INSTALL } },
    { method: 'ai_automation.record_starts.preview', args: { method: 'recipe.installBySlug', request: INSTALL } },
    { method: 'recipe.installBySlug', args: INSTALL },
  ]);
});

test('a reviewed dependency update applied from Packs: the warning names the rule its tasks would start; Cancel keeps '
  + 'the review, saying nothing, and Continue applies it', async ({ page }) => {
  await page.addInitScript(() => {
    const slug = 'installed-mail';
    const hash = 'a'.repeat(64);
    const recipes = [{ slug: 'installed-mail-digest', version: 2 }];
    const manifest: BulkPackManifest = {
      manifest_version: 1, slug, publisher: 'recued-core', version: 2,
      name: 'Installed Mail', description: 'Sort mail into focused views and prepare replies.',
      pack_kind: 'recipe_pack', service_kind: 'workflow', tags: ['mail'],
      requires: ['install_bulk_pack'], recipes, contents: recipes.map(recipe => ({ type: 'recipe', ...recipe })),
      dependencies: [{ type: 'pack', slug: 'mail-ledger', min_version: 2 }],
    };
    const recipe = (recipe_id: string, version: number): RecipeDefinition => ({
      recipe_id, version, ttl: 0, variables: {}, prefetch_steps: [], steps: [], output: { render: [] },
      metadata: { name: recipe_id, description: 'Reads mail for review.', author: 'owner', supported_platforms: [] },
    });
    // Staged and tested: the pack and the one it needs, applied together.
    const view: PackUpdateView = {
      pack_slug: slug, managed: true, revision: 4, installed_version: 1, applied: false,
      candidate: {
        version: 2, name: manifest.name, source: 'bundled', manifest_hash: hash, digest: 'plan',
        recipes: [
          { recipe_id: 'mail-ledger-sync', pack_slug: 'mail-ledger',
            before: recipe('mail-ledger-sync', 1), after: recipe('mail-ledger-sync', 2) },
          { recipe_id: 'installed-mail-digest', pack_slug: slug,
            before: recipe('installed-mail-digest', 1), after: recipe('installed-mail-digest', 2) },
        ],
        packs: [
          { pack_slug: 'mail-ledger', name: 'Mail ledger', installed_version: 1, version: 2, dependencies: [] },
          { pack_slug: slug, name: manifest.name, installed_version: 1, version: 2, dependencies: ['mail-ledger'] },
        ],
      },
      qualification: {
        review_id: 'passing-plan', expires_at: Date.now() + 900_000, passed: 2,
        suites: [
          { recipe_id: 'mail-ledger-sync', revision: 1, digest: 's1' },
          { recipe_id: 'installed-mail-digest', revision: 1, digest: 's2' },
        ],
      },
    };
    const preview: AiAutomationRecordStartsPreview = { automations: [{
      automation_id: 'dsh_front_desk', name: 'Front desk', kinds: ['task', 'note'], deeper: false,
      recipes: [
        { trigger_id: 'digest-on-tasks', name: 'Mail digest', kinds: ['task'], gained: 'starts', preapprovals: [] },
      ],
    }] };
    const calls: Array<{ method: string; args: unknown }> = [];
    Object.assign(window, {
      __recordStartsCalls: calls,
      __connectionsFixture: async (method: string, args: unknown) => {
        if (method === 'packs.tool_status') return { result: { packs: [] } };
        if (method === 'packs.list') return { result: {
          packs: [{
            ...manifest, manifest, pre_install: false, installed: false, installed_any_version: true,
            recipe_count: recipes.length, recipe_refs: recipes,
            body_visibility_grant_keys: [], body_visibility_grant_count: 0,
          }],
          installed_versions: [{ slug, version: 1 }],
        } };
        if (method === 'packs.resolveBySlug') return { result: { manifest, manifest_review_hash: hash } };
        if (method === 'packs.install_preview') return { result: {
          resolved: true, hidden_count: 0, will_enable: [], update_tests: { managed: true, manifest_hash: hash },
        } };
        if (method === 'recipe.regression.get') return { result: { head_revision: 0, versions: [], version: null } };
        if (method === 'packs.update.get') return { result: structuredClone(view) };
        if (method === 'ai_automation.record_starts.preview') {
          calls.push({ method, args });
          return { result: preview };
        }
        if (method === 'packs.update.apply') {
          calls.push({ method, args });
          const request = args as { request_id: string };
          return { result: { ...structuredClone(view), applied: true, qualification: null, receipt: {
            request_id: request.request_id, plan_digest: 'plan', applied_at: Date.now(),
            packs: [{ pack_slug: 'mail-ledger', version: 2 }, { pack_slug: slug, version: 2 }],
          } } };
        }
        return undefined;
      },
    });
  });
  await page.goto(`${HARNESS_URL}?packs=installed&settle_reads=1#packs/installed-mail`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-recued-packs-row-install="installed-mail"]').click();
  const review = page.getByRole('region', { name: 'Update Installed Mail?' });
  const status = review.locator('[data-pack-update-status]');
  await expect(status).toContainText('Loaded staged update protection');
  const acknowledgement = review.getByRole('checkbox', {
    name: /I reviewed every pack and tested recipe in this dependency update/,
  });
  const apply = review.getByRole('button', { name: 'Apply reviewed dependency update', exact: true });
  await acknowledgement.check();
  await expect(apply).toBeEnabled();
  await apply.click();

  const dialog = page.getByRole('dialog', { name: TITLE });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Tasks it makes will start “Mail digest”, whose changes ask you.');
  const APPLY = { pack_slug: 'installed-mail', expected_revision: 4, review_id: 'passing-plan' };
  const asked = (): Promise<Call[]> => callsOf(page);
  expect((await asked()).map((call) => [call.method, (call.args as { method?: string }).method])).toEqual([
    ['ai_automation.record_starts.preview', 'packs.update.apply'],
  ]);
  expect((await asked())[0]!.args).toMatchObject({ request: APPLY });
  await page.screenshot({ path: test.info().outputPath('record-starts-warning-pack-update.png') });

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // The review as the owner left it: acknowledged, to apply (not to recover), and nothing said.
  await expect(acknowledgement).toBeChecked();
  await expect(apply).toBeEnabled();
  await expect(status).toContainText('Loaded staged update protection');
  await expect(status).not.toHaveAttribute('role', 'alert');
  await expect(review).not.toContainText('Nothing was changed.', { useInnerText: true });

  await apply.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(status).toContainText('Dependency update completed.');
  // Asked twice, applied once, and only once the owner went on: the request it was asked about.
  const calls = await asked();
  expect(calls.map((call) => call.method)).toEqual([
    'ai_automation.record_starts.preview', 'ai_automation.record_starts.preview', 'packs.update.apply',
  ]);
  expect(calls[2]!.args).toMatchObject(APPLY);
  expect((calls[1]!.args as { request: unknown }).request).toEqual(calls[2]!.args);
});

test('a protected pack\'s reviewed update installed from Packs: the warning names the rule its tasks would start; '
  + 'Cancel keeps the review, saying nothing, and Continue installs it', async ({ page }) => {
  await page.addInitScript(() => {
    const slug = 'installed-mail';
    const hash = 'a'.repeat(64);
    const recipes = [{ slug: 'installed-mail-digest', version: 2 }];
    const manifest: BulkPackManifest = {
      manifest_version: 1, slug, publisher: 'recued-core', version: 2,
      name: 'Installed Mail', description: 'Sort mail into focused views and prepare replies.',
      pack_kind: 'recipe_pack', service_kind: 'workflow', tags: ['mail'],
      requires: ['install_bulk_pack'], recipes, contents: recipes.map(recipe => ({ type: 'recipe', ...recipe })),
    };
    const recipe = (recipe_id: string, version: number): RecipeDefinition => ({
      recipe_id, version, ttl: 0, variables: {}, prefetch_steps: [], steps: [], output: { render: [] },
      metadata: { name: recipe_id, description: 'Reads mail for review.', author: 'owner', supported_platforms: [] },
    });
    // Staged and tested: the pack alone, which Packs installs with the review its test gave.
    const view: PackUpdateView = {
      pack_slug: slug, managed: true, revision: 4, installed_version: 1, applied: false,
      candidate: {
        version: 2, name: manifest.name, source: 'bundled', manifest_hash: hash, digest: 'plan',
        recipes: [
          { recipe_id: 'installed-mail-digest', before: recipe('installed-mail-digest', 1),
            after: recipe('installed-mail-digest', 2) },
        ],
      },
      qualification: {
        review_id: 'passing-review', expires_at: Date.now() + 900_000, passed: 1,
        suites: [{ recipe_id: 'installed-mail-digest', revision: 1, digest: 's1' }],
      },
    };
    const preview: AiAutomationRecordStartsPreview = { automations: [{
      automation_id: 'dsh_front_desk', name: 'Front desk', kinds: ['task', 'note'], deeper: false,
      recipes: [
        { trigger_id: 'digest-on-tasks', name: 'Mail digest', kinds: ['task'], gained: 'starts', preapprovals: [] },
      ],
    }] };
    const calls: Array<{ method: string; args: unknown }> = [];
    Object.assign(window, {
      __recordStartsCalls: calls,
      __connectionsFixture: async (method: string, args: unknown) => {
        if (method === 'packs.tool_status') return { result: { packs: [] } };
        if (method === 'packs.list') return { result: {
          packs: [{
            ...manifest, manifest, pre_install: false, installed: false, installed_any_version: true,
            recipe_count: recipes.length, recipe_refs: recipes,
            body_visibility_grant_keys: [], body_visibility_grant_count: 0,
          }],
          installed_versions: [{ slug, version: 1 }],
        } };
        if (method === 'packs.resolveBySlug') return { result: { manifest, manifest_review_hash: hash } };
        if (method === 'packs.install_preview') return { result: {
          resolved: true, hidden_count: 0, will_enable: [], update_tests: { managed: true, manifest_hash: hash },
        } };
        if (method === 'recipe.regression.get') return { result: { head_revision: 0, versions: [], version: null } };
        if (method === 'packs.update.get') return { result: structuredClone(view) };
        if (method === 'ai_automation.record_starts.preview') {
          calls.push({ method, args });
          return { result: preview };
        }
        if (method === 'packs.install') {
          calls.push({ method, args });
          return { result: { result: { ok: true, rolled_back: [], installed: [{
            slug: 'installed-mail-digest', publisher_id: 'recued-core', version: 2, fresh_install: false, prior: null,
          }] } } };
        }
        return undefined;
      },
    });
  });
  await page.goto(`${HARNESS_URL}?packs=installed&settle_reads=1#packs/installed-mail`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-recued-packs-row-install="installed-mail"]').click();
  const packDialog = page.locator('[data-recued-packs-dialog]');
  const acknowledgement = packDialog.locator('[data-pack-update-ack]');
  const install = packDialog.locator('[data-recued-packs-dialog-install]');
  await expect(acknowledgement).toBeEnabled();
  await acknowledgement.check();
  await expect(install).toBeEnabled();
  await install.click();

  const dialog = page.getByRole('dialog', { name: TITLE });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Tasks it makes will start “Mail digest”, whose changes ask you.');
  const asked = (): Promise<Call[]> => callsOf(page);
  expect((await asked()).map((call) => [call.method, (call.args as { method?: string }).method])).toEqual([
    ['ai_automation.record_starts.preview', 'packs.install'],
  ]);
  expect((await asked())[0]!.args).toMatchObject({
    request: { manifest: { slug: 'installed-mail', version: 2 }, regression_review_id: 'passing-review' },
  });
  await page.screenshot({ path: test.info().outputPath('record-starts-warning-pack-install.png') });

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // The update as the owner left it: still open, its tested review acknowledged, Install ready, and nothing said.
  await expect(packDialog).toBeVisible();
  await expect(acknowledgement).toBeChecked();
  await expect(install).toBeEnabled();
  await expect(packDialog.locator('[data-recued-packs-dialog-error]')).toHaveCount(0);
  await expect(packDialog).not.toContainText('Nothing was changed.', { useInnerText: true });

  await install.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(packDialog).toHaveCount(0);
  // Asked twice, installed once, and only once the owner went on: the request it was asked about.
  const calls = await asked();
  expect(calls.map((call) => call.method)).toEqual([
    'ai_automation.record_starts.preview', 'ai_automation.record_starts.preview', 'packs.install',
  ]);
  expect(calls[2]!.args).toMatchObject({ regression_review_id: 'passing-review' });
  expect((calls[1]!.args as { request: unknown }).request).toEqual(calls[2]!.args);
});
