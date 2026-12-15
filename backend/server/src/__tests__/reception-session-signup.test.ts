import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import type { SaveSessionSignupPage, SessionSignupEvent } from '@recued/contracts';
import { createReceptionSessionSignups } from '../reception-session-signup.js';
import { createReceptionPortHandler } from '../ports/reception/handler.js';
import { createReceptionRateLimiter } from '../ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../ports/reception/registry-cache.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { ensureReceptionSchema } from '../storage/reception-store.js';

it('admits one claim for the last seat and replays a guest cancellation across restarts', async () => {
  const at = Date.parse('2026-12-02T15:00:00Z');
  let clock = at;
  let base = '';
  let paused = false;
  const db = new Database(':memory:');
  const getPepper = () => Buffer.alloc(32, 4);
  const event: SessionSignupEvent = {
    slug: 'local', source_id: 'example', record_id: 'cal:example', incarnation: 'calendar-instance', version: 'event-version',
    title: 'Internal title', start_at: at + 86_400_000, end_at: at + 90_000_000, timezone: 'America/Los_Angeles',
  };
  const makeService = () => createReceptionSessionSignups({
    db, getPepper, codec: createPreapprovalCodec(() => Buffer.alloc(32, 3)),
    now: () => clock, shareBaseUrl: () => base, isPaused: () => paused,
    calendar: { read: () => event, list: () => ({ calendars: [{ slug: 'local', name: 'Recued calendar' }],
      calendar: 'local', events: [event], next_offset: null }) },
  });
  let active = makeService();
  ensureReceptionSchema(db);
  const registry = createPublicEndpointRegistryStore(db);
  const limiter = createReceptionRateLimiter({ db });
  const cache = createReceptionRegistryCache();
  const handlerFor = (service: typeof active) => createReceptionPortHandler({
    sessionSignups: service, getPepper, now: () => clock, isPaused: () => paused,
    getStore: () => registry, getCache: () => cache, getRateLimiter: () => limiter,
  });
  let handler = handlerFor(active);
  const server = createServer((req, res) => { void handler(req, res).catch(() => { res.writeHead(500); res.end(); }); });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No Reception listener');
    base = `http://127.0.0.1:${address.port}`;
    const signup = await active.create({ request_id: randomUUID(), title: 'Training <intro>', event, capacity: 1 });
    const url = signup.share_url!;
    const getForm = async () => {
      const page = await fetch(url);
      const html = await page.text();
      const proof = /name="proof" value="([^"]+)"/.exec(html)?.[1];
      if (!proof) throw new Error(`Expected a form, found HTTP ${page.status}`);
      expect(page.headers.get('referrer-policy')).toBe('no-referrer');
      expect(html).toContain('Training &lt;intro&gt;');
      expect(html).not.toContain('Internal title');
      return proof;
    };
    const submit = (proof: string, name: string, email: string, origin = 'null') => fetch(url, {
      method: 'POST', redirect: 'manual',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ proof, name, email }),
    });
    const ada = await getForm();
    const sam = await getForm();
    expect((await submit(ada, 'Ada', 'ada@example.test', 'https://elsewhere.example')).status).toBe(403);
    const attempts = await Promise.all([
      submit(ada, 'Ada', 'ada@example.test'), submit(sam, 'Sam', 'sam@example.test'),
    ]);
    expect(attempts.map(row => row.status).sort()).toEqual([303, 409]);
    const winner = attempts[0]!.status === 303 ? { proof: ada, name: 'Ada', email: 'ada@example.test' }
      : { proof: sam, name: 'Sam', email: 'sam@example.test' };
    const receiptPath = attempts.find(row => row.status === 303)!.headers.get('location')!;
    const receipt = new URL(receiptPath, base);
    expect(await (await fetch(receipt)).text()).toContain('Your seat is reserved.');
    const full = await (await fetch(url)).text();
    expect(full).toContain('All seats are reserved.');
    expect(full).not.toContain('@example.test');

    active = makeService();
    handler = handlerFor(active);
    clock += 60 * 60_000;
    expect((await submit(winner.proof, winner.name, winner.email)).headers.get('location')).toBe(receiptPath);
    expect((await submit(winner.proof, 'Different', winner.email)).status).toBe(409);
    const roster = await active.get(signup.signup_id);
    expect(roster.reservations).toEqual([expect.objectContaining(winner.name === 'Ada'
      ? { name: 'Ada', email: 'ada@example.test' } : { name: 'Sam', email: 'sam@example.test' })]);
    expect(JSON.stringify(db.prepare('SELECT visitor_blob FROM reception_session_reservation').all())).not.toContain(winner.email);
    const cancel = new URL(receipt);
    const key = receipt.searchParams.get('receipt')!;
    cancel.search = new URLSearchParams({ cancel: key }).toString();
    expect(await (await fetch(receipt)).text()).toContain('Cancel my reservation');
    const review = await fetch(cancel);
    expect(review.headers.get('cache-control')).toContain('no-store');
    const form = await review.text();
    expect(form).toContain('Training &lt;intro&gt;');
    expect(form).toContain('America/Los_Angeles');
    expect(form).not.toContain(winner.email);
    const proof = /name="proof" value="([^"]+)"/.exec(form)?.[1];
    if (!proof) throw new Error('Expected a cancellation form.');
    expect((await active.get(signup.signup_id)).reserved).toBe(1);
    const confirm = (target = cancel, origin = 'null') => fetch(target, {
      method: 'POST', redirect: 'manual', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ proof }),
    });
    expect((await confirm(cancel, 'https://elsewhere.example')).status).toBe(403);
    const publicKey = new URL(url).searchParams.get('t')!;
    const invalid = new URL(cancel);
    invalid.searchParams.set('cancel', publicKey);
    expect((await confirm(invalid)).status).toBe(404);
    expect((await active.get(signup.signup_id)).reserved).toBe(1);

    const cancelled = await confirm();
    expect(cancelled.status).toBe(303);
    expect(cancelled.headers.get('location')).toBe(receiptPath);
    active = makeService();
    handler = handlerFor(active);
    expect((await confirm()).headers.get('location')).toBe(receiptPath);
    const released = await fetch(receipt).then(response => response.text());
    expect(released).toContain('Your seat has been released.');
    expect(released).not.toContain('Cancel my reservation');
    expect((await submit(winner.proof, winner.name, winner.email)).headers.get('location')).toBe(receiptPath);
    expect((await active.get(signup.signup_id)).reserved).toBe(0);
    expect(db.prepare('SELECT visitor_blob FROM reception_session_reservation').pluck().get()).toBeNull();

    const fresh = await getForm();
    paused = true;
    expect((await submit(fresh, 'New guest', 'new@example.test')).status).toBe(503);
    paused = false;
    expect(active.closeAll()).toBe(1);
    expect((await fetch(url)).status).toBe(404);
    expect((await submit(fresh, 'New guest', 'new@example.test')).status).toBe(404);
    expect((await fetch(receipt)).status).toBe(200);
    const logs = JSON.stringify(db.prepare('SELECT url_path_redacted FROM public_endpoint_access_log').all());
    expect(logs).toContain('/reception/session/<redacted>');
    expect(logs).not.toContain(receiptPath);
    expect(logs).not.toContain(key);
  } finally {
    if (server.listening) await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
    db.close();
  }
});

