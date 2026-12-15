import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildAuditEntry,
  createAuditLogStore,
  createInMemoryCollection,
} from '@recued/storage';
import { WEBHOOK_PROFILE_REGISTRY, type WebhookEnvironment } from '@recued/contracts';
import { handleAuditExportPage } from '../audit-export-handler.js';
import { ensureMemorySchema } from '../memory-schema.js';
import { createWebhookDeliveryExpectationAlerts } from '../webhook-delivery-expectation-alerts.js';
import { handleWebhookDeliveryExpectationSet } from '../webhook-ingress-handler.js';
import {
  DEFAULT_WEBHOOK_DEDUP_RETENTION_MS,
  WebhookDeliveryStoreError,
  createWebhookDeliveryStore,
  type WebhookAcceptedDeliveryInput,
  type WebhookDeliveryStore,
} from '../storage/webhook-delivery-store.js';
import {
  createWebhookIngressStore,
  type WebhookIngressStore,
  WEBHOOK_LAST_DELIVERY_AHEAD_TOLERANCE_MS,
} from '../storage/webhook-ingress-store.js';
import {
  createWebhookOutboxRuntime,
  dispatchWebhookOutboxOnce,
  WEBHOOK_OUTBOX_MAX_ACTIVE_DISPATCHES,
} from '../webhook-outbox-dispatcher.js';

const SECRET_KEY = new Uint8Array(32).fill(31);
const PAYLOAD_KEY = new Uint8Array(32).fill(47);

const databases: Database.Database[] = [];
afterEach(() => {
  while (databases.length > 0) databases.pop()!.close();
});

interface Harness {
  db: Database.Database;
  ingressStore: WebhookIngressStore;
  deliveryStore: WebhookDeliveryStore;
  ingressId: string;
  setNow(value: number): void;
  setPayloadUnlocked(value: boolean): void;
}

const makeHarness = async (input: {
  environment?: WebhookEnvironment;
  initialNow?: number;
  payloadRetentionMs?: number;
  dedupRetentionMs?: number;
  rejectionRetentionMs?: number;
  rejectionBucketMs?: number;
  maxRejectionSummariesPerIngress?: number;
  maxRejectionSummaries?: number;
  maxOutboxBacklog?: number;
  beforeAcceptCommit?: () => void;
} = {}): Promise<Harness> => {
  const db = new Database(':memory:');
  databases.push(db);
  let stamp = input.initialNow ?? 2_000_000_000_000;
  let payloadUnlocked = true;
  let deliverySequence = 0;
  let eventSequence = 0;
  let payloadSequence = 0;
  let outboxSequence = 0;
  let claimSequence = 0;
  let rejectionSequence = 0;
  let ingressSequence = 0;
  const ingressStore = createWebhookIngressStore(db, {
    now: () => stamp,
    getEncryptionKey: () => SECRET_KEY,
    newIngressId: () => `whi_${String(++ingressSequence).padStart(32, '0')}`,
    newPublicId: () => `opaquePublicId_${String(ingressSequence).padStart(16, '0')}`,
    newCredentialSetRef: () => `whc_${String(ingressSequence).padStart(32, '0')}`,
  });
  const ingress = ingressStore.create({
    display_name: 'Generic delivery test',
    profile_id: 'generic.static-header-token.v1',
    environment: input.environment ?? 'test',
    paired_connection_id: null,
    registration_mode: 'manual',
    selected_event_types: ['delivery'],
  });
  await ingressStore.writeCredentialVersion(ingress.ingress_id, {
    header_name: 'x-test-token',
    header_token: 'fixture-secret-token',
  });
  db.prepare(`
    UPDATE webhook_ingresses
    SET intake_state = 'enabled', registration_state = 'registered', enabled_at = ?
    WHERE ingress_id = ?
  `).run(stamp, ingress.ingress_id);
  const deliveryStore = createWebhookDeliveryStore(db, {
    now: () => stamp,
    getEncryptionKey: () => payloadUnlocked ? PAYLOAD_KEY : null,
    newDeliveryId: () => `whd_${String(++deliverySequence).padStart(32, '0')}`,
    newEventId: () => `whe_${String(++eventSequence).padStart(32, '0')}`,
    newPayloadRef: () => `whp_${String(++payloadSequence).padStart(32, '0')}`,
    newOutboxId: () => `who_${String(++outboxSequence).padStart(32, '0')}`,
    newClaimToken: () => `claim-${++claimSequence}`,
    newRejectionId: () => `whr_${String(++rejectionSequence).padStart(32, '0')}`,
    hasDispatchTarget: (_ingressId, eventType) => eventType === 'delivery',
    ...(input.payloadRetentionMs !== undefined
      ? { payloadRetentionMs: input.payloadRetentionMs }
      : {}),
    ...(input.dedupRetentionMs !== undefined
      ? { dedupRetentionMs: input.dedupRetentionMs }
      : {}),
    ...(input.rejectionRetentionMs !== undefined
      ? { rejectionRetentionMs: input.rejectionRetentionMs }
      : {}),
    ...(input.rejectionBucketMs !== undefined
      ? { rejectionBucketMs: input.rejectionBucketMs }
      : {}),
    ...(input.maxRejectionSummariesPerIngress !== undefined
      ? { maxRejectionSummariesPerIngress: input.maxRejectionSummariesPerIngress }
      : {}),
    ...(input.maxRejectionSummaries !== undefined
      ? { maxRejectionSummaries: input.maxRejectionSummaries }
      : {}),
    ...(input.maxOutboxBacklog !== undefined
      ? { maxOutboxBacklog: input.maxOutboxBacklog }
      : {}),
    ...(input.beforeAcceptCommit
      ? { beforeAcceptCommit: input.beforeAcceptCommit }
      : {}),
  });
  return {
    db,
    ingressStore,
    deliveryStore,
    ingressId: ingress.ingress_id,
    setNow(value) {
      stamp = value;
    },
    setPayloadUnlocked(value) {
      payloadUnlocked = value;
    },
  };
};

const acceptedInput = (
  harness: Harness,
  input: {
    environment?: WebhookEnvironment;
    deliveryKey?: string;
    eventKey?: string;
    eventType?: string;
    payload?: unknown;
    responseBody?: string;
    receivedAt?: number;
    credentialVersion?: string;
    ingressId?: string;
  } = {},
): WebhookAcceptedDeliveryInput => ({
  ingress_id: input.ingressId ?? harness.ingressId,
  profile_id: 'generic.static-header-token.v1',
  environment: input.environment ?? 'test',
  received_at: input.receivedAt ?? 2_000_000_000_000,
  delivery_dedup_key: input.deliveryKey ?? 'delivery-1',
  raw_body_sha256: 'a'.repeat(64),
  decoded_content_type: 'application/json',
  decoded_schema_id: 'generic.delivery.v1',
  transport_assurance: 'authenticated',
  minimum_source_truth_policy: 'delivery_payload_allowed',
  credential_version: input.credentialVersion ?? '1',
  admission_method: 'test-static-token',
  freshness_checked: false,
  response: {
    status: 202,
    content_type: 'text/plain',
    body: input.responseBody ?? 'accepted-once',
  },
  events: [{
    event_dedup_key: input.eventKey ?? 'event-1',
    provider_event_id: input.eventKey ?? 'event-1',
    provider_resource_id: null,
    provider_event_type: input.eventType ?? 'delivery',
    provider_occurred_at: null,
    decoded_payload_json: JSON.stringify(
      Object.prototype.hasOwnProperty.call(input, 'payload')
        ? input.payload
        : { safe: true },
    ),
  }],
});

const tableCount = (db: Database.Database, table: string): number =>
  (db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count;

describe('Expected webhook deliveries', () => {
  const settings = { event_type: 'delivery', weekdays: [1, 2, 3, 4], cutoff: '17:00', time_zone: 'America/Los_Angeles' };
  const owner = { instance_id: 'owner-webclient' };

  it('tracks accepted events across local days and alerts once while a deadline is missing', async () => {
    let at = Date.parse('2026-12-07T15:00:00Z');
    let failAccept = false;
    const harness = await makeHarness({
      environment: 'custom', initialNow: at,
      beforeAcceptCommit: () => { if (failAccept) throw new Error('fixture rollback'); },
    });
    const { db, deliveryStore, ingressStore, ingressId } = harness;
    const store = deliveryStore.deliveryExpectations!;
    const deps = { store: ingressStore, deliveryExpectations: store };
    const time = (iso: string) => { at = Date.parse(iso); harness.setNow(at); };
    const accept = (deliveryKey: string, eventKey: string, eventType?: string) => deliveryStore.accept(acceptedInput(harness, {
      environment: 'custom', receivedAt: at, deliveryKey, eventKey, ...(eventType ? { eventType } : {}),
    }));
    const mondayCutoff = Date.parse('2026-12-08T01:00:00Z');
    const tuesdayCutoff = Date.parse('2026-12-09T01:00:00Z');
    const { ingress } = await handleWebhookDeliveryExpectationSet(deps, { ingress_id: ingressId, expected_revision: null, settings }, owner);
    expect(ingress.delivery_expectation).toMatchObject({ status: 'waiting', cutoff_at: mondayCutoff });

    await accept('wrong-type', 'other', 'other');
    expect(store.read(ingressId)?.receipt).toBeUndefined();
    const onTime = await accept('monday', 'event-monday');
    expect(store.read(ingressId)).toMatchObject({ status: 'received', receipt: { delivery_id: onTime.delivery.delivery_id, received_at: at } });

    time('2026-12-08T15:00:00Z');
    expect((await accept('monday', 'event-monday')).duplicate_delivery).toBe(true);
    expect((await accept('tuesday-envelope', 'event-monday')).fresh_events).toEqual([]);
    failAccept = true;
    await expect(accept('uncommitted', 'uncommitted')).rejects.toThrow('fixture rollback');
    expect(store.read(ingressId)).toMatchObject({ status: 'waiting', cutoff_at: tuesdayCutoff });
    expect(store.read(ingressId)?.receipt).toBeUndefined();
    failAccept = false;

    const auditLog = createAuditLogStore(createInMemoryCollection(), createInMemoryCollection());
    const notify = vi.fn(async () => {});
    let quiet = true;
    const runtime = (activeStore = store) => createWebhookDeliveryExpectationAlerts({
      store: activeStore, auditLog, notifier: { notify }, canRun: () => true,
      isQuiet: () => quiet, getPublicBaseUrl: () => 'https://recued.example', now: () => at,
    });
    time('2026-12-09T01:00:00Z');
    const alerts = runtime();
    await alerts.tick();
    expect(notify).not.toHaveBeenCalled();
    quiet = false;
    await alerts.tick();
    const reopenedStore = createWebhookDeliveryStore(db, { now: () => at }).deliveryExpectations!;
    await runtime(reopenedStore).tick();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Expected webhook delivery missing',
      link_url: `https://recued.example/#connections/webhooks/webhook/${ingressId}`,
    }), undefined, expect.objectContaining({ persisted_activity_id: expect.any(String) }));
    expect(await auditLog.listActivities()).toHaveLength(1);
    expect(store.read(ingressId)).toMatchObject({ status: 'missing', cutoff_at: tuesdayCutoff });

    time('2026-12-09T02:00:00Z');
    const late = await accept('late', 'event-late');
    expect(store.read(ingressId)).toMatchObject({ status: 'received_late', cutoff_at: tuesdayCutoff,
      receipt: { delivery_id: late.delivery.delivery_id, received_at: at } });

    time('2026-12-09T15:00:00Z');
    ingressStore.disable(ingressId);
    time('2026-12-10T03:00:00Z');
    expect(store.read(ingressId)).toMatchObject({ status: 'paused', pause_reason: 'webhook_unavailable' });
    await alerts.tick();
    ingressStore.enable(ingressId);
    expect(store.read(ingressId)).toMatchObject({ status: 'waiting', next_cutoff_at: Date.parse('2026-12-11T01:00:00Z') });
    await alerts.tick();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('checks owner authority, event selection, and revision before changing the expectation', async () => {
    const { deliveryStore, ingressStore, ingressId } = await makeHarness({ environment: 'live' });
    const deps = { store: ingressStore, deliveryExpectations: deliveryStore.deliveryExpectations! };
    const request = { ingress_id: ingressId, expected_revision: null, settings };
    await expect(handleWebhookDeliveryExpectationSet(deps, request, undefined)).rejects.toMatchObject({ code: 'permission_denied' });
    await expect(handleWebhookDeliveryExpectationSet(deps, { ...request, settings: { ...settings, event_type: 'other' } }, owner))
      .rejects.toMatchObject({ code: 'resource_changed' });
    const created = await handleWebhookDeliveryExpectationSet(deps, request, owner);
    await expect(handleWebhookDeliveryExpectationSet(deps, request, owner)).resolves.toMatchObject({
      ingress: { delivery_expectation: { revision: created.ingress.delivery_expectation!.revision } },
    });
    await expect(handleWebhookDeliveryExpectationSet(deps, { ...request, settings: null }, owner))
      .rejects.toMatchObject({ code: 'resource_changed' });
    await expect(handleWebhookDeliveryExpectationSet(deps, {
      ...request, settings: null, expected_revision: created.ingress.delivery_expectation!.revision,
    }, owner)).resolves.toMatchObject({ ingress: { delivery_expectation: null } });
  });
});

