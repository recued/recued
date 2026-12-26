import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import type { SessionSignup, SessionSignupAttendanceInput, SessionSignupCreateInput, SessionSignupMoveInput, SessionSignupPagesInput } from '@recued/contracts';
import { receptionSessionSignupAddress } from '../src/reception/navigation.js';
import { createReceptionSessionSignups, type ReceptionSessionSignups } from '../../../backend/server/src/reception-session-signup.js';
import { createPreapprovalCodec } from '../../../backend/server/src/storage/preapproval-codec.js';
import { ensureReceptionSchema } from '../../../backend/server/src/storage/reception-store.js';
import { createPublicEndpointRegistryStore } from '../../../backend/server/src/storage/public-endpoint-registry-store.js';
import { createReceptionPortHandler } from '../../../backend/server/src/ports/reception/handler.js';
import { createReceptionRateLimiter } from '../../../backend/server/src/ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../../../backend/server/src/ports/reception/registry-cache.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installCalendarRecoveryFixture } from './helpers/calendar-recovery-fixture.js';
import { showSecretLink } from './helpers/secret-link.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 844 }, timezoneId: 'America/New_York' });

test('lets a guest cancel a session seat and frees it for the first person on the waitlist', async ({ page, context }) => {
  const now = () => Date.parse('2026-12-02T16:00:00Z');
  const db = new Database(':memory:');
  const getPepper = () => Buffer.alloc(32, 2);
  let origin = '';
  let signups: ReceptionSessionSignups;
  const publishIds: string[] = [];
  let losePublishReply = true;
  const calendar = await installCalendarRecoveryFixture(page, async (method, args) => {
    const id = String(args.signup_id);
    switch (method) {
      case 'reception.session_signup.events': return { result: signups.events(args) };
      case 'reception.session_signup.list': return { result: await signups.list() };
      case 'reception.session_signup.get': return { result: await signups.get(id) };
      case 'reception.session_signup.create': {
        const input = args as unknown as SessionSignupCreateInput;
        publishIds.push(input.request_id);
        const result = await signups.create(input);
        if (losePublishReply) {
          losePublishReply = false;
          return { error: { code: 'timeout', message: 'The publish reply was lost.' } };
        }
        return { result };
      }
      case 'reception.session_signup.release': return { result: await signups.release(id, String(args.reservation_id)) };
      case 'reception.session_signup.set_attendance': return { result: await signups.setAttendance(args as unknown as SessionSignupAttendanceInput) };
      case 'reception.session_signup.offer_next': return { result: await signups.offerNext(id, String(args.waitlist_id)) };
      case 'reception.session_signup.close': return { result: await signups.close(id) };
    }
  }, { local: true });
  signups = createReceptionSessionSignups({
    db, getPepper, now, shareBaseUrl: () => origin, isPaused: () => false, calendar: calendar.signupCalendar,
    codec: createPreapprovalCodec(() => Buffer.alloc(32, 5)),
  });
  ensureReceptionSchema(db);
  const registry = createPublicEndpointRegistryStore(db);
  const limiter = createReceptionRateLimiter({ db });
  const cache = createReceptionRegistryCache();
  const serve = createReceptionPortHandler({ sessionSignups: signups, getPepper, now,
    getStore: () => registry, getCache: () => cache, getRateLimiter: () => limiter,
  });
  const server = createServer((req, res) => { void serve(req, res).catch(() => { res.writeHead(500); res.end(); }); });
  try {
    const event = await calendar.seed({ summary: 'Internal training & review', description: 'Staff-only details',
      start_at: Date.parse('2026-12-04T18:00:00Z'), end_at: Date.parse('2026-12-04T19:00:00Z'), timezone: 'America/Los_Angeles' });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No public Reception listener');
    origin = `http://127.0.0.1:${address.port}`;
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#reception/endpoints`);
    await page.getByRole('navigation', { name: 'Manage Reception' }).getByRole('link', { name: 'Session sign-ups' }).click();
    const panel = page.getByRole('region', { name: 'Session sign-ups' });
    await panel.getByRole('button', { name: 'New session sign-up' }).click();
    const eventPicker = panel.getByRole('combobox', { name: 'Event', exact: true });
    await expect(eventPicker).toContainText('Internal training & review');
    await eventPicker.selectOption(event.snapshot.event.source_id);
    await panel.getByLabel('Public title').fill('Saturday training');
    await panel.getByLabel('Seats', { exact: true }).fill('1');
    await panel.getByRole('button', { name: 'Review public page' }).click();
    await expect(panel).toContainText('America/Los_Angeles');
    expect(publishIds).toEqual([]);
    await panel.getByRole('button', { name: 'Publish sign-up' }).click();
    await expect(panel.getByRole('alert')).toBeVisible();
    await panel.getByRole('button', { name: 'Publish sign-up' }).click();
    await expect(panel.getByRole('heading', { name: 'Saturday training' })).toBeVisible();
    await expect(panel).toContainText('0 of 1 seats reserved');
    expect(publishIds).toHaveLength(2);
    expect(publishIds[0]).toBe(publishIds[1]);
    const rosterTab = panel.getByRole('tab', { name: /^Roster/ });
    const waitlistTab = panel.getByRole('tab', { name: /^Waitlist/ });
    const manage = panel.getByRole('tab', { name: 'Manage' });
    await panel.getByRole('button', { name: 'Share sign-up' }).click();
    await expect(manage).toBeFocused();
    const share = await panel.getByLabel('Share link').inputValue();
    await rosterTab.click();
    expect(new URL(share).origin).toBe(origin);

    const visitor = await context.newPage();
    try {
      await visitor.goto(share);
      await expect(visitor.getByRole('heading', { name: 'Saturday training' })).toBeVisible();
      await expect(visitor.locator('main')).not.toContainText('Staff-only details');
      await visitor.getByLabel('Name', { exact: true }).fill('Ada Smith');
      await visitor.getByLabel('Email', { exact: true }).fill('ada@example.test');
      await visitor.getByRole('button', { name: 'Reserve one seat' }).click();
      await expect(visitor.getByRole('status')).toHaveText('Your seat is reserved.');
      const receipt = visitor.url();
      await panel.getByRole('button', { name: 'Refresh roster' }).click();
      await expect(panel).toContainText('1 of 1 seats reserved');
      await expect(panel.getByRole('list', { name: 'Reservations' })).toContainText('ada@example.test');
      await visitor.goto(share);
      await expect(visitor.getByRole('status')).toHaveText('All seats are reserved.');
      await expect(visitor.locator('main')).not.toContainText('ada@example.test');

      const join = async (name: string, email: string) => {
        await visitor.goto(share);
        await visitor.getByLabel('Name', { exact: true }).fill(name);
        await visitor.getByLabel('Email', { exact: true }).fill(email);
        await visitor.getByRole('button', { name: 'Join waitlist' }).click();
        await expect(visitor.getByRole('status')).toHaveText('You’re on the waitlist.');
      };
      await join('Blair Jones', 'blair@example.test');
      await join('Casey Kay', 'casey@example.test');
      await panel.getByRole('button', { name: 'Refresh roster' }).click();
      const search = panel.getByRole('searchbox', { name: 'Find a guest' });
      await search.fill('Ada');
      await rosterTab.press('ArrowRight');
      await expect(waitlistTab).toBeFocused();
      const waiting = panel.getByRole('list', { name: 'Waiting guests' });
      await expect(waiting.getByRole('listitem')).toHaveText([/Blair Jones/, /Casey Kay/]);
      await expect(waiting.getByRole('button', { name: 'Offer next seat' })).toHaveCount(0);
      await visitor.goto(receipt);
      const cancel = visitor.getByRole('link', { name: 'Cancel my reservation', exact: true });
      await cancel.click();
      await expect(visitor.getByRole('heading', { name: 'Cancel your reservation?', exact: true })).toBeVisible();
      await expect(visitor.locator('main')).toContainText('Saturday training');
      await expect(visitor.locator('main')).toContainText('America/Los_Angeles');
      await visitor.getByRole('link', { name: 'Keep my reservation', exact: true }).click();
      await expect(visitor).toHaveURL(receipt);
      await expect(visitor.getByRole('status')).toHaveText('Your seat is reserved.');
      await cancel.click();
      await visitor.getByRole('button', { name: 'Confirm cancellation', exact: true }).click();
      await expect(visitor).toHaveURL(receipt);
      await expect(visitor.getByRole('status')).toHaveText('Your seat has been released.');
      await expect(cancel).toHaveCount(0);
      await panel.getByRole('button', { name: 'Refresh roster' }).click();
      await expect(panel).toContainText('0 of 1 seats reserved');
      await expect(panel.getByText('Waitlist priority')).toBeVisible();
      await expect(waitlistTab).toHaveAttribute('aria-selected', 'true');
      await visitor.goto(share);
      await expect(visitor.getByRole('button', { name: 'Join waitlist' })).toBeVisible();
      await waiting.getByRole('button', { name: 'Offer next seat' }).click();
      const held = panel.getByRole('list', { name: 'Held seats' });
      await expect(held.getByRole('button', { name: 'Copy claim link' })).toBeFocused();
      const claim = await showSecretLink(held.getByLabel('Claim link for Blair Jones'),
        held.getByRole('button', { name: 'Show the link for Blair Jones', exact: true }));
      await expect(waiting.getByRole('listitem')).toHaveText([/Casey Kay/]);
      await expect(waiting.getByRole('button', { name: 'Offer next seat' })).toHaveCount(0);
      await visitor.goto(claim);
      await expect(visitor.getByRole('status')).toHaveText('A seat is held for you.');
      await visitor.getByRole('button', { name: 'Claim this seat' }).click();
      await expect(visitor.getByRole('status')).toHaveText('Your seat is reserved.');
      await panel.getByRole('button', { name: 'Refresh roster' }).click();
      await expect(panel).toContainText('1 of 1 seats reserved');
      await expect(held).toHaveCount(0);
      await expect(waiting.getByRole('listitem')).toHaveText([/Casey Kay/]);
      await expect(waiting.getByRole('button', { name: 'Offer next seat' })).toHaveCount(0);
      await rosterTab.click();
      await expect(search).toHaveValue('Ada');
      await search.clear();
      await expect(panel.getByRole('list', { name: 'Reservations' })).toContainText('blair@example.test');
      await manage.click();
      await panel.getByRole('button', { name: 'Close registration', exact: true }).click();
      await panel.getByRole('button', { name: 'Close registration now' }).click();
      await expect(panel.getByText('Registration closed', { exact: true })).toBeVisible();
      await expect(waitlistTab).toHaveCount(0);
      await expect(panel.getByLabel('Share link')).toHaveCount(0);
      const closed = await visitor.goto(share);
      expect(closed?.status()).toBe(404);

      await search.fill('Casey');
      await expect(panel.getByText('No reservations match this search.')).toBeVisible();
      await expect(search).toBeFocused();
      await search.fill('BLAIR JONES');
      const roster = panel.getByRole('list', { name: 'Reservations' });
      await expect(roster.getByRole('listitem')).toHaveCount(1);
      await search.fill('@example.test');
      await expect(roster).toContainText('blair@example.test');
      await expect(panel.getByText('0 of 1 reserved guests checked in', { exact: true })).toBeVisible();
      await roster.getByRole('button', { name: /^Check in for Blair Jones/u }).click();
      const undo = roster.getByRole('button', { name: /^Undo check-in for Blair Jones/u });
      await expect(undo).toBeFocused();
      await expect(search).toHaveValue('@example.test');
      await expect(panel.getByText('1 of 1 reserved guests checked in', { exact: true })).toBeVisible();

      await page.reload();
      await expect(panel.getByText('1 of 1 reserved guests checked in', { exact: true })).toBeVisible();
      await undo.click();
      await expect(panel.getByText('0 of 1 reserved guests checked in', { exact: true })).toBeVisible();
      await expect(panel.getByText(/1 of 1 seats reserved/u)).toBeVisible();
      await roster.getByRole('button', { name: /^Release seat for Blair Jones/u }).click();
      await panel.getByRole('button', { name: 'Release this seat', exact: true }).click();
      await expect(panel).toContainText('0 of 1 seats reserved');
    } finally { await visitor.close(); }
  } finally {
    if (server.listening) await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
    await calendar.dispose();
    db.close();
  }
});

