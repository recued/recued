import { expect, test, type Page } from '@playwright/test';
import { calendarFeed, FEED_NOW, feedEvent, newCalendarFeedFixture } from '../../../backend/server/src/collections/calendar/__tests__/feed-fixture.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });

const openImporter = async (page: Page, fixture: ReturnType<typeof newCalendarFeedFixture>) => {
  await fixture.startLocalCalendar();
  await page.clock.setFixedTime(new Date(FEED_NOW));
  await page.exposeFunction('__readCalendarImportFixture', async (method: string, args: unknown) => {
    const platform = (args as { platform?: string } | undefined)?.platform;
    if (method === 'collection.listInstances') return { result: await fixture.handlers['collection.calendar.list'](undefined, fixture.client) };
    if (!method.startsWith('collection.calendar.') && !(['collection.list', 'collection.get'].includes(method) && platform === 'calendar')) return;
    if (!(method in fixture.handlers)) return;
    try { return { result: await fixture.handlers[method as keyof typeof fixture.handlers](args as never, fixture.client) }; }
    catch (error) { return { error: { code: error && typeof error === 'object' && 'code' in error ? String(error.code) : 'fixture_error',
      message: error instanceof Error ? error.message : String(error) } }; }
  });
  await page.addInitScript(() => {
    const read = (window as unknown as { __readCalendarImportFixture: (method: string, args: unknown) => Promise<unknown> }).__readCalendarImportFixture;
    Object.assign(window, { __connectionsFixture: read });
  });
  await page.goto(HARNESS_URL + '?journey=verification&settle_reads=1#data/calendar');
  await page.waitForFunction(() => window.__app?.ready === true);
  const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
  const more = agenda.getByRole('button', { name: 'More calendar actions', exact: true });
  await more.click();
  const open = agenda.getByRole('button', { name: 'Import events', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Import calendar events', exact: true });
  const review = async (text: string, action = 'Add selected events') => {
    await dialog.getByLabel('Calendar file (.ics)', { exact: true }).setInputFiles({
      name: 'schedule.ics', mimeType: 'text/calendar', buffer: Buffer.from(text),
    });
    await dialog.getByRole('button', { name: 'Review events', exact: true }).click();
    await expect(dialog.getByRole('button', { name: action, exact: true })).toBeDisabled();
  };
  return { agenda, more, open, dialog, review };
};

test('imports selected calendar events and reviews a revised file before updating an existing event', async ({ page }) => {
  const f = newCalendarFeedFixture();
  try {
    await page.setViewportSize({ width: 390, height: 600 });
    const { agenda, more, open, dialog, review } = await openImporter(page, f);
    const workshop = feedEvent('workshop', 'Workshop', '20261202T170000Z', '20261202T180000Z');
    const closure = ['UID:closure', 'SUMMARY:School closure', 'DTSTART;VALUE=DATE:20261202', 'DTEND;VALUE=DATE:20261204'];
    const weekly = [...feedEvent('weekly', 'Weekly practice', '20261202T160000Z', '20261202T170000Z'), 'RRULE:FREQ=WEEKLY;COUNT=4'];
    const alternate = [...feedEvent('alternate', 'Watering', '20261202T160000Z', '20261202T170000Z'), 'RRULE:FREQ=DAILY;INTERVAL=2;COUNT=4'];
    const ics = calendarFeed(workshop, closure, weekly, alternate);
    await open.press('Escape');
    await expect(more).toBeFocused();
    await expect(open).toBeHidden();
    await more.press('Enter');
    await open.click();
    await review(ics);
    await expect(dialog.getByRole('checkbox', { name: /^Workshop.*UTC/ })).toBeVisible();
    await expect(dialog.getByText(/Dec 2\s*[–-]\s*(?:Dec )?3, 2026 · All day/)).toBeVisible();
    await dialog.getByText('Skipped (1)', { exact: true }).click();
    await expect(dialog.getByText('It repeats every few days, which the Recued calendar cannot keep')).toBeVisible();
    const local = f.stack.listLive().find(calendar => calendar.slug === 'local')!;
    expect(local.table.eventCount()).toBe(0);
    await dialog.getByRole('checkbox', { name: /^Workshop/ }).check();
    await dialog.getByRole('checkbox', { name: /^Weekly practice.*Every Wed · 4:00.PM – 5:00.PM · Dec 2.–.23, 2026 · 4 dates · UTC$/ }).check();
    const add = dialog.getByRole('button', { name: 'Add 2 events', exact: true });
    await expect(add).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport({ ratio: 1 });
    await add.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('2 events added to your Recued calendar.', { exact: true })).toBeVisible();
    await expect(agenda.getByText('Workshop', { exact: true })).toBeVisible();
    await expect(agenda.getByText('Weekly practice', { exact: true }).first()).toBeVisible();
    await expect(agenda.getByText('School closure', { exact: true })).toHaveCount(0);
    expect(local.table.eventCount()).toBe(5);

    await open.click();
    await review(ics);
    await expect(dialog.getByText('Already on your calendar (2)', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: /^Workshop/ })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(open).toBeFocused();

    await open.click();
    const revised = calendarFeed([
      ...feedEvent('workshop', 'Moved workshop', '20261202T190000Z', '20261202T200000Z'), 'LOCATION:Room 5',
    ]);
    await review(revised, 'Apply selected changes');
    await dialog.getByRole('button', { name: 'Compare update for Moved workshop', exact: true }).click();
    const comparison = dialog.getByRole('region', { name: 'Event comparison', exact: true });
    await expect(comparison.getByText('Workshop', { exact: true })).toBeVisible();
    await expect(comparison.getByText('Room 5', { exact: true })).toBeVisible();
    const choice = dialog.getByRole('checkbox', { name: /^Update Moved workshop/ });
    await choice.check();
    const update = dialog.getByRole('button', { name: 'Update 1 event', exact: true });
    await expect(update).toBeInViewport({ ratio: 1 });
    const saved = local.table.listSnapshots({ ical_uid: 'workshop' })[0]!;
    await local.applyVerifiedUpsert({ event: { ...saved.event, summary: 'Workshop edited locally' }, description_bytes: 0 });

    await update.click();
    await expect(dialog.getByRole('status')).toContainText('Review the new comparison and select updates again.');
    await expect(comparison.getByText('Workshop edited locally', { exact: true })).toBeVisible();
    await expect(choice).not.toBeChecked();
    await expect(dialog.getByRole('button', { name: 'Apply selected changes', exact: true })).toBeDisabled();
    expect(local.table.get(saved.source_id)?.event.summary).toBe('Workshop edited locally');

    await choice.check();
    await update.click();
    await expect(dialog).toHaveCount(0);
    await expect(agenda.getByText('Moved workshop', { exact: true })).toBeVisible();
    await expect(page.getByText('1 event updated on your Recued calendar.', { exact: true })).toBeFocused();
    expect(local.table.eventCount()).toBe(5);
    expect(local.table.get(saved.source_id)?.event).toMatchObject({ summary: 'Moved workshop', location: 'Room 5',
      start_at: Date.parse('2026-12-02T19:00:00Z') });
  } finally { await f.close(); }
});

test('keeps the compared update and additions selected independently through a resize', async ({ page }) => {
  const fixture = newCalendarFeedFixture();
  try {
    await page.setViewportSize({ width: 1280, height: 620 });
    const { open, dialog, review } = await openImporter(page, fixture);
    const workshop = [
      ...feedEvent('workshop', 'Workshop', '20261202T170000Z', '20261202T180000Z'),
      'DESCRIPTION:Bring the first set of plans.',
    ];
    const closure = feedEvent('closure', 'Office closed', '20261205T170000Z', '20261205T180000Z');
    const choir = [...feedEvent('choir', 'Choir', '20261203T010000Z', '20261203T020000Z'), 'RRULE:FREQ=WEEKLY;COUNT=4'];
    const seed = { text: calendarFeed(workshop, closure, choir), time_zone: 'America/Los_Angeles' };
    const baseline = await fixture.handlers['collection.calendar.event.import.review'](seed, fixture.client);
    await fixture.handlers['collection.calendar.event.import.apply'](
      { ...seed, revision: baseline.revision, selected: baseline.rows.map(row => row.index) }, fixture.client,
    );
    const revised = [
      ...feedEvent('workshop', 'Moved workshop', '20261202T190000Z', '20261202T200000Z'),
      'DESCRIPTION:Bring the revised plans.',
    ];
    await open.click();
    await review(calendarFeed(closure, revised,
      feedEvent('supplier', 'Supplier visit', '20261203T170000Z', '20261203T180000Z'),
      feedEvent('client', 'Client visit', '20261204T170000Z', '20261204T180000Z'),
      choir, [...feedEvent('choir', 'Choir', '20261210T030000Z', '20261210T040000Z'), 'RECURRENCE-ID:20261210T010000Z'],
    ), 'Apply selected changes');
    const updates = dialog.getByRole('region', { name: 'Updates (2)', exact: true });
    const comparison = dialog.getByRole('region', { name: 'Event comparison', exact: true });
    const update = updates.getByRole('checkbox', { name: 'Update Moved workshop', exact: true });
    const additions = dialog.getByRole('region', { name: 'New events (2)', exact: true });
    const supplier = additions.getByRole('checkbox', { name: /^Supplier visit/ });
    const client = additions.getByRole('checkbox', { name: /^Client visit/ });
    await expect(comparison.getByText('Workshop', { exact: true })).toBeInViewport();
    await updates.getByRole('button', { name: 'Compare update for Choir', exact: true }).click();
    await expect(comparison.getByRole('heading', { name: 'Dates that change (1)', exact: true })).toBeInViewport();
    await expect(comparison.getByRole('listitem')).toHaveText(/^Thu, Dec 10, 2026, 1:00.–.2:00.AM moves to Thu, Dec 10, 2026, 3:00.–.4:00.AM$/);
    await updates.getByRole('button', { name: 'Compare update for Moved workshop', exact: true }).click();
    await expect(dialog.getByText('Office closed', { exact: true })).toBeHidden();
    await additions.getByRole('checkbox', { name: 'Select all events ready to add', exact: true }).check();
    await expect(supplier).toBeChecked();
    await expect(client).toBeChecked();
    await expect(update).not.toBeChecked();
    await expect(dialog.getByText('Selected 2 new events', { exact: true })).toBeInViewport();

    const notes = comparison.getByText('Notes', { exact: true });
    await notes.focus();
    await page.keyboard.press('Enter');
    await expect(comparison.getByText('Bring the revised plans.', { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 620 });
    const inline = updates.getByRole('region', { name: 'Event comparison', exact: true });
    await expect(inline.getByText('Bring the revised plans.', { exact: true })).toBeVisible();
    await expect(notes).toBeFocused();
    await expect(supplier).toBeChecked();
    await expect(client).toBeChecked();
    await expect(update).not.toBeChecked();
    const add = dialog.getByRole('button', { name: 'Add 2 events', exact: true });
    await expect(add).toBeInViewport({ ratio: 1 });
    await add.click();
    await expect(dialog).toHaveCount(0);
    const table = fixture.stack.listLive().find(calendar => calendar.slug === 'local')!.table;
    expect(table.eventCount()).toBe(8);
    expect(table.listSnapshots({ ical_uid: 'workshop' })[0]?.event.summary).toBe('Workshop');
    expect(table.listSnapshots({ ical_uid: 'supplier' })[0]?.event.summary).toBe('Supplier visit');
    expect(table.listSnapshots({ ical_uid: 'client' })[0]?.event.summary).toBe('Client visit');
  } finally { await fixture.close(); }
});