it('holds a released seat for the FIFO waitlist, confirms one claim, and offers expired seats to the next guest', async () => {
  let clock = Date.parse('2026-12-02T15:00:00Z');
  const db = new Database(':memory:');
  try {
    const event: SessionSignupEvent = {
      slug: 'local', source_id: 'workshop', record_id: 'cal:workshop', incarnation: 'calendar', version: 'v1',
      title: 'Workshop', start_at: clock + 3 * 86_400_000, end_at: clock + 3 * 86_400_000 + 3_600_000, timezone: 'UTC',
    };
    const makeService = () => createReceptionSessionSignups({
      db, getPepper: () => Buffer.alloc(32, 4), codec: createPreapprovalCodec(() => Buffer.alloc(32, 3)),
      now: () => clock, shareBaseUrl: () => 'https://reception.example.test', isPaused: () => false,
      calendar: { read: () => event, list: () => ({ calendars: [], calendar: null, events: [], next_offset: null }) },
    });
    let service = makeService();
    const signup = await service.create({ request_id: randomUUID(), title: 'Workshop', event, capacity: 2 });
    const id = signup.signup_id, key = new URL(signup.share_url!).searchParams.get('t')!;
    const proof = async (waitlist: boolean) => {
      const form = await service.page(id, key);
      expect(form?.waitlist).toBe(waitlist);
      if (!form?.proof) throw new Error('Expected a sign-up form.');
      return form.proof;
    };
    const email = (name: string) => `${name.toLowerCase()}@example.test`;
    const reserve = (signed: string, name: string) => service.reserve(id, key, signed, name, email(name));
    const join = (signed: string, name: string) => service.joinWaitlist(id, key, signed, name, email(name));
    expect(reserve(await proof(false), 'Ada').kind).toBe('confirmed');
    const oldForm = await proof(false);
    expect(reserve(await proof(false), 'Ben').kind).toBe('confirmed');
    const carmenForm = await proof(true);
    const carmen = join(carmenForm, 'Carmen');
    expect(carmen.kind).toBe('waiting');
    expect(join(carmenForm, 'Carmen')).toEqual(carmen);
    expect(join(await proof(true), 'Carmen').kind).toBe('already_registered');
    expect(join(await proof(true), 'Drew').kind).toBe('waiting');
    const full = await service.get(id);
    const [carmenEntry, drewEntry] = full.waitlist!.entries;
    expect(full.waitlist!.entries.map(entry => entry.name)).toEqual(['Carmen', 'Drew']);
    expect(full.waitlist!.next_offer_id).toBeUndefined();
    const findReservation = (name: string) => full.reservations.find(guest => guest.name === name)!.reservation_id;

    const freed = await service.release(id, findReservation('Ada'));
    expect(freed.waitlist!.next_offer_id).toBe(carmenEntry!.waitlist_id);
    expect(reserve(oldForm, 'Other').kind).toBe('waitlist');
    expect(() => service.offerNext(id, drewEntry!.waitlist_id)).toThrow(expect.objectContaining({ code: 'resource_changed' }));
    const offerFor = async (entry: { waitlist_id: string }) => {
      const roster = await service.offerNext(id, entry.waitlist_id);
      const offer = roster.waitlist!.entries.find(row => row.waitlist_id === entry.waitlist_id)!.offer!;
      return { ...offer, key: new URL(offer.claim_url!).searchParams.get('offer')! };
    };
    const hold = await offerFor(carmenEntry!);
    expect(await offerFor(carmenEntry!)).toEqual(hold);
    expect(await service.offer(id, hold.key)).toMatchObject({ state: 'held' });
    expect((await service.get(id)).reserved).toBe(1);
    expect(service.claimOffer(id, hold.key + 'x').kind).toBe('unavailable');

    service = makeService();
    const claimed = service.claimOffer(id, hold.key);
    expect(claimed.kind).toBe('confirmed');
    expect(service.claimOffer(id, hold.key)).toEqual(claimed);
    const roster = await service.get(id);
    expect(roster.reservations.map(guest => guest.name).sort()).toEqual(['Ben', 'Carmen']);
    expect(roster.waitlist!.entries.map(entry => entry.name)).toEqual(['Drew']);
    expect(db.prepare('SELECT visitor_blob FROM reception_session_waitlist WHERE id=?').pluck()
      .get(carmenEntry!.waitlist_id)).toBeNull();

    expect(join(await proof(true), 'Eli').kind).toBe('waiting');
    const second = await service.release(id, findReservation('Ben'));
    const expired = await offerFor(drewEntry!);
    clock = expired.expires_at;
    expect(service.claimOffer(id, expired.key).kind).toBe('expired_offer');
    const afterExpiry = await service.get(id);
    expect(afterExpiry.reserved).toBe(1);
    expect(afterExpiry.waitlist!.entries.map(entry => entry.name)).toEqual(['Eli']);
    expect(afterExpiry.waitlist!.next_offer_id).toBe(second.waitlist!.entries.find(entry => entry.name === 'Eli')?.waitlist_id);
    const last = await offerFor(afterExpiry.waitlist!.entries[0]!);
    await service.close(id);
    expect(service.claimOffer(id, last.key).kind).toBe('unavailable');
  } finally { db.close(); }
});

