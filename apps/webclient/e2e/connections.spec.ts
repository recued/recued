import { expect, test, type Page } from '@playwright/test';
import type {
  CalendarCollectionCaps, CollectionInstanceRow, CollectionOAuthAppContext,
  CollectionOAuthAppSwitchRequest, SavedOAuthApp,
} from '@recued/contracts';
import type { MailAccountListRow } from '../src/connections/accounts-lane-panel.js';
import { clickActionGlyph } from './helpers/action-glyph.js';
import {
  CHAT_ACTIVATION, CHAT_ANSWER_WAITING, CHAT_INPUT, CHAT_MESSAGE,
  CHAT_SEND, CHAT_SESSION_ROW, CHAT_SOURCE_HANDOFF, CONNECTIONS_ROUTE,
  FIXED_NOW, HARNESS_URL, SHARED_REFERENCE, SHARED_REFERENCE_ID, installFullAppHooks,
} from './helpers/full-app.js';

/** Connections browser journeys against the deterministic full-app harness. */
const CHAT_SOURCE_ACTION = 'data-recued-chat-source-action';
const CHAT_SOURCE_ANSWER = 'data-recued-chat-source-answer';
const CHAT_SOURCE_ANSWER_ACTION = 'data-recued-chat-source-answer-action';
const CHAT_SOURCE_ANSWER_RECEIPT = 'data-recued-chat-source-answer-receipt';
const CHAT_SOURCE_REFERENCES = 'data-recued-chat-source-references';
const CHAT_SOURCE_REFERENCES_TOGGLE =
  'data-recued-chat-source-references-toggle';
const CHAT_SOURCE_REFERENCE = 'data-recued-chat-source-reference';
const CHAT_SOURCE_REFERENCE_ID = 'data-recued-chat-source-reference-id';
const CHAT_SOURCE_REFERENCE_OPEN =
  'data-recued-chat-source-reference-open';
const SHARED_REFERENCE_DISCLOSURE = 'data-recued-reference-disclosure';
const SHARED_REFERENCE_ITEM = 'data-recued-reference-item';
const CHAT_RETURN_TARGET = 'data-recued-chat-route-return-target';
const CHAT_FOLLOWUP_CONTEXT = 'data-recued-chat-followup-context';
const CHAT_FOLLOWUP_CONTEXT_CLEAR =
  'data-recued-chat-followup-context-clear';
const CONNECTIONS_DESCRIPTION = 'data-recued-connections-route-description';
const CONNECTIONS_TABS = 'data-recued-connections-route-tabs';
const CONNECTIONS_GRANTS = 'data-recued-connections-route-grants';
const CONNECTIONS_GRANT_TOGGLE = 'data-recued-conn-grant-toggle';
const CONNECTIONS_PACK_INVENTORY = 'data-connections-pack-inventory';
const CONNECTIONS_PACK_INVENTORY_RETRY =
  'data-connections-pack-inventory-retry';
const WEBHOOKS_CARD = 'data-recued-webhooks-card';
const WEBHOOKS_ACTION = 'data-recued-webhooks-action';
const WEBHOOKS_DELIVERY = 'data-recued-webhooks-delivery';
const WEBHOOKS_FIELD = 'data-recued-webhooks-field';
const WEBHOOKS_NEW = 'data-recued-webhooks-new';
const WEBHOOKS_PANEL = 'data-recued-webhooks-panel';
const WEBHOOKS_PAYLOAD = 'data-recued-webhooks-payload';
const WEBHOOKS_TEST_DELIVERY = 'data-recued-webhooks-test-delivery';
const WEBHOOK_DEMO_ROUTE = '#connections/webhooks/webhook/whi_browserdemo0123456789abcdef012345';
const ACCOUNTS_EMPTY = 'data-accounts-empty';
const ACCOUNT_CONNECTION_SUCCESS = 'data-accounts-connection-success';
const OAUTH_APP_STATE = 'data-oauth-app-state';
const OAUTH_CRED_FIELD = 'data-oauth-cred-field';
const DATA_CHAT_RETURN = 'data-recued-data-route-chat-return';

installFullAppHooks();

test('a changed MCP tool leads to the exact Kitchen step after the pack is updated', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    const name = 'project-server';
    const pack_slug = 'mcp-07a36a5207a36a5207a36a5207a36a52';
    const recipe_id = 'morning-projects';
    const operation_id = `recued-local.${pack_slug}.project_create_c93d3170`;
    const uses = [{
      recipe_id, name: 'Morning projects',
      steps: [{ step_id: 'create_project', operation_id }],
      schedules: [{ schedule_id: 'weekday-projects', enabled: true, cron_expression: '0 9 * * 1-5' }],
    }];
    let installed = false;
    window.__connectionsFixture = async (method, args) => {
      if (method === 'collection.connection.list') return { result: { connections: [{
        kind: 'mcp', name, display_name: 'Project server', updated_at: 10, health: { status: 'ok', last_probed_at: 11 },
      }] } };
      if (method === 'collection.connection.mcpPackStatus') return { result: {
        pack_slug, status: installed ? 'current' : 'drifted', added: 1, removed: 1,
      } };
      if (method === 'collection.connection.mcpPackPreview') return { result: {
        pack_slug,
        rows: [{ op: 'project_create_1b929b60', tool: 'project.create', stored: { risk: 'write', approval: 'ask' } }],
        changes: installed ? { tools: [], unresolved: uses } : {
          tools: [{
            tool: 'project.create', kind: 'changed', uses,
            fields: { added: ['project_id'], removed: [], changed: [], now_required: ['project_id'], now_optional: [] },
          }], unresolved: [],
        },
      } };
      if (method === 'collection.connection.mcpPackCommit') {
        installed = true;
        return { result: { pack_slug, operations: 1 } };
      }
      if (method === 'recipe.webhook.status') return { result: {
        webhook: { declared: false, configured: false, armed: false, bindings: [] },
      } };
      if (method === 'recipe.get' && (args as { recipe_id: string }).recipe_id === recipe_id) {
        return { result: { recipe: { recipe_id, version: 1, publisher_id: 'kitchen', recipe: {
          recipe_id, version: 1, ttl: 0, output: { sidebar: [] },
          metadata: { name: 'Morning projects', description: 'Project setup', author: 'Local', supported_platforms: [] },
          variables: {}, prefetch_steps: [],
          steps: [
            { id: 'another_step', op: 'core.document.read', args: {} },
            { id: 'create_project', op: operation_id, args: {} },
          ],
        } } } };
      }
      return undefined;
    };
  });
  await page.goto(`${HARNESS_URL}?settle_reads=1&oauth=ready&connection=webhooks#connections/others`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  const details = route.getByRole('region', { name: 'Connection details', exact: true });
  await route.locator('[data-connections-inventory-workspace]').getByRole('button', { name: /^Project server/ }).click();
  await details.getByRole('button', { name: 'Review changed tools' }).click();
  const review = route.locator('[data-mcp-pack-review]');
  await expect(review.getByText('Required now — project_id')).toBeVisible();
  await expect(review.getByText('Schedule weekday-projects · Enabled', { exact: false })).toBeVisible();
  await review.getByRole('button', { name: 'Install pack' }).click();
  await details.getByRole('button', { name: 'Review tools', exact: true }).click();
  await expect(review.getByRole('heading', { name: 'Recipe steps to repair' })).toBeVisible();
  await review.getByRole('link', { name: 'Open step create_project' }).click();
  await expect(page).toHaveURL(/#kitchen\/recipe\/morning-projects\/step\/create_project$/);
  const step = page.locator('[data-recued-recipe-editor-step="create_project"]');
  await expect(step).toHaveAttribute('open', '');
  await expect(step.locator('[data-recued-recipe-editor-field="op"]')).toBeFocused();
});

test('the Connections landing explains the choices and starts with one clear action', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#connections'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await expect(route).toBeVisible();
  await expect(route.locator(`[${CONNECTIONS_DESCRIPTION}]`)).toHaveText(
    'Bring your mail, calendars, files, and everyday services into Recued.',
  );

  const tabs = route.locator(`[${CONNECTIONS_TABS}]`);
  await expect(tabs).toHaveAttribute('aria-label', 'Connection types');
  await expect(tabs.getByRole('link')).toHaveText([
    'Mail',
    'Calendar',
    'Files',
    'Apps & APIs',
    'Webhooks',
  ]);

  const empty = route.locator(`[${ACCOUNTS_EMPTY}]`);
  await expect(empty).toBeVisible();
  await expect(empty.getByRole('heading')).toHaveText('Connect your first mailbox');
  await expect(empty).toContainText('Gmail');
  await expect(empty).toContainText('Microsoft');
  await expect(empty).toContainText('IMAP / SMTP');
  const connect = empty.getByRole('button', { name: 'Connect mailbox' });
  await expect(connect).toBeVisible();

  const geometry = await route.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      viewport: window.innerWidth,
      pageWidth: document.documentElement.scrollWidth,
    };
  });
  expect(geometry.left).toBeGreaterThanOrEqual(-0.5);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewport + 0.5);
  expect(geometry.pageWidth).toBeLessThanOrEqual(geometry.viewport);
  await page.screenshot({
    path: test.info().outputPath(`full-app-connections-first-run-mobile.png`),
    fullPage: true,
  });

  await connect.click();
  const providerHeading = page.getByRole('heading', {
    name: 'Choose a mail provider',
    level: 2,
  });
  await expect(providerHeading).toBeVisible();
  await expect(providerHeading).toBeFocused();
  const gmailProvider = route.locator(
    '[data-action="accounts-pick-provider"][data-provider="gmail"]',
  );
  await expect(gmailProvider).toBeVisible();
  await expect(page.getByRole('button', { name: /Microsoft/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /IMAP \/ SMTP/ })).toBeVisible();

  await gmailProvider.click();
  const gmailHeading = route.getByRole('heading', { name: 'Connect Gmail', level: 2 });
  await expect(gmailHeading).toBeVisible();
  await expect(gmailHeading).toBeFocused();

  await route.getByRole('button', { name: 'Back' }).click();
  await expect(gmailProvider).toBeFocused();
  await route.getByRole('button', { name: 'Cancel' }).click();
  await expect(connect).toBeFocused();

  const calendarTab = tabs.getByRole('link', { name: 'Calendar' });
  await calendarTab.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#connections\/calendar$/);
  await expect(calendarTab).toHaveAttribute('aria-current', 'page');
  await expect(calendarTab).toBeFocused();
  await expect(route.locator(`[${ACCOUNTS_EMPTY}]`)).toContainText(
    'Connect your first calendar',
  );
  await expect(
    route.getByRole('button', { name: 'Connect calendar' }),
  ).toBeVisible();

  const filesTab = route.getByRole('link', { name: 'Files' });
  await filesTab.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#connections\/file$/);
  await expect(filesTab).toHaveAttribute('aria-current', 'page');
  await expect(filesTab).toBeFocused();
  await expect(route.locator(`[${ACCOUNTS_EMPTY}]`)).toContainText(
    'Add your first file source',
  );
  await expect(
    route.getByRole('button', { name: 'Add file source' }),
  ).toBeVisible();

  // A direct mobile deep link to the trailing lane must reveal its active tab;
  // the horizontal strip otherwise starts at Mail and clips Webhooks entirely.
  await page.evaluate(() => window.__app.setHash('#connections/webhooks'));
  await expect(page).toHaveURL(/#connections\/webhooks$/);
  const webhooksTab = route.getByRole('link', { name: 'Webhooks' });
  await expect(webhooksTab).toHaveAttribute('aria-current', 'page');
  const tabVisibility = await tabs.evaluate((tabBar) => {
    const active = tabBar.querySelector('[aria-current="page"]');
    const barRect = tabBar.getBoundingClientRect();
    const activeRect = active?.getBoundingClientRect();
    return {
      scrollLeft: tabBar.scrollLeft,
      barLeft: barRect.left,
      barRight: barRect.right,
      activeLeft: activeRect?.left ?? Number.NEGATIVE_INFINITY,
      activeRight: activeRect?.right ?? Number.POSITIVE_INFINITY,
    };
  });
  expect(tabVisibility.scrollLeft).toBeGreaterThan(0);
  expect(tabVisibility.activeLeft).toBeGreaterThanOrEqual(
    tabVisibility.barLeft - 0.5,
  );
  expect(tabVisibility.activeRight).toBeLessThanOrEqual(
    tabVisibility.barRight + 0.5,
  );
});

test('a Connections account detail returns focus to its exact row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?connection=source-ready`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#connections'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  const account = route.locator(
    '[data-action="accounts-open-detail"][data-slug="work"]',
  );
  await expect(account).toBeVisible();
  await expect(route.getByRole('heading', { name: 'Mailboxes', level: 2 }))
    .toBeVisible();
  await expect(route.locator('.accounts-blurb')).toHaveText(
    'Recued can search these mailboxes and use them in your work. '
      + 'Sending is up to you.',
  );
  await account.focus();
  await page.keyboard.press('Enter');

  const heading = route.getByRole('heading', { name: 'work', level: 2 });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();

  await route.getByRole('button', { name: 'Back' }).focus();
  await page.keyboard.press('Enter');
  await expect(account).toBeFocused();
});

type WorkspaceLane = 'mail' | 'calendar';
const accountWorkspace = (page: Page, lane: WorkspaceLane) => page.locator(`[data-accounts-lane="${lane}"] [data-accounts-workspace]`);
const workspaceRow = (page: Page, lane: WorkspaceLane, index: number) => accountWorkspace(page, lane).locator(`[data-account-slug="desk-${lane}-${index}"]`);
const workspaceDetails = (page: Page, lane: WorkspaceLane) => accountWorkspace(page, lane).getByRole(
  'region', { name: lane === 'mail' ? 'Mailbox details' : 'Calendar details', exact: true },
);

