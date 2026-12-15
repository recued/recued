import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { DAY_MS, SEND_COMPOSED_MAIL_RECIPE_ID, normalizeMailSend, type SchedulingLinkConfig } from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createMailCollection } from '../collections/mail/mail-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { composeExecutorConfig, type ComposeExecutorConfigDeps } from '../composition/bin/wire-executor-config.js';
import { makeExecuteHandlers, type ExecuteHandlerDeps } from '../execute-handler.js';
import type { WsClient } from '../ws-server.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createReceptionBookingWaitlist } from '../reception-booking-waitlist.js';
import { openBookingSubmissionBlob } from '../ports/reception/booking-blob.js';
import { createReceptionPortHandler } from '../ports/reception/handler.js';
import { createInMemorySchedulingFormNonceStore } from '../ports/reception/handlers/scheduling-link.js';
import { createReceptionRateLimiter } from '../ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../ports/reception/registry-cache.js';
import { computeBearerHmac } from '../ports/reception/server-secret-pepper.js';
import { generateEndpointId } from '../ports/reception/token-primitives.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { createReceptionFormSubmissionStore } from '../storage/reception-form-store.js';
import { ensureReceptionSchema } from '../storage/reception-store.js';

const NOW = Date.parse('2026-12-01T20:00:00Z');
const START = Date.parse('2026-12-04T01:00:00Z'); // Dec 3 at 5 p.m. on the link's clock.
const END = START + 30 * 60_000;
const DATE = '2026-12-03';
const PEPPER = Buffer.alloc(32, 4);
const KEY = Buffer.alloc(32, 3);
const getPepper = () => PEPPER;
const config: SchedulingLinkConfig = {
  display_name: 'Studio <team>', check_local_calendar: true, duration_options_minutes: [30],
  available_window_definition: {
    tz: 'America/Los_Angeles',
    explicit_windows: [{ day_of_week: 4, start_minute: 17 * 60, end_minute: 17 * 60 + 30 }],
  },
  required_visitor_fields: { name: 'required', email: 'required', phone: 'omit', topic: 'required', notes: 'optional' },
  min_advance_notice_hours: 2, max_lead_time_days: 5, max_bookings_per_day: 0,
  on_booking: { create_calendar_event: true, create_commitment_entity: true },
};

const fixture = async () => {
  const db = new Database(':memory:');
  ensureReceptionSchema(db);
  const registry = createPublicEndpointRegistryStore(db);
  const submissions = createReceptionFormSubmissionStore(db);
  const endpointId = generateEndpointId();
  const secondId = generateEndpointId();
  for (const id of [endpointId, secondId]) {
    registry.create({
      endpoint_id: id, kind: 'scheduling_link',
      packet_declaration: { packet_kind: 'scheduling_link_packet', source_query_ref: { kind: 'data.calendar.combined' } },
      bearer_secret_hmac: computeBearerHmac('fixture', PEPPER), created_at: NOW,
      created_by_client_id: 'owner', expires_at: NOW + 7 * DAY_MS, long_lived_acknowledged_at: null, metadata: { ...config },
    });
    registry.enable(id, NOW);
  }
  let clock = NOW;
  let base = '';
  let slotOpen = false;
  const getCalendarReader = () => ({
    list: () => slotOpen ? [{ start_at: NOW, end_at: START }, { start_at: END, end_at: NOW + 8 * DAY_MS }]
      : [{ start_at: NOW, end_at: NOW + 8 * DAY_MS }],
    listLinkBookings: () => [],
  });
  const limiter = createReceptionRateLimiter({ db });
  const cache = createReceptionRegistryCache();
  const bookingAudits: unknown[] = [];
  const makeService = () => createReceptionBookingWaitlist({
    db, registry, getPepper, getCalendarReader, codec: createPreapprovalCodec(() => KEY),
    shareBaseUrl: () => base, isPaused: () => false, now: () => clock,
  });
  const handlerFor = (bookingWaitlist: ReturnType<typeof makeService>) => {
    const nonces = createInMemorySchedulingFormNonceStore();
    return createReceptionPortHandler({
      bookingWaitlist, getPepper, getSchedulingCalendarReader: getCalendarReader,
      getStore: () => registry, getCache: () => cache, getRateLimiter: () => limiter, now: () => clock,
      getIntakeFormSubmissionStore: () => submissions, getSchedulingFormNonceStore: () => nonces,
      getIntakeFormSubmissionPiiKey: () => KEY,
      auditLog: { logActivity: async input => { bookingAudits.push(input); } } as AuditLogStore,
    });
  };
  let waitlist = makeService(), handler = handlerFor(waitlist);
  const server = createServer((req, res) => {
    void handler(req, res).catch(error => { res.statusCode = 500; res.end(String(error)); });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No Reception listener');
  base = `http://127.0.0.1:${address.port}`;
  const link = (id = endpointId) => `${base}/reception/scheduling/${id}`;
  const publicLink = link() + '?t=fixture';
  const post = (url: string, form: Record<string, string>, origin = 'null') => fetch(url, {
    method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
  });
  const nonce = async (url: string) => {
    const response = await fetch(url), html = await response.text();
    const value = /name="form_nonce" value="([^"]+)"/.exec(html)?.[1];
    if (!value) throw new Error(`No form at HTTP ${response.status}: ${html}`);
    return value;
  };
  const join = async (email: string, date = DATE) => {
    const response = await post(link() + '/waitlist?t=fixture', {
      email, first_date: date, last_date: date, duration: '30', form_nonce: await nonce(publicLink),
    });
    expect(response.status, await response.text()).toBe(200);
  };
  return {
    db, registry, endpointId, submissions, bookingAudits, link, publicLink, secondId, post, nonce, join,
    get waitlist() { return waitlist; },
    openSlot: (open = true) => { slotOpen = open; },
    advance: (ms: number) => { clock += ms; },
    restart: () => { waitlist = makeService(); handler = handlerFor(waitlist); },
    dispose: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
      db.close();
    },
  };
};

