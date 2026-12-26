import { createServer } from 'node:http';
import Database from 'better-sqlite3';
import { expect, test, type Locator } from '@playwright/test';
import { RpcError, type AvailabilityPoll, type AvailabilityPollChooseInput, type AvailabilityPollCreateInput,
  type AvailabilityPollRescheduleInput, type CalendarEventSnapshot } from '@recued/contracts';
import type { AvailabilityPollRescheduleCalendar } from '../../../backend/server/src/collections/calendar/availability-poll-calendar.js';
import { calendarEventContextHref } from '../src/calendar/event-context.js';
import { createReceptionAvailabilityPolls } from '../../../backend/server/src/reception-availability-poll.js';
import { createCalendarEventCreationStore } from '../../../backend/server/src/storage/calendar-event-creations.js';
import { createPreapprovalCodec } from '../../../backend/server/src/storage/preapproval-codec.js';
import { ensureReceptionSchema } from '../../../backend/server/src/storage/reception-store.js';
import { createPublicEndpointRegistryStore } from '../../../backend/server/src/storage/public-endpoint-registry-store.js';
import { createReceptionPortHandler } from '../../../backend/server/src/ports/reception/handler.js';
import { createReceptionRateLimiter } from '../../../backend/server/src/ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../../../backend/server/src/ports/reception/registry-cache.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installCalendarRecoveryFixture } from './helpers/calendar-recovery-fixture.js';
import { MASKED_LINK, showSecretLink } from './helpers/secret-link.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 844 }, timezoneId: 'America/Los_Angeles' });

