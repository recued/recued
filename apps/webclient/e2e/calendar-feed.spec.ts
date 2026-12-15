import { expect, test, type Page } from '@playwright/test';
import { calendarFeed, changedFeed, feedEvent, FEED_NOW, FEED_URL, newCalendarFeedFixture } from '../../../backend/server/src/collections/calendar/__tests__/feed-fixture.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const openFeedSetup = async (page: Page, f: ReturnType<typeof newCalendarFeedFixture>) => {
  await page.clock.setFixedTime(new Date(FEED_NOW));
  const requests: { method: string; args: unknown }[] = [];
  await page.exposeFunction('__readCalendarFeedFixture', async (method: string, args: unknown) => {
    const input = args as { platform?: string; type?: string } | undefined;
    if (method === 'collection.listInstances' && (input?.type === undefined || input.type === 'calendar')) {
      return { result: await f.handlers['collection.calendar.list'](undefined, f.client) };
    }
    if (!method.startsWith('collection.calendar.')
      && !(['collection.list', 'collection.get'].includes(method) && input?.platform === 'calendar')) return;
    if (!(method in f.handlers)) return;
    if (method === 'collection.calendar.feed.preview' || method === 'collection.calendar.feed.enroll') requests.push({ method, args });
    try {
      const handler = f.handlers[method as keyof typeof f.handlers];
      return { result: await handler(args as never, f.client) };
    } catch (error) {
      return { error: { code: error && typeof error === 'object' && 'code' in error ? String(error.code) : 'fixture_error',
        message: error instanceof Error ? error.message : String(error) } };
    }
  });
  await page.addInitScript(() => {
    const fixture = (window as unknown as { __readCalendarFeedFixture: (method: string, args: unknown) => Promise<unknown> }).__readCalendarFeedFixture;
    Object.assign(window, { __connectionsFixture: fixture });
  });
  await page.goto(HARNESS_URL + '?journey=verification&settle_reads=1#connections/calendar');
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('button', { name: /^\+?\s*Connect calendar$/ }).click();
  await page.getByRole('button', { name: /Calendar feed Follow a published/ }).click();
  return requests;
};

test('previews and subscribes to a read-only calendar, then keeps the last good schedule on a failed refresh', async ({ page }) => {
  const f = newCalendarFeedFixture();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await openFeedSetup(page, f);
    await page.getByLabel('Calendar name', { exact: true }).fill('school-dates');
    const url = page.getByLabel('HTTPS calendar feed link', { exact: true });
    await url.fill(FEED_URL);
    await page.evaluate(() => window.__app.holdRpcResponses?.('collection.calendar.feed.preview'));
    await page.getByRole('button', { name: 'Preview calendar', exact: true }).press('Enter');
    const outside = page.getByRole('button', { name: 'Your account and servers', exact: true });
    await outside.focus();
    await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('collection.calendar.feed.preview'))).toBe(1);
    const preview = page.getByRole('region', { name: 'Calendar feed preview' });
    await expect(preview).toContainText('School assembly');
    await expect(outside).toBeFocused();
    expect(f.stack.instances.list('calendar')).toHaveLength(0);
    await url.fill(FEED_URL + '-changed');
    await expect(preview).toHaveCount(0);
    await url.fill(FEED_URL);
    await page.getByRole('button', { name: 'Preview calendar', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('collection.calendar.feed.preview'))).toBe(1);
    await expect(preview).toContainText('Team practice');
    await page.getByRole('button', { name: 'Subscribe', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Calendar feed is ready', exact: true })).toBeVisible();
    await expect(url).toHaveCount(0);

    const openCalendar = () => page.evaluate(() => window.__app.setHash('#data/calendar'));
    const openSource = () => page.evaluate(() => window.__app.setHash('#connections/calendar/school-dates'));
    await page.getByRole('link', { name: 'Open Calendar', exact: true }).click();
    const agenda = page.getByRole('region', { name: 'Calendar agenda' });
    await expect(agenda.getByText('School assembly', { exact: true })).toBeVisible();
    await agenda.locator('[data-collection-record]').filter({ hasText: 'School assembly' }).click();
    const event = page.locator('.calendar-event');
    await expect(event.getByRole('heading', { name: 'School assembly', exact: true })).toBeVisible();
    await expect(event).toContainText('This event comes from a read-only calendar feed.');
    await expect(event.getByRole('button', { name: 'Edit event', exact: true })).toHaveCount(0);

    await openSource();
    const detail = page.locator('.accounts-detail');
    await expect(detail).toContainText('Read-only');
    const refresh = detail.getByRole('button', { name: 'Refresh now', exact: true });
    f.setFeed(changedFeed()); f.advance(60_000);
    await refresh.click(); await expect(refresh).toBeEnabled();
    await openCalendar();
    await expect(agenda.getByText('School assembly moved', { exact: true })).toBeVisible();
    await expect(agenda.getByText('Team practice', { exact: true })).toHaveCount(0);

    await openSource();
    await expect(detail.getByText('Last synced', { exact: true })).toBeVisible();
    const syncedText = await detail.locator('dt').filter({ hasText: /^Last synced$/ }).locator('xpath=following-sibling::dd[1]').textContent();
    f.fail(); f.advance(60_000);
    await refresh.click();
    await expect(detail).toContainText('Sync failed');
    await expect(detail).toContainText(syncedText!);
    await openCalendar();
    await expect(agenda).toContainText('school-dates could not refresh');
    await expect(agenda.getByText('School assembly moved', { exact: true })).toBeVisible();
  } finally { await f.close(); }
});