it('holds the exact canceled time for the first eligible visitor and submits one ordinary booking', async () => {
  const f = await fixture();
  try {
    expect(await (await fetch(f.publicLink)).text()).not.toContain('Join waitlist');
    f.waitlist.setEnabled(f.endpointId, true);
    await f.join('wrong-date@example.test', '2026-12-04');
    await f.join('first@example.test');
    await f.join('FIRST@example.test');
    await f.join('next@example.test');
    expect((await f.waitlist.view(f.endpointId, DATE)).waiting).toHaveLength(3);
    expect(JSON.stringify(f.db.prepare('SELECT visitor_blob FROM reception_booking_waitlist').all())).not.toContain('@example.test');

    f.openSlot();
    const stalePublicNonce = await f.nonce(f.publicLink);
    const options = await f.waitlist.view(f.endpointId, DATE);
    expect(options.slots).toEqual([expect.objectContaining({ start_at: START, end_at: END, waitlist_id: options.waiting[1]!.id })]);
    const offered = await f.waitlist.offer(f.endpointId, options.slots![0]!);
    expect(offered.email).toBe('first@example.test');
    expect((await f.waitlist.offer(f.endpointId, options.slots![0]!)).claim_url).toBe(offered.claim_url);
    expect(await (await fetch(f.publicLink)).text()).not.toContain(`${START}|${END}|30`);
    expect(await (await fetch(f.link(f.secondId) + '?t=fixture')).text()).not.toContain(`${START}|${END}|30`);
    expect((await f.post(f.link() + '/book?t=fixture', { form_nonce: stalePublicNonce,
      slot: `${START}|${END}|30`, visitor_name: 'Other visitor', visitor_email: 'other@example.test', visitor_topic: 'Other' })).status).toBe(409);

    f.restart();
    const staleClaim = await f.nonce(offered.claim_url);
    const body = { visitor_name: 'Guest', visitor_email: 'changed@example.test', visitor_topic: 'Intake', slot: '1|2|30' };
    expect((await f.post(offered.claim_url, { ...body, form_nonce: staleClaim }, 'https://wrong.example')).status).toBe(403);
    f.openSlot(false);
    expect((await f.post(offered.claim_url, { ...body, form_nonce: staleClaim })).status).toBe(409);
    f.openSlot();
    const one = await f.nonce(offered.claim_url), two = await f.nonce(offered.claim_url);
    const results = await Promise.all([one, two].map(form_nonce => f.post(offered.claim_url, { ...body, form_nonce })));
    expect(results.map(result => result.status)).toEqual([200, 200]);
    expect((await (await fetch(offered.claim_url)).text())).toContain('already been received');
    const rows = f.submissions.listPendingBookingsForEndpoint(f.endpointId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.slot).toEqual({ start_at: START, end_at: END, duration_minutes: 30 });
    expect(await openBookingSubmissionBlob({ key: KEY, endpoint_id: f.endpointId, submission_id: rows[0]!.submission_id,
      ciphertext: rows[0]!.submission_blob_encrypted })).toMatchObject({ email: 'first@example.test', topic: 'Intake' });
    expect(f.bookingAudits).toHaveLength(1);
    const logs = JSON.stringify(f.db.prepare('SELECT url_path_redacted FROM public_endpoint_access_log').all());
    expect(logs).toContain('/reception/booking-offer/<redacted>');
    expect(logs).not.toContain(new URL(offered.claim_url).pathname);
  } finally {
    await f.dispose();
  }
});