it('keeps private check-ins for existing reservations after registration closes and protects later corrections', async () => {
  const db = new Database(':memory:');
  let clock = Date.parse('2026-12-02T15:00:00Z');
  try {
    const event: SessionSignupEvent = {
      slug: 'local', source_id: 'workshop', record_id: 'cal:workshop', incarnation: 'calendar', version: 'v1',
      title: 'Workshop', start_at: clock + 60 * 60_000, end_at: clock + 2 * 60 * 60_000, timezone: 'UTC',
    };
    const makeService = () => createReceptionSessionSignups({
      db, getPepper: () => Buffer.alloc(32, 4), codec: createPreapprovalCodec(() => Buffer.alloc(32, 3)),
      now: () => clock, shareBaseUrl: () => 'https://reception.example.test', isPaused: () => false,
      calendar: { read: () => event, list: () => ({ calendars: [], calendar: null, events: [], next_offset: null }) },
    });
    let service = makeService();
    const signup = await service.create({ request_id: randomUUID(), title: 'Workshop', event, capacity: 1 });
    const signup_id = signup.signup_id;
    const key = new URL(signup.share_url!).searchParams.get('t')!;
    const form = await service.page(signup_id, key);
    if (!form?.proof) throw new Error('Expected a sign-up form.');
    const booking = service.reserve(signup_id, key, form.proof, 'Ada', 'ada@example.test');
    if (booking.kind !== 'confirmed') throw new Error('Expected a reservation.');
    const { reservation_id } = (await service.close(signup_id)).reservations[0]!;
    const proof = (await service.receipt(signup_id, booking.receipt))!.cancel_proof;
    if (!proof) throw new Error('Expected to be able to cancel a future seat after registration closes.');

    db.exec('ALTER TABLE reception_session_reservation DROP COLUMN attendance_revision');
    db.exec('ALTER TABLE reception_session_reservation DROP COLUMN checked_in_at');
    db.exec('ALTER TABLE reception_session_reservation DROP COLUMN moved_to_reservation_id');
    service = makeService();
    expect((await service.get(signup_id)).reservations).toMatchObject([{
      reservation_id, name: 'Ada', attendance: { checked_in_at: null, revision: 0 },
    }]);

    clock = event.start_at;
    expect(service.cancelReservation(signup_id, booking.receipt, proof)).toBe('changed');
    const checkIn = { signup_id, reservation_id, checked_in: true, expected_revision: 0 };
    const saved = await service.setAttendance(checkIn);
    const attendance = { checked_in_at: clock, revision: 1 };
    expect(saved).toMatchObject({ reserved: 1, status: 'closed', reservations: [{ reservation_id, attendance }] });
    clock += 1000;
    expect((await service.setAttendance(checkIn)).reservations[0]?.attendance).toEqual(attendance);
    expect(await service.receipt(signup_id, booking.receipt)).toEqual({
      reservation_id, title: 'Workshop', start_at: event.start_at, end_at: event.end_at, timezone: 'UTC',
      released: false, event_changed: false,
    });

    service = makeService();
    expect((await service.get(signup_id)).reservations[0]?.attendance).toEqual(attendance);
    const undo = { ...checkIn, checked_in: false, expected_revision: 1 };
    expect((await service.setAttendance(undo)).reservations[0]?.attendance).toEqual({ checked_in_at: null, revision: 2 });
    expect(() => service.setAttendance(checkIn)).toThrow(expect.objectContaining({ code: 'resource_changed' }));
    await service.setAttendance({ ...checkIn, expected_revision: 2 });
    expect(await service.release(signup_id, reservation_id)).toMatchObject({ reserved: 0, reservations: [] });
    expect(db.prepare('SELECT checked_in_at FROM reception_session_reservation WHERE id=?').pluck().get(reservation_id)).toBeNull();
    expect(() => service.setAttendance({ ...checkIn, expected_revision: 3 })).toThrow(expect.objectContaining({ code: 'not_found' }));
  } finally { db.close(); }
});