const openAccountWorkspace = async (page: Page, lane: WorkspaceLane, mode: 'review' | 'completed' | 'refused'): Promise<void> => {
  await page.addInitScript(({ lane, mode, now }) => {
    const count = mode === 'review' ? 36 : 2;
    let instances: Array<MailAccountListRow | CollectionInstanceRow> = Array.from({ length: count }, (_, index) => {
      const auth_state = mode === 'review' && index === count - 1 ? 'expired' : 'healthy';
      const last_synced_at = now - index * 3_600_000;
      if (lane === 'mail') return {
        slug: `desk-mail-${index + 1}`, account_email: `review-${index + 1}@example.test`,
        adapter_type: mode === 'review' && index === count - 2 ? 'gmail' : 'imap',
        auth_state, last_synced_at, send_capable: false,
        sync_status: { access_verified: true, initial_sync_complete: true },
      };
      const adapter_type = mode !== 'review' ? 'gcal' : index === count - 2 ? 'graph' : 'caldav';
      const caps: CalendarCollectionCaps = {
        read: 'yes', list_calendars: 'yes', create_event: 'no', update_event: 'no', delete_event: 'no',
        rsvp: 'no', search: 'local', watch: 'poll', auth: adapter_type === 'caldav' ? 'basic' : 'oauth',
        recurrence: adapter_type === 'caldav' ? 'client' : 'server',
      };
      return {
        slug: mode === 'review' && index === 0 ? 'external-calendar' : `desk-calendar-${index + 1}`,
        platform: 'calendar', adapter_type, auth_state, last_synced_at, caps,
      };
    });
    window.__connectionsFixture = async (method, args) => {
      if (method === `collection.${lane}.list`) return { result: { instances } };
      if (method !== `collection.${lane}.resync`) return undefined;
      const slug = (args as { slug: string }).slug;
      if (mode === 'refused') return { error: {
        code: 'UNAVAILABLE', message: `This ${lane === 'mail' ? 'mailbox' : 'calendar'} re-sync was refused.`,
      } };
      instances = instances.map(account => account.slug === slug ? { ...account, last_synced_at: now + 3_600_000 } : account);
      return { result: { ok: true } };
    };
  }, { lane, mode, now: FIXED_NOW });
  const rosterHash = lane === 'mail' ? '#connections' : '#connections/calendar';
  await page.goto(`${HARNESS_URL}?connection=source-ready&settle_reads=1${rosterHash}`);
  await page.waitForFunction(() => window.__app?.ready === true);
};

for (const { lane, account, rosterName, rosterHash, queryText, providerId, syncLabel } of [
  { lane: 'mail', account: 'mailbox', rosterName: 'Mailboxes', rosterHash: '#connections',
    queryText: 'review-', providerId: 'imap', syncLabel: 'Last mailbox read' },
  { lane: 'calendar', account: 'calendar', rosterName: 'Calendars', rosterHash: '#connections/calendar',
    queryText: 'desk-calendar-', providerId: 'caldav', syncLabel: 'Last synced' },
] as const) {
  const listMethod = `collection.${lane}.list`;
  const resyncMethod = `collection.${lane}.resync`;

  test(`desktop ${account} workspace preserves filters, scroll and the exact row through Back and Forward`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openAccountWorkspace(page, lane, 'review');
    const workspace = accountWorkspace(page, lane);
    const rows = workspace.locator('[data-account-slug]');
    const filters = workspace.getByRole('group', { name: 'Filter connections', exact: true });
    const query = filters.getByRole('searchbox', { name: 'Search connections' });
    const provider = filters.getByRole('combobox', { name: 'Provider' });
    const status = filters.getByRole('combobox', { name: 'Status' });
    await expect(rows).toHaveCount(36);
    await query.fill(queryText);
    await provider.selectOption(providerId);
    await status.selectOption('healthy');
    await expect(rows).toHaveCount(lane === 'mail' ? 34 : 33);

    const first = workspaceRow(page, lane, 24).getByRole('button');
    const selected = workspaceRow(page, lane, 25).getByRole('button');
    const selectedSlug = `desk-${lane}-25`;
    const inspector = workspaceDetails(page, lane);
    const position = () => workspace.evaluate(root => ({
      roster: root.querySelector('.accounts-rows')?.scrollTop,
      page: root.closest('[data-recued-webclient-content]')?.scrollTop,
    }));
    await first.scrollIntoViewIfNeeded();
    await first.press('Enter');
    await expect(inspector.getByRole('heading', { name: `desk-${lane}-24`, exact: true })).toBeFocused();
    await selected.scrollIntoViewIfNeeded();
    await selected.focus();
    const saved = await position();
    expect(saved.roster).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(url => url.hash === `#connections/${lane}/${selectedSlug}`);
    await expect(selected).toHaveAttribute('aria-current', 'true');
    await expect(inspector.getByRole('heading', { name: selectedSlug, exact: true })).toBeFocused();
    await expect(inspector).toContainText(syncLabel);
    if (lane === 'mail') {
      await expect(inspector).toContainText('review-25@example.test');
    } else {
      await expect(inspector.getByText('CalDAV', { exact: true })).toBeVisible();
      await expect(inspector.getByText('Connected', { exact: true })).toBeVisible();
      await expect(inspector.getByRole('button', { name: 'Update credentials', exact: true })).toBeVisible();
    }
    const rosterBounds = (await workspace.getByRole('region', { name: rosterName, exact: true }).boundingBox())!;
    const detailBounds = (await inspector.boundingBox())!;
    expect(rosterBounds.x + rosterBounds.width).toBeLessThan(detailBounds.x);
    await expect.poll(position).toEqual(saved);
    const reads = await page.evaluate(method => window.__app.rpcCallCount(method), listMethod);

    await page.goBack();
    await expect(page).toHaveURL(url => url.hash === rosterHash);
    await expect(inspector.getByRole('heading')).toHaveCount(0);
    await expect(selected).toBeFocused();
    await expect(query).toHaveValue(queryText);
    await expect(provider).toHaveValue(providerId);
    await expect(status).toHaveValue('healthy');
    await expect.poll(position).toEqual(saved);
    expect(await page.evaluate(method => window.__app.rpcCallCount(method), listMethod)).toBe(reads);

    await page.goForward();
    await expect(selected).toHaveAttribute('aria-current', 'true');
    await inspector.getByRole('button', { name: 'Close details', exact: true }).click();
    await expect(page).toHaveURL(url => url.hash === rosterHash);
    await expect(selected).toBeFocused();
    await page.goForward();
    await expect(selected).toHaveAttribute('aria-current', 'true');
    if (lane === 'calendar') {
      await page.setViewportSize({ width: 1279, height: 720 });
      await expect(workspace).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(workspace).toHaveCount(0);
    await expect(page.getByRole('heading', { name: selectedSlug, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).press('Enter');
    const phoneRow = page.locator(`[data-account-slug="${selectedSlug}"] button`);
    await expect(phoneRow).toBeFocused();
    await expect(phoneRow).toBeInViewport();
  });

  for (const result of ['completed', 'refused'] as const) {
    test(`desktop ${account} workspace keeps a ${result} re-sync with its original ${account}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openAccountWorkspace(page, lane, result);
      const original = workspaceRow(page, lane, 1);
      const other = workspaceRow(page, lane, 2);
      const inspector = workspaceDetails(page, lane);
      const lastSync = inspector.getByText(syncLabel, { exact: true }).locator('xpath=following-sibling::dd[1]');
      await original.getByRole('button').click();
      const originalSync = await lastSync.innerText();
      await page.evaluate(method => window.__app.holdRpcResponses!(method), resyncMethod);
      await inspector.getByRole('button', { name: 'Re-sync', exact: true }).press('Enter');
      const pending = inspector.getByRole('button', { name: 'Re-syncing…', exact: true });
      await expect(pending).toHaveAttribute('aria-busy', 'true');
      await pending.dispatchEvent('click');
      await other.getByRole('button').click();
      const heading = inspector.getByRole('heading', { name: `desk-${lane}-2`, exact: true });
      await expect(heading).toBeFocused();
      const otherSync = await lastSync.innerText();
      await expect(original).toContainText('Re-syncing…');
      await expect(other).not.toContainText('Re-syncing…');
      if (result === 'completed') {
        await page.goBack();
        await expect(other.getByRole('button')).toBeFocused();
        await expect(original).toContainText('Re-syncing…');
        await page.goForward();
        await expect(heading).toBeFocused();
      }

      const before = await page.evaluate(({ listMethod, resyncMethod }) => ({
        resyncs: window.__app.rpcCallCount(resyncMethod),
        reads: window.__app.rpcCallCount(listMethod),
      }), { listMethod, resyncMethod });
      expect(before.resyncs).toBe(1);
      const refusal = `This ${account} re-sync was refused.`;
      if (result === 'completed') await page.evaluate(method => window.__app.holdRpcResponses!(method), listMethod);
      expect(await page.evaluate(method => window.__app.releaseRpcResponses!(method), resyncMethod)).toBe(1);
      if (result === 'completed') {
        await expect.poll(() => page.evaluate(method => window.__app.rpcCallCount(method), listMethod)).toBeGreaterThan(before.reads);
        await expect(original).toContainText('Re-syncing…');
        await expect(heading).toBeFocused();
        expect(await page.evaluate(method => window.__app.releaseRpcResponses!(method), listMethod)).toBe(1);
      } else {
        await expect(original.getByRole('alert')).toHaveText(refusal);
        await expect(inspector).not.toContainText(refusal);
      }
      await expect(original).not.toContainText('Re-syncing…');
      await expect(heading).toBeFocused();
      await expect(lastSync).toHaveText(otherSync);
      await original.getByRole('button').click();
      if (result === 'completed') await expect(lastSync).not.toHaveText(originalSync);
      else await expect(inspector).toContainText(refusal);
    });
  }
}

test('desktop mailbox switching honors the existing password draft guard', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAccountWorkspace(page, 'mail', 'completed');
  await workspaceRow(page, 'mail', 1).getByRole('button').click();
  const inspector = workspaceDetails(page, 'mail');
  await inspector.getByRole('button', { name: 'Update credentials', exact: true }).click();
  const password = inspector.getByLabel('New IMAP password / app password');
  await password.fill('unsaved fixture text');
  const other = workspaceRow(page, 'mail', 2).getByRole('button');
  const observe = (decision: 'accept' | 'dismiss') => page.once('dialog', async dialog => {
    expect(dialog.message()).toBe('Discard the replacement password?');
    await dialog[decision]();
  });
  observe('dismiss');
  await other.click();
  await expect(inspector.getByRole('heading', { name: 'desk-mail-1', exact: true })).toBeVisible();
  await expect(password).toHaveValue('unsaved fixture text');
  observe('accept');
  await other.click();
  await expect(inspector.getByRole('heading', { name: 'desk-mail-2', exact: true })).toBeFocused();
  await expect(password).toHaveCount(0);
});

test('desktop calendar workspace keeps a pending sign-in review on its calendar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAccountWorkspace(page, 'calendar', 'completed');
  await page.evaluate(() => {
    const base = window.__connectionsFixture!;
    window.__connectionsFixture = async (method, input) => {
      if (method !== 'collection.connection.managedOAuth') return base(method, input);
      const request = input as CollectionOAuthAppSwitchRequest;
      if (request.action === 'collection_authentication_app_retire') return { result: { action: request.action } };
      if (request.action !== 'collection_authentication_app_context') return base(method, input);
      const app: SavedOAuthApp = {
        id: 'default', issuer: 'google', label: 'Calendar test app', client_id: 'CALENDAR-TEST', has_secret: true, revision: 1,
      };
      const { platform, slug } = request;
      const scopes = ['https://www.googleapis.com/auth/calendar.readonly'];
      const context: CollectionOAuthAppContext = {
        intent: request.intent, platform, slug, issuer: 'google',
        id: (slug === 'desk-calendar-1' ? 'a' : 'b').repeat(43), fingerprint: 'f'.repeat(64), expires_at: Date.now() + 600_000,
        current_app: app, apps: [app], requested_scopes: scopes, retained_scopes: [], added_scopes: [],
        collections: [{
          platform, slug, provider: 'gcal', required_scopes: scopes, selections: ['Primary'],
          current: { status: 'known', account_id: slug, email: `${slug}@example.test` },
        }],
      };
      return { result: { action: request.action, context } };
    };
  });
  const inspector = workspaceDetails(page, 'calendar');
  const manage = inspector.getByRole('button', { name: 'Manage authentication', exact: true });
  const review = inspector.getByRole('region', { name: 'Re-authorize current sign-in', exact: true });
  const other = workspaceRow(page, 'calendar', 2).getByRole('button');
  const checking = review.getByText('Checking sign-in and account access…', { exact: true });
  const releaseReview = () => page.evaluate(() => window.__app.releaseRpcResponses!('collection.connection.managedOAuth'));
  await workspaceRow(page, 'calendar', 1).getByRole('button').click();
  // Manage authentication requests the account context as soon as it opens.
  await page.evaluate(() => window.__app.holdRpcResponses!('collection.connection.managedOAuth'));
  await manage.click();
  await expect(checking).toBeVisible();
  await other.click();
  await inspector.getByRole('button', { name: 'Close details', exact: true }).click();
  await expect(page).toHaveURL(/#connections\/calendar\/desk-calendar-1$/);
  await expect(review.getByRole('heading', { name: 'Re-authorize desk-calendar-1', exact: true })).toBeVisible();
  expect(await releaseReview()).toBeGreaterThan(0);
  await expect(review.getByRole('listitem').filter({ hasText: 'desk-calendar-1@example.test' })).toBeVisible();
  await expect(review.getByRole('heading', { name: 'Re-authorize desk-calendar-1', exact: true })).toBeFocused();
  await other.click();
  await expect(inspector.getByRole('heading', { name: 'desk-calendar-2', exact: true })).toBeFocused();
  await expect(review).toHaveCount(0);
  await manage.click();
  await expect(checking).toBeVisible();
  expect(await releaseReview()).toBeGreaterThan(0);
  await expect(review.getByRole('listitem').filter({ hasText: 'desk-calendar-2@example.test' })).toBeVisible();
  await expect(review).not.toContainText('desk-calendar-1@example.test');
});

test('Connections contains long account identities through removal review', async ({ page }) => {
  const longSlug = `mailbox-${'identity'.repeat(7)}`;
  const longEmail = `${'account'.repeat(8)}@example.test`;
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?connection=source-ready&account_text=long#connections`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  const account = route.locator('[data-action="accounts-open-detail"]').first();
  await expect(account.locator('.accounts-row-name')).toHaveText(longSlug);
  await expect(account.locator('.accounts-row-sub')).toHaveText(longEmail);
  const listGeometry = await route.locator('.accounts-panel').evaluate((panel) => {
    const routeHost = panel.closest<HTMLElement>('[data-recued-connections-route]');
    const elements = [
      panel,
      panel.querySelector<HTMLElement>('.accounts-rows'),
      panel.querySelector<HTMLElement>('.accounts-row'),
      panel.querySelector<HTMLElement>('.accounts-row-main'),
      panel.querySelector<HTMLElement>('.accounts-row-name'),
      panel.querySelector<HTMLElement>('.accounts-row-sub'),
    ].filter((element): element is HTMLElement => element !== null);
    return {
      routeScrollWidth: routeHost?.scrollWidth ?? 0,
      routeClientWidth: routeHost?.clientWidth ?? 0,
      elements: elements.map((element) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      })),
    };
  });
  expect(listGeometry.routeScrollWidth)
    .toBeLessThanOrEqual(listGeometry.routeClientWidth);
  for (const bounds of listGeometry.elements) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
  }

  await account.click();
  const heading = route.locator('[data-accounts-detail-heading]');
  await expect(heading).toHaveText(longSlug);
  await expect(route.locator('.accounts-detail-grid')).toContainText(longEmail);
  const detailGeometry = await route.locator('.accounts-detail').evaluate((detail) => {
    const routeHost = detail.closest<HTMLElement>('[data-recued-connections-route]');
    const elements = [
      detail,
      detail.querySelector<HTMLElement>('.accounts-detail-title'),
      detail.querySelector<HTMLElement>('.accounts-detail-grid'),
      ...detail.querySelectorAll<HTMLElement>('.accounts-detail-grid dd'),
    ].filter((element): element is HTMLElement => element !== null);
    return {
      routeScrollWidth: routeHost?.scrollWidth ?? 0,
      routeClientWidth: routeHost?.clientWidth ?? 0,
      elements: elements.map((element) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      })),
    };
  });
  expect(detailGeometry.routeScrollWidth)
    .toBeLessThanOrEqual(detailGeometry.routeClientWidth);
  for (const bounds of detailGeometry.elements) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
  }

  await route.getByRole('button', { name: 'Remove', exact: true }).click();
  const dialog = page.locator('[data-accounts-delete-dialog]');
  await expect(dialog).toHaveAttribute('aria-label', `Remove account ${longSlug}`);
  await expect(dialog.locator('.accounts-delete-title')).toHaveText(
    `Remove ${longSlug}?`,
  );
  await expect(dialog.locator('.accounts-delete-body')).toContainText('Gmail');
  const dialogGeometry = await dialog.evaluate((surface) => {
    const elements = [
      surface,
      surface.querySelector<HTMLElement>('.accounts-delete-title'),
      surface.querySelector<HTMLElement>('.accounts-delete-body'),
      surface.querySelector<HTMLElement>('.accounts-delete-actions'),
    ].filter((element): element is HTMLElement => element !== null);
    return elements.map((element) => ({
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
  });
  for (const bounds of dialogGeometry) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
  }
});

