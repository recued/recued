import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { createReceptionAvailabilityPolls } from '../reception-availability-poll.js';
import { createCalendarEventCreationStore } from '../storage/calendar-event-creations.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createReceptionPortHandler } from '../ports/reception/handler.js';
import { createReceptionRegistryCache } from '../ports/reception/registry-cache.js';
import { createReceptionRateLimiter } from '../ports/reception/rate-limiter.js';

const NOW = Date.parse('2026-11-27T16:00:00Z');
const times = ['2026-11-28T18:00:00Z', '2026-11-29T18:00:00Z'].map(value => ({
  start_at: Date.parse(value), end_at: Date.parse(value) + 30 * 60_000,
}));
const fixture = (db: Database.Database, now: () => number, shareBaseUrl: () => string) => createReceptionAvailabilityPolls({
  db, now, shareBaseUrl, getPepper: () => Buffer.alloc(32, 3),
  codec: createPreapprovalCodec(() => Buffer.alloc(32, 7)), creations: createCalendarEventCreationStore(db),
});
const createInput = () => ({
  request_id: randomUUID(), title: 'Onboarding <review>', timezone: 'America/Los_Angeles', times,
  guests: [{ email: 'ada@example.test' }, { email: 'sam@example.test' }],
});

it('keeps visitor ballots private, rejects stale forms and closes links through Reception admission', async () => {
  const db = new Database(':memory:');
  ensureReceptionSchema(db);
  const registry = createPublicEndpointRegistryStore(db);
  const cache = createReceptionRegistryCache();
  const limit = createReceptionRateLimiter({ db });
  let clock = NOW, paused = false, base = '';
  const polls = fixture(db, () => clock, () => base);
  const handler = createReceptionPortHandler({
    availabilityPolls: polls, getStore: () => registry, getCache: () => cache, getRateLimiter: () => limit,
    now: () => clock, getPepper: () => Buffer.alloc(32, 3), isPaused: () => paused,
  });
  const server = createServer((req, res) => {
    void handler(req, res).catch(() => { res.writeHead(500); res.end(); });
  });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No HTTP test listener');
    base = `http://127.0.0.1:${address.port}`;
    const input = createInput();
    const row = await polls.create(input);
    expect(await polls.create(input)).toEqual(row);
    const privateLink = (index: number) => polls.link(row.poll_id, row.guests[index]!.invite_id).share_url_once;
    const ada = privateLink(0), sam = privateLink(1);
    const token = (url: string) => new URL(url).searchParams.get('t')!;
    const nonce = (html: string) => {
      const formNonce = /name="nonce" value="([^"]+)"/.exec(html)?.[1];
      if (!formNonce) throw new Error('Missing ballot nonce');
      return formNonce;
    };
    const read = async (url: string) => {
      const response = await fetch(url);
      expect(response.status).toBe(200);
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
      expect(response.headers.get('cache-control')).toContain('no-store');
      return response.text();
    };
    const submit = (url: string, formNonce: string, choices: string, origin = 'null') => fetch(url, {
      method: 'POST', redirect: 'manual', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: `nonce=${formNonce}&${choices}`,
    });
    const initial = await read(ada), earlier = nonce(initial), moreRecent = nonce(await read(ada));
    expect(initial).toContain('Onboarding &lt;review&gt;');
    expect(initial).not.toContain('example.test');
    expect((await submit(ada, earlier, 'time=0', 'https://elsewhere.example')).status).toBe(403);
    const wrongGuest = new URL(sam);
    wrongGuest.searchParams.set('t', token(ada));
    expect((await fetch(wrongGuest)).status).toBe(404);
    expect((await submit(ada, moreRecent, 'time=1')).status).toBe(303);
    expect((await submit(ada, earlier, 'time=0')).status).toBe(409);
    expect(await read(ada)).toContain('value="1" checked');
    const samForm = await read(sam);
    expect(samForm).not.toContain('Your response is saved');
    expect((await submit(sam, nonce(samForm), 'none=1')).status).toBe(303);

    const rotated = privateLink(0);
    expect((await fetch(ada)).status).toBe(404);
    expect(await read(rotated)).toContain('value="1" checked');
    const current = await polls.get(row.poll_id);
    expect(current.guests.map(guest => guest.available_times)).toEqual([[1], []]);
    expect(current.times.map(time => time.available_count)).toEqual([0, 1]);
    expect(current.revision).toBe(2);
    expect(JSON.stringify(db.prepare('SELECT payload FROM reception_availability_poll').all())).not.toContain('ada@example.test');
    const logs = db.prepare('SELECT url_path_redacted FROM public_endpoint_access_log').all();
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain(token(rotated));

    paused = true;
    expect((await fetch(rotated)).status).toBe(503);
    paused = false;
    expect(polls.closeAll()).toBe(1);
    expect((await fetch(rotated)).status).toBe(404);
    const expiring = await polls.create(createInput());
    const expiringUrl = polls.link(expiring.poll_id, expiring.guests[0]!.invite_id).share_url_once;
    clock = times[0]!.start_at;
    expect((await fetch(expiringUrl)).status).toBe(404);
    expect((await polls.get(expiring.poll_id)).status).toBe('expired');
  } finally {
    if (server.listening) await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
    db.close();
  }
});

it('uses the reviewed response revision across a calendar check and freezes the chosen draft', async () => {
  const db = new Database(':memory:');
  try {
    const polls = fixture(db, () => NOW, () => 'https://poll.example.test');
    const row = await polls.create(createInput());
    const guest = row.guests[0]!;
    const url = new URL(polls.link(row.poll_id, guest.invite_id).share_url_once);
    const token = url.searchParams.get('t')!;
    const ballot = await polls.ballot(guest.invite_id, token);
    if (!ballot) throw new Error('No ballot');
    const calendar = { slug: 'work', calendar_id: 'team', incarnation: 'connection-1' };
    const input = { poll_id: row.poll_id, expected_revision: row.revision, time_index: 1, calendar };
    let vote: string | undefined;
    await expect(polls.choose(input, async () => { vote = polls.vote(guest.invite_id, token, ballot, 2); }))
      .rejects.toMatchObject({ code: 'resource_changed' });
    expect(vote).toBe('saved');
    const next = await polls.get(row.poll_id);
    expect(next.status).toBe('open');
    const selected = await polls.choose({ ...input, expected_revision: next.revision }, async () => {});
    expect(selected).toMatchObject({ creation_id: row.poll_id, time: times[1], calendar, guests: createInput().guests });
    expect((await polls.ballot(guest.invite_id, token))?.open).toBe(false);
    expect(polls.vote(guest.invite_id, token, ballot, 1)).toBe('closed');
    await expect(polls.choose({ ...input, time_index: 0 }, async () => {})).rejects.toMatchObject({ code: 'resource_changed' });
    expect(await polls.reopenDraft(row.poll_id)).toEqual(selected);
    expect(await polls.get(row.poll_id)).toMatchObject({ status: 'chosen', chosen: { event: { status: 'ready' } } });
  } finally { db.close(); }
});