describe('D-201 Slices 2 / 5B2B durable webhook delivery store', () => {
  it('fails construction when actual retention cannot honor every registered profile horizon', () => {
    const db = new Database(':memory:');
    databases.push(db);
    const requirements = Object.values(WEBHOOK_PROFILE_REGISTRY);

    expect(() => createWebhookDeliveryStore(db, {
      payloadRetentionMs: 1,
      dedupRetentionMs: DEFAULT_WEBHOOK_DEDUP_RETENTION_MS - 1,
      profileDeduplicationRequirements: requirements,
    })).toThrow(
      `profile 'stripe.event.v1' tombstone horizon ${DEFAULT_WEBHOOK_DEDUP_RETENTION_MS}ms`,
    );
    expect(db.prepare(`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name = 'webhook_accepted_deliveries'
    `).get()).toBeUndefined();

    expect(() => createWebhookDeliveryStore(db, {
      profileDeduplicationRequirements: [],
    })).toThrow('profile deduplication requirements must not be empty');
    expect(() => createWebhookDeliveryStore(db, {
      profileDeduplicationRequirements: [requirements[0]!, requirements[0]!],
    })).toThrow("duplicate profile deduplication requirement 'stripe.event.v1'");
    expect(() => createWebhookDeliveryStore(db, {
      profileDeduplicationRequirements: [{
        ...requirements[0]!,
        deduplication: {
          ...requirements[0]!.deduplication,
          tombstone_horizon_ms: 0,
        },
      }],
    })).toThrow("profile 'stripe.event.v1' has an invalid deduplication tombstone horizon");

    expect(() => createWebhookDeliveryStore(db, {
      profileDeduplicationRequirements: requirements,
    })).not.toThrow();
  });

  it('atomically stores encrypted payload/event/outbox rows and preserves the first ack on replay', async () => {
    const harness = await makeHarness();
    const secretPayload = { card_hint: 'not-secret-but-private-4242' };
    const first = await harness.deliveryStore.accept(acceptedInput(harness, {
      payload: secretPayload,
    }));

    expect(first).toMatchObject({
      duplicate_delivery: false,
      response: { status: 202, body: 'accepted-once' },
    });
    expect(first.fresh_events).toEqual([
      expect.objectContaining({
        selected_for_dispatch: true,
        dispatch_state: 'pending',
      }),
    ]);
    const ciphertext = harness.db.prepare(`
      SELECT ciphertext FROM webhook_decoded_payloads
    `).pluck().get() as string;
    expect(ciphertext).not.toContain('not-secret-but-private-4242');
    await expect(harness.deliveryStore.readEventPayload(
      first.fresh_events[0]!.event_id,
    )).resolves.toEqual(secretPayload);
    expect(harness.deliveryStore.listOutbox()).toEqual([
      expect.objectContaining({ state: 'pending', attempt_count: 0 }),
    ]);
    expect(harness.deliveryStore.findDeliveryByRawBodySha256(
      harness.ingressId,
      'a'.repeat(64),
    )).toMatchObject({ delivery_id: first.delivery.delivery_id });
    expect(harness.deliveryStore.findDeliveryByRawBodySha256(
      harness.ingressId,
      'b'.repeat(64),
    )).toBeNull();

    const duplicate = await harness.deliveryStore.accept(acceptedInput(harness, {
      payload: { attacker_replay: true },
      responseBody: 'must-not-replace-original-ack',
    }));
    expect(duplicate).toMatchObject({
      duplicate_delivery: true,
      fresh_events: [],
      response: { body: 'accepted-once' },
    });
    expect(harness.deliveryStore.listDeliveries(harness.ingressId)).toHaveLength(1);
    expect(harness.deliveryStore.listEvents(harness.ingressId)).toHaveLength(1);
    expect(harness.deliveryStore.listOutbox()).toHaveLength(1);
  });

  it('deduplicates overlapping event keys across differently keyed deliveries', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness));
    const overlap = await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'delivery-2',
      eventKey: 'event-1',
      payload: { duplicate_item: true },
    }));
    const ignored = await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'delivery-3',
      eventKey: 'event-2',
      eventType: 'not-selected',
    }));

    expect(overlap).toMatchObject({ duplicate_delivery: false, fresh_events: [] });
    expect(ignored.fresh_events).toEqual([
      expect.objectContaining({
        provider_event_type: 'not-selected',
        selected_for_dispatch: false,
        dispatch_state: 'ignored',
      }),
    ]);
    expect(harness.deliveryStore.listDeliveries(harness.ingressId)).toHaveLength(3);
    expect(harness.deliveryStore.listEvents(harness.ingressId)).toHaveLength(2);
    expect(harness.deliveryStore.listOutbox()).toHaveLength(1);
  });

  it('fails closed when a payload row no longer matches its event identity', async () => {
    const harness = await makeHarness();
    const accepted = await harness.deliveryStore.accept(acceptedInput(harness));
    const eventId = accepted.fresh_events[0]!.event_id;
    harness.db.prepare(`
      UPDATE webhook_decoded_payloads SET event_id = ? WHERE event_id = ?
    `).run('whe_corruptpayloadidentity0000000000', eventId);

    expect(() => harness.deliveryStore.listEventsForDelivery(
      accepted.delivery.delivery_id,
    )).toThrowError(WebhookDeliveryStoreError);
    await expect(harness.deliveryStore.readRetainedEventPayload(eventId))
      .rejects.toMatchObject({ code: 'corrupt' });
  });

  it('aggregates, paginates, expires, and caps content-free rejection summaries', async () => {
    const harness = await makeHarness({
      rejectionRetentionMs: 5_000,
      rejectionBucketMs: 1_000,
    });
    const record = (
      receivedAt: number,
      reason: 'authentication_failed' | 'structural_admission_failed',
      status: number,
    ): void => harness.deliveryStore.recordRejectedDelivery({
      ingress_id: harness.ingressId,
      profile_id: 'generic.static-header-token.v1',
      environment: 'test',
      received_at: receivedAt,
      reason_code: reason,
      http_status: status,
    });
    record(2_000_000_000_000, 'authentication_failed', 401);
    record(2_000_000_000_200, 'authentication_failed', 401);
    // The third observation stays in memory until the next power-of-two
    // checkpoint, bounding unauthenticated-request write amplification.
    record(2_000_000_000_250, 'authentication_failed', 401);
    record(2_000_000_000_300, 'structural_admission_failed', 400);
    record(2_000_000_001_000, 'authentication_failed', 401);
    harness.setNow(2_000_000_001_000);

    const page1 = harness.deliveryStore.listRejectedDeliveriesPage({
      ingress_id: harness.ingressId,
      limit: 1,
    });
    expect(page1).toEqual({
      rejections: [expect.objectContaining({
        bucket_started_at: 2_000_000_001_000,
        reason_code: 'authentication_failed',
        recorded_attempt_count: 1,
      })],
      has_more: true,
    });
    const page2 = harness.deliveryStore.listRejectedDeliveriesPage({
      ingress_id: harness.ingressId,
      limit: 1,
      cursor: {
        bucket_started_at: page1.rejections[0]!.bucket_started_at,
        rejection_id: page1.rejections[0]!.rejection_id,
      },
    });
    expect(page2.rejections).toEqual([expect.objectContaining({
      reason_code: 'authentication_failed',
      first_recorded_at: 2_000_000_000_000,
      last_recorded_at: 2_000_000_000_200,
      recorded_attempt_count: 2,
    })]);
    const page3 = harness.deliveryStore.listRejectedDeliveriesPage({
      ingress_id: harness.ingressId,
      limit: 1,
      cursor: {
        bucket_started_at: page2.rejections[0]!.bucket_started_at,
        rejection_id: page2.rejections[0]!.rejection_id,
      },
    });
    expect(page3).toEqual({
      rejections: [expect.objectContaining({
        reason_code: 'structural_admission_failed',
      })],
      has_more: false,
    });
    const columns = harness.db.prepare(`
      PRAGMA table_info(webhook_rejected_delivery_summaries)
    `).all() as Array<{ name: string }>;
    expect(columns.map((column) => column.name)).toEqual([
      'rejection_id',
      'ingress_id',
      'profile_id',
      'environment',
      'reason_code',
      'http_status',
      'bucket_started_at',
      'first_recorded_at',
      'last_recorded_at',
      'recorded_attempt_count',
      'expires_at',
    ]);

    harness.setNow(2_000_000_006_001);
    expect(harness.deliveryStore.listRejectedDeliveriesPage({
      ingress_id: harness.ingressId,
      limit: 10,
    }).rejections).toEqual([]);

    const capped = await makeHarness({
      rejectionRetentionMs: 5_000,
      rejectionBucketMs: 1_000,
      maxRejectionSummariesPerIngress: 2,
      maxRejectionSummaries: 2,
    });
    for (let index = 0; index < 3; index += 1) {
      capped.deliveryStore.recordRejectedDelivery({
        ingress_id: capped.ingressId,
        profile_id: 'generic.static-header-token.v1',
        environment: 'test',
        received_at: 2_000_000_000_000 + index * 1_000,
        reason_code: 'authentication_failed',
        http_status: 401 + index,
      });
    }
    capped.setNow(2_000_000_002_000);
    expect(capped.deliveryStore.listRejectedDeliveriesPage({
      ingress_id: capped.ingressId,
      limit: 10,
    }).rejections.map((entry) => entry.http_status)).toEqual([403, 402]);
  });

  it('pins shared rejection-id parser results before cursor queries', async () => {
    const harness = await makeHarness();
    for (const rejectionId of [
      `whr_${'a'.repeat(16)}`,
      `whr_${'A0_-'.repeat(32)}`,
    ]) {
      expect(harness.deliveryStore.listRejectedDeliveriesPage({
        ingress_id: harness.ingressId,
        limit: 10,
        cursor: { bucket_started_at: 0, rejection_id: rejectionId },
      })).toEqual({ rejections: [], has_more: false });
    }
    for (const rejectionId of [
      `whr_${'a'.repeat(15)}`,
      `whr_${'a'.repeat(129)}`,
      `whr_${'a'.repeat(15)}.`,
      `whd_${'a'.repeat(16)}`,
      new String(`whr_${'a'.repeat(16)}`),
    ]) {
      expect(() => harness.deliveryStore.listRejectedDeliveriesPage({
        ingress_id: harness.ingressId,
        limit: 10,
        cursor: { bucket_started_at: 0, rejection_id: rejectionId },
      } as never)).toThrow('webhook rejection page: cursor is invalid');
    }

    let rejectionIdReads = 0;
    const accessorCursor = {
      bucket_started_at: 0,
      get rejection_id(): string {
        rejectionIdReads += 1;
        return rejectionIdReads === 1
          ? `whr_${'a'.repeat(16)}`
          : `whr_${'a'.repeat(15)}.`;
      },
    };
    expect(harness.deliveryStore.listRejectedDeliveriesPage({
      ingress_id: harness.ingressId,
      limit: 10,
      cursor: accessorCursor,
    })).toEqual({ rejections: [], has_more: false });
    expect(rejectionIdReads).toBe(1);
  });

  it('keeps logarithmic checkpoints across adjacent-bucket completion interleaving', async () => {
    const harness = await makeHarness({
      rejectionRetentionMs: 10_000,
      rejectionBucketMs: 1_000,
    });
    const base = 2_000_000_000_000;
    const record = (receivedAt: number): void => {
      harness.deliveryStore.recordRejectedDelivery({
        ingress_id: harness.ingressId,
        profile_id: 'generic.static-header-token.v1',
        environment: 'test',
        received_at: receivedAt,
        reason_code: 'authentication_failed',
        http_status: 401,
      });
    };
    // Model profile calls that started on either side of a bucket boundary and
    // completed out of receive order. The third observation in the old bucket
    // must remain below the next checkpoint instead of causing another write.
    record(base);
    record(base + 1_000);
    record(base + 100);
    record(base + 1_100);
    record(base + 200);
    harness.setNow(base + 1_100);

    const rows = harness.deliveryStore.listRejectedDeliveriesPage({
      ingress_id: harness.ingressId,
      limit: 10,
    }).rejections;
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.bucket_started_at === base)).toMatchObject({
      recorded_attempt_count: 2,
      first_recorded_at: base,
      last_recorded_at: base + 100,
    });
    expect(rows.find((row) => row.bucket_started_at === base + 1_000)).toMatchObject({
      recorded_attempt_count: 2,
      first_recorded_at: base + 1_000,
      last_recorded_at: base + 1_100,
    });
  });

  it('evicts the least recently observed summaries when a cap ties within one bucket', async () => {
    const harness = await makeHarness({
      rejectionRetentionMs: 10_000,
      rejectionBucketMs: 1_000,
      maxRejectionSummariesPerIngress: 2,
      maxRejectionSummaries: 2,
    });
    const base = 2_000_000_000_000;
    // D-201 Slice 10AU (10AS finding 4) — three kinds that are not a refusal
    // for the signature: one of those is never evicted by these (below).
    for (const [offset, reason, status] of [
      [10, 'method_not_allowed', 405],
      [20, 'structural_admission_failed', 400],
      [30, 'unsupported_media_type', 415],
    ] as const) {
      harness.deliveryStore.recordRejectedDelivery({
        ingress_id: harness.ingressId,
        profile_id: 'generic.static-header-token.v1',
        environment: 'test',
        received_at: base + offset,
        reason_code: reason,
        http_status: status,
      });
    }
    harness.setNow(base + 30);

    const reasons = harness.deliveryStore.listRejectedDeliveriesPage({
      ingress_id: harness.ingressId,
      limit: 10,
    }).rejections.map((row) => row.reason_code);
    expect(reasons).toHaveLength(2);
    expect(reasons).toEqual(expect.arrayContaining([
      'structural_admission_failed',
      'unsupported_media_type',
    ]));
    expect(reasons).not.toContain('method_not_allowed');
  });

  it('does not let an accepted request erase an unrelated registration fault', async () => {
    const harness = await makeHarness();
    harness.db.prepare(`
      UPDATE webhook_ingresses
      SET intake_state = 'degraded', registration_state = 'drifted',
          last_error_code = 'remote_endpoint_drift'
      WHERE ingress_id = ?
    `).run(harness.ingressId);
    await harness.deliveryStore.accept(acceptedInput(harness));
    // The HTTP listener records health again after the durable accept. That
    // best-effort projection must preserve the same unrelated fault too.
    harness.ingressStore.recordAcceptedDelivery(
      harness.ingressId,
      2_000_000_000_000,
    );
    expect(harness.ingressStore.get(harness.ingressId)).toMatchObject({
      intake_state: 'degraded',
      registration_state: 'drifted',
      last_error_code: 'remote_endpoint_drift',
      last_delivery_at: expect.any(Number),
    });
  });

  it('keeps first/last observed bounds monotonic across out-of-order accepts', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'delivery-newer',
      eventKey: 'event-newer',
      receivedAt: 1_999_999_999_900,
    }));
    await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'delivery-older',
      eventKey: 'event-older',
      receivedAt: 1_999_999_999_800,
    }));

    expect(harness.ingressStore.get(harness.ingressId)).toMatchObject({
      test_observed_at: 1_999_999_999_800,
      last_delivery_at: 1_999_999_999_900,
    });
  });

  it('rejects invalid credential versions and pins accepted text across commit', async () => {
    const harness = await makeHarness();
    const toPrimitive = vi.fn(() => '1');
    const valueOf = vi.fn(() => 1);
    const toString = vi.fn(() => '1');
    const coercible = {
      [Symbol.toPrimitive]: toPrimitive,
      valueOf,
      toString,
    };
    const invalidVersions: unknown[] = [
      '',
      '0',
      '01',
      '+1',
      String(Number.MAX_SAFE_INTEGER + 1),
      '1'.repeat(1_000),
      1,
      Symbol('1'),
      new String('1'),
      coercible,
    ];
    for (let index = 0; index < invalidVersions.length; index += 1) {
      const input = acceptedInput(harness, {
        deliveryKey: `invalid-credential-delivery-${index}`,
        eventKey: `invalid-credential-event-${index}`,
      });
      input.credential_version = invalidVersions[index] as never;
      await expect(harness.deliveryStore.accept(input)).rejects.toMatchObject({
        code: 'conflict',
        message: 'webhook profile returned an invalid credential version',
      });
    }
    expect(toPrimitive).not.toHaveBeenCalled();
    expect(valueOf).not.toHaveBeenCalled();
    expect(toString).not.toHaveBeenCalled();
    expect(harness.deliveryStore.listDeliveries(harness.ingressId)).toEqual([]);

    let credentialVersionReads = 0;
    const pinned = acceptedInput(harness, {
      deliveryKey: 'pinned-credential-delivery',
      eventKey: 'pinned-credential-event',
    });
    Object.defineProperty(pinned, 'credential_version', {
      configurable: true,
      enumerable: true,
      get() {
        credentialVersionReads += 1;
        return credentialVersionReads === 1
          ? '1'
          : String(Number.MAX_SAFE_INTEGER + 1);
      },
    });
    await expect(harness.deliveryStore.accept(pinned)).resolves.toMatchObject({
      duplicate_delivery: false,
      delivery: { credential_version: '1' },
    });
    expect(credentialVersionReads).toBe(1);
  });

  it('requires a verified remaining version before live credential retirement', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'rotation-delivery',
      eventKey: 'rotation-event',
    }));
    const replacement = await harness.ingressStore.writeCredentialVersion(
      harness.ingressId,
      {
        header_name: 'x-test-token',
        header_token: 'replacement-secret-token',
      },
    );
    expect(replacement).toMatchObject({
      version: '2',
      last_verified_at: null,
    });
    expect(() => harness.ingressStore.retireCredentialVersion(
      harness.ingressId,
      1,
    )).toThrow('verify a remaining credential');

    await expect(harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'rotation-delivery',
      eventKey: 'rotation-event',
      credentialVersion: '2',
    }))).resolves.toMatchObject({ duplicate_delivery: true });
    expect(harness.ingressStore.listCredentialVersions(harness.ingressId))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          version: '2',
          last_verified_at: 2_000_000_000_000,
        }),
      ]));
    expect(harness.ingressStore.retireCredentialVersion(
      harness.ingressId,
      1,
    ).intake_state).toBe('enabled');
  });

  it('applies durable outbox backpressure without turning a duplicate into a retry storm', async () => {
    const harness = await makeHarness({ maxOutboxBacklog: 1 });
    await harness.deliveryStore.accept(acceptedInput(harness));
    await expect(harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'delivery-unselected-over-capacity',
      eventKey: 'event-unselected-over-capacity',
      eventType: 'not-selected',
    }))).resolves.toMatchObject({
      duplicate_delivery: false,
      fresh_events: [expect.objectContaining({ dispatch_state: 'ignored' })],
    });
    await expect(harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'delivery-over-capacity',
      eventKey: 'event-over-capacity',
    }))).rejects.toMatchObject({ code: 'backpressure' });
    await expect(harness.deliveryStore.accept(acceptedInput(harness)))
      .resolves.toMatchObject({ duplicate_delivery: true });
    expect(harness.deliveryStore.listDeliveries(harness.ingressId)).toHaveLength(2);
    expect(harness.deliveryStore.listOutbox()).toHaveLength(1);
  });

  it('keeps encrypted decoded payload rows out of the server audit export', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness, {
      payload: { private_export_value: 'must-not-enter-audit-export' },
    }));
    const stored = harness.db.prepare(`
      SELECT payload_ref, ciphertext FROM webhook_decoded_payloads
    `).get() as { payload_ref: string; ciphertext: string };
    harness.db.exec(`
      CREATE TABLE IF NOT EXISTS audit_entries (
        key TEXT PRIMARY KEY,
        data TEXT NOT NULL
      );
    `);
    ensureMemorySchema(harness.db);
    const auditLog = createAuditLogStore(
      createInMemoryCollection(),
      createInMemoryCollection(),
    );
    await auditLog.append(buildAuditEntry({
      run_id: 'run-webhook-payload-export-regression',
      recipe_id: 'recipe-safe',
      recipe_hash: 'hash-safe',
      now: 2_000_000_000_100,
      duration_ms: 0,
      commit_status: 'succeeded',
      config_snapshot: {},
      errors: [],
      trigger_url: null,
      trigger_source: 'manual',
      instance_id: 'owner-webclient',
    }));

    const page = await handleAuditExportPage({
      db: harness.db,
      auditLog,
      serverInstanceId: 'server-webhook-payload-export-regression',
    }, { format: 'json' });
    const exported = JSON.stringify(page);
    expect(exported).not.toContain('must-not-enter-audit-export');
    expect(exported).not.toContain(stored.payload_ref);
    expect(exported).not.toContain(stored.ciphertext);
    expect(exported).not.toContain('webhook_decoded_payloads');
  });

  it('rolls back every row at the injected pre-commit crash point', async () => {
    let crash = true;
    const harness = await makeHarness({
      beforeAcceptCommit: () => {
        if (crash) throw new Error('simulated-before-commit-crash');
      },
    });
    await expect(harness.deliveryStore.accept(acceptedInput(harness)))
      .rejects.toThrow('simulated-before-commit-crash');
    for (const table of [
      'webhook_accepted_deliveries',
      'webhook_accepted_events',
      'webhook_decoded_payloads',
      'webhook_event_outbox',
    ]) {
      expect(tableCount(harness.db, table)).toBe(0);
    }
    expect(harness.ingressStore.get(harness.ingressId)?.last_delivery_at).toBeNull();

    crash = false;
    await expect(harness.deliveryStore.accept(acceptedInput(harness)))
      .resolves.toMatchObject({ duplicate_delivery: false });
  });

  it('cannot commit after a vault lock or ingress retirement wins async encryption', async () => {
    const locked = await makeHarness();
    const pendingLocked = locked.deliveryStore.accept(acceptedInput(locked));
    locked.setPayloadUnlocked(false);
    await expect(pendingLocked).rejects.toMatchObject({ code: 'locked' });
    expect(tableCount(locked.db, 'webhook_accepted_deliveries')).toBe(0);

    const retired = await makeHarness();
    const pendingRetired = retired.deliveryStore.accept(acceptedInput(retired));
    retired.ingressStore.retire(retired.ingressId);
    await expect(pendingRetired).rejects.toBeInstanceOf(WebhookDeliveryStoreError);
    await expect(pendingRetired).rejects.toMatchObject({ code: 'ingress_closed' });
    expect(tableCount(retired.db, 'webhook_accepted_deliveries')).toBe(0);
  });

  it('reclaims expired leases and rejects a stale worker completion', async () => {
    const harness = await makeHarness();
    const accepted = await harness.deliveryStore.accept(acceptedInput(harness));
    const firstClaim = harness.deliveryStore.claimOutbox({ limit: 1, lease_ms: 1_000 });
    expect(firstClaim).toEqual([
      expect.objectContaining({ attempt_count: 1 }),
    ]);
    harness.setNow(2_000_000_002_000);
    const recovered = harness.deliveryStore.claimOutbox({ limit: 1, lease_ms: 1_000 });
    expect(recovered).toEqual([
      expect.objectContaining({
        attempt_count: 2,
        event: expect.objectContaining({
          event_id: accepted.fresh_events[0]!.event_id,
        }),
      }),
    ]);
    expect(() => harness.deliveryStore.markOutboxDispatched(
      firstClaim[0]!.outbox_id,
      firstClaim[0]!.claim_token,
    )).toThrowError(WebhookDeliveryStoreError);
    harness.deliveryStore.markOutboxDispatched(
      recovered[0]!.outbox_id,
      recovered[0]!.claim_token,
    );
    expect(harness.deliveryStore.getEvent(accepted.fresh_events[0]!.event_id))
      .toMatchObject({ dispatch_state: 'dispatched' });
  });

  it('replays the same event id after a crash following the sink side effect', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness));
    const firstClaim = harness.deliveryStore.claimOutbox({ limit: 1, lease_ms: 1_000 });
    const observedIds = [firstClaim[0]!.event.event_id];
    // Simulated process crash: sink side effect happened, no mark call.
    harness.setNow(2_000_000_002_000);
    const result = await dispatchWebhookOutboxOnce(
      harness.deliveryStore,
      {
        dispatch: async (input) => {
          observedIds.push(input.idempotency_key);
        },
      },
      { lease_ms: 1_000, dispatch_timeout_ms: 500 },
    );
    expect(result).toMatchObject({ claimed: 1, dispatched: 1 });
    expect(observedIds).toEqual([
      firstClaim[0]!.event.event_id,
      firstClaim[0]!.event.event_id,
    ]);
  });

  it('does not claim or burn attempts while autonomous dispatch is gated', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness));
    let allowed = false;
    let calls = 0;
    const runtime = createWebhookOutboxRuntime(
      harness.deliveryStore,
      { dispatch: async () => { calls += 1; } },
      {
        canDispatch: () => allowed,
        poll_interval_ms: 60_000,
      },
    );
    runtime.start();
    try {
      await expect(runtime.drainOnce()).resolves.toEqual({
        claimed: 0,
        dispatched: 0,
        retried: 0,
        dead_lettered: 0,
      });
      expect(harness.deliveryStore.listOutbox()[0]).toMatchObject({
        state: 'pending',
        attempt_count: 0,
      });
      expect(calls).toBe(0);

      allowed = true;
      await expect(runtime.drainOnce()).resolves.toMatchObject({
        claimed: 1,
        dispatched: 1,
      });
      expect(calls).toBe(1);
    } finally {
      await runtime.stop();
    }
  });

  it('reconciles durable approval holds before the autonomous dispatch gate', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness));
    const order: string[] = [];
    const runtime = createWebhookOutboxRuntime(
      harness.deliveryStore,
      { dispatch: async () => { order.push('dispatch'); } },
      {
        reconcileWaitingDispatches: async () => { order.push('reconcile'); },
        canDispatch: () => {
          order.push('gate');
          return false;
        },
      },
    );

    await expect(runtime.drainOnce()).resolves.toEqual({
      claimed: 0,
      dispatched: 0,
      retried: 0,
      dead_lettered: 0,
    });
    expect(order).toEqual(['reconcile', 'gate']);
    expect(harness.deliveryStore.listOutbox()[0]).toMatchObject({
      state: 'pending',
      attempt_count: 0,
    });
    await runtime.stop();
  });

  it('fails closed without claiming work when the autonomous gate throws', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness));
    let calls = 0;
    const logs: Array<{ message: string; code: string | number | undefined }> = [];
    const runtime = createWebhookOutboxRuntime(
      harness.deliveryStore,
      { dispatch: async () => { calls += 1; } },
      {
        canDispatch: () => { throw new Error('pause authority unavailable'); },
        log: (_level, message, metadata) => {
          logs.push({ message, code: metadata.code });
        },
      },
    );

    await expect(runtime.drainOnce()).resolves.toEqual({
      claimed: 0,
      dispatched: 0,
      retried: 0,
      dead_lettered: 0,
    });
    expect(harness.deliveryStore.listOutbox()[0]).toMatchObject({
      state: 'pending',
      attempt_count: 0,
    });
    expect(calls).toBe(0);
    expect(logs).toEqual([{
      message: 'webhook outbox dispatch gate unavailable',
      code: 'dispatch_gate_unavailable',
    }]);
    await runtime.stop();
  });

  it('waits for an active dispatch pass before shutdown completes', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness));
    let enterDispatch!: () => void;
    const dispatchEntered = new Promise<void>((resolve) => { enterDispatch = resolve; });
    let releaseDispatch!: () => void;
    const dispatchReleased = new Promise<void>((resolve) => { releaseDispatch = resolve; });
    const runtime = createWebhookOutboxRuntime(harness.deliveryStore, {
      dispatch: async () => {
        enterDispatch();
        await dispatchReleased;
      },
    });

    const activePass = runtime.drainOnce();
    await dispatchEntered;
    let stopped = false;
    const stopping = runtime.stop().then(() => { stopped = true; });
    await Promise.resolve();
    expect(stopped).toBe(false);
    releaseDispatch();
    await expect(activePass).resolves.toMatchObject({ dispatched: 1 });
    await stopping;
    expect(stopped).toBe(true);
  });

  it('waits for a recipe dispatch that outlives its polling-pass timeout', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness));
    let releaseDispatch!: () => void;
    const dispatchReleased = new Promise<void>((resolve) => {
      releaseDispatch = resolve;
    });
    let dispatchEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      dispatchEntered = resolve;
    });
    const runtime = createWebhookOutboxRuntime(harness.deliveryStore, {
      dispatch: async () => {
        dispatchEntered();
        await dispatchReleased;
      },
    }, {
      dispatch_timeout_ms: 1,
      base_retry_ms: 0,
      max_retry_ms: 0,
    });

    const pass = runtime.drainOnce();
    await entered;
    await expect(pass).resolves.toMatchObject({ claimed: 1, retried: 1 });

    let stopped = false;
    const stopping = runtime.stop().then(() => { stopped = true; });
    await Promise.resolve();
    expect(stopped).toBe(false);

    releaseDispatch();
    await stopping;
    expect(stopped).toBe(true);
  });

  it('pauses claims at the residual dispatch ceiling without burning attempts', async () => {
    const harness = await makeHarness();
    for (let index = 1; index <= 3; index += 1) {
      await harness.deliveryStore.accept(acceptedInput(harness, {
        deliveryKey: `delivery-cap-${index}`,
        eventKey: `event-cap-${index}`,
      }));
    }
    const gates: Array<{ promise: Promise<void>; resolve: () => void }> = [];
    const logs: Array<{ message: string; code: string | number | undefined }> = [];
    const runtime = createWebhookOutboxRuntime(harness.deliveryStore, {
      dispatch: () => {
        let resolve!: () => void;
        const promise = new Promise<void>((done) => { resolve = done; });
        gates.push({ promise, resolve });
        return promise;
      },
    }, {
      max_active_dispatches: 2,
      dispatch_timeout_ms: 1,
      base_retry_ms: 0,
      max_retry_ms: 0,
      log: (_level, message, metadata) => {
        logs.push({ message, code: metadata.code });
      },
    });

    await expect(runtime.drainOnce()).resolves.toMatchObject({
      claimed: 2,
      retried: 2,
    });
    expect(gates).toHaveLength(2);
    expect(harness.deliveryStore.listOutbox().map((row) => row.attempt_count).sort())
      .toEqual([0, 1, 1]);

    await expect(runtime.drainOnce()).resolves.toEqual({
      claimed: 0,
      dispatched: 0,
      retried: 0,
      dead_lettered: 0,
    });
    await expect(runtime.drainOnce()).resolves.toMatchObject({ claimed: 0 });
    expect(gates).toHaveLength(2);
    expect(harness.deliveryStore.listOutbox().map((row) => row.attempt_count).sort())
      .toEqual([0, 1, 1]);
    expect(logs).toEqual([{
      message: 'webhook outbox active dispatch ceiling reached',
      code: 'active_dispatch_ceiling',
    }]);

    gates[0]!.resolve();
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    await expect(runtime.drainOnce()).resolves.toMatchObject({
      claimed: 1,
      retried: 1,
    });
    expect(gates).toHaveLength(3);
    expect(WEBHOOK_OUTBOX_MAX_ACTIVE_DISPATCHES).toBe(16);

    for (const gate of gates) gate.resolve();
    await runtime.stop();
  });

  it('refuses a fresh explicit pass after shutdown closes admission', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness));
    let calls = 0;
    const runtime = createWebhookOutboxRuntime(harness.deliveryStore, {
      dispatch: async () => { calls += 1; },
    });

    await runtime.stop();

    await expect(runtime.drainOnce()).resolves.toEqual({
      claimed: 0,
      dispatched: 0,
      retried: 0,
      dead_lettered: 0,
    });
    expect(calls).toBe(0);
    expect(harness.deliveryStore.listOutbox()[0]).toMatchObject({
      state: 'pending',
      attempt_count: 0,
    });
  });

  it('dead-letters an expired crash claim once its attempt ceiling is reached', async () => {
    const harness = await makeHarness();
    const accepted = await harness.deliveryStore.accept(acceptedInput(harness));
    const crashed = harness.deliveryStore.claimOutbox({ limit: 1, lease_ms: 1_000 });
    expect(crashed[0]).toMatchObject({ attempt_count: 1 });
    harness.setNow(2_000_000_002_000);
    let sinkCalls = 0;

    await expect(dispatchWebhookOutboxOnce(
      harness.deliveryStore,
      { dispatch: async () => { sinkCalls += 1; } },
      {
        batch_size: 0,
        lease_ms: 1_000,
        dispatch_timeout_ms: 500,
        max_attempts: 1,
      },
    )).rejects.toThrow('batch_size');
    expect(harness.deliveryStore.listOutbox()[0])
      .toMatchObject({ state: 'leased', attempt_count: 1 });
    expect(harness.deliveryStore.claimOutbox({
      limit: 1,
      lease_ms: 1_000,
      max_attempts: 1,
    })).toEqual([]);

    const result = await dispatchWebhookOutboxOnce(
      harness.deliveryStore,
      { dispatch: async () => { sinkCalls += 1; } },
      { lease_ms: 1_000, dispatch_timeout_ms: 500, max_attempts: 1 },
    );

    expect(result).toEqual({
      claimed: 0,
      dispatched: 0,
      retried: 0,
      dead_lettered: 1,
    });
    expect(sinkCalls).toBe(0);
    expect(harness.deliveryStore.listOutbox()).toEqual([
      expect.objectContaining({
        state: 'dead_letter',
        attempt_count: 1,
        last_error_code: 'lease_expired_attempt_limit',
      }),
    ]);
    expect(harness.deliveryStore.getEvent(accepted.fresh_events[0]!.event_id))
      .toMatchObject({ dispatch_state: 'dead_letter' });
  });

  it('retries with bounded attempts and dead-letters without persisting an exception', async () => {
    const harness = await makeHarness();
    await harness.deliveryStore.accept(acceptedInput(harness));
    const sink = { dispatch: async () => { throw new Error('secret-bearing failure text'); } };

    const first = await dispatchWebhookOutboxOnce(harness.deliveryStore, sink, {
      max_attempts: 2,
      base_retry_ms: 0,
      max_retry_ms: 0,
    });
    const second = await dispatchWebhookOutboxOnce(harness.deliveryStore, sink, {
      max_attempts: 2,
      base_retry_ms: 0,
      max_retry_ms: 0,
    });
    expect(first).toMatchObject({ retried: 1, dead_lettered: 0 });
    expect(second).toMatchObject({ retried: 0, dead_lettered: 1 });
    expect(harness.deliveryStore.listOutbox()).toEqual([
      expect.objectContaining({
        state: 'dead_letter',
        attempt_count: 2,
        last_error_code: 'dispatch_failed',
      }),
    ]);
    expect(JSON.stringify(harness.deliveryStore.listOutbox()))
      .not.toContain('secret-bearing failure text');
  });

  it('keeps payloads behind pending/dead-letter work and tombstones beyond payload retention', async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const accepted = await harness.deliveryStore.accept(acceptedInput(harness));
    const eventId = accepted.fresh_events[0]!.event_id;

    harness.setNow(2_000_000_000_150);
    expect(harness.deliveryStore.prune()).toMatchObject({ payloads_deleted: 0 });
    await expect(harness.deliveryStore.readEventPayload(eventId)).resolves.toEqual({ safe: true });

    await dispatchWebhookOutboxOnce(harness.deliveryStore, {
      dispatch: async () => {},
    });
    expect(harness.deliveryStore.prune()).toMatchObject({ payloads_deleted: 1 });
    await expect(harness.deliveryStore.readEventPayload(eventId)).resolves.toBeNull();
    expect(harness.deliveryStore.listEvents(harness.ingressId)).toHaveLength(1);

    harness.setPayloadUnlocked(false);
    await expect(harness.deliveryStore.accept(acceptedInput(harness, {
      payload: { replay_after_payload_prune: true },
    }))).resolves.toMatchObject({ duplicate_delivery: true, fresh_events: [] });
    expect(harness.deliveryStore.listOutbox()).toHaveLength(1);

    harness.setNow(2_000_000_000_250);
    expect(harness.deliveryStore.prune()).toMatchObject({
      outbox_rows_deleted: 1,
      events_deleted: 1,
      deliveries_deleted: 1,
    });
  });

  it('prunes only eligible rows for the selected ingress and includes rejected summaries', async () => {
    const harness = await makeHarness({
      payloadRetentionMs: 100,
      dedupRetentionMs: 200,
      rejectionRetentionMs: 100,
    });
    const base = 2_000_000_000_000;
    const other = harness.ingressStore.create({
      display_name: 'Other retention scope',
      profile_id: 'generic.static-header-token.v1',
      environment: 'test',
      paired_connection_id: null,
      registration_mode: 'manual',
      selected_event_types: ['delivery'],
    });
    await harness.ingressStore.writeCredentialVersion(other.ingress_id, {
      header_name: 'x-other-test-token',
      header_token: 'other-fixture-secret-token',
    });
    harness.db.prepare(`
      UPDATE webhook_ingresses
      SET intake_state = 'enabled', registration_state = 'registered', enabled_at = ?
      WHERE ingress_id = ?
    `).run(base, other.ingress_id);
    await harness.deliveryStore.accept(acceptedInput(harness, {
      ingressId: other.ingress_id,
      deliveryKey: 'other-delivery',
      eventKey: 'other-event',
    }));
    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} });
    await harness.deliveryStore.accept(acceptedInput(harness));
    for (const ingressId of [harness.ingressId, other.ingress_id]) {
      harness.deliveryStore.recordRejectedDelivery({
        ingress_id: ingressId,
        profile_id: 'generic.static-header-token.v1',
        environment: 'test',
        received_at: base,
        reason_code: 'authentication_failed',
        http_status: 401,
      });
    }

    harness.setNow(base + 50);
    expect(harness.deliveryStore.pruneIngress({
      ingress_id: harness.ingressId,
    })).toEqual({
      payloads_deleted: 0,
      outbox_rows_deleted: 0,
      events_deleted: 0,
      deliveries_deleted: 0,
      rejected_summaries_deleted: 0,
    });

    harness.setNow(base + 250);
    expect(harness.deliveryStore.pruneIngress({
      ingress_id: harness.ingressId,
    })).toMatchObject({
      payloads_deleted: 0,
      rejected_summaries_deleted: 1,
    });
    // Pending delivery work and its payload survive even after the payload
    // threshold; completed rows and the eligible rejection on the other ingress
    // are outside this scoped pass even though global retention could delete them.
    expect(harness.deliveryStore.listDeliveries(harness.ingressId)).toHaveLength(1);
    for (const table of [
      'webhook_decoded_payloads',
      'webhook_accepted_events',
      'webhook_accepted_deliveries',
      'webhook_rejected_delivery_summaries',
    ]) {
      expect(harness.db.prepare(`
        SELECT ingress_id FROM ${table} WHERE ingress_id = ?
      `).all(other.ingress_id)).toEqual([{ ingress_id: other.ingress_id }]);
    }
    expect(harness.deliveryStore.listOutbox()).toEqual([
      expect.objectContaining({ state: 'dispatched' }),
      expect.objectContaining({ state: 'pending' }),
    ]);

    expect(harness.deliveryStore.prune()).toMatchObject({
      payloads_deleted: 1,
      outbox_rows_deleted: 1,
      events_deleted: 1,
      deliveries_deleted: 1,
      rejected_summaries_deleted: 1,
    });
    expect(harness.deliveryStore.listOutbox()).toEqual([
      expect.objectContaining({ state: 'pending' }),
    ]);

    expect(() => harness.deliveryStore.pruneIngress({
      ingress_id: 'not-an-ingress',
    })).toThrow('ingress_id has invalid shape');
  });

  it('paginates same-millisecond deliveries and distinguishes retained JSON null from expiry', async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const first = await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'delivery-page-1',
      eventKey: 'event-page-1',
      receivedAt: 2_000_000_000_000,
      payload: null,
    }));
    const second = await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'delivery-page-2',
      eventKey: 'event-page-2',
      receivedAt: 2_000_000_000_000,
    }));
    const third = await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'delivery-page-3',
      eventKey: 'event-page-3',
      receivedAt: 1_999_999_999_900,
    }));

    const page1 = harness.deliveryStore.listDeliveriesPage({
      ingress_id: harness.ingressId,
      limit: 1,
    });
    expect(page1).toEqual({ deliveries: [first.delivery], has_more: true });
    const page2 = harness.deliveryStore.listDeliveriesPage({
      ingress_id: harness.ingressId,
      limit: 1,
      cursor: {
        received_at: first.delivery.received_at,
        delivery_id: first.delivery.delivery_id,
      },
    });
    expect(page2).toEqual({ deliveries: [second.delivery], has_more: true });
    const page3 = harness.deliveryStore.listDeliveriesPage({
      ingress_id: harness.ingressId,
      limit: 1,
      cursor: {
        received_at: second.delivery.received_at,
        delivery_id: second.delivery.delivery_id,
      },
    });
    expect(page3).toEqual({ deliveries: [third.delivery], has_more: false });

    const firstEventId = first.fresh_events[0]!.event_id;
    expect(harness.deliveryStore.listEventsForDelivery(first.delivery.delivery_id))
      .toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ event_id: firstEventId }),
          payload_retained: true,
          payload_expires_at: 2_000_000_000_100,
        }),
      ]);
    await expect(harness.deliveryStore.readRetainedEventPayload(firstEventId))
      .resolves.toEqual({ payload: null });

    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} });
    harness.setNow(2_000_000_000_150);
    expect(harness.deliveryStore.prune()).toMatchObject({ payloads_deleted: 3 });
    expect(harness.deliveryStore.listEventsForDelivery(first.delivery.delivery_id))
      .toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ event_id: firstEventId }),
          payload_retained: false,
          payload_expires_at: null,
        }),
      ]);
    await expect(harness.deliveryStore.readRetainedEventPayload(firstEventId))
      .resolves.toBeNull();
  });
});