test('compares tied times by guest while keeping the calendar decision in reach', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.clock.setFixedTime(new Date('2026-12-07T17:00Z'));
  await page.addInitScript(() => {
    const votes: Record<string, number[] | null> = {
      ada: [0, 1, 4], sam: [1, 2], jules: [0, 4], mina: [1, 3, 4], leo: [1, 4], jo: [], ari: null,
    };
    let reads = 0;
    let samLinkVersion = 1;
    Object.assign(window, { __connectionsFixture: async (method: string, args: { invite_id?: string }) => {
      if (method === 'collection.calendar.event.destinations') return { result: {
        destinations: [{ slug: 'work', calendar_id: 'primary', name: 'Work calendar',
          provider: 'gcal', incarnation: 'work-test', can_invite: true }],
        unavailable: [],
      } };
      if (method === 'reception.availability_poll.link' && args.invite_id === 'invite-sam') return { result: {
        share_url_once: 'https://poll.example.test/reception/poll/sam-layout-fixture', link_version: ++samLinkVersion,
      } };
      if (method !== 'reception.availability_poll.get') return undefined;
      reads += 1;
      const guests = Object.entries(votes).map(([name, available_times]) => ({
        email: `${name}@example.test`, invite_id: `invite-${name}`, link_version: name === 'sam' ? samLinkVersion : 0,
        available_times: reads > 1 && name === 'ari' ? [4] : available_times,
      }));
      const times = [9, 10, 11, 14, 15].map((day, index) => {
        const start_at = Date.UTC(2026, 11, day, 18);
        return { start_at, end_at: start_at + 1_800_000, available_count: guests.filter(guest => guest.available_times?.includes(index)).length };
      });
      const poll: AvailabilityPoll = {
        poll_id: 'ap-review', title: 'Quarterly design review', timezone: 'America/Los_Angeles',
        status: 'open', created_at: Date.UTC(2026, 11, 6), expires_at: times[0]!.start_at,
        revision: reads, guests, times, chosen: null,
      };
      return { result: poll };
    } });
  });
  await page.goto(`${HARNESS_URL}?journey=verification&review_clock=browser#reception/polls/ap-review`);
  const panel = page.getByRole('region', { name: 'Availability polls', exact: true });
  const guests = panel.getByRole('region', { name: 'Guest responses', exact: true });
  const decision = panel.getByRole('region', { name: 'Time decision', exact: true });
  const choose = decision.getByRole('button', { name: 'Choose time and review event', exact: true });
  const calendar = decision.getByLabel('Calendar for invitations');
  const second = panel.getByRole('radio', { name: /^Time 2\b/ });
  const fifth = panel.getByRole('radio', { name: /^Time 5\b/ });
  const statusFor = (guest: string, status: string) => guests.getByRole('listitem')
    .filter({ hasText: `${guest}@example.test` }).getByText(status, { exact: true });
  const receivesPointer = (control: Locator) => control.evaluate(node => {
    const { left, top, width, height } = node.getBoundingClientRect();
    return node.contains(node.ownerDocument.elementFromPoint(left + width / 2, top + height / 2));
  });

  await expect(calendar).toBeInViewport();
  await expect(choose).toBeDisabled();
  await expect(choose).toBeInViewport();
  await expect(second).toHaveAccessibleName(/4 of 7 available/);
  await expect(fifth).toHaveAccessibleName(/4 of 7 available/);
  await second.press('Space');
  await expect(second).toBeChecked();
  await expect(second).toBeFocused();
  await expect(choose).toBeEnabled();
  await expect(choose).toBeInViewport();
  await expect(decision.getByText('Choosing a time closes voting.', { exact: false })).toBeInViewport();
  await expect(guests.getByRole('status')).toHaveText('Time 2 · 4 available · 2 unavailable · 1 awaiting reply');
  await expect(statusFor('sam', 'Available')).toBeVisible();
  await expect(statusFor('jules', 'Unavailable')).toBeVisible();
  await expect(statusFor('jo', 'Unavailable')).toBeVisible();
  await expect(statusFor('ari', 'Awaiting reply')).toBeVisible();

  expect(await page.evaluate(() => window.__app.rpcCallCount('reception.availability_poll.link'))).toBe(0);
  const sam = guests.getByRole('listitem').filter({ hasText: 'sam@example.test' });
  await sam.getByRole('button', { name: 'Replace private link for sam@example.test', exact: true }).press('Enter');
  const replace = sam.getByRole('button', { name: 'Replace link', exact: true });
  await expect(replace).toBeFocused();
  await expect.poll(() => receivesPointer(replace)).toBe(true);
  await replace.press('Enter');
  const link = sam.getByRole('textbox', { name: 'Private link', exact: true });
  await expect(link).toHaveValue(MASKED_LINK);
  await expect(link).toBeFocused();
  await expect.poll(() => receivesPointer(link)).toBe(true);
  await showSecretLink(link, sam.getByRole('button', { name: 'Show the link for sam@example.test', exact: true }));
  await expect(link).toHaveValue('https://poll.example.test/reception/poll/sam-layout-fixture');

  await fifth.press('Space');
  await expect(fifth).toBeFocused();
  await expect(fifth).toBeChecked();
  await expect(choose).toBeInViewport();
  await expect(guests.getByRole('status')).toHaveText('Time 5 · 4 available · 2 unavailable · 1 awaiting reply');
  await expect(statusFor('sam', 'Unavailable')).toBeVisible();
  await expect(statusFor('jules', 'Available')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(fifth).toBeChecked();
  await expect(fifth).toBeFocused();
  await expect(statusFor('ari', 'Awaiting reply')).toBeVisible();

  // Compare without losing a private link or committing the choice.
  await panel.getByRole('button', { name: 'Compare guests' }).click();
  const compare = guests.getByRole('button', { name: /^Show replies for Time 2/ });
  await expect(guests.getByRole('heading', { name: 'Guest responses' })).toBeFocused();
  await expect(compare).toBeInViewport();
  await compare.press('Enter');
  await expect(compare).toBeFocused();
  await expect(second).toBeChecked();
  await expect(statusFor('jules', 'Unavailable')).toBeVisible();
  await expect(sam.getByRole('img', { name: /^Time 2 .*Available$/ })).toBeVisible();
  await expect(sam.getByRole('img', { name: /^Time 5 .*Unavailable$/ })).toBeVisible();
  await expect(link).toHaveValue('https://poll.example.test/reception/poll/sam-layout-fixture');
  await guests.getByRole('button', { name: /^Show replies for Time 5/ }).click();
  await expect(statusFor('jules', 'Available')).toBeVisible();
  await guests.getByRole('button', { name: 'Back to times' }).click();
  await expect(panel.getByRole('heading', { name: 'Offered times' })).toBeFocused();
  await expect(decision).toContainText(/Time 5 · Tue, Dec 15/);
  await expect(decision).toContainText('4 available · 2 unavailable · 1 awaiting reply');
  await expect(choose).toBeInViewport();
  await expect(calendar).toBeInViewport();

  const refresh = panel.getByRole('button', { name: 'Refresh responses', exact: true });
  await refresh.press('Enter');
  await expect(guests.getByRole('status')).toHaveText('Time 5 · 5 available · 2 unavailable · 0 awaiting reply');
  await expect(statusFor('ari', 'Available')).toBeVisible();
  await expect(fifth).toBeChecked();
  await expect(refresh).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('reception.availability_poll.choose'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('reception.availability_poll.link'))).toBe(1);
});

