import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import type { CalendarNeedsReplyItem, CalendarNeedsReplyRequest, CanonicalEvent } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createBlobStore } from '../../../backend/server/src/storage/blob-store.js';
import { createCalendarCollection, type CalendarCollection } from '../../../backend/server/src/collections/calendar/calendar-collection.js';
import { createLocalCalendarProvider, LOCAL_CALENDAR_CAPS } from '../../../backend/server/src/collections/calendar/local-provider.js';
import type { CalendarProvider, ProviderEventPayload } from '../../../backend/server/src/collections/calendar/provider.js';
import { makeCollectionHandlers } from '../../../backend/server/src/collections/collection-handler.js';
import { createInstanceStore } from '../../../backend/server/src/collections/instance-store.js';
import { createCollectionRegistry } from '../../../backend/server/src/collections/registry.js';
import { webclientCaller } from './helpers/handler-fixtures.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('checks availability before sending Google and Outlook invitation replies', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'calendar-invitation-browser-'));
  const db = new Database(':memory:');
  const calendars: CalendarCollection[] = [];
  try {
    const now = () => Date.parse('2026-12-02T16:00:00Z');
    const instances = createInstanceStore({ db });
    const registry = createCollectionRegistry();
    const bus = createWarehouseEventBus();
    const blobs = createBlobStore(join(dir, 'blobs'));
    const quota = 1024 * 1024;
    let reads = 0, writes = 0;
    const connect = async (slug: string, kind: 'gcal' | 'graph', title: string, start: number) => {
      const caps = { ...LOCAL_CALENDAR_CAPS, rsvp: 'yes' as const };
      const email = `owner@${slug}.test`;
      instances.upsert({ platform: 'calendar', slug, adapter_type: kind, config: {},
        caps, auth_state: 'healthy', last_synced_at: now() });
      const event: CanonicalEvent = {
        source_id: `meeting-${slug}`, ical_uid: `meeting@${slug}.test`, calendar_id: 'primary', calendar_name: 'Work calendar',
        summary: title, start_at: start, end_at: start + 3_600_000, is_all_day: false, status: 'confirmed',
        timezone: 'America/Los_Angeles', created_at: now(), updated_at: now(),
        organizer: { email: `host@${slug}.test`, display_name: `${title} host` },
        attendees: [{ email, response_status: 'needs_action' }],
      };
      let remote: ProviderEventPayload = { event, description_bytes: 0, etag: 'version-1' };
      const reply = (response: 'accepted' | 'declined' | 'tentative') => {
        remote = { ...remote, etag: 'version-2', event: { ...remote.event, updated_at: now() + 1,
          attendees: [{ email, response_status: response }] } };
      };
      const provider: CalendarProvider = {
        ...createLocalCalendarProvider({ slug, now, readEvent: () => null }), kind, accountEmail: email,
        readInvitation: async () => { reads++; return { payload: structuredClone(remote), notification_supported: true }; },
        rsvpEvent: async input => { input.before_send?.(); writes++; reply(input.response); return structuredClone(remote); },
      };
      const collection = createCalendarCollection({ db, slug, provider, bus, blobs, now,
        gate: createStorageGate({ quota, reservePct: 10, surface: `collection:calendar:${slug}` }),
        config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: quota,
          expansion_past_days: 30, expansion_future_days: 90 }),
      });
      calendars.push(collection);
      registry.register(collection);
      await collection.applyVerifiedUpsert(remote);
      instances.markBackfillComplete('calendar', slug);
      return { collection, event, reply };
    };
    const googleCalendar = await connect('google-work', 'gcal', 'Design review', now() + 3_600_000);
    const outlookCalendar = await connect('outlook-work', 'graph', 'Delivery check', now() + 7_200_000);
    // The Google calendar has an actual overlap and a copy of the Outlook invitation.
    await googleCalendar.collection.applyVerifiedUpsert({ description_bytes: 0, event: {
      ...googleCalendar.event, source_id: 'existing-google-event', ical_uid: 'existing@google.test',
      summary: 'Supplier visit', start_at: now() + 9_000_000, end_at: now() + 10_800_000, attendees: [],
    } });
    await googleCalendar.collection.applyVerifiedUpsert({ description_bytes: 0, event: {
      ...outlookCalendar.event, source_id: 'copy-of-outlook-invitation', summary: 'Copy of Delivery check', attendees: [],
    } });
    const booking = { id: 'booking-one', title: 'Confirmed pickup', start_at: now() + 7_200_000, end_at: now() + 8_100_000 };
    const owner = webclientCaller('owner');
    const { handlers } = makeCollectionHandlers({ registry, calendarEnroll: { instances } as never, now,
      readBookingsForCalendar: (start, end) => booking.start_at < end && booking.end_at > start ? [booking] : [] })!;
    await page.exposeFunction('__needsReplyRpc', async (method: string, args: never) => {
      const request = args as { platform?: string } | undefined;
      if (method === 'collection.listInstances' && request?.platform === 'calendar') {
        return { result: { instances: instances.list('calendar') } };
      }
      const collectionRead = (method === 'collection.list' || method === 'collection.get') && request?.platform === 'calendar';
      if (!collectionRead && !['collection.calendar.event.get', 'collection.calendar.event.needs_reply',
        'collection.calendar.event.overlaps', 'collection.calendar.event.respond'].includes(method)) return undefined;
      try { return { result: await handlers[method as keyof typeof handlers](args, owner) }; }
      catch (cause) { return { error: { code: (cause as { code?: string }).code ?? 'unavailable', message: String(cause) } }; }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __needsReplyRpc(method: string, args: unknown): Promise<unknown> }).__needsReplyRpc(method, args) }));
    await page.setViewportSize({ width: 390, height: 560 });
    await page.clock.setFixedTime(new Date(now()));
    await page.goto(`${HARNESS_URL}?journey=verification#data/calendar`);
    await page.getByRole('button', { name: 'Calendar review', exact: true }).click();
    await page.getByRole('button', { name: 'Needs reply', exact: true }).click();
    const list = page.getByRole('region', { name: 'Needs reply', exact: true });
    const google = list.getByRole('button', { name: /Design review.*google-work/ });
    const outlook = list.getByRole('button', { name: /Delivery check.*outlook-work/ });
    await expect(google).toBeVisible();
    await expect(outlook).toBeVisible();
    expect(reads).toBe(0);

    await google.click();
    const invitation = page.getByRole('region', { name: 'Invitation response' });
    const accept = invitation.getByRole('button', { name: 'Accept', exact: true });
    await expect(invitation).toContainText('host@google-work.test');
    await accept.click();
    await expect(accept).toHaveAttribute('aria-pressed', 'true');
    expect(writes).toBe(1);
    await page.goBack();
    await expect(outlook).toBeFocused();
    await expect(google).toHaveCount(0);

    // The Outlook reply happened after the last sync. Opening its saved row
    // reads the provider again and updates the list on return.
    outlookCalendar.reply('tentative');
    await outlook.click();
    await expect(invitation.getByRole('button', { name: 'Maybe', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const review = page.getByRole('dialog', { name: 'Review before accepting', exact: true });
    const confirm = review.getByRole('button', { name: 'Accept anyway', exact: true });
    const cancel = review.getByRole('button', { name: 'Cancel', exact: true });
    await accept.click();
    await expect(review.getByText('Supplier visit', { exact: true })).toBeVisible();
    await expect(review.getByText('google-work', { exact: true })).toBeVisible();
    await expect(review.getByText(/10:30 AM PST/)).toBeVisible();
    await expect(review.getByText('Confirmed pickup', { exact: true })).toBeVisible();
    await expect(review.getByText('Copy of Delivery check', { exact: true })).toHaveCount(0);
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await expect(cancel).toBeInViewport({ ratio: 1 });
    expect(writes).toBe(1);
    await page.keyboard.press('Escape');
    await expect(review).toBeHidden();
    await expect(accept).toBeFocused();
    await expect(invitation.getByRole('button', { name: 'Maybe', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(writes).toBe(1);
    await accept.press('Enter');
    await confirm.click();
    await expect(accept).toHaveAttribute('aria-pressed', 'true');
    expect(writes).toBe(2);
    await page.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(list.getByRole('status')).toHaveText('No unanswered invitations in the synced calendars.');
    await expect(list.getByRole('heading', { name: 'Needs reply', exact: true })).toBeFocused();
  } finally {
    for (const calendar of calendars) await calendar.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.describe('desktop invitation queue', () => {
  test.use({ viewport: { width: 1280, height: 620 }, locale: 'en-US', timezoneId: 'America/Los_Angeles' });

  test('groups paged invitations by calendar day and keeps the queue actions in reach', async ({ page }) => {
    await page.addInitScript(() => {
      const start = Date.UTC(2026, 11, 7, 16);
      const invite = (id: string, title: string, startAt: number, allDay = false): CalendarNeedsReplyItem => ({
        record_id: 'cal:google-work:' + id, slug: 'google-work', calendar_name: 'Work calendar',
        title, start_at: startAt, end_at: startAt + (allDay ? 86_400_000 : 1_800_000), is_all_day: allDay,
        organizer: { email: 'host@work.test', display_name: 'Morgan' },
      });
      const allDay = invite('all-day', 'All-day handoff', Date.UTC(2026, 11, 8), true);
      const late = invite('late', 'Late design review', Date.UTC(2026, 11, 8, 2));
      const first = Array.from({ length: 14 }, (_, i) => invite('team-' + i, 'Team check-in ' + (i + 1), start + i * 900_000));
      Object.assign(window, { __connectionsFixture: async (method: string, raw: unknown) => {
        if (method === 'collection.listInstances' && (raw as { platform?: string } | undefined)?.platform === 'calendar') {
          return { result: { instances: [
            { platform: 'calendar', slug: 'google-work', adapter_type: 'gcal', config: {},
              caps: { rsvp: 'yes' }, auth_state: 'healthy', last_synced_at: start },
            { platform: 'calendar', slug: 'outlook-client', adapter_type: 'graph', config: {},
              caps: { rsvp: 'yes' }, auth_state: 'healthy', last_synced_at: start },
          ] } };
        }
        if (method === 'collection.calendar.event.needs_reply') {
          const request = raw as CalendarNeedsReplyRequest;
          const sources = [{ slug: 'google-work', state: 'current' }, { slug: 'outlook-client', state: 'stale' }];
          return request.after ? { result: { items: [late], sources } } : {
            result: {
              items: [...first, allDay], sources,
              next: { start_at: allDay.start_at, record_id: allDay.record_id },
            },
          };
        }
        return undefined;
      } });
    });
    await page.clock.setFixedTime(new Date('2026-12-07T15:00:00Z'));
    await page.goto(HARNESS_URL + '?journey=verification#data/calendar');
    const sphere = page.getByRole('combobox', { name: 'Data sphere', exact: true });
    await sphere.selectOption('professional');
    await page.getByRole('button', { name: 'Calendar review', exact: true }).click();
    const opener = page.getByRole('button', { name: 'Needs reply', exact: true });
    await opener.click();
    const queue = page.getByRole('region', { name: 'Needs reply', exact: true });
    const invites = queue.getByRole('list', { name: 'Invitations awaiting reply', exact: true });
    const monday = invites.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /Dec 7, 2026/ }) });
    const tuesday = invites.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /Dec 8, 2026/ }) });
    await expect(tuesday.getByRole('button', { name: /All-day handoff/ })).toBeVisible();
    await expect(queue.getByRole('complementary', { name: 'Calendar sync' })).toContainText('outlook-client');
    await expect(sphere).toBeHidden();

    const more = queue.getByRole('button', { name: 'Load more invitations', exact: true });
    await more.scrollIntoViewIfNeeded();
    const back = queue.getByRole('button', { name: 'Back to calendar', exact: true });
    await expect(back).toBeInViewport();
    await expect(queue.getByRole('button', { name: 'Refresh', exact: true })).toBeInViewport();
    await more.press('Enter');
    const appended = monday.getByRole('button', { name: /Late design review/ });
    await expect(appended).toBeFocused();
    await expect(monday).toHaveCount(1);
    await expect(tuesday.getByRole('button', { name: /Late design review/ })).toHaveCount(0);
    await back.click();
    await expect(opener).toBeFocused();
    await expect(sphere).toBeVisible();
    await expect(sphere).toHaveValue('professional');
    expect(await page.evaluate(() => window.__app.rpcCallCount('collection.calendar.event.respond'))).toBe(0);
  });
});