test('Connections Webhooks restores its filtered row and scroll through Back and Forward', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?connection=webhooks&webhook_workspace=1#connections/webhooks`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const roster = page.getByRole('region', { name: 'Webhook list', exact: true });
  const detail = page.getByRole('region', { name: 'Webhook details', exact: true });
  const rows = roster.locator('[data-webhook-roster-rows]');
  const card = page.locator(`[${WEBHOOKS_CARD}]`);
  await expect(roster.getByRole('button', { name: /^Delivery 21/ })).toBeVisible();
  await expect(card).toHaveCount(0);
  const search = page.getByRole('searchbox', { name: 'Search webhooks', exact: true });
  const status = page.getByRole('combobox', { name: 'Status', exact: true });
  await search.fill('Delivery');
  await status.selectOption('enabled');
  await expect(roster.getByRole('button', { name: /^Delivery 21/ })).toHaveCount(0);

  await roster.getByRole('button', { name: /^Delivery 01/ }).press('Enter');
  await expect(page).toHaveURL(new RegExp(WEBHOOK_DEMO_ROUTE + '$'));
  await expect(detail.getByRole('heading', { name: 'Delivery 01', exact: true })).toBeFocused();
  await expect(detail).toContainText(/healthy.*Last delivery:/);
  await expect(detail.getByRole('link', { name: 'Record test delivery', exact: true })).toBeVisible();

  const row = roster.getByRole('button', { name: /^Delivery 19/ });
  await row.scrollIntoViewIfNeeded();
  await row.focus();
  const top = await rows.evaluate((node) => node.scrollTop);
  const reads = await page.evaluate(() => window.__app.rpcCallCount('webhook.ingress.list'));
  expect(top).toBeGreaterThan(0);
  await row.press('Enter');
  const heading = detail.getByRole('heading', { name: 'Delivery 19', exact: true });
  await expect(heading).toBeFocused();
  await expect(row).toHaveAttribute('aria-current', 'true');

  await page.goBack();
  await expect(page).toHaveURL(/#connections\/webhooks$/);
  await expect(row).toBeFocused();
  await expect(card).toHaveCount(0);
  await expect(search).toHaveValue('Delivery');
  await expect(status).toHaveValue('enabled');
  expect(await rows.evaluate((node) => node.scrollTop)).toBe(top);
  await page.goForward();
  await expect(heading).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('webhook.ingress.list'))).toBe(reads);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(roster).toHaveCount(0);
  await expect(card).toHaveCount(1);
  await page.getByRole('button', { name: 'Back to webhooks', exact: true }).click();
  await expect(page).toHaveURL(/#connections\/webhooks$/);
  await expect(card).toHaveCount(0);
  await expect(roster.getByRole('button')).toHaveCount(20);
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport({ ratio: 1 });
  await expect(search).toHaveValue('Delivery');
  await expect(status).toHaveValue('enabled');
});

test('Connections Webhooks on a short phone reveals received messages and returns to the filtered list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(`${HARNESS_URL}?connection=webhooks&webhook_workspace=1#connections/webhooks`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const roster = page.getByRole('region', { name: 'Webhook list', exact: true });
  const search = roster.getByRole('searchbox', { name: 'Search webhooks' });
  await expect(roster.getByRole('button')).toHaveCount(21);
  await search.fill('Delivery 01');
  const match = roster.getByRole('button', { name: /^Delivery 01/ });
  await expect(match).toBeInViewport({ ratio: 1 });
  await match.click();
  const detail = page.getByRole('region', { name: 'Webhook details', exact: true });
  const history = detail.locator(`[${WEBHOOKS_ACTION}="deliveries"]`);
  await expect(roster).toHaveCount(0);
  await expect(history).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => window.__app.holdRpcResponses?.('webhook.delivery.list'));
  await history.click();
  await expect(detail.getByText('Loading the messages that got through…')).toBeInViewport();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('webhook.delivery.list'))).toBe(1);
  const messages = detail.locator(`[${WEBHOOKS_DELIVERY}]`);
  await expect(messages).toHaveCount(2);
  await expect(messages.first()).toBeInViewport({ ratio: 1 });
  await expect(history).toBeFocused();
  const inspect = messages.nth(1).locator(`[${WEBHOOKS_ACTION}="delivery-open"]`);
  await inspect.click();
  const back = detail.locator(`[${WEBHOOKS_ACTION}="deliveries-back"]`);
  await expect(back).toBeFocused();
  await expect(detail.getByRole('heading', { name: 'About this message' })).toBeInViewport();
  await back.click();
  await expect(inspect).toBeFocused();
  await expect(inspect).toBeInViewport({ ratio: 1 });
  await detail.locator(`[${WEBHOOKS_ACTION}="deliveries-close"]`).click();
  await expect(history).toBeFocused();
  await expect(history).toBeInViewport({ ratio: 1 });
  await page.goBack();
  await expect(match).toBeFocused();
  await expect(match).toBeInViewport({ ratio: 1 });
  await expect(search).toHaveValue('Delivery 01');
  await page.goForward();
  await expect(detail.getByRole('heading', { name: 'Delivery 01', exact: true })).toBeFocused();
  await expect(history).toHaveAttribute('aria-expanded', 'false');
  expect(await page.evaluate(() => window.__app.rpcCallCount('webhook.ingress.list'))).toBe(1);
});

test('Connections Webhooks keeps held message history and test receipts with the initiating webhook', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?connection=webhooks&webhook_workspace=1#connections/webhooks`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const roster = page.getByRole('region', { name: 'Webhook list', exact: true });
  const detail = page.getByRole('region', { name: 'Webhook details', exact: true });
  const first = roster.getByRole('button', { name: /^Delivery 01/ });
  const second = roster.getByRole('button', { name: /^Delivery 02/ });
  const secondHeading = detail.getByRole('heading', { name: 'Delivery 02', exact: true });
  const deliveries = detail.locator(`[${WEBHOOKS_ACTION}="deliveries"]`);
  const deliveryList = detail.locator(`[${WEBHOOKS_DELIVERY}]`);
  const receipt = detail.locator(`[${WEBHOOKS_TEST_DELIVERY}]`);
  await second.click();
  await deliveries.click();
  await expect(deliveries).toBeEnabled();
  await expect(deliveries).toHaveText('Hide the messages that got through');
  await expect(deliveryList).toHaveCount(0);

  await first.click();
  await page.evaluate(() => window.__app.holdRpcResponses?.('webhook.delivery.list'));
  await deliveries.press('Enter');
  await expect(detail).toContainText('Loading the messages that got through');
  await second.click();
  await expect(secondHeading).toBeFocused();
  await expect(detail).not.toContainText('Loading the messages that got through');
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('webhook.delivery.list'))).toBe(2);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('webhook.delivery.list'))).toBe(1);
  await expect(deliveries).toBeEnabled();
  await expect(secondHeading).toBeFocused();
  await expect(deliveryList).toHaveCount(0);
  await first.click();
  await expect(deliveryList).toHaveCount(2);

  const testMessage = detail.locator(`[${WEBHOOKS_ACTION}="test-delivery"]`);
  await page.evaluate(() => window.__app.holdRpcResponses?.('webhook.ingress.test.deliver'));
  await testMessage.press('Enter');
  await expect(testMessage).toHaveAttribute('aria-busy', 'true');
  await second.click();
  await page.goBack();
  await expect(second).toBeFocused();
  await page.goForward();
  await expect(secondHeading).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('webhook.ingress.test.deliver'))).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('webhook.ingress.test.deliver'))).toBe(1);
  await expect(testMessage).toBeEnabled();
  await expect(secondHeading).toBeFocused();
  await expect(receipt).toHaveCount(0);
  await first.click();
  await expect(receipt).toContainText('whd_browserdemo0123456789abcdef012345');
  await expect(deliveryList).toHaveCount(2);
});

test('Connections webhook writes retain their exact action focus and stay single-flight', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?connection=webhooks&webhook_test_response=slow${WEBHOOK_DEMO_ROUTE}`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const card = page.locator(`[${WEBHOOKS_CARD}]`);
  await expect(card).toContainText('Signed test deliveries');
  const actions = card.locator(`[${WEBHOOKS_ACTION}]`);
  // D-201 Slice 10I: the dead-letter action shows with none open, since the
  // closed ones are inside it.
  await expect(actions).toHaveCount(8);
  await expect(card.locator(`[${WEBHOOKS_ACTION}="dead-letters"]`))
    .toHaveText('See the messages that did not reach their recipes');
  const actionHeights = await actions.evaluateAll((targets) => targets.map(
    (target) => target.getBoundingClientRect().height,
  ));
  expect(Math.min(...actionHeights)).toBeGreaterThanOrEqual(36);
  const sendTest = card.locator(`[${WEBHOOKS_ACTION}="test-delivery"]`);
  const callsBefore = await page.evaluate(
    () => window.__app.rpcCallCount('webhook.ingress.test.deliver'),
  );

  await sendTest.focus();
  await page.keyboard.press('Enter');
  await expect(sendTest).toBeFocused();
  await expect(sendTest).toHaveAttribute('aria-disabled', 'true');
  await expect(sendTest).toHaveAttribute('aria-busy', 'true');
  await expect(sendTest).not.toHaveAttribute('disabled');

  await sendTest.evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect.poll(
    () => page.evaluate(
      () => window.__app.rpcCallCount('webhook.ingress.test.deliver'),
    ),
  ).toBe(callsBefore + 1);

  await expect(card.locator(`[${WEBHOOKS_TEST_DELIVERY}]`)).toContainText(
    'arrived and was kept at',
  );
  await expect(sendTest).toBeFocused();
  await expect(sendTest).not.toHaveAttribute('aria-disabled');
  await expect(sendTest).not.toHaveAttribute('aria-busy');
  await expect(sendTest).not.toHaveAttribute('disabled');
});

test('Connections webhook messages that did not reach their recipes: closed with a reason and tried again, at phone width', async ({ page }) => {
  // D-201 Slice 10B.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(
    `${HARNESS_URL}?connection=webhooks&webhook_dead_letters=1#connections/webhooks`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('button', { name: /^Signed test deliveries/ }).click();
  const card = page.locator(`[${WEBHOOKS_CARD}]`);
  const open = card.locator(`[${WEBHOOKS_ACTION}="dead-letters"]`);
  await expect(open).toHaveText('See the messages that did not reach their recipes (2)');
  await open.click();
  const items = card.locator('[data-recued-webhooks-dead-letter]');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('Its run of record-paid-orders-with-a-very-long-recipe-name-that-wraps');
  await expect(items.nth(1)).toContainText('Handing it to its recipes');
  // Nothing in it runs past a phone's width, and its buttons keep their height.
  const width = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(width.scroll).toBeLessThanOrEqual(width.client);
  const heights = await card.locator('[data-recued-webhooks-dead-letter] button').evaluateAll(
    (buttons) => buttons.map((button) => button.getBoundingClientRect().height),
  );
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(36);

  // Closing one asks for a reason first, and sends what was typed.
  const first = items.first();
  const reason = first.locator(`[${WEBHOOKS_FIELD}="dead-letter-reason"]`);
  await first.locator(`[${WEBHOOKS_ACTION}="dead-letter-resolve"]`).click();
  await expect(page.locator('[data-recued-webhooks-error]')).toContainText('Write why you are closing it first');
  await expect(page.getByRole('button', { name: 'Refresh webhooks', exact: true })).toHaveCount(0);
  await expect(reason).toBeFocused();
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('webhook.delivery.dead_letter.resolve'),
  )).toBe(0);
  await reason.fill('Refunded by hand');
  await first.locator(`[${WEBHOOKS_ACTION}="dead-letter-resolve"]`).click();
  await expect(items).toHaveCount(1);
  await expect(card).toContainText('Closed. Recued keeps your reason with it.');
  // Focus stays in the list: the next one's same button.
  await expect(items.first().locator(`[${WEBHOOKS_ACTION}="dead-letter-resolve"]`)).toBeFocused();

  // Trying the other again needs no reason; with none left, focus goes to the
  // list's Close.
  await items.first().locator(`[${WEBHOOKS_ACTION}="dead-letter-requeue"]`).click();
  await expect(items).toHaveCount(0);
  await expect(card).toContainText('Recued is trying it again now.');
  await expect(card).toContainText('None are waiting');
  await expect(card.locator(`[${WEBHOOKS_ACTION}="dead-letters-close"]`)).toBeFocused();
  expect(await page.evaluate(() => [
    window.__app.rpcCallCount('webhook.delivery.dead_letter.resolve'),
    window.__app.rpcCallCount('webhook.delivery.dead_letter.requeue'),
  ])).toEqual([1, 1]);
});

