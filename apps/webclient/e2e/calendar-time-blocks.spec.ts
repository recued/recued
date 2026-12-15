import { expect, test, type Page } from '@playwright/test';
import { RpcError, type CalendarLinkedTimeMoveRequest, type CalendarTimeBlockSaveRequest } from '@recued/contracts';
import { FEED_NOW, FEED_URL, changedFeed } from '../../../backend/server/src/collections/calendar/__tests__/feed-fixture.js';
import { APPOINTMENT_START, newCalendarTimeBlockFixture } from '../../../backend/server/src/collections/calendar/__tests__/time-block-fixture.js';
import { serializeSourceRecordAddress } from '../src/shell/route.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 570 }, locale: 'en-US', timezoneId: 'Asia/Tokyo' });

const installCalendarRpc = async (page: Page, f: ReturnType<typeof newCalendarTimeBlockFixture>, afterCall: (method: string, args: unknown) => void) => {
  await page.clock.setFixedTime(new Date(FEED_NOW));
  await page.exposeFunction('__calendarTimeBlockRpc', async (method: string, args: unknown) => {
    const platform = (args as { platform?: string } | undefined)?.platform;
    if (method === 'collection.listInstances') return { result: await f.handlers['collection.calendar.list'](undefined, f.client) };
    if (!method.startsWith('collection.calendar.') && !(['collection.list', 'collection.get'].includes(method) && platform === 'calendar')) return;
    if (!Object.hasOwn(f.handlers, method)) return;
    try {
      const result = await f.handlers[method as keyof typeof f.handlers](args as never, f.client);
      afterCall(method, args);
      return { result };
    } catch (error) {
      return { error: { code: error instanceof RpcError ? error.code : 'fixture_error', message: error instanceof Error ? error.message : String(error) } };
    }
  });
  await page.addInitScript(() => Object.assign(window, {
    __connectionsFixture: (window as unknown as { __calendarTimeBlockRpc(method: string, args: unknown): Promise<unknown> }).__calendarTimeBlockRpc,
  }));
};

