import { expect, test, type Page } from '@playwright/test';
import {
  DAY_MS, RpcError, type CalendarBusyShareCreate, type CalendarBusyShareSelection, type CalendarBusyShareState,
} from '@recued/contracts';
import { BUSY_SHARE_NOW, startCalendarBusyShareFixture } from '../../../backend/server/src/__tests__/helpers/calendar-busy-share-fixture.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { showSecretLink } from './helpers/secret-link.js';

installFullAppHooks();
test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });

const installBusyShareRpc = async (page: Page, call: (method: string, args: unknown) => unknown) => {
  await page.exposeFunction('__calendarBusyShareRpc', call);
  await page.addInitScript(() => {
    const call = (window as unknown as { __calendarBusyShareRpc(method: string, args: unknown): Promise<unknown> }).__calendarBusyShareRpc;
    Object.assign(window, { __connectionsFixture: call });
  });
};

test('reviews busy times beside the sharing settings and manages the named subscription in place', async ({ page }) => {
  const now = Date.parse('2026-12-07T17:00:00Z');
  const labels = [
    'Recued calendar', 'Engineering · Outlook (work)', 'Support coverage · Outlook (work)',
    'Product planning · Outlook (work)', 'Design team · Outlook (work)',
    'Client meetings · Outlook (consulting)', 'Holiday rota · Outlook (work)',
  ];
  const state: CalendarBusyShareState = {
    sources: labels.map((label, index) => ({
      source: index === 0 ? { kind: 'local' } : {
        kind: 'outlook', slug: index === 5 ? 'consulting' : 'work', incarnation: 'busy-share-layout',
        calendar_id: `calendar-${index}`,
      },
      label, available: index !== 6,
    })),
    links: [
      { link_id: 'engineering', source_labels: [labels[0]!, labels[1]!], created_at: now - DAY_MS, expires_at: now + 6 * DAY_MS },
      { link_id: 'support', source_labels: [labels[2]!], created_at: now - DAY_MS, expires_at: now + 5 * DAY_MS },
      { link_id: 'consulting', source_labels: [labels[5]!], created_at: now - DAY_MS, expires_at: now + 26 * DAY_MS },
    ],
  };
  const intervals = Array.from({ length: 20 }, (_, index) => {
    const start_at = now + (Math.floor(index / 5) * 7 + index % 5) * DAY_MS + 10_800_000;
    return { start_at, end_at: start_at + 3_600_000 };
  });
  const opened: string[] = [];
  const revoked: string[] = [];
  await installBusyShareRpc(page, (method, args) => {
    if (method === 'reception.calendar_busy.state') return { result: state };
    if (method === 'reception.calendar_busy.preview') return {
      result: { window: { start_at: now, end_at: now + 28 * DAY_MS }, intervals, revision: 'layout-preview' },
    };
    if (method === 'reception.calendar_busy.link') {
      const { link_id } = args as { link_id: string };
      opened.push(link_id);
      return { result: {
        link: state.links.find(link => link.link_id === link_id),
        share_url: `https://calendar.example.test/reception/calendar-busy/${link_id}-fixture`,
      } };
    }
    if (method === 'reception.calendar_busy.revoke') {
      const { link_id } = args as { link_id: string };
      revoked.push(link_id);
      state.links = state.links.filter(link => link.link_id !== link_id);
      return { result: { revoked: true } };
    }
    return undefined;
  });
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.clock.setFixedTime(new Date(now));
  await page.goto(HARNESS_URL + '?journey=verification&settle_reads=1#data/calendar');
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('button', { name: 'More calendar actions', exact: true }).click();
  await page.getByRole('button', { name: 'Share busy times…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share busy times', exact: true });
  const createTab = dialog.getByRole('tab', { name: 'Create link', exact: true });
  const linksTab = dialog.getByRole('tab', { name: 'Active links', exact: true });
  const recued = dialog.getByRole('checkbox', { name: labels[0], exact: true });
  const engineering = dialog.getByRole('checkbox', { name: labels[1], exact: true });
  const expiry = dialog.getByRole('combobox', { name: 'Link expires in', exact: true });
  await recued.check();
  await engineering.check();
  await expiry.selectOption('month');
  await dialog.getByRole('button', { name: 'Preview busy times', exact: true }).click();
  const preview = dialog.getByRole('region', { name: 'Four-week preview', exact: true });
  const blocks = preview.getByRole('listitem');
  await expect(blocks).toHaveCount(20);
  await expect(preview.getByRole('heading')).toBeFocused();
  await expect(blocks.first()).toBeInViewport({ ratio: 1 });
  await expect(expiry).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText(/anyone with this link can see/i)).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Create subscription link', exact: true })).toBeInViewport({ ratio: 1 });

  await createTab.press('ArrowRight');
  await expect(linksTab).toBeFocused();
  await expect(linksTab).toHaveAttribute('aria-selected', 'true');
  const activeLinks = dialog.getByRole('tabpanel', { name: 'Active links', exact: true });
  const rows = activeLinks.getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.first().getByRole('button', { name: 'Show link', exact: true })).toBeInViewport({ ratio: 1 });
  const support = rows.filter({ hasText: labels[2]! });
  const consulting = rows.filter({ hasText: labels[5]! });
  await support.getByRole('button', { name: 'Show link', exact: true }).press('Enter');
  const field = support.getByRole('textbox', { name: 'Subscription link', exact: true });
  await expect(field).toHaveValue('https://calendar.example.test/reception/calendar-busy/support-fixture');
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
  await expect(support.getByRole('button', { name: 'Copy link', exact: true })).toBeInViewport({ ratio: 1 });
  const revoke = support.getByRole('button', { name: 'Revoke link…', exact: true });
  const confirmation = support.getByRole('group', { name: 'Confirm revocation', exact: true });
  const cancel = confirmation.getByRole('button', { name: 'Cancel revocation', exact: true });
  await revoke.press('Enter');
  await expect(confirmation).toContainText(labels[2]!);
  await expect(cancel).toBeFocused();
  expect(revoked).toEqual([]);
  await cancel.press('Enter');
  await expect(confirmation).toBeHidden();
  await expect(revoke).toBeFocused();
  await expect(field).toBeVisible();

  await revoke.press('Enter');
  await confirmation.getByRole('button', { name: 'Revoke link', exact: true }).press('Enter');
  await expect(support).toHaveCount(0);
  await expect(consulting.getByRole('button', { name: 'Show link', exact: true })).toBeFocused();
  expect(opened).toEqual(['support']);
  expect(revoked).toEqual(['support']);
  await linksTab.press('ArrowLeft');
  await expect(recued).toBeChecked();
  await expect(engineering).toBeChecked();
  await expect(expiry).toHaveValue('month');
  await expect(blocks.first()).toBeInViewport({ ratio: 1 });
  await engineering.uncheck();
  await expect(blocks).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Preview busy times', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.__app.rpcCallCount('reception.calendar_busy.create'))).toBe(0);
});