test('Connections webhook messages that did not reach their recipes: the closed ones say who closed each and why, and retiring says first what it closes, at phone width', async ({ page }) => {
  // D-201 Slice 10F.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(
    `${HARNESS_URL}?connection=webhooks&webhook_dead_letters=1#connections/webhooks`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('button', { name: /^Signed test deliveries/ }).click();
  const card = page.locator(`[${WEBHOOKS_CARD}]`);
  await card.locator(`[${WEBHOOKS_ACTION}="dead-letters"]`).click();
  const items = card.locator('[data-recued-webhooks-dead-letter]');
  await expect(items).toHaveCount(2);
  await items.first().locator(`[${WEBHOOKS_FIELD}="dead-letter-reason"]`).fill('Refunded by hand');
  await items.first().locator(`[${WEBHOOKS_ACTION}="dead-letter-resolve"]`).click();
  await expect(items).toHaveCount(1);

  // The closed ones: who closed each, and why, in words.
  const toggle = card.locator(`[${WEBHOOKS_ACTION}="dead-letters-closed"]`);
  await expect(toggle).toHaveText('Show the closed ones');
  await toggle.click();
  const closed = card.locator('[data-recued-webhooks-closed-dead-letter]');
  await expect(closed).toHaveCount(2);
  // Each in its own box, as the open ones are.
  expect(await closed.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).borderTopStyle)))
    .toEqual(['solid', 'solid']);
  await expect(closed.first()).toContainText('You closed it: Refunded by hand');
  await expect(closed.nth(1)).toContainText(
    'Recued closed it. More than 1,000 were waiting, and this was the oldest.',
  );
  await expect(toggle).toHaveText('Hide the closed ones');
  await expect(toggle).toBeFocused();
  const width = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(width.scroll).toBeLessThanOrEqual(width.client);
  expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  // The section's Close keeps its word on one line at a phone's width: no
  // taller than a one-line button below it.
  const headClose = (await card.locator(`[${WEBHOOKS_ACTION}="dead-letters-close"]`).boundingBox())!;
  const oneLine = (await items.first().locator(`[${WEBHOOKS_ACTION}="dead-letter-requeue"]`).boundingBox())!;
  expect(headClose.height).toBeLessThanOrEqual(oneLine.height);
  await toggle.click();
  await expect(closed).toHaveCount(0);
  await expect(toggle).toBeFocused();

  // Retiring says first that it closes the one still open, as the confirm
  // button's description.
  await card.locator(`[${WEBHOOKS_ACTION}="disable"]`).click();
  await card.locator(`[${WEBHOOKS_ACTION}="retire"]`).click();
  const confirmRetire = card.locator(`[${WEBHOOKS_ACTION}="retire-confirm"]`);
  await expect(confirmRetire).toBeFocused();
  await expect(card.locator('[data-recued-webhooks-retire-dead-letters]')).toHaveText(
    'Retiring it also closes the 1 message that did not reach its recipes. It cannot be tried again once the webhook is retired.',
  );
  await expect(confirmRetire).toHaveAccessibleDescription(
    'Retiring it also closes the 1 message that did not reach its recipes. It cannot be tried again once the webhook is retired.',
  );
  // On its own line, just above the button it describes.
  const warningBox = (await card.locator('[data-recued-webhooks-retire-dead-letters]').boundingBox())!;
  const confirmBox = (await confirmRetire.boundingBox())!;
  expect(confirmBox.y - (warningBox.y + warningBox.height)).toBeGreaterThanOrEqual(0);
  expect(confirmBox.y - (warningBox.y + warningBox.height)).toBeLessThanOrEqual(16);
  await confirmRetire.click();
  await expect(card).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('webhook.ingress.retire'))).toBe(1);
});

test('Connections webhook events: a typed name the service grammar takes, Enter adds it, and a webhook changes its events, at phone width', async ({ page }) => {
  // D-201 Slice 10C.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(
    `${HARNESS_URL}?connection=webhooks&webhook_open_catalog=1#connections/webhooks`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  const panel = page.locator(`[${WEBHOOKS_PANEL}]`);
  const box = (scope: typeof panel, eventType: string) =>
    scope.locator(`[data-recued-webhooks-event-type="${eventType}"]`);

  // Creating one: the typed name is checked against the server's grammar.
  await page.locator(`[${WEBHOOKS_NEW}]`).click();
  await page.locator('[data-recued-webhooks-profile]').selectOption('lemonsqueezy.webhook.v1');
  await page.locator(`[${WEBHOOKS_FIELD}="display_name"]`).fill('Lemon store');
  await page.locator(`[${WEBHOOKS_FIELD}="signing_secret"]`).fill('lemon-browser-secret');
  const custom = panel.locator(`[${WEBHOOKS_FIELD}="event-type-custom"]`);
  await custom.fill('Plan.Changed');
  await custom.press('Enter');
  await expect(panel).toContainText("This service's events are not named like that.");
  await expect(custom).toBeFocused();
  await custom.fill('subscription_plan_changed');
  // Enter adds the name; it does not send the form.
  await custom.press('Enter');
  await expect(box(panel, 'subscription_plan_changed')).toBeChecked();
  await expect(custom).toHaveValue('');
  await expect(custom).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('webhook.ingress.create'))).toBe(0);
  await box(panel, 'order_created').check();
  const width = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(width.scroll).toBeLessThanOrEqual(width.client);
  const add = panel.locator(`[${WEBHOOKS_ACTION}="event-type-add"]`);
  expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  await panel.locator(`[${WEBHOOKS_ACTION}="create-submit"]`).click();
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('webhook.ingress.create'),
  )).toBe(1);
  // What was sent is what the new webhook holds.
  const created = page.locator(`[${WEBHOOKS_CARD}]`, { hasText: 'Lemon store' });
  await created.locator(`[${WEBHOOKS_ACTION}="events-edit"]`).click();
  const createdEditor = created.locator('[data-recued-webhooks-events-editor]');
  await expect(box(createdEditor, 'order_created')).toBeChecked();
  await expect(box(createdEditor, 'subscription_plan_changed')).toBeChecked();
  await createdEditor.locator(`[${WEBHOOKS_ACTION}="events-cancel"]`).click();
  await expect(created.locator(`[${WEBHOOKS_ACTION}="events-edit"]`)).toBeFocused();

  // Changing an existing one keeps the name it took outside the known list.
  await panel.getByRole('button', { name: 'Back to webhooks' }).click();
  await panel.getByRole('button', { name: /^Repository events/ }).click();
  const card = page.locator(`[${WEBHOOKS_CARD}]`, { hasText: 'Repository events' });
  await card.locator(`[${WEBHOOKS_ACTION}="events-edit"]`).click();
  const editor = card.locator('[data-recued-webhooks-events-editor]');
  await expect(editor.locator('[data-recued-webhooks-event-type]').first()).toBeFocused();
  await expect(box(editor, 'issues')).toBeChecked();
  await expect(box(editor, 'merge_group')).toBeChecked();
  await box(editor, 'issues').uncheck();
  await box(editor, 'pull_request').check();
  await editor.locator(`[${WEBHOOKS_ACTION}="events-save"]`).click();
  await expect(card.locator('[data-recued-webhooks-events-notice]')).toHaveText(
    'Saved. Change the events at the service too: it sends what is set up there.',
  );
  await expect(card.locator(`[${WEBHOOKS_ACTION}="events-edit"]`)).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('webhook.ingress.update'))).toBe(1);
  await card.locator(`[${WEBHOOKS_ACTION}="events-edit"]`).click();
  await expect(box(editor, 'issues')).not.toBeChecked();
  await expect(box(editor, 'pull_request')).toBeChecked();
  await expect(box(editor, 'merge_group')).toBeChecked();
});

test('Connections webhook disclosures hand focus to their logical destination', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?connection=webhooks${WEBHOOK_DEMO_ROUTE}`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const card = page.locator(`[${WEBHOOKS_CARD}]`);
  const rotate = card.locator(`[${WEBHOOKS_ACTION}="credentials"]`);
  await rotate.click();
  await expect(card.locator(`[${WEBHOOKS_FIELD}]`).first()).toBeFocused();
  await card.locator(`[${WEBHOOKS_ACTION}="credential-cancel"]`).click();
  await expect(rotate).toBeFocused();

  const newWebhook = page.locator(`[${WEBHOOKS_NEW}]`);
  await newWebhook.click();
  await expect(page.locator(`[${WEBHOOKS_FIELD}="display_name"]`)).toBeFocused();
  await page.locator(`[${WEBHOOKS_ACTION}="create-cancel"]`).click();
  await expect(newWebhook).toBeFocused();

  const deliveries = card.locator(`[${WEBHOOKS_ACTION}="deliveries"]`);
  await deliveries.click();
  await expect(deliveries).toHaveText('Hide the messages that got through');
  await expect(deliveries).toBeFocused();

  const deliveriesList = card.locator(`[${WEBHOOKS_DELIVERY}]`);
  await expect(deliveriesList).toHaveCount(2);
  const delivery = deliveriesList.nth(1);
  const inspect = delivery.locator(`[${WEBHOOKS_ACTION}="delivery-open"]`);
  await inspect.click();
  const back = card.locator(`[${WEBHOOKS_ACTION}="deliveries-back"]`);
  await expect(back).toBeFocused();

  await card.locator(`[${WEBHOOKS_ACTION}="event-open"]`).click();
  const payload = card.locator(`[${WEBHOOKS_PAYLOAD}]`);
  await expect(payload).toContainText('accepted');
  await expect(payload).toBeFocused();

  await back.click();
  await expect(inspect).toBeFocused();
});

test('Connections webhook inventory failures can refresh without claiming the inventory is empty', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?connection=webhooks#chat`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => {
    window.__connectionsFixture = async (method) => method === 'webhook.ingress.list'
      ? { error: { code: 'UNAVAILABLE', message: 'Webhook inventory could not be read.' } }
      : undefined;
    window.__app.setHash('#connections/webhooks');
  });
  const panel = page.locator(`[${WEBHOOKS_PANEL}]`);
  await expect(panel.getByRole('alert')).toHaveText('Webhook inventory could not be read.');
  await expect(panel).not.toContainText('No webhooks coming in yet.');
  await expect(panel.locator(`[${WEBHOOKS_NEW}]`)).toBeDisabled();
  await page.evaluate(() => {
    window.__connectionsFixture = undefined;
    window.__app.holdRpcResponses?.('webhook.ingress.list');
  });
  const retry = panel.getByRole('button', { name: 'Refresh webhooks', exact: true });
  await retry.focus(); await retry.press('Enter');
  const heading = panel.getByRole('heading', { name: 'Webhooks coming in', exact: true });
  await expect(heading).toBeFocused();
  await expect(panel).toContainText('Loading webhooks…');
  expect(await page.evaluate(() => window.__app.rpcCallCount('webhook.ingress.list'))).toBe(2);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('webhook.ingress.list'))).toBe(1);
  await expect(panel.getByRole('button', { name: /^Signed test deliveries/ })).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.locator(`[${WEBHOOKS_NEW}]`)).toBeEnabled();
  await expect(heading).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('webhook.ingress.list'))).toBe(2);
});