test('reserves travel time, recovers a lost save reply, and moves the linked block after review', async ({ page }) => {
  const f = newCalendarTimeBlockFixture();
  try {
    await f.start();
    await f.seed('handover', { summary: 'Team handover', start_at: APPOINTMENT_START - 40 * 60_000, end_at: APPOINTMENT_START - 25 * 60_000 });
    const event = await f.read();
    const address = serializeSourceRecordAddress({ tab: 'calendar', collectionSlug: 'local', recordId: event.record.record_id });
    const requests: CalendarTimeBlockSaveRequest[] = [];
    await installCalendarRpc(page, f, (method, args) => {
      if (method !== 'collection.calendar.event.time_block.save') return;
      requests.push(args as CalendarTimeBlockSaveRequest);
      if (requests.length === 1) throw new RpcError('timeout', 'The save reply was lost.', 504);
    });
    await page.goto(HARNESS_URL + '?journey=verification&settle_reads=1' + address);
    const appointment = page.getByRole('heading', { name: 'Dentist appointment', exact: true });
    await expect(appointment).toBeVisible();
    await page.locator('.calendar-event-more summary').click();
    await page.getByRole('button', { name: 'Block time around event', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Block time around event', exact: true });
    const proposed = dialog.getByRole('region', { name: 'Proposed block', exact: true });
    await expect(proposed).toContainText('2:30 PM PST');
    await expect(dialog.getByRole('region', { name: 'Calendar conflicts' })).toContainText('Team handover');
    const save = dialog.getByRole('button', { name: 'Save time block', exact: true });
    await expect(save).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
    await save.click();
    await dialog.getByRole('button', { name: 'Retry save', exact: true }).click();
    const related = page.getByRole('region', { name: 'Time blocks', exact: true });
    const openBlock = related.getByRole('button', { name: 'Open block before', exact: true });
    await expect(openBlock).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual(requests[1]);
    expect(f.local().table.eventCount()).toBe(3);
    const original = (await f.read()).time_blocks!.blocks[0]!;

    await openBlock.click();
    await expect(page.getByRole('heading', { name: 'Time before Dentist appointment', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Open appointment', exact: true }).click();
    await expect(appointment).toBeVisible();
    expect(new URL(page.url()).hash).toBe(address);

    await f.move(120 * 60_000);
    await page.reload();
    const review = related.getByRole('button', { name: 'Review block before', exact: true });
    await review.click();
    await expect(dialog.getByRole('region', { name: 'Saved block', exact: true })).toContainText('2:30 PM PST');
    await expect(proposed).toContainText('4:30 PM PST');
    await dialog.getByRole('button', { name: 'Move time block', exact: true }).click();
    await expect(related).toContainText('4:30 PM PST');
    await expect(review).toHaveCount(0);
    const updated = (await f.read()).time_blocks!.blocks[0]!;
    expect(updated.address).toEqual(original.address);
    expect(f.local().table.eventCount()).toBe(3);
  } finally { await f.close(); }
});

test('reviews linked time after a feed sync and keeps the unselected block for later', async ({ page }) => {
  const f = newCalendarTimeBlockFixture();
  try {
    await f.start();
    await f.handlers['collection.calendar.feed.enroll']({ slug: 'school', url: FEED_URL }, f.client);
    const school = f.stack.listLive().find(calendar => calendar.slug === 'school')!;
    const assembly = school.table.listSnapshots({ limit: 10 }).find(row => row.event.ical_uid === 'assembly')!;
    const { appointment } = (await f.read({ slug: 'school', source_id: assembly.source_id })).time_blocks!;
    const before = await f.addBlock({ appointment, side: 'before', minutes: 30 });
    const after = await f.addBlock({ appointment, side: 'after', minutes: 15 });
    f.setFeed(changedFeed());
    await f.handlers['collection.calendar.resync']({ slug: 'school' }, f.client);
    const providerCalls = f.calls.length;
    await f.seed('call', { summary: 'Project handover', start_at: Date.parse('2026-12-02T17:42:00Z'), end_at: Date.parse('2026-12-02T17:52:00Z') });
    f.bookings.push({ id: 'consultation', title: 'Client consultation',
      start_at: Date.parse('2026-12-02T19:02:00Z'), end_at: Date.parse('2026-12-02T19:12:00Z') });
    const movedRequests: CalendarLinkedTimeMoveRequest[] = [];
    await installCalendarRpc(page, f, (method, args) => {
      if (method !== 'collection.calendar.event.linked_time.move') return;
      movedRequests.push(args as CalendarLinkedTimeMoveRequest);
      if (movedRequests.length === 1) throw new RpcError('timeout', 'The move reply was lost.', 504);
    });
    await page.goto(HARNESS_URL + '?journey=verification&settle_reads=1#data/calendar');
    await expect(page.getByRole('button', { name: /School assembly moved school$/u })).toBeVisible();
    await page.getByRole('button', { name: 'Calendar review', exact: true }).click();
    const open = page.getByRole('button', { name: 'Linked time to review', exact: true });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Linked time to review', exact: true });
    await expect(dialog).toBeVisible();
    const review = dialog.getByRole('button', { name: 'Review linked time for School assembly moved', exact: true });
    await review.click();
    const beforeSection = dialog.getByRole('region', { name: 'Before the appointment', exact: true });
    const afterSection = dialog.getByRole('region', { name: 'After the appointment', exact: true });
    await expect(beforeSection).toContainText('Saved block');
    await expect(beforeSection).toContainText('1:30 PM UTC');
    await expect(beforeSection).toContainText('Proposed block');
    await expect(beforeSection).toContainText('5:30 PM UTC');
    await expect(beforeSection).toContainText('Project handover');
    await expect(afterSection).toContainText('Client consultation');
    await expect(dialog.getByRole('button', { name: 'Move selected blocks' })).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
    const afterChoice = afterSection.getByRole('checkbox');
    await afterChoice.press('Space');
    await expect(afterChoice).not.toBeChecked();
    await expect(afterChoice).toBeFocused();
    await dialog.getByRole('button', { name: 'Move time block', exact: true }).click();
    await dialog.getByRole('button', { name: 'Retry move', exact: true }).click();
    await expect(review).toBeVisible();
    expect(movedRequests).toHaveLength(2);
    expect(movedRequests[1]).toEqual(movedRequests[0]);
    expect(movedRequests[0]?.sides).toEqual(['before']);
    expect(f.local().table.get(before.source_id)?.event.start_at).toBe(Date.parse('2026-12-02T17:30:00Z'));
    expect(f.local().table.get(after.source_id)?.event.start_at).toBe(assembly.event.end_at);

    await review.click();
    await expect(beforeSection).toHaveCount(0);
    await expect(afterSection).toContainText('Client consultation');
    await dialog.getByRole('button', { name: 'Move time block', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('No linked time needs review.');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(open).toBeFocused();
    expect(f.local().table.get(after.source_id)?.event.start_at).toBe(Date.parse('2026-12-02T19:00:00Z'));
    expect(f.calls).toHaveLength(providerCalls);
  } finally { await f.close(); }
});