const setupSessionSignups = (db: Database.Database) => {
  const at = Date.parse('2026-12-02T15:00:00Z');
  const events = ['Wednesday workshop', 'Saturday workshop', 'Sunday workshop'].map((title, i): SessionSignupEvent => ({
    slug: 'local', source_id: 'session-' + i, record_id: 'cal:session-' + i, incarnation: 'calendar', version: 'v1',
    title, start_at: at + (i + 1) * 86_400_000, end_at: at + (i + 1) * 86_400_000 + 3_600_000, timezone: 'UTC',
  }));
  const openService = () => createReceptionSessionSignups({
    db, getPepper: () => Buffer.alloc(32, 4), codec: createPreapprovalCodec(() => Buffer.alloc(32, 3)),
    now: () => at, shareBaseUrl: () => 'https://reception.example.test', isPaused: () => false,
    calendar: { read: ref => events.find(event => event.record_id === ref.record_id) ?? null,
      list: () => ({ calendars: [], calendar: 'local', events, next_offset: null }) },
  });
  const service = openService();
  const publish = (event: SessionSignupEvent) => service.create({ request_id: randomUUID(), title: event.title, event, capacity: 1 });
  const form = async (signup: Awaited<ReturnType<typeof publish>>) => {
    const key = new URL(signup.share_url!).searchParams.get('t')!;
    const page = await service.page(signup.signup_id, key);
    if (!page?.proof) throw new Error('Expected a sign-up form.');
    return { key, proof: page.proof };
  };
  const reserve = async (signup: Awaited<ReturnType<typeof publish>>, name: string) => {
    const { key, proof } = await form(signup);
    const result = service.reserve(signup.signup_id, key, proof, name, name.toLowerCase() + '@example.test');
    if (result.kind !== 'confirmed') throw new Error('Expected a seat.');
    const latest = await service.get(signup.signup_id);
    return { receipt: result.receipt, id: latest.reservations[0]!.reservation_id };
  };
  return { events, openService, service, publish, form, reserve };
};