test('Connections webhook terminal writes hand focus to durable context', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(
    `${HARNESS_URL}?connection=webhooks&webhook_terminal_response=slow#connections/webhooks`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const panel = page.locator(`[${WEBHOOKS_PANEL}]`);
  const newWebhook = page.locator(`[${WEBHOOKS_NEW}]`);
  await newWebhook.click();
  await page.locator(`[${WEBHOOKS_FIELD}="display_name"]`).fill('Browser-created webhook');
  await page.locator(`[${WEBHOOKS_FIELD}="signature_header"]`).fill('X-Signature');
  await page.locator(`[${WEBHOOKS_FIELD}="signing_secret"]`).fill('browser-secret');
  const create = page.locator(`[${WEBHOOKS_ACTION}="create-submit"]`);
  await create.focus();
  await page.keyboard.press('Enter');
  await expect(create).toBeFocused();
  await expect(create).toHaveAttribute('aria-disabled', 'true');
  await expect(create).toHaveAttribute('aria-busy', 'true');

  const createdCard = page.locator(`[${WEBHOOKS_CARD}]`, {
    hasText: 'Browser-created webhook',
  });
  await expect(createdCard.locator('h3')).toBeFocused();
  await expect(createdCard).toContainText('manual pending · draft');

  const originalCard = page.locator(`[${WEBHOOKS_CARD}]`, {
    hasText: 'Signed test deliveries',
  });
  await expect(createdCard.locator(`[${WEBHOOKS_ACTION}="credentials"]`))
    .toHaveAccessibleName(
      /^Swap the keys for Browser-created webhook \(whi_/,
    );
  await expect(createdCard.locator(`[${WEBHOOKS_ACTION}="deliveries"]`))
    .toHaveAccessibleName(
      /^See the messages that got through for Browser-created webhook \(whi_/,
    );
  const roster = panel.getByRole('region', { name: 'Webhook list', exact: true });
  const originalRow = roster.getByRole('button', { name: /^Signed test deliveries/ });
  await originalRow.click();
  await expect(originalCard.locator(`[${WEBHOOKS_ACTION}="credentials"]`))
    .toHaveAccessibleName(/^Swap the keys for Signed test deliveries \(whi_/);
  await expect(originalCard.locator(`[${WEBHOOKS_ACTION}="deliveries"]`))
    .toHaveAccessibleName(/^See the messages that got through for Signed test deliveries \(whi_/);
  await originalCard.locator(`[${WEBHOOKS_ACTION}="disable"]`).click();
  await expect(originalCard.locator(`[${WEBHOOKS_ACTION}="enable"]`)).toBeFocused();
  await originalCard.locator(`[${WEBHOOKS_ACTION}="retire"]`).click();
  const confirmRetire = originalCard.locator(
    `[${WEBHOOKS_ACTION}="retire-confirm"]`,
  );
  await expect(confirmRetire).toBeFocused();
  await confirmRetire.click();
  await expect(confirmRetire).toBeFocused();
  await expect(confirmRetire).toHaveAttribute('aria-disabled', 'true');
  await expect(confirmRetire).toHaveAttribute('aria-busy', 'true');

  await expect(originalCard).toHaveCount(0);
  await expect(panel.locator('h2')).toBeFocused();
  await expect(originalRow).toHaveCount(0);
  await roster.getByRole('button', { name: /^Browser-created webhook/ }).click();
  await expect(createdCard).toBeVisible();
});

test('Connections account lifecycle writes keep their exact action focused and single-flight', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?connection=calendar-lifecycle#connections/calendar/work-calendar`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await expect(route.getByRole('heading', {
    name: 'work-calendar',
    level: 2,
  })).toBeVisible();

  const exercise = async (
    readyName: 'Re-sync' | 'Re-authorize',
    busyName: 'Re-syncing…' | 'Re-authorizing…',
    method: 'collection.calendar.resync' | 'collection.calendar.reauth',
  ): Promise<void> => {
    const action = route.getByRole('button', { name: readyName, exact: true });
    await page.evaluate((rpcMethod) => window.__app.holdRpcResponses?.(rpcMethod), method);
    await action.focus();
    await page.keyboard.press('Enter');

    const busy = route.getByRole('button', { name: busyName, exact: true });
    await expect(busy).toHaveAttribute('aria-disabled', 'true');
    await expect(busy).toHaveAttribute('aria-busy', 'true');
    await expect(busy).not.toHaveAttribute('disabled');
    await expect(busy).toBeFocused();

    await busy.evaluate((element) => {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(await page.evaluate((rpcMethod) => (
      window.__app.rpcCallCount(rpcMethod)
    ), method)).toBe(1);

    await page.evaluate((rpcMethod) => window.__app.releaseRpcResponses?.(rpcMethod), method);
    await expect(action).toBeFocused();
    expect(await page.evaluate((rpcMethod) => (
      window.__app.rpcCallCount(rpcMethod)
    ), method)).toBe(1);
  };

  await exercise(
    'Re-sync',
    'Re-syncing…',
    'collection.calendar.resync',
  );
  const beforeReview = await page.evaluate(() => {
    window.__app.holdRpcResponses?.('collection.connection.managedOAuth');
    return window.__app.rpcCallCount('collection.connection.managedOAuth');
  });
  await route.getByRole('button', { name: 'Manage authentication', exact: true }).click();
  await expect(route.getByText('Checking sign-in and account access…', { exact: true })).toBeVisible();
  const reviewChoice = route.locator('[data-action="accounts-authentication-choice"][data-choice="reauthorize"]');
  await expect(reviewChoice).toBeDisabled();
  await reviewChoice.evaluate(element => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(await page.evaluate(() => window.__app.rpcCallCount('collection.connection.managedOAuth'))).toBe(beforeReview + 1);
  await page.evaluate(() => window.__app.releaseRpcResponses?.('collection.connection.managedOAuth'));
  await expect(route.getByRole('alert')).toContainText(
    'Calendar sign-in is temporarily unavailable.',
  );
  await expect(route.locator('[data-oauth-app-switch-heading]')).toBeFocused();
});

test('Connections keeps enrolled actions without retired operation grants', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`${HARNESS_URL}?connection=grants`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#connections/others'));

  const grants = page.locator(`[${CONNECTIONS_GRANTS}]`);
  const enrolled = page.getByRole('region', { name: 'Enrolled connections' });
  await expect(enrolled.getByRole('heading', {
    name: 'Enrolled connections',
    level: 2,
  })).toBeAttached();
  await expect(enrolled.getByRole('heading', {
    name: 'API (1)',
    level: 3,
  })).toBeVisible();
  const enrolledRow = enrolled.locator('.connections-row').first();
  const actionBounds = await enrolledRow.locator(
    '.connections-row-actions',
  ).evaluate((actions) => {
    const row = actions.closest('.connections-row')?.getBoundingClientRect();
    const controls = [...actions.querySelectorAll('button')].map((button) => {
      const rect = button.getBoundingClientRect();
      return { right: rect.right, bottom: rect.bottom };
    });
    return {
      rowRight: row?.right ?? Number.NEGATIVE_INFINITY,
      rowBottom: row?.bottom ?? Number.NEGATIVE_INFINITY,
      controls,
    };
  });
  expect(actionBounds.controls).toHaveLength(4);
  expect(Math.max(...actionBounds.controls.map(({ right }) => right)))
    .toBeLessThanOrEqual(actionBounds.rowRight + 0.5);
  expect(Math.max(...actionBounds.controls.map(({ bottom }) => bottom)))
    .toBeLessThanOrEqual(actionBounds.rowBottom + 0.5);
  // D-233 moved authority to contracts and per-run approval; this layer is retired.
  await expect(grants).toHaveCount(0);
  await expect(page.locator(`[${CONNECTIONS_GRANT_TOGGLE}]`)).toHaveCount(0);
  expect(await page.evaluate(() => ({
    reads: window.__app.rpcCallCount('collection.connection.listOperationGroups'),
    grants: window.__app.rpcCallCount('collection.connection.grantOperationGroup'),
    revokes: window.__app.rpcCallCount('collection.connection.revokeOperationGroup'),
  }))).toEqual({ reads: 0, grants: 0, revokes: 0 });
  for (const name of ['Edit', 'Test connection', 'Remove']) {
    const action = enrolledRow.getByRole('button', { name, exact: true });
    await action.focus();
    await expect(action).toBeFocused();
    expect((await action.boundingBox())?.height).toBeGreaterThanOrEqual(36);
  }
});

test('Connections keeps long enrolled identities contained without operation grants', async ({ page }) => {
  const longName = `service-${'identity'.repeat(5)}`;
  const longDisplayName = `Connection${'Identity'.repeat(24)}`;
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?connection=grants&connection_text=long#connections/others`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  const row = route.locator('.connections-row').first();
  await expect(row.locator('.connections-row-name')).toHaveText(longDisplayName);
  await expect(row.locator('.connections-row-display')).toHaveText(longName);
  await expect(route.locator(`[${CONNECTIONS_GRANTS}]`)).toHaveCount(0);
  await expect(route.locator(`[${CONNECTIONS_GRANT_TOGGLE}]`)).toHaveCount(0);
  expect(await page.evaluate(
    () => window.__app.rpcCallCount('collection.connection.listOperationGroups'),
  )).toBe(0);

  const bounds = await row.evaluate((element) => [
    element,
    ...element.querySelectorAll<HTMLElement>(
      '.connections-row-name, .connections-row-display, .connections-row-actions, button',
    ),
  ].map((node) => ({
    left: node.getBoundingClientRect().left,
    right: node.getBoundingClientRect().right,
    scroll: node.scrollWidth,
    client: node.clientWidth,
  })));
  for (const bound of bounds) {
    expect(bound.left).toBeGreaterThanOrEqual(-0.5);
    expect(bound.right).toBeLessThanOrEqual(280.5);
    expect(bound.scroll).toBeLessThanOrEqual(bound.client);
  }
  expect(await route.evaluate((node) => node.scrollWidth <= node.clientWidth))
    .toBe(true);
});

test('Connections contains long enrolled identities through removal review', async ({ page }) => {
  const longName = `service-${'identity'.repeat(5)}`;
  const longDisplayName = `Connection${'Identity'.repeat(24)}`;
  const longEndpoint = `https://${'endpoint'.repeat(7)}.example.test/v1`;
  // "Used by packs" names a pack by its name, not its slug (D-320 slice 2h), so
  // the long identity it must contain is the pack's name.
  const longPackName = `Pack${'N'.repeat(240)}`;
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?packs=installed&connection_text=long&pack_text=long#connections/others`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  const row = route.locator('.connections-row').first();
  await expect(row.locator('.connections-row-display')).toHaveText(longName);
  await expect(row.locator('.connections-row-name')).toHaveText(
    longDisplayName,
  );
  await expect(row.locator('.connections-row-summary')).toHaveText(longEndpoint);
  const usage = route.locator('.connections-pack-usage');
  await expect(usage.locator('.connections-pack-usage-name')).toHaveText(
    longPackName,
  );
  await expect(usage.locator('.connections-pack-usage-status')).toContainText(
    'missing crm.objects.deals.write',
  );

  const listGeometry = await route.locator('.connections-page').evaluate((page) => {
    const routeHost = page.closest<HTMLElement>('[data-recued-connections-route]');
    const selectors = [
      '.connections-group',
      '.connections-group-rows',
      '.connections-row-wrap',
      '.connections-row',
      '.connections-row-info',
      '.connections-row-name',
      '.connections-row-summary',
      '.connections-row-display',
      '.connections-row-actions',
      '.connections-pack-usage',
      '.connections-pack-usage-item',
      '.connections-pack-usage-name',
      '.connections-pack-usage-status',
    ];
    const elements = [
      page,
      ...selectors.map((selector) => page.querySelector<HTMLElement>(selector)),
    ].filter((element): element is HTMLElement => element !== null);
    return {
      routeScrollWidth: routeHost?.scrollWidth ?? 0,
      routeClientWidth: routeHost?.clientWidth ?? 0,
      elements: elements.map((element) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        localEllipsis: element.matches('.connections-row-summary'),
        overflow: getComputedStyle(element).overflow,
      })),
    };
  });
  expect(listGeometry.routeScrollWidth)
    .toBeLessThanOrEqual(listGeometry.routeClientWidth);
  for (const bounds of listGeometry.elements) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    if (bounds.localEllipsis) {
      expect(bounds.overflow).toBe('hidden');
    } else {
      expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
    }
  }

  await clickActionGlyph(page, row.getByRole('button', { name: 'Remove', exact: true }));
  const dialog = route.getByRole('dialog', {
    name: `Remove connection ${longName}`,
  });
  await expect(dialog.locator('.connections-delete-title')).toHaveText(
    `Remove ${longName}?`,
  );
  const dialogGeometry = await dialog.evaluate((surface) => {
    const elements = [
      surface,
      surface.querySelector<HTMLElement>('.connections-delete-title'),
      surface.querySelector<HTMLElement>('.connections-delete-body'),
      surface.querySelector<HTMLElement>('.connections-delete-actions'),
    ].filter((element): element is HTMLElement => element !== null);
    return elements.map((element) => ({
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
  });
  for (const bounds of dialogGeometry) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth);
  }
});

test('Connections keeps custom credential headers usable on a narrow phone', async ({ page }) => {
  const longName = `service-${'identity'.repeat(5)}`;
  const longDisplayName = `Connection${'Identity'.repeat(24)}`;
  const longEndpoint = `https://${'endpoint'.repeat(7)}.example.test/v1`;
  const longHeaderName = `X-${'Credential'.repeat(10)}`;
  const longHeaderValue = 'secret'.repeat(40);
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(`${HARNESS_URL}?settle_reads=1#connections/others`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await route.getByRole('button', { name: /Add Connection/ }).click();
  await route.getByRole('button', { name: /HTTP API/ }).click();
  await route.locator('[data-conn-field="name"]').fill(longName);
  await route.locator('[data-conn-field="display_name"]').fill(longDisplayName);
  await route.locator('[data-conn-field="config.base_url"]').fill(longEndpoint);
  await route.locator('[data-conn-field="auth.type"]').selectOption('header');

  const headerName = route.getByRole('textbox', { name: 'Header 1 name' });
  const headerValue = route.getByLabel('Header 1 value');
  await headerName.fill(longHeaderName);
  await headerValue.fill(longHeaderValue);
  await expect(headerName).toHaveValue(longHeaderName);
  await expect(headerValue).toHaveValue(longHeaderValue);

  const geometry = await route.locator('.connections-header-list').evaluate((list) => {
    const routeHost = list.closest<HTMLElement>('[data-recued-connections-route]');
    const dialog = list.closest<HTMLElement>('.connections-dialog');
    const row = list.querySelector<HTMLElement>('.connections-header-row');
    const name = list.querySelector<HTMLElement>('.connections-header-name');
    const value = list.querySelector<HTMLElement>('.connections-header-value');
    const remove = list.querySelector<HTMLElement>('.connections-header-remove');
    const elements = [list, row, name, value, remove]
      .filter((element): element is HTMLElement => element !== null);
    return {
      routeScrollWidth: routeHost?.scrollWidth ?? 0,
      routeClientWidth: routeHost?.clientWidth ?? 0,
      dialogScrollWidth: dialog?.scrollWidth ?? 0,
      dialogClientWidth: dialog?.clientWidth ?? 0,
      nameWidth: name?.getBoundingClientRect().width ?? 0,
      valueWidth: value?.getBoundingClientRect().width ?? 0,
      elements: elements.map((element) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
      })),
    };
  });
  expect(geometry.routeScrollWidth).toBeLessThanOrEqual(geometry.routeClientWidth);
  expect(geometry.dialogScrollWidth).toBeLessThanOrEqual(geometry.dialogClientWidth);
  expect(geometry.nameWidth).toBeGreaterThan(150);
  expect(geometry.valueWidth).toBeGreaterThan(95);
  for (const bounds of geometry.elements) {
    expect(bounds.left).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.right).toBeLessThanOrEqual(280.5);
  }
});

test('Connections recovers pack usage and setup context explicitly', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?packs=installed&recipes=installed&packs_response=detail-fail-once-slow-retry&connection=grants#recipes`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('packs.list'),
  )).toBe(1);

  await page.evaluate(() => window.__app.setHash('#connections/others'));
  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  const recovery = route.locator(`[${CONNECTIONS_PACK_INVENTORY}]`);
  await expect(recovery).toHaveAttribute(CONNECTIONS_PACK_INVENTORY, 'error');
  await expect(recovery).toHaveAttribute('role', 'alert');
  await expect(recovery).toContainText('Recued cannot read the Pack details');

  const retry = recovery.locator(`[${CONNECTIONS_PACK_INVENTORY_RETRY}]`);
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(recovery).toHaveAttribute(CONNECTIONS_PACK_INVENTORY, 'retrying');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.evaluate((element) => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('packs.list'),
  )).toBe(3);

  await expect(recovery).toBeHidden();
  await expect(route.getByRole('button', { name: /Add Connection/ }))
    .toBeFocused();
});

test('Connections retries pack details from the action glyph', async ({ page }) => {
  await page.goto(
    `${HARNESS_URL}?packs=installed&recipes=installed&packs_response=detail-fail-once-slow-retry&connection=grants#recipes`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('packs.list'))).toBe(1);
  await page.evaluate(() => window.__app.setHash('#connections/others'));
  const recovery = page.locator(`[${CONNECTIONS_ROUTE}] [${CONNECTIONS_PACK_INVENTORY}]`);
  await expect(recovery).toHaveAttribute(CONNECTIONS_PACK_INVENTORY, 'error');
  await clickActionGlyph(page, recovery.locator(`[${CONNECTIONS_PACK_INVENTORY_RETRY}]`));
  await expect(recovery).toBeHidden();
  expect(await page.evaluate(() => window.__app.rpcCallCount('packs.list'))).toBe(3);
});