test('previews busy blocks on a short phone, retries issuance once and manages the live link after reopening', async ({ page }) => {
  const f = await startCalendarBusyShareFixture();
  try {
    f.add('local', 'personal-visit', '2026-11-02T21:00:00Z', '2026-11-02T22:00:00Z');
    f.add('outlook', 'staff-review', '2026-11-02T21:30:00Z', '2026-11-02T22:30:00Z');
    const creates: CalendarBusyShareCreate[] = [];
    const handlers = {
      'reception.calendar_busy.state': () => f.shares.state(),
      'reception.calendar_busy.preview': (args: CalendarBusyShareSelection) => f.shares.preview(args),
      'reception.calendar_busy.create': (args: CalendarBusyShareCreate) => f.shares.create(args),
      'reception.calendar_busy.link': (args: { link_id: string }) => f.shares.link(args.link_id),
      'reception.calendar_busy.revoke': (args: { link_id: string }) => f.shares.revoke(args.link_id),
    };
    await installBusyShareRpc(page, async (method, args) => {
      if (!Object.hasOwn(handlers, method)) return undefined;
      try {
        const result = await handlers[method as keyof typeof handlers](args as never);
        if (method === 'reception.calendar_busy.create') {
          creates.push(args as CalendarBusyShareCreate);
          if (creates.length === 1) return { error: { code: 'timeout', message: 'Create reply was lost.' } };
        }
        return { result };
      } catch (cause) {
        return { error: { code: cause instanceof RpcError ? cause.code : 'internal_error',
          message: cause instanceof Error ? cause.message : String(cause) } };
      }
    });
    await page.setViewportSize({ width: 390, height: 600 });
    await page.clock.setFixedTime(new Date(BUSY_SHARE_NOW));
    await page.goto(HARNESS_URL + '?journey=verification&settle_reads=1#data/calendar');
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.getByRole('button', { name: 'More calendar actions', exact: true }).click();
    const open = page.getByRole('button', { name: 'Share busy times…', exact: true });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Share busy times', exact: true });
    await expect(dialog.getByRole('button', { name: 'Preview busy times' })).toBeDisabled();
    await dialog.getByRole('checkbox', { name: 'Recued calendar', exact: true }).check();
    await dialog.getByRole('checkbox', { name: 'People Ops · Outlook (team)', exact: true }).check();
    await dialog.getByRole('combobox', { name: 'Link expires in', exact: true }).selectOption('month');
    await dialog.getByRole('button', { name: 'Preview busy times', exact: true }).click();
    const preview = dialog.getByRole('region', { name: 'Four-week preview', exact: true });
    await expect(preview.getByRole('listitem')).toHaveCount(1);
    await expect(preview.getByRole('listitem')).toContainText(/Nov 2.*1:00.*2:30/);
    const create = dialog.getByRole('button', { name: 'Create subscription link', exact: true });
    await expect(create).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport({ ratio: 1 });
    await create.click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    expect(f.shares.state().links).toHaveLength(1);
    await create.click();
    const field = dialog.getByLabel('Subscription link', { exact: true });
    await expect(field).toBeFocused();
    await expect(dialog.getByRole('tab', { name: 'Active links', exact: true })).toHaveAttribute('aria-selected', 'true');
    expect(creates).toHaveLength(2);
    expect(creates[1]).toEqual(creates[0]);
    const url = await showSecretLink(field, dialog.getByRole('button', { name: 'Show the link', exact: true }));
    const subscribed = await page.request.get(url);
    expect(subscribed.status()).toBe(200);
    expect(await subscribed.text()).toContain('SUMMARY:Busy');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(open).toBeFocused();

    await open.click();
    await dialog.getByRole('tab', { name: 'Active links', exact: true }).click();
    await dialog.getByRole('button', { name: 'Show link', exact: true }).click();
    await expect(field).toHaveValue(url);
    await dialog.getByRole('button', { name: 'Revoke link…', exact: true }).click();
    const confirmation = dialog.getByRole('group', { name: 'Confirm revocation', exact: true });
    await expect(confirmation).toContainText('People Ops · Outlook (team)');
    expect((await page.request.get(url)).status()).toBe(200);
    await confirmation.getByRole('button', { name: 'Revoke link', exact: true }).click();
    await expect(dialog.getByText('No active links.', { exact: true })).toBeVisible();
    await expect(field).toBeHidden();
    expect((await page.request.get(url)).status()).toBe(404);
  } finally { await f.close(); }
});