// D-201 Slice 10AN (the owner's call, 2026-11-20) — a webhook that refuses
// every message read healthy: nothing counted the refusals but the bounded
// summaries, which nothing read for health.
describe('D-201 Slice 10AU — the refusals for the signature, kept apart and trusted only up to now', () => {
  const MINUTE = 60_000;
  const start = 2_000_000_000_000;
  type Reason = Parameters<WebhookDeliveryStore['recordRejectedDelivery']>[0]['reason_code'];
  const STATUS: Partial<Record<Reason, number>> = {
    authentication_failed: 401,
    method_not_allowed: 405,
    unsupported_media_type: 415,
    uri_too_long: 414,
    request_headers_too_large: 431,
  };
  const recorder = (harness: Harness) => (at: number, reason: Reason = 'authentication_failed', ingressId = harness.ingressId) => {
    harness.setNow(at);
    harness.deliveryStore.recordRejectedDelivery({
      ingress_id: ingressId,
      profile_id: 'generic.static-header-token.v1',
      environment: 'test',
      received_at: at,
      reason_code: reason,
      http_status: STATUS[reason] ?? 400,
    });
  };
  const anotherWebhook = async (harness: Harness): Promise<string> => {
    const other = harness.ingressStore.create({
      display_name: 'Another webhook',
      profile_id: 'generic.static-header-token.v1',
      environment: 'test',
      paired_connection_id: null,
      registration_mode: 'manual',
      selected_event_types: ['delivery'],
    });
    await harness.ingressStore.writeCredentialVersion(other.ingress_id, {
      header_name: 'x-test-token',
      header_token: 'another-fixture-token',
    });
    harness.db.prepare(`
      UPDATE webhook_ingresses SET intake_state = 'enabled', registration_state = 'registered', enabled_at = ?
      WHERE ingress_id = ?
    `).run(start, other.ingress_id);
    return other.ingress_id;
  };

  // 10AS finding 4 — an outsider's other bad requests filled the 500 summaries
  // and evicted the refusals a run counts from: the webhook read healthy.
  it('no other kind of bad request evicts them, at the webhook or across the server', async () => {
    const harness = await makeHarness({
      rejectionRetentionMs: 24 * 60 * MINUTE,
      maxRejectionSummariesPerIngress: 2,
      maxRejectionSummaries: 3,
    });
    const record = recorder(harness);
    const other = await anotherWebhook(harness);
    record(start);
    record(start + MINUTE);
    // Then, minute by minute, every other kind of bad request, at this
    // webhook's address and at another's: far past both caps.
    const kinds: Reason[] = ['method_not_allowed', 'unsupported_media_type', 'uri_too_long', 'request_headers_too_large'];
    for (let minute = 2; minute < 40; minute += 1) {
      for (const kind of kinds) {
        record(start + minute * MINUTE, kind);
        record(start + minute * MINUTE, kind, other);
      }
    }
    // Before 10AU: none left, and the run read nothing.
    expect(harness.deliveryStore.authenticationRefusalsSince(harness.ingressId, null))
      .toEqual({ refused: 2, first_at: start });
    const rows = (ingressId: string) => harness.deliveryStore.listRejectedDeliveriesPage({ ingress_id: ingressId, limit: 50 })
      .rejections.map((row) => row.reason_code);
    // The other kinds keep their own caps: two at the webhook, three across.
    expect(rows(harness.ingressId).filter((reason) => reason === 'authentication_failed')).toHaveLength(2);
    expect(rows(harness.ingressId).filter((reason) => reason !== 'authentication_failed').length
      + rows(other).length).toBe(3);
    // Refusals for the signature evict only their own, the oldest first, and
    // only at their webhook: another webhook's never count against them.
    record(start + 40 * MINUTE, 'authentication_failed', other);
    record(start + 41 * MINUTE, 'authentication_failed', other);
    record(start + 42 * MINUTE, 'authentication_failed', other);
    expect(harness.deliveryStore.authenticationRefusalsSince(harness.ingressId, null))
      .toEqual({ refused: 2, first_at: start });
    expect(harness.deliveryStore.authenticationRefusalsSince(other, null))
      .toEqual({ refused: 2, first_at: start + 41 * MINUTE });
    record(start + 43 * MINUTE);
    expect(harness.deliveryStore.authenticationRefusalsSince(harness.ingressId, null))
      .toEqual({ refused: 2, first_at: start + MINUTE });
  });

  // D-201 Slice 10BB (10AY finding 6) — refusals stamped while the clock ran
  // ahead were kept as the newest: they filled the cap, were never read, and
  // every real refusal after the clock was set right was evicted, so a webhook
  // refusing every message read healthy until they expired.
  it('refusals stamped ahead go first when the cap is full: the ones a run reads stay', async () => {
    const harness = await makeHarness({
      rejectionRetentionMs: 3 * 24 * 60 * MINUTE,
      maxRejectionSummariesPerIngress: 3,
    });
    const record = recorder(harness);
    const DAY = 24 * 60 * MINUTE;
    // The clock a day ahead: three refused, filling the cap.
    record(start + DAY);
    record(start + DAY + MINUTE);
    record(start + DAY + 2 * MINUTE);
    // The clock set right: ten minutes of refusals.
    for (let minute = 0; minute < 10; minute += 1) record(start + minute * MINUTE);
    harness.setNow(start + 10 * MINUTE);
    // Before 10BB: only the three stamped ahead were left, and the run read none.
    expect(harness.deliveryStore.authenticationRefusalsSince(harness.ingressId, null))
      .toEqual({ refused: 3, first_at: start + 7 * MINUTE });
  });

  // 10AS finding 25 — refusals stamped while the clock ran ahead were read:
  // the webhook stayed degraded, and was set again, while every message
  // verified.
  it('reads only what is not ahead of now, and a verified message forgets what was stamped after it', async () => {
    const harness = await makeHarness({ rejectionRetentionMs: 3 * 24 * 60 * MINUTE });
    const record = recorder(harness);
    const since = (at: number | null) => harness.deliveryStore.authenticationRefusalsSince(harness.ingressId, at);
    const DAY = 24 * 60 * MINUTE;
    // The clock a day ahead: three refused, a minute apart.
    record(start + DAY);
    record(start + DAY + MINUTE);
    record(start + DAY + 2 * MINUTE);
    // A malformed one too: not a refusal for the signature, never forgotten.
    record(start + DAY + 3 * MINUTE, 'method_not_allowed');
    // The clock set right: none of them is read.
    harness.setNow(start + 10 * MINUTE);
    expect(since(null)).toBeNull();
    expect(since(start)).toBeNull();
    // A minute whose first refusal is not ahead and whose last is: one, from its
    // first.
    record(start + 11 * MINUTE);
    record(start + 11 * MINUTE + 30_000);
    harness.setNow(start + 11 * MINUTE + 10_000);
    expect(since(null)).toEqual({ refused: 1, first_at: start + 11 * MINUTE });
    expect(since(start + 11 * MINUTE)).toBeNull();
    harness.setNow(start + 12 * MINUTE);
    expect(since(null)).toEqual({ refused: 2, first_at: start + 11 * MINUTE });
    // A verified message: the ones stamped after it, past the tolerance its
    // time keeps, are forgotten.
    await harness.deliveryStore.accept(acceptedInput(harness, { receivedAt: start + 12 * MINUTE }));
    harness.setNow(start + DAY + 10 * MINUTE);
    // Before 10AU: three, once the clock passed them.
    expect(since(null)).toEqual({ refused: 2, first_at: start + 11 * MINUTE });
    expect(harness.deliveryStore.listRejectedDeliveriesPage({ ingress_id: harness.ingressId, limit: 10 })
      .rejections.map((row) => row.reason_code).sort()).toEqual(['authentication_failed', 'method_not_allowed']);
  });

  it('a duplicate verified message forgets them too, and the tolerance keeps one stamped within it', async () => {
    const harness = await makeHarness({ rejectionRetentionMs: 3 * 24 * 60 * MINUTE });
    const record = recorder(harness);
    await harness.deliveryStore.accept(acceptedInput(harness, { receivedAt: start }));
    record(start + 5 * MINUTE + 50_000);
    record(start + 2 * 60 * MINUTE);
    harness.setNow(start + 5 * MINUTE);
    // The same message again: verified, a duplicate.
    const duplicate = await harness.deliveryStore.accept(acceptedInput(harness, { receivedAt: start + 5 * MINUTE }));
    expect(duplicate.duplicate_delivery).toBe(true);
    harness.setNow(start + 3 * 60 * MINUTE);
    // Within the minute's tolerance: kept. Two hours ahead: forgotten.
    expect(harness.deliveryStore.authenticationRefusalsSince(harness.ingressId, null))
      .toEqual({ refused: 1, first_at: start + 5 * MINUTE + 50_000 });
  });
});

