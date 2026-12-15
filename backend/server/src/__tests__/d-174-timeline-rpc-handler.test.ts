/** D-174 #22 — `data.timeline` pair-RPC handler tests.
 *
 *  Per the dispatch GATE: the pair-RPC returns the SAME rows as the
 *  MCP / recipe channels for a fixture entity (channel-isolation
 *  invariant — same SELECT, same storage, separate dispatcher). We
 *  assert byte-parity against:
 *    - `handleTimelineRequest` directly (what the MCP `recued_dataTimeline`
 *      tool calls), and
 *    - `handleTimelineReadFromRecipe` (the recipe-channel `timeline-read`
 *      kernel handler).
 *  Plus the bad-request guard + the slice's absent-deps + method-claim
 *  behaviour.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { randomUUID } from 'node:crypto';
import { RpcError, readContactInteraction, type ContactInteractionChange, type TimelineRequest } from '@recued/contracts';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { makeYoursHandlers } from '../situations/yours-handler.js';
import { createYoursService } from '../situations/yours-service.js';
import { createContactStore } from '../storage/contact-store.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import {
  createAuditLogStore,
  type ActivityEntry,
  type AuditEntry,
  type AuditLogStore,
} from '@recued/storage';

import { createSQLiteCollection } from '../sqlite-collection.js';
import { ensureMemorySchema } from '../memory-schema.js';
import { createBlobStore } from '../storage/blob-store.js';
import {
  createAnnotationStore,
  type AnnotationStore,
} from '../storage/annotation-store.js';
import type { WsClient } from '../ws-server.js';
import { handleTimelineRequest, type TimelineDeps } from '../mcp/timeline.js';
import { handleTimelineReadFromRecipe } from '../timeline-recipe-handler.js';
import {
  handleDataTimeline,
  makeTimelineRpcHandlers,
  type TimelineRpcDeps,
} from '../timeline-rpc-handler.js';

const ENTITY = 'contact:alice@example.com';

let dir: string;
let db: Database.Database;
let auditLog: AuditLogStore;
let annotationStore: AnnotationStore;
let timelineDeps: TimelineDeps;
let deps: TimelineRpcDeps;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'd174-timeline-'));
  db = new Database(join(dir, 'test.db'));
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  createSQLiteCollection<AuditEntry>(db, 'audit_entries');
  createSQLiteCollection<ActivityEntry>(db, 'audit_activities');
  ensureMemorySchema(db);
  const auditCol = createSQLiteCollection<AuditEntry>(db, 'audit_entries');
  const activityCol = createSQLiteCollection<ActivityEntry>(db, 'audit_activities');
  auditLog = createAuditLogStore(auditCol, activityCol);
  const blobs = createBlobStore(join(dir, 'blobs'));
  let counter = 0;
  let clock = 1_000_000;
  annotationStore = createAnnotationStore({
    db,
    blobs,
    now: () => clock++,
    newId: () => `ann-${++counter}`,
  });
  // Seed two annotations on the fixture entity so the feed is non-empty.
  await annotationStore.annotate({
    target_collection: 'contact',
    target_id: 'alice@example.com',
    key: 'sentiment',
    value: 'warm',
    authored_by_recipe_id: 'r-1',
    source_record_hash: 'src-hash',
  });
  await annotationStore.annotate({
    target_collection: 'contact',
    target_id: 'alice@example.com',
    key: 'tier',
    value: 'gold',
    authored_by_recipe_id: 'r-1',
    source_record_hash: 'src-hash',
  });
  // Paired-client channel deps — NO `gateMcpPrivate` (sees private rows).
  timelineDeps = { db, auditLog, annotationStore };
  deps = { timelineDeps };
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('D-174 data.timeline — channel parity', () => {
  it('returns the same rows as the MCP channel (handleTimelineRequest)', async () => {
    const pair = await handleDataTimeline(deps, { entity_id: ENTITY });
    const mcp = await handleTimelineRequest(timelineDeps, { entity_id: ENTITY });
    expect(pair.entries.length).toBeGreaterThan(0);
    expect(pair.entries).toEqual(mcp.entries);
  });

  it('returns the same rows as the recipe channel (timeline-read)', async () => {
    const pair = await handleDataTimeline(deps, { entity_id: ENTITY });
    const recipe = await handleTimelineReadFromRecipe(
      { timelineDeps },
      { entity: ENTITY },
    );
    expect(pair.entries).toEqual(recipe.entries);
  });

  it('forwards axis / limit through to the shared query', async () => {
    const pair = await handleDataTimeline(deps, { entity_id: ENTITY, axis: 'ingestion', limit: 1 });
    const mcp = await handleTimelineRequest(timelineDeps, {
      entity_id: ENTITY,
      axis: 'ingestion',
      limit: 1,
    });
    expect(pair.entries).toEqual(mcp.entries);
    expect(pair.entries).toHaveLength(1);
  });

  it('empty entity → empty feed (no cursor)', async () => {
    const out = await handleDataTimeline(deps, { entity_id: 'contact:nobody@example.com' });
    expect(out.entries).toEqual([]);
    expect(out.next_cursor).toBeUndefined();
  });
});

describe('D-174 data.timeline — validation', () => {
  it('missing entity_id → bad_request', async () => {
    await expect(
      handleDataTimeline(deps, { entity_id: '' }),
    ).rejects.toMatchObject({ name: 'RpcError', code: 'bad_request' });
  });

  it('malformed entity_id (no colon) → bad_request from the shared query', async () => {
    await expect(
      handleDataTimeline(deps, { entity_id: 'no-colon-here' }),
    ).rejects.toThrow(RpcError);
  });
});

/** Minimal WsClient fake — only `instance_id` matters for the gate. */
const ctx = (instance_id: string | null): WsClient =>
  ({
    ws: null,
    realm: 'recued',
    instance_id,
    display_name: 'c',
    connected_at: 0,
    user_id: 'u',
  }) as unknown as WsClient;