it('keeps the original seat when someone takes the last seat or the waitlist has priority', async () => {
  const db = new Database(':memory:');
  try {
    const { events, service, publish, form, reserve } = setupSessionSignups(db);
    const [source, destination] = await Promise.all([publish(events[0]!), publish(events[1]!)]);
    const ada = await reserve(source, 'Ada');
    const request = { signup_id: source.signup_id, reservation_id: ada.id, destination_signup_id: destination.signup_id };
    const admission = await form(destination);
    const pending = service.move(request);
    // The guest snapshot is being decrypted while a public reservation takes the last seat.
    expect(service.reserve(destination.signup_id, admission.key, admission.proof, 'Blair', 'blair@example.test').kind).toBe('confirmed');
    await expect(pending).rejects.toMatchObject({ code: 'resource_changed' });

    const { key, proof } = await form(destination);
    expect(service.joinWaitlist(destination.signup_id, key, proof, 'Casey', 'casey@example.test').kind).toBe('waiting');
    const booked = await service.get(destination.signup_id);
    await service.release(destination.signup_id, booked.reservations[0]!.reservation_id);
    const available = (await service.list()).signups.find(session => session.signup_id === destination.signup_id);
    expect(available).toMatchObject({ reserved: 0, available_seats: 0 });
    await expect(service.move(request)).rejects.toMatchObject({ code: 'resource_changed' });
    expect((await service.get(source.signup_id)).reservations).toMatchObject([{ reservation_id: ada.id }]);
    expect(await service.receipt(source.signup_id, ada.receipt)).toMatchObject({ title: source.title, released: false });
    expect((await service.get(destination.signup_id)).waitlist?.entries).toMatchObject([{ name: 'Casey' }]);
  } finally { db.close(); }
});