test.describe('Calendar feed setup on touch', () => {
  test.use({ viewport: { width: 390, height: 620 }, hasTouch: true, isMobile: true });

  test('reviews the feed before subscribing and corrects a refused name with the same preview', async ({ page }) => {
    const f = newCalendarFeedFixture();
    try {
      await f.handlers['collection.calendar.feed.enroll'](
        { slug: 'school-dates', url: 'https://calendar.example.test/older.ics?key=fixture' }, f.client);
      f.setFeed(calendarFeed(
        ['UID:assembly', 'SUMMARY:Family volunteer orientation and school assembly', 'DTSTART;VALUE=DATE:20261202', 'DTEND;VALUE=DATE:20261203'],
        feedEvent('practice', 'Winter team practice and equipment pickup', '20261202T160000Z', '20261202T170000Z'),
        feedEvent('council', 'Parent council planning for spring activities', '20261203T160000Z', '20261203T170000Z'),
        feedEvent('rehearsal', 'Robotics club showcase rehearsal and setup', '20261204T160000Z', '20261204T170000Z'),
        feedEvent('trip', 'Grade 7 field trip return and family pickup', '20261205T160000Z', '20261205T170000Z'),
      ));
      const requests = await openFeedSetup(page, f);
      const name = page.getByLabel('Calendar name', { exact: true });
      const url = page.getByLabel('HTTPS calendar feed link', { exact: true });
      await name.fill('school-dates');
      await url.fill(FEED_URL);
      await expect(url).toHaveAttribute('type', 'password');
      await page.getByRole('button', { name: 'Preview calendar', exact: true }).press('Enter');
      const preview = page.getByRole('region', { name: 'Calendar feed preview' });
      const heading = preview.getByRole('heading', { name: 'Upcoming events', exact: true });
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
      await expect(preview.getByRole('listitem')).toHaveCount(5);
      await expect(preview.getByText(/All day/)).toBeVisible();
      await page.keyboard.press('Enter');
      expect(requests).toEqual([{ method: 'collection.calendar.feed.preview', args: { url: FEED_URL } }]);

      const subscribe = page.getByRole('button', { name: 'Subscribe', exact: true });
      await expect(subscribe).toBeInViewport();
      await page.keyboard.press('Tab');
      await expect(subscribe).toBeFocused();
      await page.keyboard.press('Enter');
      const error = page.getByRole('alert').filter({ hasText: 'A calendar with this name is already connected.' });
      await expect(error).toBeInViewport();
      await expect(name).toBeFocused();
      await expect(name).toHaveAttribute('aria-invalid', 'true');
      const errorId = await error.getAttribute('id');
      expect(errorId).toBeTruthy();
      await expect(name).toHaveAttribute('aria-errormessage', errorId!);
      expect(f.stack.instances.list('calendar').map(row => row.slug)).toEqual(['school-dates']);

      await name.fill('winter-term');
      await expect(name).toBeFocused();
      await expect(name).not.toHaveAttribute('aria-invalid', 'true');
      await expect(error).toHaveCount(0);
      await expect(preview.getByRole('listitem')).toHaveCount(5);
      await expect(url).toHaveValue(FEED_URL);
      await subscribe.press('Enter');
      const success = page.getByRole('region', { name: 'Calendar feed is ready', exact: true });
      await expect(success.getByRole('link', { name: 'Open Calendar', exact: true })).toBeVisible();
      expect(requests).toEqual([
        { method: 'collection.calendar.feed.preview', args: { url: FEED_URL } },
        { method: 'collection.calendar.feed.enroll', args: { slug: 'school-dates', url: FEED_URL } },
        { method: 'collection.calendar.feed.enroll', args: { slug: 'winter-term', url: FEED_URL } },
      ]);
      expect(f.stack.instances.list('calendar').map(row => row.slug).sort()).toEqual(['school-dates', 'winter-term']);
    } finally { await f.close(); }
  });
});