it('releases expired offers and clears unclaimed links when the owner turns off the waitlist', async () => {
  const f = await fixture();
  try {
    f.waitlist.setEnabled(f.endpointId, true);
    await f.join('first@example.test');
    await f.join('next@example.test');
    f.openSlot();
    const reserve = async () => f.waitlist.offer(f.endpointId, (await f.waitlist.view(f.endpointId, DATE)).slots![0]!);
    const first = await reserve();
    expect(first.expires_at).toBe(NOW + DAY_MS);
    f.advance(DAY_MS + 4 * 60 * 60_000);
    expect((await fetch(first.claim_url)).status).toBe(410);
    expect(await (await fetch(f.publicLink)).text()).toContain(`${START}|${END}|30`);
    const next = await reserve();
    expect(next.email).toBe('next@example.test');
    expect(next.expires_at).toBe(START - 2 * 60 * 60_000);
    f.waitlist.setEnabled(f.endpointId, false);
    f.waitlist.setEnabled(f.endpointId, true);
    expect((await fetch(next.claim_url)).status).toBe(410);
    expect((await f.waitlist.view(f.endpointId, DATE)).offers).toEqual([]);
    expect(f.db.prepare('SELECT count(*) FROM reception_booking_waitlist').pluck().get()).toBe(0);
  } finally {
    await f.dispose();
  }
});

it('drafts the exact held appointment and checks the hold again at provider handoff', async () => {
  const f = await fixture();
  const directory = mkdtempSync(join(tmpdir(), 'booking-offer-mail-'));
  const providerSend = vi.fn(async () => ({ source_id: 'fixture-mail', message_id: '<offer@example.test>', sent_at: NOW }));
  const mail = createMailCollection({ db: f.db, slug: 'work', blobs: createBlobStore(directory),
    gate: createStorageGate({ quota: 10_000_000, reservePct: 10, surface: 'collection:mail:work' }),
    bus: createWarehouseEventBus(), config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 10_000_000 }),
    provider: { kind: 'imap', slug: 'work', sendCapable: true, mutationCapable: false, accountEmail: 'owner@example.test',
      async connect() {}, async initialScan() {}, async startSync() { return async () => {}; }, async close() {},
      health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }), send: providerSend },
  });
  try {
    f.waitlist.setEnabled(f.endpointId, true);
    await f.join('first@example.test');
    f.openSlot();
    const offer = await f.waitlist.offer(f.endpointId, (await f.waitlist.view(f.endpointId, DATE)).slots![0]!);
    const request = { endpoint_id: f.endpointId, waitlist_id: offer.waitlist_id, sender_mail_instance: 'work' };
    await expect(f.waitlist.draftEmail({ ...request, endpoint_id: f.secondId })).rejects.toMatchObject({ code: 'booking_offer_email_refused' });
    const draft = await f.waitlist.draftEmail(request);
    expect(await f.waitlist.draftEmail(request)).toEqual(draft);
    expect(draft.content.to).toEqual(['first@example.test']);
    expect(draft.content.body).toContain(offer.claim_url);
    expect(draft.content.body).toContain('Claim by');
    expect(draft.content.body).toContain('America/Los_Angeles');
    expect(providerSend).not.toHaveBeenCalled();

    const registry = createCollectionRegistry();
    registry.register(mail);
    const live = { getBookingWaitlist: () => f.waitlist };
    const executor = await composeExecutorConfig({
      manifests: { get: () => null, size: () => 0, slugs: () => [], register() {}, unregister: () => false },
      baseVault: {}, llmQuota: {}, serverInstanceId: 'booking-offer-fixture', watcherDispatcher: async () => ({ status: 'ok' }),
      collectionRegistry: registry, recipeStore: { get: () => null }, db: f.db, getExecuteDeps: () => live,
    } as unknown as ComposeExecutorConfigDeps);
    const send = executor.kernelDispatchers!.mailSend!;
    const message = normalizeMailSend(draft.content);
    await expect(send({ ...message, to: ['other@example.test'] })).rejects.toMatchObject({ code: 'booking_offer_email_refused' });
    await expect(send({ ...message, body_text: 'The link was removed.' })).rejects.toMatchObject({ code: 'booking_offer_email_refused' });

    const guard = f.waitlist.guardSend;
    vi.spyOn(f.waitlist, 'guardSend').mockImplementationOnce(async input => {
      const check = await guard(input);
      f.openSlot(false);
      return check;
    });
    await expect(send(message)).rejects.toMatchObject({ code: 'booking_offer_email_refused' });
    expect(providerSend).not.toHaveBeenCalled();

    f.openSlot();
    await send(message);
    await send(message);
    expect(providerSend).toHaveBeenCalledTimes(1);
    f.advance(DAY_MS + 1);
    const execute = makeExecuteHandlers(live as ExecuteHandlerDeps)!.handlers.execute;
    await expect(execute({ recipe_id: SEND_COMPOSED_MAIL_RECIPE_ID, config: draft.content },
      { instance_id: 'owner', client_kind: 'webclient' } as WsClient)).rejects.toMatchObject({ code: 'booking_offer_email_refused' });
    expect(providerSend).toHaveBeenCalledTimes(1);
  } finally {
    await mail.close();
    await f.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});