test('collects private replies and carries a chosen time through the Calendar editor and save recovery', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-27T16:00Z'));
  const db = new Database(':memory:');
  const now = () => Date.parse('2026-11-27T16:00Z');
  const getPepper = () => Buffer.alloc(32, 2);
  let publicOrigin = '';
  const polls = createReceptionAvailabilityPolls({
    db, creations: createCalendarEventCreationStore(db), codec: createPreapprovalCodec(() => Buffer.alloc(32, 5)),
    getPepper, shareBaseUrl: () => publicOrigin, now,
  });
  ensureReceptionSchema(db);
  const registry = createPublicEndpointRegistryStore(db);
  const limiter = createReceptionRateLimiter({ db });
  const cache = createReceptionRegistryCache();
  const serve = createReceptionPortHandler({ availabilityPolls: polls, getPepper, now,
    getStore: () => registry, getCache: () => cache, getRateLimiter: () => limiter,
  });
  const server = createServer((req, res) => {
    void serve(req, res).catch(() => { res.writeHead(500); res.end(); });
  });
  let checks = 0;
  const fixture = await installCalendarRecoveryFixture(page, async (method, args) => {
    if (method === 'reception.availability_poll.list') return { result: await polls.list() };
    if (method === 'reception.availability_poll.get') return { result: await polls.get(String(args.poll_id)) };
    if (method === 'reception.availability_poll.create') return { result: await polls.create(args as unknown as AvailabilityPollCreateInput) };
    if (method === 'reception.availability_poll.link') return { result: polls.link(String(args.poll_id), String(args.invite_id)) };
    if (method === 'reception.availability_poll.choose') {
      return { result: await polls.choose(args as unknown as AvailabilityPollChooseInput, async () => { checks++; }) };
    }
    if (method === 'reception.availability_poll.draft') return { result: await polls.reopenDraft(String(args.poll_id)) };
  });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No Reception test listener');
    publicOrigin = `http://127.0.0.1:${address.port}`;
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple&review_clock=browser#reception/endpoints`);
    const manage = page.getByRole('navigation', { name: 'Manage Reception' });
    await manage.getByRole('link', { name: 'Availability polls', exact: true }).click();
    await page.getByRole('link', { name: 'New poll', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Availability polls', exact: true });
    await panel.getByLabel('Meeting title').fill('Design review');
    await panel.getByLabel('Guest emails').fill('ada@example.test\nsam@example.test');
    await panel.getByLabel('Time 1', { exact: true }).fill('2026-11-29T10:00');
    await panel.getByLabel('Time 2', { exact: true }).fill('2026-11-30T11:00');
    await panel.getByRole('button', { name: 'Create poll', exact: true }).click();
    await expect(panel.getByRole('heading', { name: 'Design review' })).toBeVisible();
    await expect(panel).toContainText('0 of 2 replied');
    const invite = async (email: string) => {
      const item = panel.getByRole('listitem').filter({ hasText: email });
      await item.getByRole('button', { name: `Get private link for ${email}` }).press('Enter');
      const link = item.getByLabel('Private link', { exact: true });
      await showSecretLink(link, item.getByRole('button', { name: `Show the link for ${email}`, exact: true }));
      await expect(link).toHaveValue(/\/reception\/poll\//);
      const url = new URL(await link.inputValue());
      expect(url.origin).toBe(publicOrigin);
      return url;
    };
    const ada = await invite('ada@example.test'), sam = await invite('sam@example.test');
    expect(ada.href).not.toBe(sam.href);
    for (const link of [ada, sam]) {
      const visitor = await page.context().newPage();
      try {
        await visitor.goto(link.href);
        await expect(visitor.getByRole('heading', { name: 'Design review' })).toBeVisible();
        await expect(visitor.locator('main')).not.toContainText('@example.test');
        await expect(visitor.getByText('Your response is saved', { exact: false })).toHaveCount(0);
        await visitor.getByRole('checkbox', { name: /Mon, Nov 30/ }).check();
        await visitor.getByRole('button', { name: 'Save availability' }).click();
        await expect(visitor.getByRole('status')).toContainText('Your response is saved');
      } finally { await visitor.close(); }
    }
    await panel.getByRole('button', { name: 'Refresh responses' }).click();
    await expect(panel).toContainText('2 of 2 replied');
    const common = panel.getByRole('radio', { name: /Time 2.*Everyone can make it/ });
    await common.check();
    await panel.getByRole('button', { name: 'Choose time and review event' }).click();

    const editor = page.locator('[data-calendar-create-form]');
    await expect(editor.getByLabel('Title', { exact: true })).toHaveValue('Design review');
    await expect(editor.getByLabel('Starts', { exact: true })).toHaveValue('2026-11-30T11:00');
    await expect(editor.getByLabel('Ends', { exact: true })).toHaveValue('2026-11-30T11:30');
    await expect(editor.getByLabel('Calendar', { exact: true })).toHaveValue(JSON.stringify(['work', 'primary']));
    await expect(editor.getByRole('region', { name: 'Event guests' })).toContainText('ada@example.test');
    await expect(editor.getByRole('region', { name: 'Event guests' })).toContainText('sam@example.test');
    expect(checks).toBe(1);
    expect(fixture.requests).toHaveLength(0);

    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(panel).toContainText('Time chosen');
    await panel.getByRole('button', { name: 'Review calendar event' }).click();
    await editor.getByLabel('Notes (optional)', { exact: true }).fill('Review the current proposal.');
    fixture.loseNextReply();
    await editor.getByRole('button', { name: 'Create and send invitations' }).click();
    await expect(editor.getByRole('button', { name: 'Check save' })).toBeVisible();
    expect(fixture.providerCalls()).toBe(1);
    await expect(editor.locator('[data-calendar-recovery-status]')).toContainText('Its original request is kept in this tab');
    await page.reload();
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.getByRole('region', { name: 'Unfinished calendar events' }).getByRole('button', { name: 'Resume draft' }).click();
    await expect(editor.getByLabel('Notes (optional)', { exact: true })).toHaveValue('Review the current proposal.');
    await editor.getByRole('button', { name: 'Check save' }).click();
    await expect(page.locator('.calendar-event')).toContainText('Design review');
    expect(fixture.requests).toHaveLength(2);
    expect(fixture.requests[1]).toEqual(fixture.requests[0]);
    expect(fixture.requests[0]).toMatchObject({
      creation_id: (await polls.list()).polls[0]!.poll_id,
      start_at: Date.parse('2026-11-30T19:00Z'), end_at: Date.parse('2026-11-30T19:30Z'),
      guests: [{ email: 'ada@example.test' }, { email: 'sam@example.test' }], send_invitations: true,
    });
    expect(fixture.providerCalls()).toBe(1);
  } finally {
    if (server.listening) await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    await fixture.dispose();
    db.close();
  }
});

test('starts a poll in Calendar and requires a fresh review before moving the original meeting', async ({ page }) => {
  const now = () => Date.parse('2026-11-27T16:00Z');
  await page.clock.setFixedTime(new Date(now()));
  const db = new Database(':memory:');
  const polls = createReceptionAvailabilityPolls({
    db, creations: createCalendarEventCreationStore(db), codec: createPreapprovalCodec(() => Buffer.alloc(32, 5)),
    getPepper: () => Buffer.alloc(32, 2), shareBaseUrl: () => 'https://poll.example.test', now,
  });
  const guests = [{ email: 'ada@example.test' }, { email: 'sam@example.test' }];
  const movedTo = { start_at: Date.parse('2026-11-29T18:00Z'), end_at: Date.parse('2026-11-29T19:00Z') };
  let current: CalendarEventSnapshot, created: AvailabilityPollCreateInput | undefined;
  const writes: Parameters<AvailabilityPollRescheduleCalendar['save']>[] = [];
  const calendar: AvailabilityPollRescheduleCalendar = {
    verifyCreate: async () => {},
    async review() {
      const { record_id, summary, start_at, end_at, timezone } = current.event;
      return { expected_version: current.resource_version, record_id, summary, current: { start_at, end_at, timezone },
        guests: current.availability_poll!.guests };
    },
    async save(original, time, version) {
      if (version !== current.resource_version) throw new RpcError('resource_changed', 'The original meeting changed. Review it again.', 409);
      writes.push([original, time, version]);
      current = { ...current, event: { ...current.event, ...time }, resource_version: 'meeting-v3' };
    },
  };
  const fixture = await installCalendarRecoveryFixture(page, async (method, args) => {
    if (method === 'collection.calendar.event.get' && args.source_id === current?.event.source_id) return { result: current };
    if (method === 'reception.availability_poll.list') return { result: await polls.list() };
    if (method === 'reception.availability_poll.get') return { result: await polls.get(String(args.poll_id)) };
    if (method === 'reception.availability_poll.create') {
      created = args as unknown as AvailabilityPollCreateInput;
      return { result: await polls.create(created, calendar) };
    }
    if (method === 'reception.availability_poll.choose') {
      return { result: await polls.choose(args as unknown as AvailabilityPollChooseInput, async () => {
        throw new Error('A reschedule poll uses the original meeting’s calendar.');
      }, calendar) };
    }
    if (method === 'reception.availability_poll.draft') return { result: await polls.reopenDraft(String(args.poll_id), calendar) };
    if (method === 'reception.availability_poll.reschedule') {
      return { result: await polls.reschedule(args as unknown as AvailabilityPollRescheduleInput, calendar) };
    }
  });
  try {
    const start = Date.parse('2026-11-28T17:00Z');
    const { snapshot } = await fixture.seed({ summary: 'Design review', start_at: start,
      end_at: start + 3_600_000, timezone: 'America/Los_Angeles' });
    current = { ...snapshot, availability_poll: { guests }, provider_verified: true, editable: true };
    const eventHref = calendarEventContextHref({ slug: 'work', recordId: snapshot.event.record_id });
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple&review_clock=browser${eventHref}`);
    await expect(page.locator('.calendar-event')).toContainText('Design review');
    await page.locator('.calendar-event-more summary').click();
    await page.getByRole('button', { name: 'Reschedule with a poll', exact: true }).click();

    const panel = page.getByRole('region', { name: 'Availability polls', exact: true });
    await expect(panel.getByLabel('Meeting title')).toHaveValue('Design review');
    await expect(panel.getByLabel('Guest emails')).toHaveValue('ada@example.test\nsam@example.test');
    await expect(panel.getByLabel('Duration in minutes')).toHaveValue('60');
    await panel.getByLabel('Time 1', { exact: true }).fill('2026-11-29T10:00');
    await panel.getByLabel('Time 2', { exact: true }).fill('2026-11-30T11:00');
    await panel.getByRole('button', { name: 'Create poll', exact: true }).click();
    await expect(panel.getByRole('heading', { name: 'Design review' })).toBeVisible();
    expect(created).toMatchObject({
      guests, times: [movedTo, { start_at: Date.parse('2026-11-30T19:00Z'), end_at: Date.parse('2026-11-30T20:00Z') }],
      reschedule: { source_id: snapshot.event.source_id, expected_version: snapshot.resource_version,
        calendar: { slug: 'work', calendar_id: snapshot.event.calendar_id, incarnation: snapshot.incarnation } },
    });
    await expect(panel.getByLabel('Calendar for invitations')).toHaveCount(0);
    await panel.getByRole('radio', { name: /Time 1/ }).check();
    await panel.getByRole('button', { name: 'Choose time and review change' }).click();
    const review = panel.getByRole('region', { name: 'Review meeting change' });
    await expect(review.getByRole('heading')).toBeFocused();
    await expect(review).toContainText('Sat, Nov 28');
    await expect(review).toContainText('Sun, Nov 29');
    await expect(review).toContainText('sam@example.test');
    expect(writes).toHaveLength(0);

    current = { ...current, resource_version: 'meeting-v2', availability_poll: { guests: [{ email: 'cora@example.test' }] },
      event: { ...current.event, summary: 'Design review with Cora' } };
    await review.getByRole('button', { name: 'Update meeting and notify guests' }).click();
    await expect(panel.getByRole('alert')).toContainText('The original meeting changed');
    expect(writes).toHaveLength(0);
    await panel.getByRole('button', { name: 'Review meeting change' }).click();
    await expect(review).toContainText('Design review with Cora');
    await expect(review).toContainText('The guest list changed');
    await expect(review).toContainText('cora@example.test');
    await review.getByRole('button', { name: 'Update meeting and notify guests' }).click();
    await expect(panel.getByText('Saved for the original meeting.', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Open calendar event' }).click();
    await expect(page.locator('.calendar-event')).toContainText('Design review with Cora');
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject([{ source_id: snapshot.event.source_id }, movedTo, 'meeting-v2']);
    expect(fixture.requests).toHaveLength(0);
  } finally {
    await fixture.dispose();
    db.close();
  }
});

test('returns to a filtered poll on page two with fresh replies and recovers an interrupted read', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.clock.setFixedTime(new Date('2026-12-15T16:00Z'));
  await page.addInitScript(() => {
    const first = Date.UTC(2026, 11, 17, 18);
    const poll = (i: number): AvailabilityPoll => ({
      poll_id: 'poll-' + i, title: 'Design review ' + i, timezone: 'America/Los_Angeles',
      status: 'open', created_at: first - 86_400_000, expires_at: first, revision: 1, chosen: null,
      times: [first, first + 86_400_000].map(start_at => ({ start_at, end_at: start_at + 1_800_000, available_count: 0 })),
      guests: [{ email: 'sam@example.test', invite_id: 'inv-' + i, link_version: 0, available_times: null }],
    });
    const selected = poll(31);
    let reads = 0;
    Object.assign(window, { __connectionsFixture: async (method: string, args?: { cursor?: string; poll_id?: string }) => {
      if (method === 'reception.availability_poll.list') {
        if (!args?.cursor) return { result: {
          polls: Array.from({ length: 30 }, (_, i) => poll(i + 1)), next_cursor: 'after-30',
        } };
        if (args.cursor !== 'after-30') throw Error('Unexpected poll cursor');
        if (++reads === 2) return { error: { code: 'timeout', message: 'Interrupted second page.' } };
        return { result: { polls: [selected], next_cursor: null } };
      }
      if (method === 'reception.availability_poll.get' && args?.poll_id === selected.poll_id) {
        selected.guests[0]!.available_times = [];
        selected.revision++;
        return { result: selected };
      }
      if (method === 'reception.availability_poll.close' && args?.poll_id === selected.poll_id) {
        selected.status = 'closed';
        return { result: selected };
      }
      if (method === 'collection.calendar.event.destinations') return { result: { destinations: [], unavailable: [] } };
    } });
  });
  await page.goto(HARNESS_URL + '?journey=verification&review_clock=browser#reception/polls');
  const panel = page.getByRole('region', { name: 'Availability polls', exact: true });
  const search = panel.getByRole('searchbox', { name: 'Search polls' });
  const status = panel.getByRole('combobox', { name: 'Poll status' });
  const target = panel.getByRole('link', { name: 'Design review 31', exact: true });
  const directory = panel.getByRole('link', { name: 'Availability polls', exact: true });
  await search.fill('31 design');
  await expect(panel).toContainText('No matches in the loaded polls');
  await status.selectOption('open');
  await panel.getByRole('button', { name: 'Load more' }).click();
  await expect(target).toBeFocused();
  await expect(panel.getByRole('listitem')).toHaveCount(1);
  await expect(panel.getByRole('listitem')).toContainText('0 of 1 replied');
  await search.fill('REVIEW design');
  await target.click();
  await expect(panel).toContainText('None of the times work');
  await page.goBack();
  await expect(panel.getByRole('alert')).toBeVisible();
  await panel.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(panel.getByRole('listitem').filter({ hasText: 'Design review 31' })).toContainText('1 of 1 replied');
  await expect(search).toHaveValue('REVIEW design');
  await target.press('Enter');
  await directory.press('Enter');
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(status).toHaveValue('open');

  await target.click();
  await panel.getByRole('button', { name: 'Close poll' }).click();
  await panel.getByRole('button', { name: 'Close poll' }).click();
  await expect(panel).toContainText('Closed');
  await directory.click();
  await expect(search).toBeFocused();
  await expect(target).toHaveCount(0);
  await status.selectOption('closed');
  await expect(panel.getByRole('listitem')).toHaveCount(1);
  await expect(target).toBeVisible();
  await panel.getByRole('button', { name: 'Clear filters' }).click();
  await expect(search).toBeFocused();
  await expect(panel.getByRole('listitem')).toHaveCount(31);
});