describe('D-201 Slice 10AN — the messages refused for their signature since the last verified one', () => {
  it('counts them from the bounded summaries, after the time given, and only for their signature', async () => {
    const harness = await makeHarness({ rejectionRetentionMs: 60 * 60 * 1000 });
    const MINUTE = 60_000;
    const start = 2_000_000_000_000;
    const record = (at: number, reason: 'authentication_failed' | 'structural_admission_failed' = 'authentication_failed') => {
      harness.setNow(at);
      harness.deliveryStore.recordRejectedDelivery({
        ingress_id: harness.ingressId,
        profile_id: 'generic.static-header-token.v1',
        environment: 'test',
        received_at: at,
        reason_code: reason,
        http_status: reason === 'authentication_failed' ? 401 : 400,
      });
    };
    const since = (at: number | null) => harness.deliveryStore.authenticationRefusalsSince(harness.ingressId, at);
    expect(since(null)).toBeNull();
    // One a minute, three minutes running, and a malformed one beside them.
    record(start);
    record(start + MINUTE);
    record(start + MINUTE + 1_000, 'structural_admission_failed');
    record(start + 2 * MINUTE);
    expect(since(null)).toEqual({ refused: 3, first_at: start });
    // A message verified between the first and the second.
    expect(since(start + 30_000)).toEqual({ refused: 2, first_at: start + MINUTE });
    expect(since(start + 2 * MINUTE)).toBeNull();
    // A verified message inside a minute: that minute counts once, from its
    // refusal after it, so "at least" stays true.
    record(start + 3 * MINUTE);
    record(start + 3 * MINUTE + 20_000);
    expect(since(start + 3 * MINUTE + 10_000)).toEqual({ refused: 1, first_at: start + 3 * MINUTE + 20_000 });
    // D-201 Slice 10AR (10AM's mutation D10) — a minute wholly after it counts
    // in full, from its first refusal: every row above held one.
    expect(since(start + 2 * MINUTE + 30_000)).toEqual({ refused: 2, first_at: start + 3 * MINUTE });
    // Another webhook's are its own.
    expect(harness.deliveryStore.authenticationRefusalsSince('whi_ffffffffffffffffffffffffffffffff', null)).toBeNull();
    // Past their retention they are gone.
    harness.setNow(start + 5 * MINUTE + 60 * 60 * 1000);
    expect(since(null)).toBeNull();
  });

  // D-201 Slice 10AR (10AM finding 28) — it only moved forward: one stamped by a
  // clock that ran ahead hid every refusal after it until the clock caught up.
  it('D-201 Slice 10AR — a last verified message more than a minute ahead gives way to the next one accepted', async () => {
    const harness = await makeHarness();
    const at = 2_000_000_000_000;
    const lastDelivery = () => harness.ingressStore.get(harness.ingressId)!.last_delivery_at;
    harness.setNow(at);
    await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'ahead', eventKey: 'ahead', receivedAt: at + 60 * 60 * 1000,
    }));
    expect(lastDelivery()).toBe(at + 60 * 60 * 1000);
    await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'set-right', eventKey: 'set-right', receivedAt: at,
    }));
    expect(lastDelivery()).toBe(at);
    // Nearer than the tolerance: two accepts finishing out of order. Kept.
    await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'later', eventKey: 'later', receivedAt: at + WEBHOOK_LAST_DELIVERY_AHEAD_TOLERANCE_MS,
    }));
    await harness.deliveryStore.accept(acceptedInput(harness, {
      deliveryKey: 'earlier', eventKey: 'earlier', receivedAt: at + 1,
    }));
    expect(lastDelivery()).toBe(at + WEBHOOK_LAST_DELIVERY_AHEAD_TOLERANCE_MS);
  });
});