it('requires a fresh cancellation review after a move and protects checked-in seats', async () => {
  const db = new Database(':memory:');
  try {
    const { events, service, publish, reserve } = setupSessionSignups(db);
    const [source, destination] = await Promise.all([publish(events[0]!), publish(events[1]!)]);
    const ada = await reserve(source, 'Ada');
    const preview = await service.receipt(source.signup_id, ada.receipt);
    if (!preview?.cancel_proof) throw new Error('Expected to be able to cancel this seat.');
    await service.move({ signup_id: source.signup_id, reservation_id: ada.id, destination_signup_id: destination.signup_id });
    expect(service.cancelReservation(source.signup_id, ada.receipt, preview.cancel_proof)).toBe('changed');

    const moved = await service.receipt(source.signup_id, ada.receipt);
    expect(moved).toMatchObject({ title: destination.title, released: false, moved: true });
    if (!moved?.cancel_proof) throw new Error('Expected to be able to cancel the moved seat.');
    const attendance = { signup_id: destination.signup_id, reservation_id: moved.reservation_id, checked_in: true, expected_revision: 0 };
    await service.setAttendance(attendance);
    expect(service.cancelReservation(source.signup_id, ada.receipt, moved.cancel_proof)).toBe('changed');
    expect((await service.receipt(source.signup_id, ada.receipt))?.cancel_proof).toBeUndefined();
    expect((await service.get(destination.signup_id)).reserved).toBe(1);
    await service.setAttendance({ ...attendance, checked_in: false, expected_revision: 1 });
    expect(service.cancelReservation(source.signup_id, ada.receipt, moved.cancel_proof)).toBe('released');
    expect(await service.receipt(source.signup_id, ada.receipt)).toMatchObject({ title: destination.title, released: true, moved: true });
    expect((await service.get(destination.signup_id)).reserved).toBe(0);
  } finally { db.close(); }
});

it('replays a committed move and follows its guest receipt across later moves', async () => {
  const db = new Database(':memory:');
  try {
    const { events, openService, service, publish, reserve } = setupSessionSignups(db);
    const [source, destination, later] = await Promise.all(events.map(publish));
    const ada = await reserve(source!, 'Ada');
    const request = { signup_id: source!.signup_id, reservation_id: ada.id, destination_signup_id: destination!.signup_id };
    await service.setAttendance({ signup_id: request.signup_id, reservation_id: ada.id, checked_in: true, expected_revision: 0 });
    await expect(service.move(request)).rejects.toThrow('Undo the guest’s check-in');
    await service.setAttendance({ signup_id: request.signup_id, reservation_id: ada.id, checked_in: false, expected_revision: 1 });

    const [first, replay] = await Promise.all([service.move(request), service.move(request)]);
    expect(first).toMatchObject({ source: { reserved: 0, reservations: [] }, destination: { reserved: 1 } });
    expect(replay).toEqual(first);

    const restored = openService();
    expect(() => restored.release(request.signup_id, ada.id)).toThrow('This reservation moved');
    const moved = (await restored.get(destination!.signup_id)).reservations[0]!;
    expect(moved).toMatchObject({ name: 'Ada', email: 'ada@example.test', attendance: { checked_in_at: null } });
    expect(await restored.receipt(source!.signup_id, ada.receipt)).toMatchObject({
      title: destination!.title, reservation_id: moved.reservation_id, released: false, moved: true,
    });
    expect(await restored.receipt(destination!.signup_id, ada.receipt)).toBeNull();
    await expect(restored.move({ ...request, destination_signup_id: later!.signup_id })).rejects.toThrow('already moved');

    await restored.move({ signup_id: destination!.signup_id, reservation_id: moved.reservation_id, destination_signup_id: later!.signup_id });
    const movedAgain = (await restored.get(later!.signup_id)).reservations[0]!;
    expect(await restored.receipt(source!.signup_id, ada.receipt)).toMatchObject({
      title: later!.title, reservation_id: movedAgain.reservation_id, released: false, moved: true,
    });
    await restored.release(later!.signup_id, movedAgain.reservation_id);
    expect(await restored.receipt(source!.signup_id, ada.receipt)).toMatchObject({ title: later!.title, released: true });
    expect(db.prepare('SELECT count(*) FROM reception_session_reservation WHERE visitor_blob IS NOT NULL').pluck().get()).toBe(0);
  } finally { db.close(); }
});