test('Connections serializes live pack-context refreshes without moving focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?packs=installed&connection=grants#connections/others`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('packs.list'),
  )).toBe(1);
  await page.evaluate(() => window.__app.holdRpcResponses?.('packs.list'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  const add = route.getByRole('button', { name: /Add Connection/ });
  await add.focus();
  await page.evaluate(() => window.__app.fireMessage({
    type: 'server_event',
    event: {
      kind: 'pack_uninstalled',
      pack_slug: 'installed-mail',
      pack_name: 'Installed Mail',
      pack_version: 1,
      removed_recipe_count: 1,
      cursor: 71,
    },
  }));
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('packs.list'),
  )).toBe(2);

  await page.evaluate(() => window.__app.fireMessage({
    type: 'server_event',
    event: {
      kind: 'pack_installed',
      pack_slug: 'installed-mail',
      pack_name: 'Installed Mail',
      pack_version: 1,
      installed_recipe_count: 1,
      cursor: 72,
    },
  }));
  expect(await page.evaluate(
    () => window.__app.rpcCallCount('packs.list'),
  )).toBe(2);
  expect(await page.evaluate(
    () => window.__app.releaseRpcResponses?.('packs.list', 0),
  )).toBe(1);
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('packs.list'),
  )).toBe(3);
  // Hold the latest reply until the old node is captured. Its render can
  // otherwise finish between the request-count poll and elementHandle().
  const beforeLatestPaint = await add.elementHandle();
  expect(beforeLatestPaint).not.toBeNull();
  expect(await page.evaluate(
    () => window.__app.releaseRpcResponses?.('packs.list', 0),
  )).toBe(1);
  await page.waitForFunction(
    (element) => element?.isConnected === false,
    beforeLatestPaint,
  );
  await expect(add).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('packs.list'))).toBe(3);
});