// D-403 slice 5 (2026-11-28, "do slice 5") — the owner's Storage purge of webhook deliveries by when they
// were received, across every webhook: only what the store's own prune could take now.
describe('D-403 slice 5 — webhook deliveries received before a date', () => {
  it('takes a delivery past its protection whose events are done; keeps one still protected or pinned by a waiting run', async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const T = 2_000_000_000_000;
    // Two deliveries at T, both handed off to their recipes; the second's payload is pinned by a run waiting
    // for the owner. One more arrives later.
    const done = await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'done', eventKey: 'e-done' }));
    const pinned = await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'pinned', eventKey: 'e-pinned' }));
    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} });
    harness.db.prepare('INSERT INTO webhook_payload_pins (pin_id, event_id, run_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run('pin-1', pinned.fresh_events[0]!.event_id, 'run-waiting', T, T);
    await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'late', eventKey: 'e-late', receivedAt: T + 150 }));
    // Within its replay protection, nothing goes, whatever the date.
    harness.setNow(T + 150);
    expect(harness.deliveryStore.countReceivedBefore(T + 1)).toMatchObject({ deliveries: 0, kept: 2 });
    // Past it: the one handed off goes; the pinned one stays; the late one is not from before the date.
    harness.setNow(T + 250);
    const counted = harness.deliveryStore.countReceivedBefore(T + 1);
    expect(counted).toMatchObject({ deliveries: 1, kept: 1, oldest: T, newest: T });
    expect(counted.bytes).toBeGreaterThan(0);
    expect(harness.deliveryStore.pruneReceivedBefore(T + 1)).toMatchObject({ deliveries_deleted: 1, events_deleted: 1 });
    expect(tableCount(harness.db, 'webhook_accepted_deliveries')).toBe(2);
    const left = harness.deliveryStore.listEvents(harness.ingressId).map((event) => event.event_id);
    expect(left).not.toContain(done.fresh_events[0]!.event_id);
    expect(left).toContain(pinned.fresh_events[0]!.event_id);
    // Every delivery by when it came, through its own index (D-403 §4.2: no scan of a large table).
    const plan = (harness.db.prepare('EXPLAIN QUERY PLAN SELECT count(*) FROM webhook_accepted_deliveries WHERE received_at < ?').all(T) as Array<{ detail: string }>)
      .map((row) => row.detail).join(' ');
    expect(plan).toMatch(/idx_webhook_deliveries_received/u);
  });

  it('⛔ a delivery that brought no new event is kept for its own replay protection', async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const T = 2_000_000_000_000;
    await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'first', eventKey: 'e-1' }));
    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} });
    // The sender sends the same event again under another delivery, later: nothing new to run, but a retry
    // of this delivery must still be recognised.
    harness.setNow(T + 150);
    const again = await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'second', eventKey: 'e-1', receivedAt: T + 150 }));
    expect(again.fresh_events).toEqual([]);
    harness.setNow(T + 250);
    // The first is past its protection; the second, with no event of its own, is not.
    expect(harness.deliveryStore.countReceivedBefore(T + 200)).toMatchObject({ deliveries: 1, kept: 1 });
    expect(harness.deliveryStore.pruneReceivedBefore(T + 200)).toMatchObject({ deliveries_deleted: 1 });
    expect(tableCount(harness.db, 'webhook_accepted_deliveries')).toBe(1);
    harness.setNow(T + 400);
    expect(harness.deliveryStore.countReceivedBefore(T + 200)).toMatchObject({ deliveries: 1, kept: 0 });
  });

  it("⛔ an event's own state keeps its delivery, not only its outbox row", async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const T = 2_000_000_000_000;
    const accepted = await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'one', eventKey: 'e-one' }));
    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} });
    // An event dead-lettered after its hand-off, its outbox row done: it waits for the owner.
    harness.db.prepare("UPDATE webhook_accepted_events SET dispatch_state = 'dead_letter', resolved_at = NULL WHERE event_id = ?")
      .run(accepted.fresh_events[0]!.event_id);
    harness.setNow(T + 10_000);
    expect(harness.deliveryStore.countReceivedBefore(T + 1)).toMatchObject({ deliveries: 0, kept: 1 });
    expect(harness.deliveryStore.pruneReceivedBefore(T + 1)).toMatchObject({ deliveries_deleted: 0 });
  });

  it('⛔ an event still pending keeps its delivery, past its window or not', async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const T = 2_000_000_000_000;
    await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'pending', eventKey: 'e-pending' }));
    harness.setNow(T + 10_000);
    expect(harness.deliveryStore.countReceivedBefore(T + 1)).toMatchObject({ deliveries: 0, kept: 1 });
    expect(harness.deliveryStore.pruneReceivedBefore(T + 1)).toMatchObject({ deliveries_deleted: 0 });
    expect(tableCount(harness.db, 'webhook_accepted_deliveries')).toBe(1);
  });
});