test('moves a reservation from its roster and can retry a lost reply', async ({ page }) => {
  const db = new Database(':memory:');
  const now = () => Date.parse('2026-12-02T16:00:00Z');
  let service: ReceptionSessionSignups;
  let loseReply = true;
  const received: SessionSignupMoveInput[] = [];
  const calendar = await installCalendarRecoveryFixture(page, async (method, args) => {
    if (method === 'reception.session_signup.list') return { result: await service.list(typeof args.cursor === 'string' ? args.cursor : undefined) };
    if (method === 'reception.session_signup.get') return { result: await service.get(args.signup_id) };
    if (method !== 'reception.session_signup.move') return;
    const input = args as unknown as SessionSignupMoveInput;
    received.push(input);
    const result = await service.move(input);
    if (loseReply) {
      loseReply = false;
      return { error: { code: 'timeout', message: 'The move reply was lost.' } };
    }
    return { result };
  }, { local: true });
  try {
    service = createReceptionSessionSignups({
      db, now, getPepper: () => Buffer.alloc(32, 2), codec: createPreapprovalCodec(() => Buffer.alloc(32, 5)),
      calendar: calendar.signupCalendar, shareBaseUrl: () => 'https://reception.example.test', isPaused: () => false,
    });
    const publish = async (title: string, date: string) => {
      const start_at = Date.parse(date);
      const { slug, snapshot } = await calendar.seed({ summary: title, start_at, end_at: start_at + 3_600_000,
        timezone: 'America/Los_Angeles' });
      return service.create({ request_id: randomUUID(), title, capacity: 1, event: { slug, source_id: snapshot.event.source_id,
        record_id: snapshot.record.record_id, incarnation: snapshot.incarnation!, version: snapshot.resource_version } });
    };
    const source = await publish('Wednesday training', '2026-12-02T18:00:00Z');
    const destination = await publish('Saturday training', '2026-12-05T18:00:00Z');
    const key = new URL(source.share_url!).searchParams.get('t')!;
    const form = await service.page(source.signup_id, key);
    const saved = service.reserve(source.signup_id, key, form!.proof!, 'Ada Smith', 'ada@example.test');
    if (saved.kind !== 'confirmed') throw new Error('Expected Ada to have a reservation.');

    await page.goto(HARNESS_URL + '?journey=verification&server_profiles=multiple' + receptionSessionSignupAddress(source.signup_id));
    const panel = page.getByRole('region', { name: 'Session sign-ups' });
    const move = panel.getByRole('button', { name: /^Move reservation for Ada Smith/u });
    const picker = panel.getByRole('combobox', { name: 'Destination session' });
    const confirm = panel.getByRole('button', { name: 'Confirm move' });
    await move.click();
    await expect(picker).toBeFocused();
    await expect(confirm).toBeDisabled();
    await picker.selectOption(destination.signup_id);
    await expect(panel).toContainText('1 seat available');
    await expect(panel.locator('.signup-card')).toContainText('America/Los_Angeles');
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(move).toBeFocused();
    expect(received).toHaveLength(0);
    expect((await service.get(source.signup_id)).reserved).toBe(1);

    await move.click();
    await picker.selectOption(destination.signup_id);
    await confirm.click();
    await expect(panel.getByRole('alert')).toBeVisible();
    await expect(picker).toHaveValue(destination.signup_id);
    await confirm.click();
    const moved = panel.getByRole('link', { name: 'Open destination roster' });
    await expect(moved).toBeFocused();
    await expect(panel).toContainText('Ada Smith moved to Saturday training.');
    await expect(panel).toContainText('0 of 1 seats reserved');
    expect(received).toHaveLength(2);
    expect(received[0]).toEqual(received[1]);
    await moved.click();
    await expect(panel.getByRole('heading', { name: 'Saturday training' })).toBeVisible();
    await expect(panel.getByRole('list', { name: 'Reservations' }).getByRole('listitem')).toHaveCount(1);
    await expect(panel).toContainText('ada@example.test');
    expect(await service.receipt(source.signup_id, saved.receipt)).toMatchObject({ title: 'Saturday training', moved: true });
  } finally { await calendar.dispose(); db.close(); }
});