test('a Connections account removal dialog owns and restores focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?connection=source-ready&account_delete_delay_ms=2500`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#connections'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await route.locator(
    '[data-action="accounts-open-detail"][data-slug="work"]',
  ).click();
  const remove = route.getByRole('button', { name: 'Remove', exact: true });
  await remove.focus();
  await page.keyboard.press('Enter');

  const dialog = route.getByRole('dialog', { name: 'Remove account work' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(remove).toBeFocused();

  await remove.click();
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const confirm = dialog.getByRole('button', { name: 'Remove', exact: true });
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');
  const removing = dialog.getByRole('button', {
    name: 'Removing…',
    exact: true,
  });
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
  await expect(removing).toHaveAttribute('aria-disabled', 'true');
  await expect(removing).toHaveAttribute('aria-busy', 'true');
  await expect(removing).not.toHaveAttribute('disabled');
  await expect(removing).toBeFocused();
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await expect(cancel).not.toHaveAttribute('aria-busy');
  await expect(cancel).not.toHaveAttribute('disabled');
  await removing.dispatchEvent('click');
  await cancel.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('collection.mail.delete')),
  ).toBe(1);

  await page.evaluate(() => {
    document.documentElement.setAttribute('data-audit-confirm-count', '0');
    window.confirm = (message?: string): boolean => {
      const root = document.documentElement;
      const count = Number(root.getAttribute('data-audit-confirm-count') ?? '0');
      root.setAttribute('data-audit-confirm-count', String(count + 1));
      root.setAttribute('data-audit-confirm-message', message ?? '');
      return false;
    };
    window.__app.setHash('#chat');
  });

  const html = page.locator('html');
  await expect(html).toHaveAttribute(
    'data-audit-confirm-message',
    'Connections is still doing something. Leave anyway?',
  );
  // Declining the route leave keeps the pending command on its exact account
  // detail. Completion then closes into the canonical Mail collection, which
  // remains the durable browser-Back parent for a later detail open.
  await expect(page).toHaveURL(/#connections\/mail\/work$/);
  await expect(removing).toBeFocused();

  const connect = route.getByRole('button', { name: 'Connect mailbox' });
  await expect(connect).toBeVisible();
  await expect(page).toHaveURL(/#connections\/mail$/);
  await expect(connect).toBeFocused();
  await page.evaluate(() => window.__app.setHash('#chat'));
  await expect(page).toHaveURL(/#chat$/);
  await expect(html).toHaveAttribute('data-audit-confirm-count', '1');
});

test('configured Google and Microsoft sign-in stay out of the way of connecting', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?oauth=ready`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#connections'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await route.getByRole('button', { name: 'Connect mailbox' }).click();
  await route.getByRole('button', { name: /^Gmail/ }).click();

  const ready = route.locator(`[${OAUTH_APP_STATE}="ready"]`);
  await expect(ready).toBeVisible();
  await expect(ready).toContainText('Google sign-in is ready');
  await expect(ready).toContainText('No app credentials are needed here');
  const manage = ready.locator('details.accounts-oauth-manage');
  await expect(manage).not.toHaveAttribute('open', '');
  await expect(
    ready.locator(`[${OAUTH_CRED_FIELD}="client_id"]`),
  ).not.toBeVisible();

  const connect = route.getByRole('button', { name: 'Connect Gmail' });
  await expect(connect).toBeDisabled();
  await route.getByRole('textbox', { name: 'Mailbox name' }).fill('work');
  await expect(connect).toBeEnabled();

  const geometry = await route.evaluate((node) => ({
    pageWidth: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
    right: node.getBoundingClientRect().right,
  }));
  expect(geometry.pageWidth).toBeLessThanOrEqual(geometry.viewport);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewport + 0.5);
  await page.screenshot({
    path: test.info().outputPath(`full-app-connections-google-ready-mobile.png`),
    fullPage: true,
  });

  const discard = page.waitForEvent('dialog').then(async prompt => {
    expect(prompt.message()).toContain('Discard this account setup');
    await prompt.accept();
  });
  await route.getByRole('link', { name: 'Calendar' }).click();
  await discard;
  await route.getByRole('button', { name: 'Connect calendar' }).click();
  await route.getByRole('button', { name: /^Microsoft/ }).click();
  const microsoftReady = route.locator(`[${OAUTH_APP_STATE}="ready"]`);
  await expect(microsoftReady).toContainText('Microsoft sign-in is ready');
  await expect(
    microsoftReady.locator(`[${OAUTH_CRED_FIELD}="client_id"]`),
  ).not.toBeVisible();
  const connectMicrosoft = route.getByRole('button', { name: 'Connect Microsoft' });
  await expect(connectMicrosoft).toBeDisabled();
  await route.getByRole('textbox', { name: 'Calendar name' }).fill('work');
  await expect(connectMicrosoft).toBeEnabled();
});

test('a rejected mailbox enrollment keeps the busy and retry actions focused', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?connection=imap-fail`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#connections'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await route.getByRole('button', { name: 'Connect mailbox' }).click();
  await route.getByRole('button', { name: /IMAP \/ SMTP/ }).click();
  await route.getByRole('textbox', { name: 'Name', exact: true }).fill('fastmail');
  await route.getByRole('textbox', { name: 'IMAP Host', exact: true })
    .fill('imap.fastmail.com');
  await route.getByRole('textbox', { name: 'Username', exact: true })
    .fill('me@example.com');
  const password = route.getByLabel('Password', { exact: true });
  await password.fill('app-password');

  const submit = route.getByRole('button', { name: 'Connect account' });
  await submit.focus();
  await page.keyboard.press('Enter');

  const busy = route.getByRole('button', { name: 'Connecting…' });
  await expect(busy).toHaveAttribute('aria-disabled', 'true');
  await expect(busy).toHaveAttribute('aria-busy', 'true');
  await expect(busy).toBeFocused();

  await expect(route.getByRole('alert')).toContainText(
    'The mailbox credentials were rejected.',
  );
  await expect(submit).toBeFocused();

  // The first corrective input clears the stale alert by repainting the form.
  // Keep both field ownership and the post-input caret across that repaint.
  await password.focus();
  await password.evaluate((element: HTMLInputElement) => element.setSelectionRange(3, 3));
  await page.keyboard.type('Z');
  await expect(route.getByRole('alert')).toHaveCount(0);
  await expect(password).toHaveValue('appZ-password');
  await expect(password).toBeFocused();
  expect(await password.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe(4);
});

test('SMTP-only enrollment stays on the send-only account without inbox sync controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?connection=smtp-only`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#connections'));
  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await route.getByRole('button', { name: 'Connect mailbox' }).click();
  await route.getByRole('button', { name: /SMTP only/ }).click();
  await route.getByRole('textbox', { name: 'Name', exact: true }).fill('transactional');
  await route.getByRole('textbox', { name: 'SMTP Host', exact: true }).fill('smtp.mailgun.org');
  await route.getByRole('textbox', { name: 'SMTP Username', exact: true }).fill('provider-login');
  await route.getByLabel('SMTP Password', { exact: true }).fill('smtp-fixture-secret');
  await route.getByRole('textbox', { name: 'From Address', exact: true }).fill('hello@example.test');
  await route.getByRole('textbox', { name: /^Reply-To Address/ }).fill('inbox@example.test');
  await route.getByRole('button', { name: 'Connect account' }).click();
  const success = route.locator(`[${ACCOUNT_CONNECTION_SUCCESS}]`);
  await expect(success).toHaveAttribute('data-sync-state', 'ready');
  await expect(success).toContainText('SMTP account connected');
  await expect(success).toContainText('Send only');
  const listReads = await page.evaluate(() => window.__app.rpcCallCount('collection.mail.list'));
  await page.waitForTimeout(2_800);
  expect(await page.evaluate(() => window.__app.rpcCallCount('collection.mail.list'))).toBe(listReads);
  await success.getByRole('button', { name: 'View account' }).click();
  await expect(route.locator('.accounts-detail')).toContainText('hello@example.test');
  await expect(route.locator('.accounts-detail')).toContainText('Local Sent copies only');
  await expect(route.getByRole('button', { name: 'Re-sync', exact: true })).toHaveCount(0);
  await expect(route.getByRole('button', { name: 'Check sync status', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('collection.mail.enrollSmtp'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('collection.mail.enrollImap'))).toBe(0);
});

test('the first mailbox enrolment ends by opening Proposals', async ({ page }) => {
  // D-325 §15.5: the first session ends on Yours → Proposals, where what was
  // read from that mailbox is proposed. A later mailbox stays on Connections
  // (the next two tests).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?connection=imap-success`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#connections'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await route.getByRole('button', { name: 'Connect mailbox' }).click();
  await route.getByRole('button', { name: /IMAP \/ SMTP/ }).click();
  await route.getByRole('textbox', { name: 'Name', exact: true }).fill('fastmail');
  await route.getByRole('textbox', { name: 'IMAP Host', exact: true })
    .fill('imap.fastmail.com');
  await route.getByRole('textbox', { name: 'Username', exact: true })
    .fill('me@example.com');
  await route.getByLabel('Password', { exact: true }).fill('app-password');
  await route.getByRole('button', { name: 'Connect account' }).click();

  await expect(page).toHaveURL(/#yours\/proposals$/);
  await expect(route).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Yours', level: 1 })).toBeVisible();
  await page.getByLabel('More actions for Proposals', { exact: true }).click();
  await page.getByRole('button', { name: 'What is read', exact: true }).click();
  await expect(page.locator('summary').filter({ hasText: /^What is read$/u })).toBeVisible();
});

test('D-405 slice 7 — the first mailbox, from a chat answer\'s "Connect your mail", opens Proposals with the way back', async ({ page }) => {
  // The answer's link carries it after the lane; the page offers the way back, and D-325's first
  // session still ends on Proposals, which carry the answer on and offer the way back too.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?connection=imap-success`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#connections/mail/return/chat/chat_1/message_mail_answer'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  const back = route.locator('[data-recued-connections-route-back-to-chat]');
  await expect(back).toHaveText('Back to chat');
  await expect(back).toHaveAttribute('href', '#chat/session/chat_1/answer/message_mail_answer');
  // The lane opens on its list, never on an account named "return".
  await route.getByRole('button', { name: 'Connect mailbox' }).click();
  await route.getByRole('button', { name: /IMAP \/ SMTP/ }).click();
  await route.getByRole('textbox', { name: 'Name', exact: true }).fill('fastmail');
  await route.getByRole('textbox', { name: 'IMAP Host', exact: true }).fill('imap.fastmail.com');
  await route.getByRole('textbox', { name: 'Username', exact: true }).fill('me@example.com');
  await route.getByLabel('Password', { exact: true }).fill('app-password');
  await route.getByRole('button', { name: 'Connect account' }).click();

  await expect(page).toHaveURL(/#yours\/proposals\/return\/chat\/chat_1\/message_mail_answer$/u);
  await page.getByLabel('More actions for Proposals', { exact: true }).click();
  await page.getByRole('button', { name: 'What is read', exact: true }).click();
  await expect(page.locator('summary').filter({ hasText: /^What is read$/u })).toBeVisible();
  const proposalsBack = page.locator('[data-yours-back-to-chat]');
  await expect(proposalsBack).toHaveText('Back to chat');
  await expect(proposalsBack).toHaveAttribute('href', '#chat/session/chat_1/answer/message_mail_answer');
  // No sideways scroll on a phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('⛔ D-405 slice 7 — Proposals opened any other way offer no way back to chat', async ({ page }) => {
  await page.goto(`${HARNESS_URL}`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#yours/proposals'));
  await page.getByLabel('More actions for Proposals', { exact: true }).click();
  await page.getByRole('button', { name: 'What is read', exact: true }).click();
  await expect(page.locator('summary').filter({ hasText: /^What is read$/u })).toBeVisible();
  await expect(page.locator('[data-yours-back-to-chat]')).toHaveCount(0);
});

test('a successful IMAP enrollment confirms the connected account in focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // A second mailbox: the first one's enrolment ends on Proposals instead.
  await page.goto(`${HARNESS_URL}?connection=imap-success&mail_existing=1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#connections'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await route.getByRole('button', { name: 'Connect mailbox' }).click();
  await route.getByRole('button', { name: /IMAP \/ SMTP/ }).click();
  await route.getByRole('textbox', { name: 'Name', exact: true }).fill('fastmail');
  await route.getByRole('textbox', { name: 'IMAP Host', exact: true })
    .fill('imap.fastmail.com');
  await route.getByRole('textbox', { name: 'Username', exact: true })
    .fill('me@example.com');
  await route.getByLabel('Password', { exact: true }).fill('app-password');
  await route.getByRole('button', { name: 'Connect account' }).click();

  const success = route.locator(`[${ACCOUNT_CONNECTION_SUCCESS}]`);
  await expect(success).toBeVisible();
  await expect(success).toHaveAttribute('data-sync-state', 'ready');
  await expect(success).toBeFocused();
  await expect(success.getByRole('heading', {
    name: 'IMAP / SMTP is ready',
  })).toBeVisible();
  await expect(success).toContainText('me@example.com');
  await expect(success.getByRole('button', {
    name: 'Ask about this account',
  })).toBeVisible();

  const dismiss = success.getByRole('button', { name: 'Dismiss' });
  await dismiss.focus();
  await page.keyboard.press('Enter');
  await expect(route.locator(
    '[data-action="accounts-open-detail"][data-slug="fastmail"]',
  )).toBeFocused();
});

test('a connected mailbox hands its first useful question into Chat', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // A second mailbox: the first one's enrolment ends on Proposals instead.
  await page.goto(`${HARNESS_URL}?connection=first-sync&mail_existing=1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#connections'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await route.getByRole('button', { name: 'Connect mailbox' }).click();
  await route.getByRole('button', { name: /^Gmail/ }).click();
  await route.getByRole('textbox', { name: 'Mailbox name' }).fill('work');

  // Keep the provider hop deterministic. The popup driver + callback relay
  // have their own unit coverage; this browser pass drives the same MessageEvent
  // the same-origin loopback relay posts after consent.
  await context.route('https://accounts.google.com/**', async (request) => {
    await request.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>Google consent test double</title>',
    });
  });
  const popupPromise = page.waitForEvent('popup');
  await route.getByRole('button', { name: 'Connect Gmail' }).click();
  const popup = await popupPromise;
  await popup.waitForURL(/accounts\.google\.com/);
  const oauthState = new URL(popup.url()).searchParams.get('state');
  expect(oauthState).toMatch(/^frelay_/);
  await page.evaluate((state) => {
    window.dispatchEvent(new MessageEvent('message', {
      origin: window.location.origin,
      data: { kind: 'recued:oauth-code', state, code: 'BROWSER-AUTH-CODE' },
    }));
  }, oauthState);

  const success = route.locator(`[${ACCOUNT_CONNECTION_SUCCESS}]`);
  await expect(success).toBeVisible();
  await expect(success).toHaveAttribute('data-sync-state', 'pending');
  await expect(success).toBeFocused();
  await expect(success.getByRole('heading', { name: 'Gmail sign-in saved' })).toBeVisible();
  await expect(success).toContainText('person@example.com');
  await expect(success).toContainText('Checking mailbox access');
  await expect(success).toContainText('checking and syncing continue on your server');
  await expect(success.getByRole('button', { name: 'Continue to Chat' })).toBeVisible();
  await expect(success.getByRole('button', { name: 'Connect a calendar' })).toBeVisible();

  const geometry = await success.evaluate((node) => ({
    left: node.getBoundingClientRect().left,
    right: node.getBoundingClientRect().right,
    viewport: window.innerWidth,
    pageWidth: document.documentElement.scrollWidth,
  }));
  expect(geometry.left).toBeGreaterThanOrEqual(-0.5);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewport + 0.5);
  expect(geometry.pageWidth).toBeLessThanOrEqual(geometry.viewport);
  await page.screenshot({
    path: test.info().outputPath(`full-app-connections-first-sync-mobile.png`),
    fullPage: true,
  });
  await success.getByRole('button', { name: 'Continue to Chat' }).click();
  await expect(page).toHaveURL(/#chat\/source\/mail\/gmail\/work$/);

  const handoff = page.locator(`[${CHAT_SOURCE_HANDOFF}]`);
  await expect(handoff).toBeVisible();
  await expect(handoff).toHaveAttribute('data-state', 'pending');
  await expect(handoff).toBeFocused();
  await expect(handoff.getByRole('heading', { name: 'Gmail sign-in saved' })).toBeVisible();
  await expect(handoff).toContainText('person@example.com');
  await expect(handoff).toContainText('checking mailbox access in the background');
  await expect(page.locator(`[${CHAT_ACTIVATION}]`)).toHaveCount(0);
  await expect(page.locator(`[${CHAT_INPUT}]`)).toHaveValue('');
  await page.screenshot({
    path: test.info().outputPath(`full-app-chat-connected-source-pending-mobile.png`),
    fullPage: true,
  });

  // Chat keeps checking after Connections unmounts. Verified access is useful
  // before the import finishes, but must not claim complete history or send.
  const pendingScrollY = await page.evaluate(() => window.scrollY);
  await expect(handoff).toHaveAttribute('data-state', 'syncing');
  await expect(handoff).toContainText('Mailbox access is verified');
  await expect(page.locator(`[${CHAT_INPUT}]`)).toHaveValue('');
  await expect(handoff).toHaveAttribute('data-state', 'ready');
  await expect(handoff).toBeFocused();
  await expect(handoff.getByRole('heading', { name: 'Gmail is ready for Chat' })).toBeVisible();
  await expect(handoff).toContainText('Here is a first question you could ask');
  await expect(page.locator(`[${CHAT_INPUT}]`)).toHaveValue(
    'Using my work mailbox, summarize what needs my attention and suggest the next three actions.',
  );
  await expect(page.locator(`[${CHAT_SESSION_ROW}]`)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(pendingScrollY);

  await handoff.locator(`[${CHAT_SOURCE_ACTION}="primary"]`).click();
  await expect(page.locator(`[${CHAT_INPUT}]`)).toBeFocused();
  await page.screenshot({
    path: test.info().outputPath(`full-app-chat-connected-source-ready-mobile.png`),
    fullPage: true,
  });

  await handoff.getByRole('button', {
    name: 'Use Chat without it',
  }).click();
  await expect(page).toHaveURL(/#chat$/);
  await expect(handoff).toHaveCount(0);
  await expect(page.locator(`[${CHAT_ACTIVATION}]`)).toHaveCount(0);
  await expect(page.locator(`[${CHAT_INPUT}]`)).toHaveValue('');
});

test('a connected-source answer stays source-aware through its first follow-up', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?connection=source-answer`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => {
    window.__app.setHash('#chat/source/mail/gmail/work');
  });

  const question =
    'Using my work mailbox, summarize what needs my attention and suggest the next three actions.';
  const input = page.locator(`[${CHAT_INPUT}]`);
  const handoff = page.locator(`[${CHAT_SOURCE_HANDOFF}]`);
  await expect(handoff).toHaveAttribute('data-state', 'ready');
  await expect(input).toHaveValue(question);
  await page.locator(`[${CHAT_SEND}]`).click();

  await expect(page).toHaveURL(/#chat$/);
  await expect(handoff).toHaveCount(0);
  const answer = page.locator(`[${CHAT_SOURCE_ANSWER}]`);
  await expect(answer).toHaveAttribute('data-state', 'preparing');
  await expect(answer).toContainText('Gmail · person@example.com');
  await expect(answer.locator(`[${CHAT_SOURCE_ANSWER_RECEIPT}]`))
    .toHaveText('Checking what it did');
  await expect(page.locator(`[${CHAT_ANSWER_WAITING}]`))
    .toHaveText('Preparing your answer…');
  await expect(
    page.locator(`[${CHAT_MESSAGE}][data-role="user"]`),
  ).toContainText(question);

  await page.evaluate(() => {
    window.__app.fireMessage({
      type: 'server_event',
      event: {
        kind: 'chat.tool_call_started',
        session_id: 'chat_source_1',
        turn_id: 'turn_source_1',
        tool_name: 'mail.search',
        tier: 1,
        args: { query: 'needs attention' },
        cursor: 1,
      },
    });
  });
  await expect(answer).toHaveAttribute('data-state', 'searching');
  await expect(answer.locator(`[${CHAT_SOURCE_ANSWER_RECEIPT}]`))
    .toHaveText('Searching mail');
  await expect(page.locator(`[${CHAT_ANSWER_WAITING}]`))
    .toHaveText('Searching connected mail…');
  await page.screenshot({
    path: test.info().outputPath(`full-app-chat-source-answer-searching-mobile.png`),
    fullPage: true,
  });

  await page.evaluate(() => {
    window.__app.fireMessage({
      type: 'server_event',
      event: {
        kind: 'chat.tool_call_completed',
        session_id: 'chat_source_1',
        turn_id: 'turn_source_1',
        tool_name: 'mail.search',
        tier: 1,
        status: 'ok',
        result_ref: 'chat_source_1:turn_source_1:mail.search',
        cursor: 2,
      },
    });
  });
  await expect(answer).toHaveAttribute('data-state', 'reviewing');
  await expect(page.locator(`[${CHAT_ANSWER_WAITING}]`))
    .toHaveText('Reviewing the mail search…');

  await page.evaluate(() => {
    window.__app.fireMessage({
      type: 'server_event',
      event: {
        kind: 'chat.token_streamed',
        session_id: 'chat_source_1',
        turn_id: 'turn_source_1',
        delta: 'Three messages need your attention.',
        cursor: 3,
      },
    });
  });
  await expect(
    page.locator(`[${CHAT_MESSAGE}][data-role="assistant"]`),
  ).toContainText('Three messages need your attention.');

  await page.evaluate(() => {
    window.__app.fireMessage({
      type: 'server_event',
      event: {
        kind: 'chat.message_complete',
        session_id: 'chat_source_1',
        turn_id: 'turn_source_1',
        final: {
          id: 'msg_source_answer',
          session_id: 'chat_source_1',
          role: 'assistant',
          content:
            'Three messages need your attention. Start with the most time-sensitive reply.',
          target_server: 'self',
          picker_at_send: {
            display_name: 'This server',
            signature: {
              server_kind: 'recued',
              version: 'test',
              instance_id: 'server-source-answer',
            },
          },
          model_used: {
            provider: 'openai',
            model_id: 'gpt-4.1-mini',
          },
          tool_calls: [{
            tool_name: 'mail.search',
            tier: 1,
            args: { query: 'needs attention' },
            status: 'ok',
            result_ref: 'chat_source_1:turn_source_1:mail.search',
            started_at: 1_700_000_000_010,
            completed_at: 1_700_000_000_020,
          }],
          provenance: [
            {
              source: 'local',
              collection_platform: 'mail',
              collection_slug: 'work',
              record_id: 'mail-1',
              label: 'Quarterly planning',
            },
            {
              source: 'local',
              collection_platform: 'mail',
              collection_slug: 'work',
              record_id:
                'mail:message:01J4X9Z8V7W6T5S4R3Q2P1N0M9L8K7J6',
              label: 'Launch readiness',
            },
          ],
          contributor: 'model',
          ts: 1_700_000_000_030,
        },
        cursor: 4,
      },
    });
  });

  await expect(answer).toHaveAttribute('data-state', 'search_complete');
  await expect(answer.locator(`[${CHAT_SOURCE_ANSWER_RECEIPT}]`))
    .toHaveText('Mail search finished');
  await expect(answer).toContainText(
    'It does not say which records, if any, went into the answer.',
  );
  const references = answer.locator(`[${CHAT_SOURCE_REFERENCES}]`);
  await expect(references).toHaveAttribute(SHARED_REFERENCE_DISCLOSURE, '');
  const referencesToggle = references.locator(
    `[${CHAT_SOURCE_REFERENCES_TOGGLE}]`,
  );
  await expect(referencesToggle).toContainText('2 recorded references');
  await expect(referencesToggle).toContainText(
    'Where it came from, and which records',
  );
  await expect(referencesToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(references.locator(`[${CHAT_SOURCE_REFERENCE}]`)).toHaveCount(0);
  await referencesToggle.click();
  await expect(referencesToggle).toBeFocused();
  await expect(referencesToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(references).toContainText(
    'They are not tied to any one sentence yet.',
  );
  await expect(references.locator(`[${CHAT_SOURCE_REFERENCE}]`)).toHaveCount(2);
  await expect(references.locator(`[${SHARED_REFERENCE_ITEM}]`)).toHaveCount(2);
  await expect(references.locator(`[${CHAT_SOURCE_REFERENCE_ID}]`))
    .toHaveText([
      'mail-1',
      'mail:message:01J4X9Z8V7W6T5S4R3Q2P1N0M9L8K7J6',
    ]);
  await expect(references.locator(`[${CHAT_SOURCE_REFERENCE_ID}]`).nth(0))
    .toHaveAttribute(SHARED_REFERENCE, 'identity');
  await expect(references.locator(`[${CHAT_SOURCE_REFERENCE_ID}]`).nth(0))
    .toHaveAttribute(SHARED_REFERENCE_ID, 'mail-1');
  await expect(references.locator(`[${CHAT_SOURCE_REFERENCE_ID}]`).nth(1))
    .toHaveAttribute(SHARED_REFERENCE, 'identity');
  await expect(references.locator(`[${CHAT_SOURCE_REFERENCE_ID}]`).nth(1))
    .toHaveAttribute(
      SHARED_REFERENCE_ID,
      'mail:message:01J4X9Z8V7W6T5S4R3Q2P1N0M9L8K7J6',
    );
  await expect(references).toContainText('Quarterly planning');
  await expect(references).toContainText('Launch readiness');
  const recordLinks = references.locator(`[${CHAT_SOURCE_REFERENCE_OPEN}]`);
  await expect(recordLinks).toHaveCount(2);
  await expect(recordLinks.nth(0)).toHaveAttribute(SHARED_REFERENCE, 'link');
  await expect(recordLinks.nth(1)).toHaveAttribute(SHARED_REFERENCE, 'link');
  await expect(recordLinks.nth(0)).toHaveAttribute(
    'href',
    '#data/mail/record/work/mail-1/return/chat/chat_source_1/msg_source_answer',
  );
  await expect(recordLinks.nth(1)).toHaveAttribute(
    'href',
    '#data/mail/record/work/mail%3Amessage%3A01J4X9Z8V7W6T5S4R3Q2P1N0M9L8K7J6/return/chat/chat_source_1/msg_source_answer',
  );
  await expect(references.getByRole('link', { name: 'Browse mail in Data' }))
    .toHaveAttribute('href', '#data/mail');
  await expect(answer).toContainText(
    'Pick what to do next and Recued will put it in the message box. '
    + 'None of these send email or change your things.',
  );
  await expect(page.locator(`[${CHAT_ANSWER_WAITING}]`)).toHaveCount(0);
  await expect(
    page.locator(`[${CHAT_MESSAGE}][data-role="assistant"]`),
  ).toContainText('Start with the most time-sensitive reply.');
  const readingOrder = await page.locator(
    `[${CHAT_MESSAGE}][data-role="assistant"], [${CHAT_SOURCE_ANSWER}]`,
  ).evaluateAll(
    (nodes, sourceAnswerAttr) => nodes.map((node) =>
      node.getAttribute(sourceAnswerAttr) !== null ? 'source-check' : 'answer'),
    CHAT_SOURCE_ANSWER,
  );
  expect(readingOrder).toEqual(['answer', 'source-check']);
  await expect(answer.locator(`[${CHAT_SOURCE_ANSWER_ACTION}="draft"]`))
    .toHaveText(['Write the replies', 'Make a to-do list']);
  await expect(answer.locator(`[${CHAT_SOURCE_ANSWER_ACTION}="connection"]`))
    .toHaveText('View mailbox');

  const geometry = await answer.evaluate((node) => ({
    left: node.getBoundingClientRect().left,
    right: node.getBoundingClientRect().right,
    viewport: window.innerWidth,
    pageWidth: document.documentElement.scrollWidth,
  }));
  expect(geometry.left).toBeGreaterThanOrEqual(-0.5);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewport + 0.5);
  expect(geometry.pageWidth).toBeLessThanOrEqual(geometry.viewport);
  await page.screenshot({
    path: test.info().outputPath(`full-app-chat-source-references-mobile.png`),
    fullPage: true,
  });
  await referencesToggle.click();
  await expect(referencesToggle).toBeFocused();
  await expect(referencesToggle).toHaveAttribute('aria-expanded', 'false');

  await answer.getByRole('button', { name: 'Write the replies' }).click();
  await expect(input).toHaveValue(
    'Search my connected mail again for the messages that need my response, '
    + 'then draft concise replies. Do not send anything.',
  );
  await expect(input).toBeFocused();
  let followupContext = page.locator(`[${CHAT_FOLLOWUP_CONTEXT}]`);
  await expect(followupContext).toHaveAttribute(
    CHAT_FOLLOWUP_CONTEXT,
    'refresh',
  );
  await expect(followupContext).toContainText('Review first');
  await expect(followupContext).toContainText(
    'Reply drafts · Gmail · person@example.com',
  );
  await expect(followupContext).toContainText('Gmail · person@example.com');
  await expect(followupContext).toContainText('Asks for a new mail search');
  await expect(followupContext).toContainText(
    'If you ask it to send email, you will say yes separately.',
  );
  await expect(input).toHaveAttribute(
    'placeholder',
    'Read or change this…',
  );
  await expect(page.locator(`[${CHAT_SEND}]`)).toHaveText('Ask Chat');
  const followupDescriptionId = await input.getAttribute('aria-describedby');
  if (followupDescriptionId === null) {
    throw new Error('source-aware follow-up did not describe the composer');
  }
  await expect(page.locator(`#${followupDescriptionId}`)).toContainText(
    'Asks for a new mail search',
  );
  await expect(
    followupContext.locator(`[${CHAT_FOLLOWUP_CONTEXT_CLEAR}]`),
  ).toHaveText('Clear suggestion');
  await page.screenshot({
    path: test.info().outputPath(`full-app-chat-source-followup-draft-mobile.png`),
    fullPage: true,
  });
  await expect(
    page.locator(`[${CHAT_MESSAGE}][data-role="user"]`),
  ).toHaveCount(1);

  await followupContext.locator(`[${CHAT_FOLLOWUP_CONTEXT_CLEAR}]`).click();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await expect(followupContext).toHaveCount(0);
  await expect(input).toHaveAttribute('placeholder', 'Ask Recued...');
  await expect(page.locator(`[${CHAT_SEND}]`)).toHaveText('Send');

  await answer.getByRole('button', { name: 'Make a to-do list' }).click();
  await expect(input).toHaveValue(
    'Using the previous mailbox summary, turn the action items into '
    + 'a prioritized task list.',
  );
  followupContext = page.locator(`[${CHAT_FOLLOWUP_CONTEXT}]`);
  await expect(followupContext).toHaveAttribute(
    CHAT_FOLLOWUP_CONTEXT,
    'context',
  );
  await expect(followupContext).toContainText(
    'Carries on from the last answer · nothing new searched',
  );
  await expect(followupContext).toContainText(
    'To-do list, most important first · Gmail · person@example.com',
  );
  await expect(followupContext).toContainText(
    'If you ask it to make tasks, you will say yes separately.',
  );
  await expect(page.locator(`[${CHAT_SEND}]`)).toHaveText('Ask Chat');
  await page.locator(`[${CHAT_SEND}]`).click();

  const sourceAnswers = page.locator(`[${CHAT_SOURCE_ANSWER}]`);
  await expect(sourceAnswers).toHaveCount(2);
  await expect(sourceAnswers.nth(0)).toHaveAttribute(
    'data-state',
    'search_complete',
  );
  await expect(sourceAnswers.nth(1)).toHaveAttribute(
    'data-state',
    'continuing',
  );
  await expect(sourceAnswers.nth(1)).toContainText(
    'To-do list, most important first · Gmail · person@example.com',
  );
  await expect(page.locator(`[${CHAT_ANSWER_WAITING}]`))
    .toHaveText('Carrying on from the last answer…');
  await expect(followupContext).toHaveCount(0);
  await expect(
    page.locator(`[${CHAT_MESSAGE}][data-role="user"]`),
  ).toHaveCount(2);

  await page.evaluate(() => {
    window.__app.fireMessage({
      type: 'server_event',
      event: {
        kind: 'chat.token_streamed',
        session_id: 'chat_source_1',
        turn_id: 'turn_source_2',
        delta: '1. Reply to the launch owner.',
        cursor: 5,
      },
    });
  });
  await expect(
    page.locator(`[${CHAT_MESSAGE}][data-role="assistant"]`).last(),
  ).toContainText('Reply to the launch owner.');

  await page.evaluate(() => {
    window.__app.fireMessage({
      type: 'server_event',
      event: {
        kind: 'chat.message_complete',
        session_id: 'chat_source_1',
        turn_id: 'turn_source_2',
        final: {
          id: 'msg_source_followup',
          session_id: 'chat_source_1',
          role: 'assistant',
          content:
            '1. Reply to the launch owner. 2. Confirm the review date.',
          target_server: 'self',
          picker_at_send: {
            display_name: 'This server',
            signature: {
              server_kind: 'recued',
              version: 'test',
              instance_id: 'server-source-answer',
            },
          },
          model_used: {
            provider: 'openai',
            model_id: 'gpt-4.1-mini',
          },
          tool_calls: [],
          contributor: 'model',
          ts: 1_700_000_000_040,
        },
        cursor: 6,
      },
    });
  });

  await expect(sourceAnswers.nth(1)).toHaveAttribute(
    'data-state',
    'context_only',
  );
  await expect(
    sourceAnswers.nth(1).locator(`[${CHAT_SOURCE_ANSWER_RECEIPT}]`),
  ).toHaveText('Nothing new was searched');
  await expect(sourceAnswers.nth(1)).toContainText(
    'No new mail search was noted.',
  );
  await expect(
    sourceAnswers.nth(0).locator(`[${CHAT_SOURCE_ANSWER_ACTION}]`),
  ).toHaveCount(0);
  await expect(
    sourceAnswers.nth(1).locator(`[${CHAT_SOURCE_ANSWER_ACTION}="draft"]`),
  ).toHaveText(['Write the replies']);
  await expect(page.locator(`[${CHAT_ANSWER_WAITING}]`)).toHaveCount(0);
  const followupGeometry = await sourceAnswers.nth(1).evaluate((node) => ({
    left: node.getBoundingClientRect().left,
    right: node.getBoundingClientRect().right,
    viewport: window.innerWidth,
    pageWidth: document.documentElement.scrollWidth,
  }));
  expect(followupGeometry.left).toBeGreaterThanOrEqual(-0.5);
  expect(followupGeometry.right).toBeLessThanOrEqual(
    followupGeometry.viewport + 0.5,
  );
  expect(followupGeometry.pageWidth).toBeLessThanOrEqual(
    followupGeometry.viewport,
  );
  await page.screenshot({
    path: test.info().outputPath(`full-app-chat-source-followup-context-mobile.png`),
    fullPage: true,
  });

  const firstAnswerReferences = sourceAnswers.nth(0).locator(
    `[${CHAT_SOURCE_REFERENCES}]`,
  );
  // Older receipts must keep their intrinsic height inside the thread scroller.
  // A compressed card can look visible while its reference button is clipped.
  const answerHeights = await sourceAnswers.evaluateAll((cards) => cards.map(
    (card) => ({ client: card.clientHeight, scroll: card.scrollHeight }),
  ));
  for (const height of answerHeights) {
    expect(height.scroll).toBeLessThanOrEqual(height.client);
  }
  await firstAnswerReferences.locator(
    `[${CHAT_SOURCE_REFERENCES_TOGGLE}]`,
  ).click();
  await firstAnswerReferences.getByRole('link', {
    name: 'Open Quarterly planning in Data',
  }).click();

  await expect(page).toHaveURL(
    /#data\/mail\/record\/work\/mail-1\/return\/chat\/chat_source_1\/msg_source_answer$/,
  );
  const dataRoute = page.locator('[data-recued-data-route]');
  await expect(dataRoute).toContainText('Quarterly planning');
  const chatReturn = dataRoute.locator(`[${DATA_CHAT_RETURN}]`);
  await expect(chatReturn).toContainText(
    'You came here from a cited Chat answer.',
  );
  await expect(
    chatReturn.getByRole('link', { name: 'Back to cited answer' }),
  ).toHaveAttribute(
    'href',
    '#chat/session/chat_source_1/answer/msg_source_answer',
  );
  const dataGeometry = await dataRoute.evaluate((node) => ({
    right: node.getBoundingClientRect().right,
    viewport: window.innerWidth,
    pageWidth: document.documentElement.scrollWidth,
  }));
  expect(dataGeometry.right).toBeLessThanOrEqual(dataGeometry.viewport + 0.5);
  expect(dataGeometry.pageWidth).toBeLessThanOrEqual(dataGeometry.viewport);

  // The Chat entry was upgraded to the exact answer before navigation, so the
  // browser's own Back control is useful rather than returning to bare Chat.
  await page.goBack();
  await expect(page).toHaveURL(
    /#chat\/session\/chat_source_1\/answer\/msg_source_answer$/,
  );
  const citedAnswer = page.locator(
    `[${CHAT_MESSAGE}="msg_source_answer"][${CHAT_RETURN_TARGET}]`,
  );
  await expect(citedAnswer).toBeVisible();
  await expect(citedAnswer).toBeFocused();
  await expect(citedAnswer).toContainText(
    'Three messages need your attention.',
  );
  await expect(
    citedAnswer.locator(`[${CHAT_SOURCE_REFERENCES_TOGGLE}]`),
  ).toHaveAttribute('aria-expanded', 'true');
  await expect(
    citedAnswer.getByRole('link', {
      name: 'Open Quarterly planning in Data',
    }),
  ).toHaveAttribute(
    'href',
    '#data/mail/record/work/mail-1/return/chat/chat_source_1/msg_source_answer',
  );

  // The in-page return affordance lands on the same exact answer too.
  await citedAnswer.getByRole('link', {
    name: 'Open Quarterly planning in Data',
  }).click();
  await expect(page).toHaveURL(
    /#data\/mail\/record\/work\/mail-1\/return\/chat\/chat_source_1\/msg_source_answer$/,
  );
  await page.locator(`[${DATA_CHAT_RETURN}]`).getByRole('link', {
    name: 'Back to cited answer',
  }).click();
  await expect(page).toHaveURL(
    /#chat\/session\/chat_source_1\/answer\/msg_source_answer$/,
  );
  await expect(citedAnswer).toBeVisible();
});

test('missing OAuth configuration becomes a guided Gmail and Microsoft setup', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#connections'));

  const route = page.locator(`[${CONNECTIONS_ROUTE}]`);
  await route.getByRole('button', { name: 'Connect mailbox' }).click();
  await route.getByRole('button', { name: /^Gmail/ }).click();

  const googleSetup = route.locator(`[${OAUTH_APP_STATE}="setup"]`);
  await expect(googleSetup).toBeVisible();
  await expect(googleSetup).toContainText('One-time server setup');
  await expect(googleSetup).toContainText('Set up Google sign-in');
  await expect(googleSetup.locator('details.accounts-oauth-guide'))
    .toHaveAttribute('open', '');
  await expect(googleSetup.getByRole('link', { name: /Open Google Cloud Console/ }))
    .toHaveAttribute('href', 'https://console.cloud.google.com/apis/credentials');
  await expect(
    googleSetup.getByRole('button', { name: 'Copy authorized redirect URI' }),
  ).toBeVisible();

  const saveAndConnect = route.getByRole('button', {
    name: 'Save setup & connect Gmail',
  });
  await expect(saveAndConnect).toBeDisabled();
  const setupGeometry = await route.evaluate((node) => ({
    pageWidth: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
    right: node.getBoundingClientRect().right,
  }));
  expect(setupGeometry.pageWidth).toBeLessThanOrEqual(setupGeometry.viewport);
  expect(setupGeometry.right).toBeLessThanOrEqual(setupGeometry.viewport + 0.5);
  await page.screenshot({
    path: test.info().outputPath(`full-app-connections-google-setup-mobile.png`),
    fullPage: true,
  });

  await route.getByRole('textbox', { name: 'Mailbox name' }).fill('work');
  await route.locator(`[${OAUTH_CRED_FIELD}="client_id"]`).fill('GOOGLE-CID');
  await route.locator(`[${OAUTH_CRED_FIELD}="client_secret"]`).fill('GOOGLE-SECRET');
  await expect(saveAndConnect).toBeEnabled();

  const discard = page.waitForEvent('dialog').then(async prompt => {
    expect(prompt.message()).toContain('Discard this account setup');
    await prompt.accept();
  });
  await route.getByRole('link', { name: 'Calendar' }).click();
  await discard;
  await route.getByRole('button', { name: 'Connect calendar' }).click();
  await route.getByRole('button', { name: /^Microsoft/ }).click();
  const microsoftSetup = route.locator(`[${OAUTH_APP_STATE}="setup"]`);
  await expect(microsoftSetup).toContainText('Set up Microsoft sign-in');
  await expect(microsoftSetup.getByRole('link', { name: /Open Microsoft Entra/ }))
    .toHaveAttribute('href', 'https://entra.microsoft.com/');
  await expect(microsoftSetup.locator('.accounts-oauth-redirect'))
    .not.toContainText('recued_relay');
  await expect(route.getByRole('button', {
    name: 'Save setup & connect Microsoft',
  })).toBeDisabled();
});