describe('D-174 data.timeline — registered-client gate', () => {
  it('rejects an UNREGISTERED caller (instance_id null) before the query runs', async () => {
    const slice = makeTimelineRpcHandlers(deps)!;
    await expect(
      slice.handlers['data.timeline']({ entity_id: ENTITY }, ctx(null)),
    ).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('allows a REGISTERED caller through to the feed', async () => {
    const slice = makeTimelineRpcHandlers(deps)!;
    const out = await slice.handlers['data.timeline']({ entity_id: ENTITY }, ctx('dev-1'));
    expect((out as { entries: unknown[] }).entries.length).toBeGreaterThan(0);
  });

  it('paired-client deps leave the MCP privacy gate OFF (private rows by construction, behind the registered-client gate)', () => {
    expect(deps.timelineDeps.gateMcpPrivate).toBeFalsy();
  });
});

describe('D-174 makeTimelineRpcHandlers slice', () => {
  it('returns undefined when deps absent (→ not_configured)', () => {
    expect(makeTimelineRpcHandlers(undefined)).toBeUndefined();
  });

  it('claims exactly the data.timeline method', () => {
    const slice = makeTimelineRpcHandlers(deps);
    expect(slice).toBeDefined();
    expect(slice!.methods).toEqual(['data.timeline']);
  });
});

const contactInteractionFixture = () => {
  const now = 2_000_000;
  const contacts = createContactStore(db);
  const alice = contacts.upsertManual({ email: 'alice@example.com', name: 'Alice' }, now);
  const bob = contacts.upsertManual({ email: 'bob@example.com', name: 'Bob' }, now);
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work) });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone: () => 'UTC' });
  const yours = createYoursService({ db, work, contacts, dispatchers, occurrences, situations: createSituationStore(db), now: () => now });
  const owner: WsClient = { ...ctx('owner-web'), client_kind: 'webclient' };
  const slice = makeTimelineRpcHandlers({ ...deps, loadContactInteractions: yours.contactInteractions })!;
  const mutations = makeYoursHandlers(yours)!.handlers;
  const change = (input: ContactInteractionChange) => mutations['yours.change'](input, owner);
  const read = (options: Partial<TimelineRequest> = {}) => slice.handlers['data.timeline']({ entity_id: ENTITY, ...options }, owner);
  const draft = (summary: string, occurred_at = 500_000): Extract<ContactInteractionChange, { action: 'contact_interaction.save' }> => ({
    action: 'contact_interaction.save', episode_id: `episode-contact-${randomUUID()}`, contact_id: alice.contact_id!,
    interaction: { kind: 'phone_call', occurred_at, summary },
  });
  const readHistory = () => mutations['yours.read']({
    contact_id: alice.contact_id!, exclude_contact_interactions: true, limit: 1,
  }, owner);
  return { alice, bob, now, history: yours.history, contacts, change, slice, read, draft, readHistory };
};