it('keeps a shared page stable through edits and revokes the removed date’s form', async () => {
  const db = new Database(':memory:');
  try {
    const { events, openService, service, publish, form } = setupSessionSignups(db);
    const first = await publish(events[0]!);
    const second = await publish(events[1]!);
    const third = await publish(events[2]!);
    const request: SaveSessionSignupPage = {
      action: 'save', request_id: randomUUID(), title: 'Workshop dates', signup_ids: [second.signup_id, first.signup_id],
    };
    const initial = await service.pages(request);
    if (initial.kind !== 'page' || !initial.page.share_url) throw new Error('Expected a published page.');
    const { page_id, revision, share_url } = initial.page;
    const key = new URL(share_url).searchParams.get('dates')!;
    const active = openService();
    expect(await active.pages(request)).toEqual(initial);
    await expect(active.pages({ ...request, title: 'Different page' })).rejects.toMatchObject({ code: 'resource_changed' });
    await expect(active.pages({ ...request, request_id: randomUUID(), signup_ids: [first.signup_id, first.signup_id] }))
      .rejects.toMatchObject({ code: 'invalid_args' });
    expect(await active.publicSignupPage(page_id, 'x'.repeat(43))).toBeNull();
    const listing = await active.publicSignupPage(page_id, key);
    expect(listing?.sessions.map(date => date.title)).toEqual([first.title, second.title]);
    const dateKey = (path: string) => new URL(path, share_url).searchParams.get('t')!;
    const scopedKey = dateKey(listing!.sessions[0]!.path);
    expect(await active.page(second.signup_id, scopedKey)).toBeNull();
    const oldForm = await active.page(first.signup_id, scopedKey);
    expect(oldForm?.proof).toBeTruthy();
    const direct = await form(first);
    expect(active.reserve(first.signup_id, scopedKey, direct.proof, 'Ada', 'ada@example.test')).toEqual({ kind: 'expired_form' });
    const booked = active.reserve(first.signup_id, scopedKey, oldForm!.proof!, 'Ada', 'ada@example.test');
    if (booked.kind !== 'confirmed') throw new Error('Expected the selected date to be reserved.');

    const edit: SaveSessionSignupPage = { ...request, request_id: randomUUID(),
      previous: { page_id, revision }, signup_ids: [second.signup_id, third.signup_id] };
    const staleRead = active.publicSignupPage(page_id, key);
    const [updated, replay] = await Promise.all([active.pages(edit), active.pages(edit)]);
    expect(updated).toMatchObject({ kind: 'page', page: { revision: revision + 1, share_url } });
    expect(replay).toEqual(updated);
    expect(await staleRead).toBeNull();
    await expect(active.pages({ ...edit, request_id: randomUUID(), signup_ids: [third.signup_id] }))
      .rejects.toMatchObject({ code: 'resource_changed' });
    expect((await active.publicSignupPage(page_id, key))?.sessions.map(date => date.title)).toEqual([second.title, third.title]);
    expect(await active.page(first.signup_id, scopedKey)).toBeNull();
    expect(active.reserve(first.signup_id, scopedKey, oldForm!.proof!, 'Sam', 'sam@example.test')).toEqual({ kind: 'unavailable' });
    expect(await active.receipt(first.signup_id, booked.receipt)).toMatchObject({ title: first.title, released: false });
    expect((await active.get(first.signup_id)).reservations).toMatchObject([{ name: 'Ada' }]);

    const unpublish = { action: 'unpublish', page_id, revision: revision + 1 } as const;
    await expect(active.pages({ ...unpublish, revision })).rejects.toMatchObject({ code: 'resource_changed' });
    expect(await active.pages(unpublish)).toEqual({ kind: 'unpublished' });
    expect(await active.pages(unpublish)).toEqual({ kind: 'unpublished' });
    expect(await active.publicSignupPage(page_id, key)).toBeNull();
    expect(await active.pages({ action: 'list' })).toEqual({ kind: 'list', pages: [], next_cursor: null });
    expect(await active.page(second.signup_id, (await form(second)).key)).toMatchObject({ remaining: 1 });
    await expect(active.pages(request)).rejects.toMatchObject({ code: 'resource_changed' });
  } finally { db.close(); }
});