test('publishes one guest link, registers by date, and updates the same link', async ({ page, context }) => {
  const db = new Database(':memory:');
  const now = () => Date.parse('2026-12-02T16:00:00Z');
  const getPepper = () => Buffer.alloc(32, 2);
  let origin = '';
  let signups: ReceptionSessionSignups;
  const calendar = await installCalendarRecoveryFixture(page, async (method, args) => {
    if (method === 'reception.session_signup.list') return { result: await signups.list(typeof args.cursor === 'string' ? args.cursor : undefined) };
    if (method === 'reception.session_signup.pages') return { result: await signups.pages(args as unknown as SessionSignupPagesInput) };
    if (method === 'reception.session_signup.get') return { result: await signups.get(args.signup_id) };
  }, { local: true });
  signups = createReceptionSessionSignups({
    db, now, getPepper, calendar: calendar.signupCalendar, shareBaseUrl: () => origin, isPaused: () => false,
    codec: createPreapprovalCodec(() => Buffer.alloc(32, 5)),
  });
  ensureReceptionSchema(db);
  const registry = createPublicEndpointRegistryStore(db);
  const cache = createReceptionRegistryCache();
  const limiter = createReceptionRateLimiter({ db });
  const handler = createReceptionPortHandler({ sessionSignups: signups, getPepper, now,
    getStore: () => registry, getCache: () => cache, getRateLimiter: () => limiter });
  const server = createServer((req, res) => { void handler(req, res).catch(() => { res.writeHead(500); res.end(); }); });
  const publish = async (title: string, day: number) => {
    const start_at = Date.UTC(2026, 11, day, 18);
    const { slug, snapshot } = await calendar.seed({
      summary: 'Private calendar title', description: 'Private calendar notes', start_at,
      end_at: start_at + 3_600_000, timezone: 'America/Los_Angeles',
    });
    return signups.create({ request_id: randomUUID(), title, capacity: 1, event: { slug, source_id: snapshot.event.source_id,
      record_id: snapshot.record.record_id, incarnation: snapshot.incarnation!, version: snapshot.resource_version } });
  };
  const visitor = await context.newPage();
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No public Reception listener');
    origin = 'http://127.0.0.1:' + address.port;
    const first = await publish('First Saturday', 5);
    const second = await publish('Second Saturday', 12);
    const third = await publish('Third Saturday', 19);
    await publish('Fourth Saturday', 26);
    const key = new URL(first.share_url!).searchParams.get('t')!;
    const initial = await signups.page(first.signup_id, key);
    expect(signups.reserve(first.signup_id, key, initial!.proof!, 'Original guest', 'original@example.test').kind).toBe('confirmed');

    await page.goto(HARNESS_URL + '?journey=verification&server_profiles=multiple#reception/endpoints');
    await page.getByRole('navigation', { name: 'Manage Reception' }).getByRole('link', { name: 'Session sign-ups' }).click();
    await page.getByRole('button', { name: 'Shared sign-up pages' }).click();
    const dialog = page.getByRole('dialog', { name: 'Shared sign-up pages' });
    await dialog.getByRole('button', { name: 'New sign-up page' }).click();
    await dialog.getByLabel('Public title').fill('Winter workshop');
    for (const title of [first.title, second.title, third.title]) {
      await dialog.getByRole('checkbox', { name: new RegExp(title, 'u') }).check();
    }
    await dialog.getByRole('button', { name: 'Review dates' }).click();
    await expect(dialog.getByRole('list', { name: 'Dates guests will see' }).getByRole('listitem'))
      .toHaveText([/First Saturday.*America\/Los_Angeles/u, /Second Saturday/u, /Third Saturday/u]);
    expect(await signups.pages({ action: 'list' })).toMatchObject({ pages: [] });
    await dialog.getByRole('button', { name: 'Publish page' }).click();
    await expect(dialog.getByText('Sign-up page published.')).toBeVisible();
    const share = await dialog.getByLabel('Share link').inputValue();

    const response = await visitor.goto(share);
    expect(response?.headers()['referrer-policy']).toBe('no-referrer');
    const guestMain = visitor.getByRole('main');
    await expect(guestMain.getByRole('heading', { level: 1, name: 'Winter workshop' })).toBeVisible();
    await expect(guestMain.getByRole('heading', { level: 2 })).toHaveText([first.title, second.title, third.title]);
    await expect(guestMain).not.toContainText(/Private calendar|original@example\.test/u);
    const dateRow = (title: string) => guestMain.getByRole('listitem').filter({ has: visitor.getByRole('heading', { name: title }) });
    await expect(dateRow(first.title)).toContainText('Waitlist available');
    await dateRow(first.title).getByRole('link', { name: 'Join waitlist' }).click();
    await visitor.getByLabel('Name', { exact: true }).fill('Blair');
    await visitor.getByLabel('Email', { exact: true }).fill('blair@example.test');
    await visitor.getByRole('button', { name: 'Join waitlist' }).click();
    await expect(visitor.getByRole('status')).toHaveText('You’re on the waitlist.');

    await visitor.goto(share);
    await dateRow(second.title).getByRole('link', { name: 'Reserve a seat' }).click();
    await visitor.getByLabel('Name', { exact: true }).fill('Casey');
    await visitor.getByLabel('Email', { exact: true }).fill('casey@example.test');
    await visitor.getByRole('button', { name: 'Reserve one seat' }).click();
    await expect(visitor.getByRole('status')).toHaveText('Your seat is reserved.');
    const receipt = visitor.url();
    expect((await signups.get(first.signup_id)).waitlist?.entries).toMatchObject([{ email: 'blair@example.test' }]);
    expect((await signups.get(second.signup_id)).reservations).toMatchObject([{ email: 'casey@example.test' }]);

    await visitor.goto(share);
    await dateRow(third.title).getByRole('link', { name: 'Reserve a seat' }).click();
    await visitor.getByLabel('Name', { exact: true }).fill('Dana');
    await visitor.getByLabel('Email', { exact: true }).fill('dana@example.test');
    await dialog.getByRole('button', { name: 'Edit dates' }).click();
    await dialog.getByRole('checkbox', { name: /Third Saturday/u }).uncheck();
    await dialog.getByRole('checkbox', { name: /Fourth Saturday/u }).check();
    await dialog.getByRole('button', { name: 'Review dates' }).click();
    await dialog.getByRole('button', { name: 'Update page' }).click();
    await expect(dialog.getByText('Sign-up page updated.')).toBeVisible();
    await expect(dialog.getByLabel('Share link')).toHaveValue(share);
    await visitor.getByRole('button', { name: 'Reserve one seat' }).click();
    await expect(visitor.getByRole('heading', { name: 'This link is unavailable' })).toBeVisible();
    expect((await signups.get(third.signup_id)).reservations).toEqual([]);

    await visitor.goto(share);
    await expect(guestMain.getByRole('heading', { level: 2 })).toHaveText([first.title, second.title, 'Fourth Saturday']);
    await dialog.getByRole('button', { name: 'Unpublish page' }).click();
    await dialog.getByRole('button', { name: 'Unpublish now' }).click();
    await expect(dialog.getByText('Sign-up page unpublished.')).toBeVisible();
    expect((await visitor.goto(share))?.status()).toBe(404);
    await visitor.goto(receipt);
    await expect(visitor.getByRole('status')).toHaveText('Your seat is reserved.');
  } finally {
    await visitor.close();
    if (server.listening) await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
    await calendar.dispose();
    db.close();
  }
});