it('merges backdated contact interactions into the private owner feed and pages every same-time entry', async () => {
  const f = contactInteractionFixture();
  const summaries = Array.from({ length: 12 }, (_, index) => `Delivery call ${index}`);
  for (const summary of summaries) await f.change(f.draft(summary));
  f.history.saveEpisode({ title: 'Earlier outing', when: { from: 10, to: 10 }, people: [f.alice.contact_id!],
    subjects: [], evidence: [], sensitive: [], basis: 'declared', storage_reason: 'owner_record' }, f.now);
  expect((await f.readHistory()).episodes.map(episode => episode.title)).toEqual(['Earlier outing']);
  const found: string[] = [];
  let cursor: string | undefined;
  for (let index = 0; index < 8; index++) {
    const page = await f.read({ limit: 2, ...(cursor ? { cursor } : {}) });
    expect(page.can_log_contact_interaction).toBe(true);
    if (index === 0) expect(page.entries.map(row => row.source)).toEqual(['annotation', 'annotation']);
    found.push(...page.entries.flatMap(row => {
      const interaction = readContactInteraction(row);
      if (!interaction) return [];
      expect(row.ts).toBe(500_000);
      return [interaction.summary];
    }));
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  expect(cursor).toBeUndefined();
  expect(found.sort()).toEqual(summaries.sort());
  expect((await f.read({ since: 500_001 })).entries.every(row => row.source !== 'episode')).toBe(true);
  expect((await f.read({ origin_actors: ['system'] })).entries.every(row => row.source !== 'episode')).toBe(true);
  expect((await f.read({ axis: 'ingestion', limit: 1 })).entries[0]).toMatchObject({ source: 'episode', ts: f.now });
  const otherClient = await f.slice.handlers['data.timeline']({ entity_id: ENTITY }, ctx('other-paired'));
  expect(otherClient.can_log_contact_interaction).toBeUndefined();
  expect(otherClient.entries.every(row => row.source !== 'episode')).toBe(true);
});

it('keeps retry, concurrent edits, contact merges and removal consistent with the stored episode', async () => {
  const f = contactInteractionFixture();
  const draft = f.draft('Delivery promised for Friday');
  await expect(f.change(f.draft('Future call', f.now + 1))).rejects.toThrow(/time that has passed/);
  await f.change(draft);
  await f.change(draft);
  const original = f.history.episode(draft.episode_id)!;
  expect(original.people).toEqual([f.alice.contact_id]);
  expect(f.history.listedEpisodes({ person: f.alice.contact_id! })).toHaveLength(1);
  await expect(f.change({ ...draft, contact_id: f.bob.contact_id! })).rejects.toThrow(/unavailable for this contact/);

  f.contacts.setMergedInto([f.alice], f.bob.email, f.now + 1);
  expect((await f.read()).can_log_contact_interaction).toBeUndefined();
  await expect(f.change(draft)).rejects.toThrow(/contact changed/);
  const survivor = { ...draft, contact_id: f.bob.contact_id! };
  const survivorFeed = () => f.read({ entity_id: `contact:${f.bob.email}` });
  expect((await survivorFeed()).entries.map(readContactInteraction).filter(Boolean)).toEqual([
    expect.objectContaining({ summary: draft.interaction.summary, occurred_at: draft.interaction.occurred_at }),
  ]);
  const edited = { ...survivor, interaction: { ...draft.interaction, summary: 'Shipment arrived',
    kind: 'in_person_visit' as const }, expected_updated_at: original.updated_at };
  await f.change(edited);
  expect((await survivorFeed()).entries[0]?.payload).toMatchObject({ kind: 'in_person_visit', summary: 'Shipment arrived' });

  const removal = { action: 'contact_interaction.remove' as const, contact_id: survivor.contact_id,
    episode_id: draft.episode_id, expected_updated_at: original.updated_at };
  await expect(f.change(removal)).rejects.toThrow(/interaction changed/);
  const updated = f.history.episode(draft.episode_id)!;
  await f.change({ ...removal, expected_updated_at: updated.updated_at });
  await f.change({ ...removal, expected_updated_at: updated.updated_at });
  await expect(f.change(survivor)).rejects.toThrow(/interaction changed/);
  expect((await survivorFeed()).entries).toEqual([]);
});