// D-201 retention on its own (2026-11-28, the owner: "hook up the webhook store's auto cleanup"): the
// hourly pass runs `pruneBatch`, the store's own retention a batch at a time.
describe('D-201 — the retention pass, a batch at a time', () => {
  const T = 2_000_000_000_000;
  /** Every event, outbox row and payload as a set of ids, and any payload or event left without its parent. */
  const state = (db: Database.Database) => ({
    deliveries: (db.prepare('SELECT delivery_dedup_key AS k FROM webhook_accepted_deliveries ORDER BY 1').all() as Array<{ k: string }>).map((r) => r.k),
    events: (db.prepare('SELECT event_dedup_key AS k FROM webhook_accepted_events ORDER BY 1').all() as Array<{ k: string }>).map((r) => r.k),
    payloads: tableCount(db, 'webhook_decoded_payloads'),
    outbox: tableCount(db, 'webhook_event_outbox'),
    orphanPayloads: (db.prepare(`SELECT count(*) AS n FROM webhook_decoded_payloads p
      WHERE NOT EXISTS (SELECT 1 FROM webhook_accepted_events e WHERE e.event_id = p.event_id)`).get() as { n: number }).n,
  });
  /** Five deliveries handed off, one still pending, one pinned by a run waiting for the owner, one dead
   *  letter still open, and one too recent: what the pass may take and what it must keep. */
  const world = async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    for (const n of [1, 2, 3, 4, 5]) await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: `done-${n}`, eventKey: `e-done-${n}` }));
    const pinned = await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'pinned', eventKey: 'e-pinned' }));
    const open = await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'open', eventKey: 'e-open' }));
    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} }, { batch_size: 50 });
    harness.db.prepare('INSERT INTO webhook_payload_pins (pin_id, event_id, run_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run('pin-1', pinned.fresh_events[0]!.event_id, 'run-waiting', T, T);
    harness.db.prepare("UPDATE webhook_accepted_events SET dispatch_state = 'dead_letter', resolved_at = NULL WHERE event_id = ?")
      .run(open.fresh_events[0]!.event_id);
    await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'pending', eventKey: 'e-pending' }));
    await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'recent', eventKey: 'e-recent', receivedAt: T + 240 }));
    harness.setNow(T + 250);
    return harness;
  };

  it('takes what the whole pass takes, a batch at a time, never leaving a payload without its event', async () => {
    const whole = await world();
    whole.deliveryStore.prune(T + 250);
    const batched = await world();
    const steps: Array<{ more: boolean; deleted: number }> = [];
    for (let i = 0; i < 100; i += 1) {
      const step = batched.deliveryStore.pruneBatch(T + 250, 2);
      // Never more than the batch from one table.
      expect(Math.max(step.payloads_deleted, step.outbox_rows_deleted, step.events_deleted, step.deliveries_deleted)).toBeLessThanOrEqual(2);
      expect(state(batched.db).orphanPayloads).toBe(0);
      steps.push({ more: step.more, deleted: step.payloads_deleted + step.outbox_rows_deleted + step.events_deleted + step.deliveries_deleted });
      if (!step.more) break;
    }
    // It took several batches, said so each time, and ended where the whole pass ends.
    expect(steps.length).toBeGreaterThan(2);
    expect(steps.slice(0, -1).every((step) => step.more)).toBe(true);
    expect(state(batched.db)).toEqual(state(whole.db));
    // What stays: the pinned, the open dead letter, the pending and the recent one.
    expect(state(whole.db).deliveries).toEqual(['open', 'pending', 'pinned', 'recent']);
  });

  it('⛔ a batch never takes a delivery still protected or an event still needed', async () => {
    const harness = await world();
    for (let i = 0; i < 100 && harness.deliveryStore.pruneBatch(T + 250, 1).more; i += 1) { /* drain */ }
    expect(state(harness.db).deliveries).toEqual(['open', 'pending', 'pinned', 'recent']);
    expect(state(harness.db).events).toEqual(['e-open', 'e-pending', 'e-pinned', 'e-recent']);
  });

  it('⛔ an event goes only once its payload has, when the batch ran out before reaching it', async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const ids: string[] = [];
    for (const [key, at] of [['w', T], ['x', T + 1], ['y', T + 2]] as const) {
      ids.push((await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: key, eventKey: `e-${key}`, receivedAt: at }))).fresh_events[0]!.event_id);
    }
    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} }, { batch_size: 50 });
    // W's and X's outbox rows are kept longer (handed off later); Y's has expired. A batch of one: the
    // first payload deletes take W's and X's payloads, and Y's event is the one with no outbox row left.
    harness.db.prepare('UPDATE webhook_event_outbox SET expires_at = ? WHERE event_id IN (?, ?)').run(T + 100_000, ids[0], ids[1]);
    harness.setNow(T + 250);
    harness.deliveryStore.pruneBatch(T + 250, 1);
    expect(state(harness.db).orphanPayloads).toBe(0);
    for (let i = 0; i < 20 && harness.deliveryStore.pruneBatch(T + 250, 1).more; i += 1) {
      expect(state(harness.db).orphanPayloads).toBe(0);
    }
    expect(state(harness.db).events).toEqual(['e-w', 'e-x']);
  });

  it('⛔ a payload stays for its own window, even once its event is handed off', async () => {
    // The owner can open a delivery's payload in Settings for 7 days; a handed-off event does not end that.
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const eventId = (await harness.deliveryStore.accept(acceptedInput(harness))).fresh_events[0]!.event_id;
    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} });
    harness.setNow(T + 50);
    harness.deliveryStore.prune(T + 50);
    for (let i = 0; i < 5 && harness.deliveryStore.pruneBatch(T + 50, 1).more; i += 1) { /* drain */ }
    await expect(harness.deliveryStore.readEventPayload(eventId)).resolves.toEqual({ safe: true });
    // Past its window it goes, and the event with the delivery once theirs has passed too.
    harness.setNow(T + 150);
    harness.deliveryStore.pruneBatch(T + 150, 10);
    await expect(harness.deliveryStore.readEventPayload(eventId)).resolves.toBeNull();
    expect(state(harness.db).events).toEqual(['event-1']);
  });

  it('refuses a batch size out of range', async () => {
    const harness = await makeHarness();
    expect(() => harness.deliveryStore.pruneBatch(T, 0)).toThrow(/limit/u);
    expect(() => harness.deliveryStore.pruneBatch(T, 100_001)).toThrow(/limit/u);
  });
});