test('returns to the selected session across pages and retries an interrupted directory refresh', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.addInitScript(() => {
    const session = (index: number): SessionSignup => ({
      signup_id: 'session-' + index, title: 'Studio group ' + index, status: 'open',
      start_at: Date.UTC(2027, 0, index, 16), end_at: Date.UTC(2027, 0, index, 17), timezone: 'America/Los_Angeles',
      capacity: 8, reserved: 7, available_seats: 1,
    });
    const first = Array.from({ length: 10 }, (_, index) => session(index + 1));
    const selected = session(11);
    let resumes = 0;
    Object.assign(window, { __connectionsFixture: async (method: string, args?: { cursor?: string; signup_id?: string }) => {
      if (method === 'reception.session_signup.list') {
        if (!args?.cursor) return { result: { signups: first, next_cursor: 'after-ten' } };
        if (args.cursor !== 'after-ten') throw Error('Unexpected session cursor');
        if (++resumes === 2) return { error: { code: 'timeout', message: 'Interrupted session read.' } };
        return { result: { signups: [
          { ...session(12), title: 'Print group' }, { ...session(13), available_seats: 0 }, selected,
        ], next_cursor: null } };
      }
      if (method === 'reception.session_signup.get' && args?.signup_id === selected.signup_id) {
        selected.reserved = 6;
        selected.available_seats = 2;
        return { result: { ...selected, share_url: null, waitlist: { entries: [] },
          reservations: Array.from({ length: 6 }, (_, i) => ({
            reservation_id: 'guest-' + i, name: 'Guest ' + i, email: 'guest' + i + '@example.test', reserved_at: 1,
          })),
        } };
      }
    } });
  });
  await page.goto(HARNESS_URL + '?journey=verification#reception/sessions');
  const panel = page.getByRole('region', { name: 'Session sign-ups' });
  const query = panel.getByRole('searchbox', { name: 'Search sessions' });
  const status = panel.getByRole('combobox', { name: 'Registration status' });
  const target = panel.getByRole('link', { name: 'Studio group 11', exact: true });
  await query.fill('studio');
  await status.selectOption('open');
  await panel.getByRole('button', { name: 'More sign-ups' }).click();
  await expect(target).toBeFocused();
  await expect(panel.getByRole('link', { name: 'Print group' })).toHaveCount(0);
  await expect(panel.getByRole('link', { name: 'Studio group 13' })).toHaveCount(0);
  await target.press('Enter');
  // The directory also has this heading. Wait for the roster before going back.
  await expect(panel.getByRole('list', { name: 'Reservations' }).getByRole('listitem')).toHaveCount(6);
  await expect(panel.getByRole('heading', { name: 'Studio group 11' })).toBeVisible();
  await page.goBack();
  await expect(panel.getByRole('alert')).toBeVisible();
  await panel.getByRole('button', { name: 'Refresh sign-ups' }).click();
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(panel.getByRole('listitem').filter({ hasText: 'Studio group 11' })).toContainText('2 seats available');
  await expect(query).toHaveValue('studio');
  await expect(status).toHaveValue('open');

  await target.click();
  await expect(panel.getByRole('list', { name: 'Reservations' })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^(Check in|Move reservation)/ })).toHaveCount(0);
  await panel.getByRole('link', { name: 'All session sign-ups' }).click();
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(query).toHaveValue('studio');
  await expect(status).toHaveValue('open');
  await status.selectOption('waitlist');
  await expect(panel.getByRole('link')).toHaveText(['Studio group 13']);
  await panel.getByRole('button', { name: 'Clear filters' }).click();
  await expect(query).toBeFocused();
  await expect(panel.getByRole('link', { name: 'Print group' })).toBeVisible();
});