describe('D-201 — a delivery the owner keeps', () => {
  const T = 2_000_000_000_000;
  it('⛔ no delete path takes it: the pass, a batch, the per-webhook prune, Storage\'s purge by date', async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const kept = await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'kept', eventKey: 'e-kept' }));
    await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'gone', eventKey: 'e-gone' }));
    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} });
    expect(harness.deliveryStore.keepDelivery({ ingress_id: harness.ingressId, delivery_id: kept.delivery.delivery_id, keep: true, by: 'owner' }))
      .toEqual({ delivery_id: kept.delivery.delivery_id, kept_at: T });
    harness.setNow(T + 10_000);
    // Storage's purge counts it as staying, and takes only the other.
    expect(harness.deliveryStore.countReceivedBefore(T + 1)).toMatchObject({ deliveries: 1, kept: 1 });
    harness.deliveryStore.pruneReceivedBefore(T + 1);
    harness.deliveryStore.prune();
    for (let i = 0; i < 10 && harness.deliveryStore.pruneBatch(T + 10_000, 1).more; i += 1) { /* drain */ }
    harness.deliveryStore.pruneIngress({ ingress_id: harness.ingressId });
    expect(harness.db.prepare('SELECT delivery_dedup_key AS k FROM webhook_accepted_deliveries').all()).toEqual([{ k: 'kept' }]);
    // Its event and what was sent stay with it.
    expect(harness.deliveryStore.listEvents(harness.ingressId).map((event) => event.event_id)).toEqual([kept.fresh_events[0]!.event_id]);
    await expect(harness.deliveryStore.readEventPayload(kept.fresh_events[0]!.event_id)).resolves.toEqual({ safe: true });
    expect(harness.deliveryStore.deliveryHolds([kept.delivery.delivery_id, 'whd_none'])).toEqual(new Map([[kept.delivery.delivery_id, T]]));
  });

  it('⛔ keeps a message that brought no event of its own, and one whose body had already gone', async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const first = await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'first', eventKey: 'e-1' }));
    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} });
    // The same event sent again under another delivery: a message with no event of its own.
    const again = await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'again', eventKey: 'e-1', receivedAt: T + 1 }));
    expect(again.fresh_events).toEqual([]);
    // Past the body's window: the first message's body goes; then the owner keeps both.
    harness.setNow(T + 150);
    harness.deliveryStore.prune();
    await expect(harness.deliveryStore.readEventPayload(first.fresh_events[0]!.event_id)).resolves.toBeNull();
    for (const delivery of [first.delivery.delivery_id, again.delivery.delivery_id]) {
      harness.deliveryStore.keepDelivery({ ingress_id: harness.ingressId, delivery_id: delivery, keep: true, by: 'owner' });
    }
    // Far past every window, both stay, with the first one's event.
    harness.setNow(T + 10_000);
    harness.deliveryStore.prune();
    for (let i = 0; i < 10 && harness.deliveryStore.pruneBatch(T + 10_000, 1).more; i += 1) { /* drain */ }
    expect((harness.db.prepare('SELECT delivery_dedup_key AS k FROM webhook_accepted_deliveries ORDER BY 1').all() as Array<{ k: string }>)
      .map((row) => row.k)).toEqual(['again', 'first']);
    expect(harness.deliveryStore.listEvents(harness.ingressId).map((event) => event.event_id)).toEqual([first.fresh_events[0]!.event_id]);
  });

  it('released, the next pass takes it; a delivery of another webhook or none is not found', async () => {
    const harness = await makeHarness({ payloadRetentionMs: 100, dedupRetentionMs: 200 });
    const kept = await harness.deliveryStore.accept(acceptedInput(harness, { deliveryKey: 'kept', eventKey: 'e-kept' }));
    await dispatchWebhookOutboxOnce(harness.deliveryStore, { dispatch: async () => {} });
    const id = kept.delivery.delivery_id;
    harness.deliveryStore.keepDelivery({ ingress_id: harness.ingressId, delivery_id: id, keep: true, by: 'owner' });
    harness.setNow(T + 10_000);
    harness.deliveryStore.prune();
    expect(tableCount(harness.db, 'webhook_accepted_deliveries')).toBe(1);
    expect(harness.deliveryStore.keepDelivery({ ingress_id: harness.ingressId, delivery_id: id, keep: false, by: 'owner' }))
      .toEqual({ delivery_id: id, kept_at: null });
    harness.deliveryStore.prune();
    expect(tableCount(harness.db, 'webhook_accepted_deliveries')).toBe(0);
    expect(() => harness.deliveryStore.keepDelivery({ ingress_id: harness.ingressId, delivery_id: id, keep: true, by: 'owner' }))
      .toThrow(/not found/u);
  });
});

