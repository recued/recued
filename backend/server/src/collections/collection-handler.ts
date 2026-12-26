import { getMailMessageAttachments, mailAttachmentVersion, mailConversationAttachments } from './mail/message-attachments.js';
import { addMailSentFolder, MailHistoryError, parseMailHistoryRequest, setMailHistoryFrom } from './mail/history.js';
import { KeepFromError } from '../storage/copies-purge.js';
/** Phase D (D-106) — `collection.*` rpc handlers.
 *
 *  Five methods — list / search / get / runRetention / listEndpoints —
 *  all delegating to the `CollectionRegistry`. The handler owns the
 *  input-validation + error mapping; the registry and Collection
 *  instances own the actual storage work.
 *
 *  `collection_not_found` surfaces as the Phase D contract error
 *  `COLLECTION_NOT_FOUND` on the caller side; unknown-method is the
 *  dispatcher's job (the composed `SERVER_RPC_METHOD_SET` already
 *  lists these).
 */

import { randomUUID } from 'node:crypto';
import type { OwnerDocumentSearch } from '../owner-document-search.js';
import {
  checkOwnerCalendarEventDeletion, deleteOwnerCalendarEvent, updateOwnerCalendarEvent,
} from './calendar/remote-event-handler.js';
import type { CalendarTimeBlocks } from './calendar/time-blocks.js';
import { createOwnerCalendarEvent, listCalendarEventDestinations } from './calendar/event-create-handler.js';
import { applyCalendarImport, reviewCalendarImport } from './calendar/event-import.js';
import { changeLocalWeeklySeries } from './calendar/local-weekly-series.js';
import type { CalendarEventCreationStore } from '../storage/calendar-event-creations.js';
import { getOwnerCalendarEvent, listCalendarNeedsReply, respondToCalendarEvent } from './calendar/invitation-handler.js';
import { readBookingCalendarConflicts, readCalendarAvailability, readCalendarOverlaps } from './calendar/event-overlaps.js';
import { getMailMessage } from './mail/message-read.js';
import { getMailConversation } from './mail/conversation-read.js';
import { listMailLabels, moveOutlookMessage, updateMailMessageLabels, updateMailMessageState } from './mail/message-state.js';
import { isGmailLabelId } from './mail/provider.js';

import { absentFromAll, applySpellingCorrections, mergeSpellingChecks, type FtsWordCheck } from '@recued/fts';

import { repairCollectionPasswords } from './password-repair.js';
import {
  collectionSourceFreshnessOf,
  isMailReconciliationId,
  isMirrorSearchKind,
  RpcError,
} from '@recued/contracts';
import type {
  CollectionHealth,
  CollectionListQuery,
  CollectionPlatform,
  CollectionRecord,
  CollectionSearchDidYouMean,
  CollectionSearchMatch,
  CollectionSearchGroup,
  CollectionSearchQuery,
  CollectionSourceFreshness,
  HandlerSlice,
  MirrorSearchResult,
  ServerRpcRegistry,
} from '@recued/contracts';

import type { WsClient } from '../ws-server.js';
import type { CollectionRegistry } from './registry.js';
import type { Collection } from './types.js';
import type { CalendarCollection } from './calendar/calendar-collection.js';
import type { CalendarDispatcherDeps } from './calendar/calendar-dispatcher.js';
import type { FileMetaStore } from '../storage/file-meta-store.js';
import type { FileSourceSyncStateStore } from '../storage/file-source-sync-state.js';
import { createFileViewResolverFromRegistry } from '../file-view-resolver.js';
import {
  exchangeCodeForTokens,
  keyPrefix,
  OAuthError,
  type HttpFetcher,
  type OAuthAccountStore,
  type OAuthProvider,
  type OAuthProviderConfig,
} from './mail/oauth.js';
import {
  handleFileDelete,
  handleFileEnroll,
  handleFileFolderPathApply,
  handleFileFolderPathPreview,
  handleFileResync,
  handleFileUpdate,
  handleListInstances,
  type EnrollDeps as FileEnrollDeps,
} from './file/enroll.js';
import {
  handleCalendarAttachGraphGrant,
  handleCalendarEnrollOAuth,
  handleCalendarEnrollManagedOAuth,
  handleCalendarEnrollBasic,
  handleCalendarFeedPreview,
  handleCalendarFeedEnroll,
  handleCalendarList as handleCalendarEnrollList,
  handleCalendarUpdate as handleCalendarEnrollUpdate,
  handleCalendarDelete as handleCalendarEnrollDelete,
  handleCalendarResync as handleCalendarEnrollResync,
  handleCalendarReauth,
  type CalendarEnrollDeps,
} from './calendar/enroll.js';
import {
  handleMailEnrollImap,
  handleMailEnrollSmtp,
  handleMailEnrollManagedOAuth,
  handleMailList,
  handleMailDelete,
  handleMailResync,
  type MailEnrollDeps,
} from './mail/enroll.js';
import {
  handleMailChatDoorCheck,
  handleMailChatDoorGet,
  handleMailChatDoorRecent,
  handleMailChatDoorSet,
  type MailChatDoorHandlerDeps,
} from './mail/chat-door-handler.js';
import type { MailChatDoorStore } from '../storage/mail-chat-door-store.js';
import type { MailCheckerPinStore } from '../storage/mail-checker-pin-store.js';
import { listAllMailInboxes, supportsAllInboxes } from './mail/all-inboxes.js';
import { resolveMailInboxFolder } from './mail/inbox-snooze.js';
import type { AuditLogStore } from '@recued/storage';

export interface CollectionHandlerDeps {
  registry: CollectionRegistry;
  /** D-188 — the owner's pause, the flag the rpc gate reads. Opening an email or an event then
   *  shows the stored copy and holds the read at the account (`pause-rpc-gate.ts` leaves those
   *  two open for it). */
  isServerPaused?: () => boolean;
  /** D-407 slice 5 — an event's *Occasion* tick (`CalendarEventSnapshot.occasion`): undefined where no occasion may
   *  hold it. Absent on a server that offers no tick. */
  calendarEventOccasion?: (slug: string, source_id: string) => import('@recued/contracts').CalendarEventOccasion | undefined;
  ownerDocumentSearch?: OwnerDocumentSearch;
  /** D-236 — injectable clock for the source-freshness verdict on
   *  `collection.list` / `.get` / `.search`. Defaults to `Date.now`. Present because a verdict
   *  derived against a hard-coded clock cannot be asserted at a fixed instant,
   *  and an age assertion that silently clamps to 0 passes for the wrong
   *  reason. Mirrors `EnrollOAuthDeps.now`. */
  now?: () => number;
  /** D-192 Fork B — the remote-file meta-store, so `data.mirror.search`'s
   *  `files` branch surfaces vendor-mirrored files (`storage_ref:remote`)
   *  alongside the CAS `data.file.received` collection. Optional: absent →
   *  the picker shows CAS files only (unchanged behavior for a boot with no
   *  meta-store wired). */
  fileMetaStore?: FileMetaStore;
  /** D-192 Fork B hardening — the per-Source file sync-state store; when wired,
   *  a remote file view carries a `freshness` verdict. Optional (absent → no
   *  freshness on remote views). */
  fileSourceSyncState?: FileSourceSyncStateStore;
  /** Enrollment dependencies — optional so test harnesses without a
   *  configured OAuth path keep working; `collection.mail.enrollOAuth`
   *  returns `not_configured` when absent. */
  enrollOAuth?: EnrollOAuthDeps;
  /** Phase 7 (D-110) — file-adapter enroll family. Optional so
   *  tests that only exercise the read path don't need the instance
   *  store + adapter registry wired. */
  fileEnroll?: FileEnrollDeps;
  /** D-117 Phase 7 — calendar-adapter enroll family. Optional so
   *  test harnesses without the calendar registry / account store
   *  wiring keep working; `collection.calendar.*` returns
   *  `not_configured` when absent. */
  calendarEnroll?: CalendarEnrollDeps;
  calendarEventCreations?: CalendarEventCreationStore;
  /** Recued's usual alert before an event (`CalendarDispatcherDeps.usualAlertMinutes`). */
  usualCalendarAlertMinutes?: CalendarDispatcherDeps['usualAlertMinutes'];
  calendarTimeBlocks?: CalendarTimeBlocks;
  readTaskForCalendar?: (id: string) => import('@recued/contracts').Task | null;
  readBookingsForCalendar?: import('../storage/work-entity-store.js').WorkEntityStore['listConfirmedBookingOverlaps'];
  availabilityPolls?: Pick<import('../reception-availability-poll.js').ReceptionAvailabilityPolls, 'checkCalendarSave'>;
  /** D-127 wire-up — mail-adapter enroll family. Optional so
   *  test harnesses without the mail composition root keep working;
   *  `collection.mail.enrollImap` / `collection.mail.list` /
   *  `collection.mail.delete` return `not_configured` when absent. */
  mailEnroll?: MailEnrollDeps;
  mailAttachmentLinks?: Pick<import('../storage/annotation-store.js').AnnotationStore, 'outboundLinksSync'>;
  mailTaskUpdates?: true;
  mailBodyBlobs?: import('../storage/blob-store.js').BlobStore;
  /** D-318 step 1 — the email chat door's settings: which mailbox is the chat
   *  mailbox. Absent ⇒ `collection.mail.chat_door.*` answers `not_configured`
   *  and no mailbox is flagged in `collection.mail.list`. */
  mailChatDoor?: MailChatDoorStore;
  /** D-410 ruling 28 — each IMAP mailbox's pinned checker. Absent ⇒ `collection.mail.checker_pin.*` answers
   *  `not_configured`. */
  mailCheckerPins?: MailCheckerPinStore;
  /** Audit sink for the owner's door setting (`mail_chat_door_set`). */
  auditLog?: AuditLogStore;
  /** D-318 step 7 — the proof's requests and the answers, for
   *  `collection.mail.chat_door.recent`. Absent ⇒ it lists none. */
  mailChatRequests?: MailChatDoorHandlerDeps['requests'];
  mailChatAnswers?: MailChatDoorHandlerDeps['answers'];
  /** D-119 Phase 13 — cascade-on-parent-delete hook. When wired,
   *  `collection.deleteRecord` removes every annotation pointing at
   *  the deleted record AND every link with the record as either
   *  endpoint, immediately after the row drops from the collection.
   *  Best-effort — a cascade failure logs but doesn't roll back the
   *  record delete (the collection's own delete is the canonical
   *  state). Absent → no cascade (legacy behavior). */
  annotationCascade?: (
    collection: string,
    id: string,
  ) => { annotations_deleted: number; links_deleted: number };
  /** D-122 Phase 4.5 — cascade-on-parent-delete hook for
   *  `data.enrichment.*`. Wired alongside annotationCascade; same
   *  best-effort discipline. The handler maps platform onto the
   *  enrichment-store scope (`mail` / `calendar` / `file`; `contact`
   *  cascades through the contact-store path, not collection-handler). */
  enrichmentCascadeOnDelete?: (
    scope: 'mail' | 'calendar' | 'file' | 'contact',
    id: string,
  ) => void;
  /** D-122 Phase 4.5 — cascade-on-parent-update hook. Mirrors the
   *  delete hook but routes through the source-update path so
   *  dependent enrichment rows mark stale. */
  enrichmentCascadeOnUpdate?: (
    scope: 'mail' | 'calendar' | 'file' | 'contact',
    id: string,
  ) => void;
}

export interface EnrollOAuthDeps {
  accountStore: OAuthAccountStore;
  /** Provider-specific OAuth config (client id / secret / token url). */
  config: (provider: OAuthProvider) => OAuthProviderConfig | null;
  /** Injected fetcher — tests provide a mock; production uses global
   *  `fetch` via the default in `oauth.ts`. */
  fetcher?: HttpFetcher;
  now?: () => number;
}

// ────────────────────────────────────────────────────────────────
// Input validators
// ────────────────────────────────────────────────────────────────

// D-198 Slice 5 — `calendar` reads through the generic collection rpc now that
// the calendar collection's `list`/`get` delegate to its warehouse table (was a
// stub).
const PLATFORMS = new Set<CollectionPlatform>(['mail', 'file', 'calendar']);

const requirePlatform = (value: unknown): CollectionPlatform => {
  if (typeof value !== 'string' || !PLATFORMS.has(value as CollectionPlatform)) {
    throw new RpcError(
      'bad_request',
      `platform must be one of: ${[...PLATFORMS].join(', ')}`,
      400,
    );
  }
  return value as CollectionPlatform;
};

const requireSlug = (value: unknown): string => {
  if (typeof value !== 'string' || value.length === 0) {
    throw new RpcError('bad_request', 'slug must be a non-empty string', 400);
  }
  return value;
};

const requireString = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || value.length === 0) {
    throw new RpcError('bad_request', `${field} must be a non-empty string`, 400);
  }
  return value;
};

/** Resolve and assert a registered collection exists; throw the
 *  `COLLECTION_NOT_FOUND` equivalent otherwise. The `not_found` rpc
 *  code maps to the user-facing `COLLECTION_NOT_FOUND` from
 *  `RecipeErrorCode`. */
const requireCollection = (
  deps: CollectionHandlerDeps,
  platform: CollectionPlatform,
  slug: string,
) => {
  const collection = deps.registry.get(platform, slug);
  if (!collection) {
    throw new RpcError(
      'not_found',
      `COLLECTION_NOT_FOUND: no collection registered for ${platform}:${slug}`,
      404,
    );
  }
  return collection;
};

// ────────────────────────────────────────────────────────────────
// collection.list
// ────────────────────────────────────────────────────────────────

export const handleCollectionList = async (
  deps: CollectionHandlerDeps,
  args: { platform?: unknown; slug?: unknown; filters?: unknown; since?: unknown; until?: unknown; limit?: unknown; calendar_window?: unknown; offset?: unknown; before?: unknown; mail_label?: unknown },
): Promise<{ records: CollectionRecord[]; source_freshness: CollectionSourceFreshness }> => {
  const platform = requirePlatform(args.platform);
  const slug = requireSlug(args.slug);
  const collection = requireCollection(deps, platform, slug);
  const query: CollectionListQuery = { platform, slug };
  if (args.before !== undefined) {
    const before = args.before;
    if (before === null || typeof before !== 'object' || Array.isArray(before)
      || !('received_at' in before) || !('record_id' in before) || Object.keys(before).length !== 2
      || typeof before.received_at !== 'number' || !Number.isSafeInteger(before.received_at) || Math.abs(before.received_at) > 8.64e15
      || typeof before.record_id !== 'string' || before.record_id.length === 0 || before.record_id.length > 2048) {
      throw new RpcError('bad_request', 'before requires the last row { received_at, record_id }', 400);
    }
    query.before = { received_at: before.received_at, record_id: before.record_id };
  }
  if (args.mail_label !== undefined) {
    const label = args.mail_label;
    if (platform !== 'mail' || !label || typeof label !== 'object' || !('id' in label)
      || !isGmailLabelId(label.id) || !('incarnation' in label) || typeof label.incarnation !== 'string'
      || !label.incarnation || label.incarnation.length > 256) {
      throw new RpcError('bad_request', 'Choose a label in this Gmail mailbox.', 400);
    }
    const mailbox = collection as import('./mail/mail-collection.js').MailCollection;
    if (mailbox.provider?.kind !== 'gmail' || requireMailEnroll(deps).instances.getIncarnation?.('mail', slug) !== label.incarnation) {
      throw new RpcError('resource_changed', 'This Gmail mailbox changed. Refresh Mail to choose a label.', 409);
    }
    query.mail_label = { id: label.id, incarnation: label.incarnation };
  }
  if (args.calendar_window !== undefined) {
    const window = args.calendar_window;
    if (platform !== 'calendar' || window === null || typeof window !== 'object'
      || Array.isArray(window) || !('from' in window) || !('before' in window)
      || Object.keys(window).length !== 2
      || typeof window.from !== 'number' || !Number.isSafeInteger(window.from) || Math.abs(window.from) > 8.64e15
      || typeof window.before !== 'number' || !Number.isSafeInteger(window.before) || Math.abs(window.before) > 8.64e15
      || window.from >= window.before) {
      throw new RpcError('bad_request', 'calendar_window requires calendar event bounds { from, before } in unix-ms', 400);
    }
    query.calendar_window = { from: window.from, before: window.before };
  }
  if (args.offset !== undefined) {
    if (platform !== 'calendar' || typeof args.offset !== 'number'
      || !Number.isSafeInteger(args.offset) || args.offset < 0) {
      throw new RpcError('bad_request', 'offset must be a non-negative integer for a calendar list', 400);
    }
    query.offset = args.offset;
  }
  if (args.filters && typeof args.filters === 'object' && !Array.isArray(args.filters)) {
    if (platform === 'calendar' && 'is_all_day' in args.filters
      && typeof args.filters.is_all_day !== 'boolean') {
      throw new RpcError('bad_request', 'calendar is_all_day filter must be a boolean', 400);
    }
    query.filters = args.filters as Record<string, unknown>;
  } else if (args.filters !== undefined) {
    throw new RpcError('bad_request', 'filters must be an object', 400);
  }
  if (args.since !== undefined) {
    if (typeof args.since !== 'number') {
      throw new RpcError('bad_request', 'since must be a number (unix-ms)', 400);
    }
    query.since = args.since;
  }
  if (args.until !== undefined) {
    if (typeof args.until !== 'number') {
      throw new RpcError('bad_request', 'until must be a number (unix-ms)', 400);
    }
    query.until = args.until;
  }
  if (args.limit !== undefined) {
    if (typeof args.limit !== 'number' || args.limit <= 0) {
      throw new RpcError('bad_request', 'limit must be a positive number', 400);
    }
    query.limit = args.limit;
  }
  // D-236 — the freshness verdict rides out with the records it qualifies.
  return {
    records: collection.list(query),
    source_freshness: collectionSourceFreshnessOf(collection.health, (deps.now ?? Date.now)()),
  };
};

// ────────────────────────────────────────────────────────────────
// collection.search
// ────────────────────────────────────────────────────────────────

export const handleCollectionSearch = async (
  deps: CollectionHandlerDeps,
  args: { platform?: unknown; slug?: unknown; query?: unknown; limit?: unknown },
): Promise<{ matches: CollectionSearchMatch[]; source_freshness: CollectionSourceFreshness }> => {
  const platform = requirePlatform(args.platform);
  const slug = requireSlug(args.slug);
  const query = requireString(args.query, 'query');
  const collection = requireCollection(deps, platform, slug);
  const search: CollectionSearchQuery = { platform, slug, query };
  if (args.limit !== undefined) {
    if (typeof args.limit !== 'number' || args.limit <= 0) {
      throw new RpcError('bad_request', 'limit must be a positive number', 400);
    }
    search.limit = args.limit;
  }
  // D-236 — a search that finds nothing is an ABSENCE, carrying the same
  // ambiguity a list does: no match, or not yet synced.
  return {
    matches: collection.search(search),
    source_freshness: collectionSourceFreshnessOf(collection.health, (deps.now ?? Date.now)()),
  };
};

// ────────────────────────────────────────────────────────────────
// collection.searchAll — the owner's own universal search
// ────────────────────────────────────────────────────────────────

/** Per-group default and ceiling. Deliberately small: a universal search is a
 *  FINDING surface, not a reading one — the owner picks a group and drills in.
 *  A large per-group page also means every group pays the body-hydration budget
 *  in `table.search`, and ten groups of fifty would blow it on the first store. */
const SEARCH_ALL_DEFAULT_PER_GROUP = 5;
const SEARCH_ALL_MAX_PER_GROUP = 25;

/** 🔑 THE NON-AI PATH TO THE OWNER'S OWN WAREHOUSE. Until this existed, the only
 *  way to search across mail / calendar / files was to ask the AI —
 *  an odd shape for a product whose thesis is that the AI is OPTIONAL and the
 *  owner is in control.
 *
 *  ⛔ NO GLOBAL RANKING. See `CollectionSearchGroup`: BM25 is per-index, so
 *  cross-store ranks are not comparable and interleaving them fabricates an
 *  order. Groups are ordered by HIT COUNT then slug — deterministic, and it
 *  answers the question a searcher actually has ("where is my stuff") without
 *  claiming a relevance comparison the substrate cannot make.
 *
 *  ⚠ EVERY RETRIEVAL FIX ON THE CHAT PATH IS INHERITED HERE FOR FREE, because
 *  this fans out over the SAME `collection.search`: body hydration, near-empty
 *  broadening, thread gap-fill, the recency floor, `partial_match` labelling.
 *  Those were justified by model failures and matter MORE to a person — someone
 *  who searches "Kestrel invoice", gets one row and concludes "that is all there
 *  is" has drawn the same wrong conclusion with no second turn to correct it.
 *
 *  ⚠ A blank query returns `{groups: []}` rather than erroring — this fires on
 *  keystrokes, and the mirror picker learned the same lesson. */
export const handleCollectionSearchAll = async (
  deps: CollectionHandlerDeps,
  args: { query?: unknown; per_group?: unknown; platforms?: unknown },
): Promise<{
  groups: CollectionSearchGroup[];
  unavailable_sources?: Array<{ platform: CollectionPlatform; slug: string }>;
  did_you_mean?: CollectionSearchDidYouMean;
  absent_words?: string[];
}> => {
  if (typeof args.query !== 'string') {
    throw new RpcError('bad_request', 'query must be a string', 400);
  }
  const query = args.query.trim();
  if (query === '') return { groups: [] };

  let perGroup = SEARCH_ALL_DEFAULT_PER_GROUP;
  if (args.per_group !== undefined) {
    if (typeof args.per_group !== 'number' || args.per_group <= 0) {
      throw new RpcError('bad_request', 'per_group must be a positive number', 400);
    }
    perGroup = Math.max(1, Math.min(Math.floor(args.per_group), SEARCH_ALL_MAX_PER_GROUP));
  }
  // Optional narrowing to named platforms. An unknown name is a caller error
  // rather than a silent empty — a typo'd filter that returns nothing looks
  // exactly like "you have no mail about this".
  let platforms: ReadonlySet<CollectionPlatform> | undefined;
  if (args.platforms !== undefined) {
    if (!Array.isArray(args.platforms)) {
      throw new RpcError('bad_request', 'platforms must be an array', 400);
    }
    platforms = new Set(args.platforms.map((p) => requirePlatform(p)));
  }

  const now = (deps.now ?? Date.now)();
  const groups: CollectionSearchGroup[] = [];
  const searched: Collection[] = [];
  const unavailable: Array<{ platform: CollectionPlatform; slug: string }> = [];
  for (const c of deps.registry.list()) {
    if (platforms !== undefined && !platforms.has(c.platform)) continue;
    searched.push(c);
    let matches: CollectionSearchMatch[];
    try {
      matches = isCalendarCollection(c)
        ? calendarSearchMatches(c, query, perGroup)
        : c.search({ platform: c.platform, slug: c.slug, query, limit: perGroup });
    } catch {
      // ⚠ ONE STORE MUST NOT SINK THE SEARCH. A malformed FTS expression or a
      // store mid-migration throws; the other collections still have answers,
      // and a universal search that returns nothing because one shelf is on
      // fire is worse than one that returns the rest.
      unavailable.push({ platform: c.platform, slug: c.slug });
      continue;
    }
    if (matches.length === 0) continue;
    groups.push({
      platform: c.platform,
      slug: c.slug,
      matches,
      more: matches.length >= perGroup,
      source_freshness: collectionSourceFreshnessOf(c.health, now),
    });
  }
  // Hit count first, then slug — deterministic, and NOT a relevance claim.
  groups.sort((a, b) => (b.matches.length - a.matches.length) || a.slug.localeCompare(b.slug));
  return { groups, ...(unavailable.length ? { unavailable_sources: unavailable } : {}), ...searchAllSpelling(searched, query) };
};

/** ⛔⛔ CALENDAR'S `Collection.search()` IS A NO-OP (calendar-collection.ts) —
 *  its store lives on `.table` — so a fan-out over `search()` alone left every
 *  event out of universal search, under a box that says "Search mail,
 *  calendar, files". The route test missed it because its calendar double
 *  searched; the real collection does not. Same mapping as the chat's
 *  `calendar.search`. */
const calendarSearchMatches = (
  c: CalendarCollection,
  query: string,
  limit: number,
): CollectionSearchMatch[] =>
  c.table.search({ query, limit }).map((m) => ({
    record_id: m.record_id,
    // The contract's "every collection search path populates it", true here at last: "Add records" checks
    // a picked match by its record id AND this stamp, and refused every event without it.
    received_at: m.received_at,
    hot_fields: { ...m.hot },
    rank: m.rank,
    ...(typeof m.body === 'string' ? { body: m.body } : {}),
    ...(m.body_truncated === true ? { body_truncated: true } : {}),
  }));

/** What the searched stores' own words say about the query: the typed words
 *  none of them holds (`absent_words`) and "did you mean" (see
 *  `CollectionSearchDidYouMean`).
 *
 *  ⛔ FAILS CLOSED. A word is absent, and a correction stands, only when EVERY
 *  searched store reports it absent, so a store that cannot check — no
 *  `checkSpelling`, or one that throws — ends both: it may be the store holding
 *  the word. Then "no record holds X" would be false, and a correction would
 *  steer the owner away from their own record. A missing line costs a retype;
 *  a wrong one costs the record. */
const searchAllSpelling = (
  searched: ReadonlyArray<Collection>,
  query: string,
): { did_you_mean?: CollectionSearchDidYouMean; absent_words?: string[] } => {
  const checks: FtsWordCheck[][] = [];
  for (const c of searched) {
    if (c.checkSpelling === undefined) return {};
    try {
      checks.push(c.checkSpelling(query));
    } catch {
      return {};
    }
  }
  const absent = absentFromAll(checks);
  const corrections = mergeSpellingChecks(checks);
  return {
    ...(absent.length > 0 ? { absent_words: absent } : {}),
    ...(corrections.length > 0
      ? {
        did_you_mean: {
          query: applySpellingCorrections(query, corrections),
          corrections: corrections.map(({ typed, word, records }) => ({ typed, word, records })),
        },
      }
      : {}),
  };
};

// ────────────────────────────────────────────────────────────────
// data.mirror.search  (D-174 #22 — feeds the mirror drill-down picker)
// ────────────────────────────────────────────────────────────────

const MIRROR_SEARCH_DEFAULT_LIMIT = 20;
const MIRROR_SEARCH_MAX_LIMIT = 50;
// The file kind's per-source scan cap lives with the resolver
// (`FILE_VIEW_CAS_SCAN_CAP`) — file NAMES are NOT in the FTS index (D-172 — file
// FTS covers contents only), so the resolver scans the most-recent window +
// substring-filters in memory (a v1 bound; a deeper scan would need
// received_at paging).

/** UI mirror kind → warehouse platform. `'files'` (the tab label) is the
 *  `'file'` platform; `'crm'` has no local platform (handled before this). */
const MIRROR_KIND_PLATFORM: Readonly<
  Record<'mail' | 'calendar' | 'files', CollectionPlatform>
> = { mail: 'mail', calendar: 'calendar', files: 'file' };

/** Calendar keeps its real store on `.table` — the bare `Collection.search()`
 *  is a documented no-op (calendar-collection.ts). Local guard mirrors the
 *  chat-tool one (chat-tool-handlers.ts). */
const isCalendarCollection = (c: Collection): c is CalendarCollection =>
  'table' in c && (c as Partial<CalendarCollection>).table !== undefined;

const fileBasename = (path: string): string => {
  const trimmed = path.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  return idx === -1 ? trimmed : trimmed.slice(idx + 1);
};

const formatEventStart = (startAt: unknown): string | undefined => {
  if (typeof startAt !== 'number' || !Number.isFinite(startAt)) return undefined;
  return new Date(startAt).toISOString().slice(0, 16).replace('T', ' ');
};

export const handleMirrorSearch = async (
  deps: CollectionHandlerDeps,
  args: { kind?: unknown; query?: unknown; limit?: unknown },
): Promise<{ results: MirrorSearchResult[] }> => {
  if (!isMirrorSearchKind(args.kind)) {
    throw new RpcError('bad_request', 'kind must be one of mail | calendar | crm | files', 400);
  }
  const kind = args.kind;
  // Accept any string (incl. blank) — a blank query resolves to an empty
  // result below, not a validation error (the picker fires on keystrokes,
  // and `requireString` would reject ''). Non-strings still error.
  if (typeof args.query !== 'string') {
    throw new RpcError('bad_request', 'query must be a string', 400);
  }
  const query = args.query.trim();
  let limit = MIRROR_SEARCH_DEFAULT_LIMIT;
  if (args.limit !== undefined) {
    if (typeof args.limit !== 'number' || args.limit <= 0) {
      throw new RpcError('bad_request', 'limit must be a positive number', 400);
    }
    // Floor + clamp to [1, MAX] so a fractional `< 1` limit can't slice to 0.
    limit = Math.max(1, Math.min(Math.floor(args.limit), MIRROR_SEARCH_MAX_LIMIT));
  }
  // crm is a D-130 read alias over remote `connection.api.*` — no local
  // searchable record store; an empty query has nothing to match either.
  if (kind === 'crm' || query === '') return { results: [] };

  const platform = MIRROR_KIND_PLATFORM[kind];
  const collections = deps.registry.list().filter((c) => c.platform === platform);
  // The remote-file posture (`file_meta_ref`) lives in its OWN store, NOT the
  // collection registry — so a `files` search with a meta-store wired must NOT
  // be gated on a CAS file collection being registered (e.g. a mirror-only
  // boot). Every other kind needs its registry collections.
  if (collections.length === 0 && !(kind === 'files' && deps.fileMetaStore)) {
    return { results: [] };
  }
  // Only mail / calendar fan the cap across collections; files uses the
  // resolver's own window, so a 0-collection files search leaves this unused.
  const perCollection =
    collections.length > 0 ? Math.max(1, Math.ceil(limit / collections.length)) : 1;

  const results: MirrorSearchResult[] = [];
  const seen = new Set<string>();
  // The entity_id's collection segment is the UI platform name; the
  // warehouse record_id already self-prefixes, so the resolvable form is
  // DOUBLED (e.g. `mail:mail:<hash>`) — exactly what the link/enrichment
  // stores key on and what `data.timeline` resolves (timeline.ts
  // loadTypedLinks queries `to_id` = the part after the FIRST colon).
  const push = (recordId: string, label: string, sublabel?: string): void => {
    const entity_id = `${platform}:${recordId}`;
    if (seen.has(entity_id)) return; // dedup cross-source record_id collisions
    seen.add(entity_id);
    results.push(
      sublabel !== undefined && sublabel !== ''
        ? { entity_id, label, sublabel }
        : { entity_id, label },
    );
  };

  if (kind === 'calendar') {
    for (const c of collections) {
      if (results.length >= limit) break;
      if (!isCalendarCollection(c)) continue;
      for (const m of c.table.search({ query, limit: perCollection })) {
        push(m.record_id, m.hot.summary || '(untitled event)', formatEventStart(m.hot.start_at) ?? c.slug);
      }
    }
  } else if (kind === 'files') {
    // D-192 Fork B — one resolver spans BOTH file postures: the CAS
    // `data.file.received` collection(s) (matched by filename — the prior
    // `path`-only match was dead for CAS rows, which carry none) AND the
    // vendor-mirror `file_meta_ref` meta-store (matched by filename OR path).
    // Each remote row is surfaced under a reversible `file:remote:*` id so the
    // drill-down (timeline) can round-trip it back to the meta-store.
    const resolver = createFileViewResolverFromRegistry(
      deps.registry,
      deps.fileMetaStore,
      deps.fileSourceSyncState,
    );
    for (const v of resolver.searchFileViews(query, limit)) {
      // label = filename (both postures carry it); sublabel = the remote path.
      // A stored file has none: one Recued made says so, since it often has the
      // name of the file it was made from (a photo cleaned for a customer).
      push(v.record_id, v.filename || fileBasename(v.path ?? '') || '(file)', v.path ?? (v.origin === 'tool_output' ? 'Made by Recued' : undefined));
    }
  } else {
    // mail — generic FTS over from / to / cc / subject / body.
    for (const c of collections) {
      if (results.length >= limit) break;
      for (const m of c.search({ platform, slug: c.slug, query, limit: perCollection })) {
        const subject = typeof m.hot_fields.subject === 'string' ? m.hot_fields.subject : '';
        const from = typeof m.hot_fields.from === 'string' ? m.hot_fields.from : undefined;
        push(m.record_id, subject || '(no subject)', from);
      }
    }
  }
  return { results: results.slice(0, limit) };
};

// ────────────────────────────────────────────────────────────────
// collection.get
// ────────────────────────────────────────────────────────────────

export const handleCollectionGet = async (
  deps: CollectionHandlerDeps,
  args: { platform?: unknown; slug?: unknown; record_id?: unknown },
): Promise<{ record: CollectionRecord | null; source_freshness: CollectionSourceFreshness }> => {
  const platform = requirePlatform(args.platform);
  const slug = requireSlug(args.slug);
  const record_id = requireString(args.record_id, 'record_id');
  const collection = requireCollection(deps, platform, slug);
  // D-236 — a `null` record is an absence too: the id is unknown to the
  // warehouse, which a lagging source and a genuinely absent record produce
  // identically.
  return {
    record: collection.get(record_id),
    source_freshness: collectionSourceFreshnessOf(collection.health, (deps.now ?? Date.now)()),
  };
};

// ────────────────────────────────────────────────────────────────
// collection.runRetention
// ────────────────────────────────────────────────────────────────

export const handleCollectionRunRetention = async (
  deps: CollectionHandlerDeps,
  args: { platform?: unknown; slug?: unknown },
): Promise<{ pruned: number; bytes_freed: number }> => {
  const platform = requirePlatform(args.platform);
  const slug = requireSlug(args.slug);
  // D-413 slice 5 — a mailbox keeps its mail until its owner purges it by date (D-403): no age prunes it.
  if (platform === 'mail') {
    throw new RpcError('failed_precondition', 'A mailbox keeps its mail until you purge it by date, in Storage.', 409);
  }
  const collection = requireCollection(deps, platform, slug);
  // Narrows the richer `CollectionPruneResult` to the wire shape from
  // `rpc/server-registry.ts`. `skipped_reason` + `blob_hashes_freed`
  // + `duration_ms` stay inside the server — admin callers get the
  // pruned/bytes counters they need.
  const result = await collection.runRetention();
  return {
    pruned: result.pruned_count,
    bytes_freed: result.bytes_freed,
  };
};

// ────────────────────────────────────────────────────────────────
// collection.listEndpoints
// ────────────────────────────────────────────────────────────────

export const handleCollectionListEndpoints = async (
  deps: CollectionHandlerDeps,
): Promise<{ endpoints: CollectionHealth[] }> => {
  const endpoints: CollectionHealth[] = [];
  for (const c of deps.registry.list()) {
    try {
      endpoints.push(c.health());
    } catch {
      // A misbehaving adapter's health() must not block the rest —
      // skip it silently. The heartbeat emitter (Commit 17) follows
      // the same policy.
    }
  }
  return { endpoints };
};

// ────────────────────────────────────────────────────────────────
// collection.mail.enrollOAuth
// ────────────────────────────────────────────────────────────────

const requireOAuthProvider = (value: unknown): OAuthProvider => {
  if (value !== 'gmail' && value !== 'graph') {
    throw new RpcError('bad_request', 'provider must be "gmail" or "graph"', 400);
  }
  return value;
};

// ────────────────────────────────────────────────────────────────
// collection.mail.send (D-127 P1.6)
// ────────────────────────────────────────────────────────────────

const requireStringArray = (
  value: unknown,
  field: string,
  opts: { allowEmpty?: boolean } = {},
): string[] => {
  if (!Array.isArray(value)) {
    throw new RpcError('bad_request', `${field} must be an array of strings`, 400);
  }
  if (!opts.allowEmpty && value.length === 0) {
    throw new RpcError('bad_request', `${field} must contain at least one entry`, 400);
  }
  for (const v of value) {
    if (typeof v !== 'string' || v.length === 0) {
      throw new RpcError('bad_request', `${field} entries must be non-empty strings`, 400);
    }
  }
  return value as string[];
};

const optionalStringArray = (value: unknown, field: string): string[] | undefined => {
  if (value === undefined) return undefined;
  return requireStringArray(value, field, { allowEmpty: true });
};

const optionalString = (value: unknown, field: string): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0) {
    throw new RpcError('bad_request', `${field} must be a non-empty string when supplied`, 400);
  }
  return value;
};

/** Resolve a registered mail collection by slug + duck-type its
 *  send-capable surface. Throws `not_found` when the slug isn't
 *  registered at all (mirrors `requireCollection`); duck-type
 *  mismatch is mapped to the same error since "non-mail collection
 *  registered under platform=mail" should never happen in practice
 *  (the registry partitions by platform). */
const requireMailCollection = (
  deps: CollectionHandlerDeps,
  slug: string,
): import('./mail/mail-collection.js').MailCollection => {
  const c = requireCollection(deps, 'mail', slug);
  if (!('send' in c) || typeof (c as { send?: unknown }).send !== 'function') {
    throw new RpcError(
      'not_found',
      `COLLECTION_NOT_FOUND: ${slug} is not a send-capable mail collection`,
      404,
    );
  }
  return c as import('./mail/mail-collection.js').MailCollection;
};

export const handleCollectionMailSend = async (
  deps: CollectionHandlerDeps,
  args: {
    instance?: unknown;
    to?: unknown;
    cc?: unknown;
    bcc?: unknown;
    subject?: unknown;
    body_text?: unknown;
    body_html?: unknown;
    in_reply_to?: unknown;
    references?: unknown;
    reply_to?: unknown;
    reconciliation_id?: unknown;
    /** D-172 P2 — `data.file` record-id refs to attach. Forwarded to
     *  `MailCollection.send`, which resolves each through the Gateway-
     *  gated `file.read` into bytes before the provider send. */
    attachments?: unknown;
    /** D-127 follow-on — engine-supplied step identity. Forwarded onto
     *  `MailCollection.send` so the rpc-layer `mail_send` audit row
     *  attributes back to the originating recipe + step. Both are
     *  optional; direct rpc callers without engine context (Settings →
     *  Connections probe, MCP agent, tests) leave them absent and the
     *  audit row omits both fields. */
    recipe_id?: unknown;
    step_id?: unknown;
  },
  /** D-210 audit finding 3b — TRUSTED, server-internal send options.
   *
   *  ⛔ DELIBERATELY A SEPARATE PARAMETER, NOT A FIELD ON `args`. `args` is
   *  UNTRUSTED wire input: the `collection.mail.send` rpc, an MCP agent, a
   *  recipe step. A caller able to set `redact_audit_recipients` there could
   *  suppress the recipient list on its OWN audit row — an audit-evasion lever,
   *  which is a worse defect than the leak this closes. Only a server-internal
   *  seam that KNOWS its recipient is sealed visitor PII passes this, and the
   *  rpc path never passes it at all. ⇒ [[separate_authorization_axes]] */
  internal?: { readonly redact_audit_recipients?: boolean; readonly before_dispatch?: () => void;
    readonly recheck_before_provider_dispatch?: true; readonly self_addressed?: boolean; readonly withhold?: string },
): Promise<{
  source_id: string;
  message_id: string;
  sent_at: number;
  thread_id?: string;
  warnings?: Array<{ code: string; message: string }>;
  _id: string | null;
  _collection: 'data.mail';
}> => {
  const instance = requireString(args.instance, 'instance');
  const to = requireStringArray(args.to, 'to');
  const subject = typeof args.subject === 'string'
    ? args.subject
    : (() => { throw new RpcError('bad_request', 'subject must be a string', 400); })();
  const body_text = typeof args.body_text === 'string'
    ? args.body_text
    : (() => { throw new RpcError('bad_request', 'body_text must be a string', 400); })();
  const collection = requireMailCollection(deps, instance);
  const reconciliation_id = args.reconciliation_id === undefined
    ? undefined
    : isMailReconciliationId(args.reconciliation_id)
      ? args.reconciliation_id
      : (() => {
          throw new RpcError(
            'bad_request',
            'reconciliation_id must be a bounded ASCII header token',
            400,
          );
        })();
  return collection.send({
    to,
    cc: optionalStringArray(args.cc, 'cc'),
    bcc: optionalStringArray(args.bcc, 'bcc'),
    subject,
    body_text,
    body_html: optionalString(args.body_html, 'body_html'),
    in_reply_to: optionalString(args.in_reply_to, 'in_reply_to'),
    references: optionalStringArray(args.references, 'references'),
    reply_to: optionalString(args.reply_to, 'reply_to'),
    reconciliation_id,
    attachments: optionalStringArray(args.attachments, 'attachments'),
    recipe_id: optionalString(args.recipe_id, 'recipe_id'),
    step_id: optionalString(args.step_id, 'step_id'),
    // Read ONLY from the trusted `internal` parameter — never from `args`.
    ...(internal?.redact_audit_recipients === true
      ? { redact_audit_recipients: true as const }
      : {}),
    ...(internal?.before_dispatch ? { before_dispatch: internal.before_dispatch,
      ...(internal.recheck_before_provider_dispatch && { recheck_before_provider_dispatch: true as const }) } : {}),
    ...(internal?.self_addressed === true ? { self_addressed: true as const } : {}),
    ...(internal?.withhold !== undefined ? { withhold: internal.withhold } : {}),
  });
};

/** The reconciliation id an owner notification is stamped with when its
 *  caller supplies none. */
export const OWNER_NOTIFICATION_RECONCILIATION_PREFIX = 'owner-notification:';

/** D-158 amendment 2026-10-18 — send to a notification connection's ENROLLED
 *  destination: the recipient the owner configured, or, when it names none,
 *  the sending mailbox itself (one-address notifications: the mailbox Recued
 *  sends from is the one the owner reads).
 *
 *  ⛔ The only send that may be addressed to the sending mailbox, because its
 *  recipient is the owner's own setup and no caller's `to`. A one-recipient
 *  send is stamped with a reconciliation id, so the copy that lands back in
 *  the mailbox is Recued's own by its send claims: no mail fact, trigger or
 *  reply check reads it as the owner's, and a recipe that fires on new mail
 *  cannot loop on its own notification. */
export const handleOwnerNotificationMailSend = async (
  deps: CollectionHandlerDeps,
  args: Omit<Parameters<typeof handleCollectionMailSend>[1], 'to'> & { to?: readonly string[] },
): ReturnType<typeof handleCollectionMailSend> => {
  const instance = requireString(args.instance, 'instance');
  const mailbox = requireMailCollection(deps, instance);
  if (mailbox.provider?.kind === 'smtp' || mailbox.receiveCapable === false || mailbox.sentLookupCapable === false) {
    throw new RpcError('failed_precondition', 'Approval and notification email requires a receiving mailbox with provider Sent access. Choose another account.', 409);
  }
  const own = mailbox.accountEmail.trim().toLowerCase();
  const to = args.to !== undefined && args.to.length > 0 ? [...args.to] : own ? [own] : null;
  if (to === null) {
    throw new RpcError('failed_precondition', `Mail account ${instance} does not know its own address, so `
      + 'notifications cannot go to it: set a recipient on the email connection.', 409);
  }
  const single = to.length === 1 && !optionalStringArray(args.cc, 'cc')?.length
    && !optionalStringArray(args.bcc, 'bcc')?.length;
  const reconciliation_id = args.reconciliation_id
    ?? (single ? `${OWNER_NOTIFICATION_RECONCILIATION_PREFIX}${randomUUID()}` : undefined);
  const bare = (/<([^<>]+)>/.exec(to[0]!)?.[1] ?? to[0]!).trim().toLowerCase();
  return handleCollectionMailSend(deps, { ...args, to, reconciliation_id },
    single && bare === own ? { self_addressed: true } : undefined);
};

/** D-127 wire-up — when the mail enroll deps are wired (production
 *  bin.ts), delegate through `handleMailEnrollOAuth` so the OAuth
 *  flow ALSO writes an instance row + flips the live `MailCollection`
 *  on. The legacy `enrollOAuth` deps path stays as a fallback for
 *  test harnesses that compose only the OAuth subset. The wire shape
 *  preserves the legacy `{ ok, account_key_prefix }` envelope so
 *  callers don't need to migrate. */
export const handleCollectionEnrollOAuth = async (
  deps: CollectionHandlerDeps,
  args: {
    provider?: unknown;
    account_slug?: unknown;
    code?: unknown;
    redirect_uri?: unknown;
    oauth_app_id?: unknown;
    oauth_client_id?: unknown;
    backfill_days?: unknown;
    history_from?: unknown;
  },
): Promise<{ ok: true; account_key_prefix: string }> => {
  if (deps.mailEnroll) {
    const { handleMailEnrollOAuth } = await import('./mail/enroll.js');
    const result = await handleMailEnrollOAuth(deps.mailEnroll, {
      adapter: args.provider,
      account_slug: args.account_slug,
      code: args.code,
      redirect_uri: args.redirect_uri,
      oauth_app_id: args.oauth_app_id,
      oauth_client_id: args.oauth_client_id,
      backfill_days: args.backfill_days,
      history_from: args.history_from,
    });
    return {
      ok: true,
      account_key_prefix: keyPrefix(
        args.provider as OAuthProvider,
        result.slug,
      ),
    };
  }
  if (!deps.enrollOAuth) {
    throw new RpcError(
      'not_configured',
      'collection.mail.enrollOAuth: server has no OAuth client configured — add your Google or Microsoft OAuth app under Connections → Mail',
      503,
    );
  }
  const provider = requireOAuthProvider(args.provider);
  const slug = requireString(args.account_slug, 'account_slug');
  const code = requireString(args.code, 'code');
  const redirectUri = requireString(args.redirect_uri, 'redirect_uri');
  const providerConfig = deps.enrollOAuth.config(provider);
  if (args.oauth_app_id !== undefined && args.oauth_app_id !== 'default') {
    throw new RpcError('not_configured', 'Named OAuth apps require the current Mail enrollment service. Update the server.');
  }
  if (args.oauth_client_id !== undefined && args.oauth_client_id !== providerConfig?.clientId) {
    throw new RpcError('conflict', 'The selected OAuth app changed. Refresh and authorize again.');
  }
  if (!providerConfig || !providerConfig.clientId) {
    throw new RpcError(
      'not_configured',
      `collection.mail.enrollOAuth: no ${provider} OAuth client id configured`,
      503,
    );
  }
  try {
    await exchangeCodeForTokens({
      provider,
      slug,
      code,
      redirectUri,
      providerConfig,
      accountStore: deps.enrollOAuth.accountStore,
      fetcher: deps.enrollOAuth.fetcher,
      now: deps.enrollOAuth.now,
    });
    return { ok: true, account_key_prefix: keyPrefix(provider, slug) };
  } catch (err) {
    if (err instanceof OAuthError) {
      throw new RpcError(
        err.code === 'missing_refresh_token' ? 'bad_request' : 'upstream_error',
        err.message,
        err.status || 502,
      );
    }
    throw err;
  }
};

// ────────────────────────────────────────────────────────────────
// Handler slice — composeHandlers factory
// ────────────────────────────────────────────────────────────────

// ────────────────────────────────────────────────────────────────
// collection.resync (Phase G, D-109)
// ────────────────────────────────────────────────────────────────

/** Trigger an out-of-band resync pass on `(platform, slug)`. Returns
 *  the queued_at unix-ms. The adapter owns the actual work — the
 *  handler just hands off. Idempotent: a second call while an earlier
 *  pass is still running is accepted and coalesces (the adapter
 *  dedupes internally). */
export const handleCollectionResync = async (
  deps: CollectionHandlerDeps,
  args: { platform?: unknown; slug?: unknown },
): Promise<{ ok: true; queued_at: number }> => {
  const platform = requirePlatform(args.platform);
  const slug = requireSlug(args.slug);
  const collection = requireCollection(deps, platform, slug);
  // Drive the sync loop via start() — it's the public entry point
  // adapters expose, and it's idempotent (second call in `syncing`
  // state coalesces). A bespoke "force refresh" hook would be cleaner
  // but adapters don't expose one yet; this produces the right
  // user-visible outcome (new records land on the next tick).
  try {
    await collection.sync.start();
    return { ok: true, queued_at: Date.now() };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new RpcError('collection_source_unreachable', msg, 502);
  }
};

// ────────────────────────────────────────────────────────────────
// collection.deleteRecord (Phase G, D-109)
// ────────────────────────────────────────────────────────────────

/** Delete one record by `record_id`. Raises `not_found`
 *  (→ `COLLECTION_RECORD_NOT_FOUND` on the caller) when the row
 *  doesn't exist — distinct from the table not being registered.
 *  D-119 Phase 13: when `annotationCascade` is wired, every
 *  annotation pointing at the record AND every link with the record
 *  as either endpoint is removed in the same operation so the
 *  warehouse never carries dangling references. */
export const handleCollectionDeleteRecord = async (
  deps: CollectionHandlerDeps,
  args: { platform?: unknown; slug?: unknown; record_id?: unknown },
): Promise<{ ok: true }> => {
  const platform = requirePlatform(args.platform);
  const slug = requireSlug(args.slug);
  const record_id = requireString(args.record_id, 'record_id');
  const collection = requireCollection(deps, platform, slug);
  const removed = collection.delete(record_id);
  if (!removed) {
    throw new RpcError(
      'not_found',
      `COLLECTION_RECORD_NOT_FOUND: no record '${record_id}' in ${platform}:${slug}`,
      404,
    );
  }
  if (deps.annotationCascade) {
    try {
      // The platform name (mail / file / calendar) doubles
      // as the canonical-collection name in the annotation+link store.
      deps.annotationCascade(platform, record_id);
    } catch {
      // Best-effort — record delete is the canonical state; cascade
      // failure logs (handler-side) but doesn't roll back.
    }
  }
  // D-122 Phase 4.5 — enrichment cascade. Narrowed to the two platforms
  // this rpc accepts that carry enrichment topics. Calendar deletes don't flow through
  // this rpc (PLATFORMS allowlist excludes calendar — calendar uses
  // its own `calendar.deleteEvent` dispatcher path); the calendar
  // delete cascade fires from `bridgeEnrichmentCascade` against the
  // warehouse-events bus instead. Contact deletes flow through
  // `ContactStore.delete` → `onDelete` callback, also bypassing
  // this rpc.
  if (deps.enrichmentCascadeOnDelete
    && (platform === 'mail' || platform === 'file')) {
    try {
      deps.enrichmentCascadeOnDelete(platform, record_id);
    } catch {
      // Best-effort, same discipline as the annotation cascade above.
    }
  }
  return { ok: true };
};

export type CollectionMethods =
  | 'collection.list'
  | 'collection.search'
  | 'collection.searchAll'
  // D-174 #22 — mirror drill-down name→entity_id search. Lives in this
  // slice because it fans out over the collection registry; named in the
  // `data.*` read vocabulary it shares with `data.timeline`.
  | 'data.mirror.search'
  | 'collection.get'
  | 'collection.runRetention'
  | 'collection.listEndpoints'
  | 'collection.mail.enrollOAuth'
  | 'collection.mail.enrollManagedOAuth'
  // D-177 N.12 — `collection.mail.send` is NOT in this slice (not a wire
  // method). `handleCollectionMailSend` stays exported as the gateway's
  // internal executor (kernel `mailSend` dispatcher calls it post-gate).
  | 'collection.mail.enrollImap'
  | 'collection.mail.enrollSmtp'
  | 'collection.mail.updateCredentials'
  | 'collection.mail.list'
  | 'collection.mail.message.attachments'
  | 'collection.mail.message.attachment.version'
  | 'collection.mail.conversation.attachments'
  | 'collection.mail.message.get'
  | 'collection.mail.message.updateState'
  | 'collection.mail.message.move'
  | 'collection.mail.labels.list'
  | 'collection.mail.message.updateLabels'
  | 'collection.mail.conversation.get'
  | 'collection.mail.inbox.all'
  | 'collection.mail.inbox.list'
  | 'collection.mail.conversation.snooze'
  | 'collection.mail.delete'
  | 'collection.mail.resync'
  | 'collection.mail.sync_watch.set'
  | 'collection.mail.first_read.set'
  | 'collection.mail.history.set'
  | 'collection.mail.sent_mail.add'
  // D-318 step 1 — the email chat door's chat mailbox.
  | 'collection.mail.chat_door.get'
  | 'collection.mail.chat_door.set'
  // D-318 step 7 — the checks before switching it on, and the test round trip.
  | 'collection.mail.chat_door.check'
  | 'collection.mail.chat_door.recent'
  // D-410 ruling 28 — an IMAP mailbox's pinned checker.
  | 'collection.mail.checker_pin.get'
  | 'collection.mail.checker_pin.set'
  | 'collection.resync'
  | 'collection.deleteRecord'
  | 'collection.file.enroll'
  | 'collection.file.document.search'
  | 'collection.file.document.result'
  | 'collection.file.update'
  | 'collection.file.folder_path.preview'
  | 'collection.file.folder_path.apply'
  | 'collection.file.delete'
  | 'collection.file.resync'
  | 'collection.listInstances'
  | 'collection.calendar.enrollOAuth'
  | 'collection.calendar.enrollManagedOAuth'
  | 'collection.calendar.attachGraphGrant'
  | 'collection.calendar.enrollBasic'
  | 'collection.calendar.feed.preview'
  | 'collection.calendar.feed.enroll'
  | 'collection.calendar.updateCredentials'
  | 'collection.calendar.list'
  | 'collection.calendar.event.get'
  | 'collection.calendar.event.needs_reply'
  | 'collection.calendar.event.time_block.review'
  | 'collection.calendar.event.time_block.save'
  | 'collection.calendar.event.linked_time.list'
  | 'collection.calendar.event.linked_time.review'
  | 'collection.calendar.event.linked_time.move'
  | 'collection.calendar.event.overlaps'
  | 'collection.calendar.event.availability'
  | 'collection.calendar.booking.conflicts'
  | 'collection.calendar.event.destinations'
  | 'collection.calendar.event.create'
  | 'collection.calendar.event.import.review'
  | 'collection.calendar.event.import.apply'
  | 'collection.calendar.event.update'
  | 'collection.calendar.event.respond'
  | 'collection.calendar.event.delete'
  | 'collection.calendar.event.checkDeletion'
  | 'collection.calendar.event.series.change'
  | 'collection.calendar.update'
  | 'collection.calendar.delete'
  | 'collection.calendar.resync'
  | 'collection.calendar.reauth';

const requireFileEnroll = (
  deps: CollectionHandlerDeps,
): FileEnrollDeps => {
  if (!deps.fileEnroll) {
    throw new RpcError(
      'not_configured',
      'collection.file.* enroll family requires the file-adapter store — compose bin.ts with instance store + adapter registry',
      503,
    );
  }
  return deps.fileEnroll;
};

const requireCalendarEnroll = (
  deps: CollectionHandlerDeps,
): CalendarEnrollDeps => {
  if (!deps.calendarEnroll) {
    throw new RpcError(
      'not_configured',
      'collection.calendar.* enroll family requires the calendar-adapter store — compose bin.ts with instance store, calendar registry + account store',
      503,
    );
  }
  return deps.calendarEnroll;
};

const requireMailEnroll = (
  deps: CollectionHandlerDeps,
): MailEnrollDeps => {
  if (!deps.mailEnroll) {
    throw new RpcError(
      'not_configured',
      'collection.mail.* enroll family requires the mail composition root — compose bin.ts with composeMailStack',
      503,
    );
  }
  return deps.mailEnroll;
};

/** D-410 ruling 28 — `collection.mail.checker_pin.*`: each mailbox read over IMAP, and its pinned checker. */
const requireCheckerPins = (deps: CollectionHandlerDeps): MailCheckerPinStore => {
  if (!deps.mailCheckerPins) {
    throw new RpcError(
      'not_configured',
      'collection.mail.checker_pin.* requires the mail composition root — compose bin.ts with a database',
      503,
    );
  }
  return deps.mailCheckerPins;
};
const imapMailboxes = (deps: CollectionHandlerDeps): import('./mail/mail-collection.js').MailCollection[] => deps.registry.list()
  .filter((entry): entry is import('./mail/mail-collection.js').MailCollection => entry.platform === 'mail'
    && (entry as import('./mail/mail-collection.js').MailCollection).provider?.kind === 'imap');
const pinnedMailbox = (
  pins: MailCheckerPinStore, box: import('./mail/mail-collection.js').MailCollection,
): import('@recued/contracts').MailCheckerPinMailbox => {
  const address = box.accountEmail.trim().toLowerCase();
  return { slug: box.slug, address, pin: pins.get(address) };
};

const requireMailChatDoor = (deps: CollectionHandlerDeps): MailChatDoorHandlerDeps => {
  if (!deps.mailChatDoor) {
    throw new RpcError(
      'not_configured',
      'collection.mail.chat_door.* requires the mail composition root — compose bin.ts with a database',
      503,
    );
  }
  return {
    store: deps.mailChatDoor,
    ...(deps.mailEnroll ? { mail: deps.mailEnroll } : {}),
    ...(deps.auditLog ? { auditLog: deps.auditLog } : {}),
    mailboxes: () => deps.registry.list()
      .filter((entry): entry is import('./mail/mail-collection.js').MailCollection => entry.platform === 'mail'),
    ...(deps.mailChatRequests ? { requests: deps.mailChatRequests } : {}),
    ...(deps.mailChatAnswers ? { answers: deps.mailChatAnswers } : {}),
  };
};

export const makeCollectionHandlers = (
  deps: CollectionHandlerDeps | undefined,
): HandlerSlice<ServerRpcRegistry, CollectionMethods, WsClient> | undefined => {
  if (!deps) return undefined;
  const mailMessageStateDeps = {
    registry: deps.registry,
    getCollection: (slug: string) => deps.registry.get('mail', slug) as import('./mail/mail-collection.js').MailCollection | undefined,
    getIncarnation: (slug: string) => requireMailEnroll(deps).instances.getIncarnation?.('mail', slug) ?? null,
    deleteLocalRecord: async (slug: string, record_id: string) => {
      await handleCollectionDeleteRecord(deps, { platform: 'mail', slug, record_id });
    },
    ...(deps.isServerPaused ? { isPaused: deps.isServerPaused } : {}),
  };
  const snoozeInboxFolder = async (slug: string, mailbox: import('./mail/mail-collection.js').MailCollection) => {
    const instance = requireMailEnroll(deps).instances.get('mail', slug);
    let folder: string | undefined;
    try {
      folder = await resolveMailInboxFolder(mailbox.provider, !deps.isServerPaused?.() && instance?.auth_state === 'healthy');
    } catch {
      // Saved conversations and existing snoozes can still be read when Outlook is unavailable.
    }
    if (mailMessageStateDeps.getCollection(slug) !== mailbox || !mailbox.inboxSnooze?.available()) {
      throw new RpcError('resource_changed', 'This mailbox changed. Open it again from Mail.', 409);
    }
    return folder;
  };
  const ownerDocumentSearchFor = (client: WsClient) => {
    if (!client.instance_id) throw new RpcError('unauthorized', 'Document search requires a registered paired client.', 401);
    if (!deps.ownerDocumentSearch) throw new RpcError('not_configured', 'Document-content search is unavailable on this server.', 503);
    return { service: deps.ownerDocumentSearch, source: { channel: 'user' as const, actor: 'user_self' as const,
      user_id: client.user_id ?? 'local', client_token_id: client.client_token_id ?? client.instance_id } };
  };
  const calendarEventDeps = (client: WsClient) => {
    if (!client.instance_id) throw new RpcError('unauthorized', 'Calendar event access requires a registered paired client.', 401);
    return {
      instances: requireCalendarEnroll(deps).instances,
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.isServerPaused ? { isPaused: deps.isServerPaused } : {}),
      getCollection: (slug: string) => deps.registry.get('calendar', slug) as CalendarCollection | undefined,
      ...(deps.usualCalendarAlertMinutes ? { usualAlertMinutes: deps.usualCalendarAlertMinutes } : {}),
    };
  };
  const fileFolderPathDeps = (client: WsClient) => {
    if (!client.instance_id || client.client_kind !== 'webclient')
      throw new RpcError('unauthorized', 'Changing a watched folder requires a paired webclient.', 401);
    return requireFileEnroll(deps);
  };
  const calendarFeedDeps = (client: WsClient) => {
    if (!client.instance_id || client.client_kind !== 'webclient')
      throw new RpcError('unauthorized', 'Calendar feed setup requires a paired webclient.', 401);
    if (deps.isServerPaused?.()) throw new RpcError('server_paused', 'Resume the server to check a calendar feed.', 409);
    return requireCalendarEnroll(deps);
  };
  const calendarTimeBlockDeps = (client: WsClient) => {
    if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'Calendar time blocks require a paired webclient.', 401);
    const timeBlocks = deps.calendarTimeBlocks;
    if (!timeBlocks) throw new RpcError('not_configured', 'Calendar time blocks are unavailable on this server.', 503);
    return { timeBlocks, eventDeps: calendarEventDeps(client) };
  };
  const withTimeBlocks = (client: WsClient, eventDeps: ReturnType<typeof calendarEventDeps>, slug: string,
    snapshot: Awaited<ReturnType<typeof getOwnerCalendarEvent>>) => client.client_kind === 'webclient' && deps.calendarTimeBlocks
    ? deps.calendarTimeBlocks.decorate(eventDeps, slug, snapshot) : snapshot;
  const calendarImportDeps = (client: WsClient) => {
    if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'Calendar import requires a paired webclient.', 401);
    return calendarEventDeps(client);
  };
  return {
    methods: [
      'collection.list',
      'collection.search',
      'collection.searchAll',
      'data.mirror.search',
      'collection.get',
      'collection.runRetention',
      'collection.listEndpoints',
      'collection.mail.enrollOAuth',
      'collection.mail.enrollManagedOAuth',
      // D-177 N.12 — `collection.mail.send` deliberately omitted (gateway
      // internal executor only; see the type union + handlers below).
      'collection.mail.enrollImap',
      'collection.mail.enrollSmtp',
      'collection.mail.updateCredentials',
      'collection.mail.list',
      'collection.mail.message.get',
      'collection.mail.message.attachments',
      'collection.mail.message.attachment.version',
      'collection.mail.conversation.attachments',
      'collection.mail.message.updateState',
      'collection.mail.message.move',
      'collection.mail.labels.list',
      'collection.mail.message.updateLabels',
      'collection.mail.conversation.get',
      'collection.mail.inbox.all',
      'collection.mail.inbox.list',
      'collection.mail.conversation.snooze',
      'collection.mail.delete',
      'collection.mail.resync',
      'collection.mail.sync_watch.set',
      'collection.mail.first_read.set',
      'collection.mail.history.set',
      'collection.mail.sent_mail.add',
      'collection.mail.chat_door.get',
      'collection.mail.chat_door.set',
      'collection.mail.chat_door.check',
      'collection.mail.chat_door.recent',
      'collection.mail.checker_pin.get',
      'collection.mail.checker_pin.set',
      'collection.resync',
      'collection.deleteRecord',
      'collection.file.enroll',
      'collection.file.document.search',
      'collection.file.document.result',
      'collection.file.update',
      'collection.file.folder_path.preview',
      'collection.file.folder_path.apply',
      'collection.file.delete',
      'collection.file.resync',
      'collection.listInstances',
      'collection.calendar.enrollOAuth',
      'collection.calendar.enrollManagedOAuth',
      'collection.calendar.attachGraphGrant',
      'collection.calendar.enrollBasic',
      'collection.calendar.feed.preview',
      'collection.calendar.feed.enroll',
      'collection.calendar.updateCredentials',
      'collection.calendar.list',
      'collection.calendar.event.get',
      'collection.calendar.event.needs_reply',
      'collection.calendar.event.time_block.review',
      'collection.calendar.event.time_block.save',
      'collection.calendar.event.linked_time.list',
      'collection.calendar.event.linked_time.review',
      'collection.calendar.event.linked_time.move',
      'collection.calendar.event.overlaps',
      'collection.calendar.event.availability',
      'collection.calendar.booking.conflicts',
      'collection.calendar.event.destinations',
      'collection.calendar.event.create',
      'collection.calendar.event.import.review',
      'collection.calendar.event.import.apply',
      'collection.calendar.event.update',
      'collection.calendar.event.respond',
      'collection.calendar.event.delete',
      'collection.calendar.event.checkDeletion',
      'collection.calendar.event.series.change',
      'collection.calendar.update',
      'collection.calendar.delete',
      'collection.calendar.resync',
      'collection.calendar.reauth',
    ],
    handlers: {
      'collection.file.document.search': async (args, client) => {
        const { service, source } = ownerDocumentSearchFor(client);
        return service.search(args, source);
      },
      'collection.file.document.result': async (args, client) => {
        const { service, source } = ownerDocumentSearchFor(client);
        return service.get(args?.request_id, source);
      },
      'collection.list': async (args, client) => {
        const result = await handleCollectionList(deps, args as Parameters<typeof handleCollectionList>[1]);
        const snooze = client?.client_kind === 'webclient' && args.platform === 'mail'
          ? mailMessageStateDeps.getCollection(args.slug)?.inboxSnooze : undefined;
        if (!snooze?.available()) return result;
        // "All saved mail" and a Gmail label keep showing a snoozed conversation, so each of its emails says when it comes back.
        return { ...result, records: result.records.map(record => {
          const snoozed_until = snooze.until(record.hot_fields.thread_id);
          return snoozed_until === undefined ? record : { ...record, snoozed_until };
        }) };
      },
      'collection.search': async (args) =>
        handleCollectionSearch(deps, args as Parameters<typeof handleCollectionSearch>[1]),
      'collection.searchAll': async (args) =>
        handleCollectionSearchAll(deps, args as Parameters<typeof handleCollectionSearchAll>[1]),
      'data.mirror.search': async (args) =>
        handleMirrorSearch(deps, args as Parameters<typeof handleMirrorSearch>[1]),
      'collection.get': async (args) =>
        handleCollectionGet(deps, args as Parameters<typeof handleCollectionGet>[1]),
      'collection.runRetention': async (args) =>
        handleCollectionRunRetention(deps, args as Parameters<typeof handleCollectionRunRetention>[1]),
      'collection.listEndpoints': async () =>
        handleCollectionListEndpoints(deps),
      'collection.mail.enrollOAuth': async (args) =>
        handleCollectionEnrollOAuth(deps, args as Parameters<typeof handleCollectionEnrollOAuth>[1]),
      'collection.mail.enrollManagedOAuth': async (args) =>
        handleMailEnrollManagedOAuth(requireMailEnroll(deps), args),
      // D-177 N.12 — NO `collection.mail.send` handler here. Outbound mail
      // is a gated action: the `recued/mail-send` kernel ingredient is the
      // entry point (gateway outbound-send escalation → `ask`), and the
      // kernel `mailSend` dispatcher calls `handleCollectionMailSend`
      // directly as the gateway's internal executor AFTER the verdict.
      // Wiring it here would re-open a client/MCP-reachable trust-bypass.
      'collection.mail.enrollImap': async (args) =>
        handleMailEnrollImap(requireMailEnroll(deps), args as Parameters<typeof handleMailEnrollImap>[1]),
      'collection.mail.enrollSmtp': async (args) =>
        handleMailEnrollSmtp(requireMailEnroll(deps), args as Parameters<typeof handleMailEnrollSmtp>[1]),
      'collection.mail.updateCredentials': async (args) => repairCollectionPasswords('mail', requireMailEnroll(deps), args),
      'collection.mail.list': async () => {
        const listed = await handleMailList(requireMailEnroll(deps));
        // D-318 step 1 — flag the chat mailbox, whose mail is the conversation.
        const chat = deps.mailChatDoor?.get().chat_mailbox ?? null;
        return chat === null
          ? listed
          : { instances: listed.instances.map((row) => (row.slug === chat ? { ...row, chat_mailbox: true as const } : row)) };
      },
      'collection.mail.message.get': async (args, client) => {
        if (!client.instance_id) throw new RpcError('unauthorized', 'Reading an email for reply requires a registered paired client.', 401);
        const message = await getMailMessage({
          getCollection: slug => deps.registry.get('mail', slug) as import('./mail/mail-collection.js').MailCollection | undefined,
          listMailInstances: () => handleMailList(requireMailEnroll(deps)),
          getIncarnation: slug => requireMailEnroll(deps).instances.getIncarnation?.('mail', slug) ?? null,
          ...(deps.mailBodyBlobs ? { blobs: deps.mailBodyBlobs } : {}),
          ...(deps.isServerPaused ? { isPaused: deps.isServerPaused } : {}),
        }, args);
        return deps.mailTaskUpdates && client.client_kind === 'webclient' && message.reminder_ref
          ? { ...message, task_update_available: true as const } : message;
      },
      'collection.mail.message.attachments': async (args, client) => {
        if (!client.instance_id) throw new RpcError('unauthorized', 'Reading saved email attachments requires a paired client.', 401);
        return getMailMessageAttachments({ registry: deps.registry, annotations: deps.mailAttachmentLinks, blobs: deps.mailBodyBlobs,
          getIncarnation: slug => requireMailEnroll(deps).instances.getIncarnation?.('mail', slug) ?? null }, args);
      },
      'collection.mail.message.attachment.version': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'Saving email attachments as versions requires a paired webclient.', 401);
        }
        return mailAttachmentVersion({ registry: deps.registry, annotations: deps.mailAttachmentLinks, blobs: deps.mailBodyBlobs,
          getIncarnation: slug => requireMailEnroll(deps).instances.getIncarnation?.('mail', slug) ?? null }, args);
      },
      'collection.mail.conversation.attachments': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'Attaching files from a conversation requires a paired webclient.', 401);
        }
        return mailConversationAttachments({ registry: deps.registry, annotations: deps.mailAttachmentLinks, blobs: deps.mailBodyBlobs,
          getIncarnation: slug => requireMailEnroll(deps).instances.getIncarnation?.('mail', slug) ?? null }, args);
      },
      'collection.mail.message.updateState': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'Changing email status requires a paired webclient.', 401);
        }
        return updateMailMessageState(mailMessageStateDeps, args);
      },
      'collection.mail.labels.list': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'Reading Gmail labels requires a paired webclient.', 401);
        }
        return listMailLabels(mailMessageStateDeps, requireSlug(args?.slug));
      },
      'collection.mail.message.updateLabels': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'Changing Gmail labels requires a paired webclient.', 401);
        }
        return updateMailMessageLabels(mailMessageStateDeps, args);
      },
      'collection.mail.message.move': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'Moving an Outlook email requires a paired webclient.', 401);
        }
        return moveOutlookMessage(mailMessageStateDeps, args);
      },
      'collection.mail.conversation.get': async (args, client) => {
        if (!client.instance_id) throw new RpcError('unauthorized', 'Reading a conversation requires a registered paired client.', 401);
        const snapshot = getMailConversation(mailMessageStateDeps, args);
        const mailbox = mailMessageStateDeps.getCollection(snapshot.slug);
        if (client.client_kind !== 'webclient' || !snapshot.thread_id || !mailbox?.inboxSnooze?.available()) return snapshot;
        const snooze = mailbox.inboxSnooze.read(snapshot.thread_id)
          ?? (mailbox.provider.kind === 'graph'
            ? mailbox.inboxSnooze.read(snapshot.thread_id, await snoozeInboxFolder(snapshot.slug, mailbox))
            : undefined);
        return snooze ? { ...snapshot, snooze } : snapshot;
      },
      'collection.mail.inbox.all': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient')
          throw new RpcError('unauthorized', 'All inboxes requires a paired webclient.', 401);
        return listAllMailInboxes({
          instances: requireMailEnroll(deps).instances,
          mailbox: slug => deps.registry.get('mail', slug) as import('./mail/mail-collection.js').MailCollection | undefined,
          isChatOnly: slug => deps.mailChatDoor?.isChatOnlyMailbox(slug) === true,
          isPaused: () => deps.isServerPaused?.() === true,
          now: deps.now ?? Date.now,
        }, args);
      },
      'collection.mail.inbox.list': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient')
          throw new RpcError('unauthorized', 'This Inbox view requires a paired webclient.', 401);
        const slug = requireSlug(args?.slug), mailbox = mailMessageStateDeps.getCollection(slug);
        if (!mailbox?.inboxSnooze) throw new RpcError('not_configured', 'This mailbox does not support snooze.', 503);
        const folder = mailbox.provider.kind === 'graph' && args.view === 'inbox' ? await snoozeInboxFolder(slug, mailbox) : undefined;
        return mailbox.inboxSnooze.list(args, folder);
      },
      'collection.mail.conversation.snooze': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient')
          throw new RpcError('unauthorized', 'Snoozing a conversation requires a paired webclient.', 401);
        const slug = requireSlug(args?.slug), mailbox = mailMessageStateDeps.getCollection(slug);
        if (!mailbox?.inboxSnooze) throw new RpcError('not_configured', 'This mailbox does not support snooze.', 503);
        const folder = mailbox.provider.kind === 'graph' && args.action === 'snooze' ? await snoozeInboxFolder(slug, mailbox) : undefined;
        return mailbox.inboxSnooze.change(args, folder);
      },
      'collection.mail.chat_door.get': async () => handleMailChatDoorGet(requireMailChatDoor(deps)),
      'collection.mail.chat_door.set': async (args) => handleMailChatDoorSet(requireMailChatDoor(deps), args),
      'collection.mail.chat_door.check': async (args) => handleMailChatDoorCheck(requireMailChatDoor(deps), args),
      'collection.mail.chat_door.recent': async (args) => handleMailChatDoorRecent(requireMailChatDoor(deps), args),
      'collection.mail.checker_pin.get': async () => {
        const pins = requireCheckerPins(deps);
        return { mailboxes: imapMailboxes(deps).map((box) => pinnedMailbox(pins, box)) };
      },
      'collection.mail.checker_pin.set': async (args) => {
        const pins = requireCheckerPins(deps);
        const { slug, start, forget } = (args ?? {}) as { slug?: unknown; start?: unknown; forget?: unknown };
        if (typeof slug !== 'string' || slug === '') throw new RpcError('bad_request', 'slug must be a non-empty string', 400);
        if ((start === true) === (forget === true)) throw new RpcError('bad_request', 'pass exactly one of start or forget', 400);
        const box = imapMailboxes(deps).find((entry) => entry.slug === slug);
        if (box === undefined) throw new RpcError('not_found', `no mailbox read over IMAP is named ${slug}`, 404);
        const address = box.accountEmail.trim().toLowerCase();
        if (!address.includes('@')) {
          throw new RpcError('failed_precondition', `${slug} has no address of its own, so no email can pin it`, 409);
        }
        if (start === true) pins.start(address, slug);
        else pins.forget(address);
        return pinnedMailbox(pins, box);
      },
      'collection.mail.delete': async (args) =>
        handleMailDelete(requireMailEnroll(deps), args as Parameters<typeof handleMailDelete>[1]),
      'collection.mail.resync': async (args) =>
        handleMailResync(requireMailEnroll(deps), args as Parameters<typeof handleMailResync>[1]),
      'collection.mail.sync_watch.set': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient')
          throw new RpcError('unauthorized', 'Mailbox sync alerts require a paired webclient.', 401);
        const watch = requireMailEnroll(deps).syncWatch;
        if (!watch) throw new RpcError('not_configured', 'Mailbox sync alerts are unavailable on this server.', 503);
        return watch.set(args);
      },
      'collection.mail.first_read.set': async (args, client) => {
        // D-413 slice 2 — the owner pauses or resumes a mailbox's first read, from the app.
        if (!client.instance_id || client.client_kind !== 'webclient')
          throw new RpcError('unauthorized', 'Pausing a mailbox\'s first read requires a paired webclient.', 401);
        const request = (typeof args === 'object' && args !== null ? args : {}) as { slug?: unknown; paused?: unknown };
        if (typeof request.slug !== 'string' || request.slug.length === 0 || typeof request.paused !== 'boolean')
          throw new RpcError('invalid_args', 'Name the mailbox, and whether its first read is paused.', 400);
        const enroll = requireMailEnroll(deps);
        if (!enroll.setFirstReadPaused) throw new RpcError('not_configured', 'Pausing a first read is unavailable on this server.', 503);
        if (!(await enroll.setFirstReadPaused(request.slug, request.paused)))
          throw new RpcError('not_found', 'That mailbox is not syncing.', 404);
        return { first_read: enroll.firstRead?.(request.slug) ?? null };
      },
      'collection.mail.history.set': async (args, client) => {
        // D-413 slice 3 — the owner moves a mailbox's start further back, from its page (ruling 4).
        if (!client.instance_id || client.client_kind !== 'webclient')
          throw new RpcError('unauthorized', 'Changing a mailbox\'s history requires a paired webclient.', 401);
        const enroll = requireMailEnroll(deps);
        const { slug, from } = parseMailHistoryRequest(args, enroll.now?.() ?? Date.now());
        try {
          return { history: await setMailHistoryFrom(enroll, slug, from) };
        } catch (err) {
          if (err instanceof MailHistoryError) {
            throw err.code === 'not_earlier'
              ? new RpcError('failed_precondition', err.message, 409)
              : new RpcError('not_found', err.message, 404);
          }
          if (err instanceof KeepFromError) throw new RpcError('not_configured', 'Mail is not running on this server.', 503);
          throw err;
        }
      },
      'collection.mail.sent_mail.add': async (args, client) => {
        // 2026-12-24 — the owner brings in a mailbox's sent mail, from its page.
        if (!client.instance_id || client.client_kind !== 'webclient')
          throw new RpcError('unauthorized', 'Bringing in a mailbox\'s sent mail requires a paired webclient.', 401);
        const request = (typeof args === 'object' && args !== null ? args : {}) as { slug?: unknown };
        if (typeof request.slug !== 'string' || request.slug.length === 0) throw new RpcError('invalid_args', 'Name the mailbox.', 400);
        try {
          await addMailSentFolder(requireMailEnroll(deps), request.slug);
          return { ok: true };
        } catch (err) {
          if (err instanceof KeepFromError) throw new RpcError('not_configured', 'Mail is not running on this server.', 503);
          throw err;
        }
      },
      'collection.resync': async (args) =>
        handleCollectionResync(deps, args as Parameters<typeof handleCollectionResync>[1]),
      'collection.deleteRecord': async (args) =>
        handleCollectionDeleteRecord(deps, args as Parameters<typeof handleCollectionDeleteRecord>[1]),
      'collection.file.enroll': async (args) =>
        handleFileEnroll(requireFileEnroll(deps), args as Parameters<typeof handleFileEnroll>[1]),
      'collection.file.update': async (args) =>
        handleFileUpdate(requireFileEnroll(deps), args as Parameters<typeof handleFileUpdate>[1]),
      'collection.file.folder_path.preview': async (args, client) =>
        handleFileFolderPathPreview(fileFolderPathDeps(client), args),
      'collection.file.folder_path.apply': async (args, client) =>
        handleFileFolderPathApply(fileFolderPathDeps(client), args),
      'collection.file.delete': async (args) =>
        handleFileDelete(requireFileEnroll(deps), args as Parameters<typeof handleFileDelete>[1]),
      'collection.file.resync': async (args) =>
        handleFileResync(requireFileEnroll(deps), args as Parameters<typeof handleFileResync>[1]),
      'collection.listInstances': async (args) => {
        const fileEnroll = requireFileEnroll(deps);
        const { instances } = await handleListInstances(fileEnroll, args as Parameters<typeof handleListInstances>[1]);
        return { instances: instances.map(row => {
          if (row.platform === 'file' && row.adapter_type === 'fs' && fileEnroll.folderPath)
            return { ...row, file_folder_path_available: true as const };
          if (row.platform !== 'mail' || !supportsAllInboxes(row.adapter_type)) return row;
          const mailbox = deps.registry.get('mail', row.slug) as import('./mail/mail-collection.js').MailCollection | undefined;
          return { ...row,
            ...(deps.mailEnroll && !deps.mailChatDoor?.isChatOnlyMailbox(row.slug) ? { mail_all_inboxes_available: true as const } : {}),
            ...(mailbox?.provider.kind === row.adapter_type && mailbox.inboxSnooze?.available() ? { mail_snooze_available: true as const } : {}),
          };
        }) };
      },
      'collection.calendar.enrollOAuth': async (args) =>
        handleCalendarEnrollOAuth(requireCalendarEnroll(deps), args as Parameters<typeof handleCalendarEnrollOAuth>[1]),
      'collection.calendar.enrollManagedOAuth': async (args) =>
        handleCalendarEnrollManagedOAuth(requireCalendarEnroll(deps), args),
      'collection.calendar.attachGraphGrant': async (args) =>
        handleCalendarAttachGraphGrant(
          requireCalendarEnroll(deps),
          args as Parameters<typeof handleCalendarAttachGraphGrant>[1],
        ),
      'collection.calendar.enrollBasic': async (args) =>
        handleCalendarEnrollBasic(requireCalendarEnroll(deps), args as Parameters<typeof handleCalendarEnrollBasic>[1]),
      'collection.calendar.feed.preview': async (args, client) => handleCalendarFeedPreview(calendarFeedDeps(client), args),
      'collection.calendar.feed.enroll': async (args, client) => handleCalendarFeedEnroll(calendarFeedDeps(client), args),
      'collection.calendar.updateCredentials': async (args) => repairCollectionPasswords('calendar', requireCalendarEnroll(deps), args),
      'collection.calendar.list': async () =>
        handleCalendarEnrollList(requireCalendarEnroll(deps)),
      'collection.calendar.event.get': async (args, client) => {
        const eventDeps = calendarEventDeps(client);
        const snapshot = withTimeBlocks(client, eventDeps, args.slug, await getOwnerCalendarEvent(eventDeps, args));
        // D-407 slice 5 — the Occasion tick, read after the event so it sees the event as this read left it.
        const occasion = deps.calendarEventOccasion?.(args.slug, snapshot.event.source_id);
        return occasion === undefined ? snapshot : { ...snapshot, occasion };
      },
      'collection.calendar.event.time_block.review': async (args, client) => {
        const { timeBlocks, eventDeps } = calendarTimeBlockDeps(client);
        return timeBlocks.review(eventDeps, args, deps.readBookingsForCalendar);
      },
      'collection.calendar.event.time_block.save': async (args, client) => {
        const { timeBlocks, eventDeps } = calendarTimeBlockDeps(client);
        return timeBlocks.save(eventDeps, args, deps.readBookingsForCalendar);
      },
      'collection.calendar.event.linked_time.list': async (args, client) => {
        const { timeBlocks, eventDeps } = calendarTimeBlockDeps(client);
        return timeBlocks.listLinkedTime(eventDeps, args);
      },
      'collection.calendar.event.linked_time.review': async (args, client) => {
        const { timeBlocks, eventDeps } = calendarTimeBlockDeps(client);
        return timeBlocks.reviewLinkedTime(eventDeps, args, deps.readBookingsForCalendar);
      },
      'collection.calendar.event.linked_time.move': async (args, client) => {
        const { timeBlocks, eventDeps } = calendarTimeBlockDeps(client);
        return timeBlocks.moveLinkedTime(eventDeps, args, deps.readBookingsForCalendar);
      },
      'collection.calendar.event.overlaps': async (args, client) => readCalendarOverlaps(calendarEventDeps(client), args, deps.readBookingsForCalendar),
      'collection.calendar.event.availability': async (args, client) =>
        readCalendarAvailability(calendarEventDeps(client), args, deps.readBookingsForCalendar),
      'collection.calendar.event.needs_reply': async (args, client) => listCalendarNeedsReply(calendarEventDeps(client), args),
      'collection.calendar.booking.conflicts': async (args, client) =>
        readBookingCalendarConflicts(calendarEventDeps(client), args, deps.readBookingsForCalendar),
      'collection.calendar.event.destinations': async (_args, client) => ({
        ...await listCalendarEventDestinations(calendarEventDeps(client)),
        ...(deps.calendarEventCreations && deps.readTaskForCalendar ? { task_blocks_available: true as const } : {}),
      }),
      'collection.calendar.event.create': async (args, client) => {
        const eventDeps = calendarEventDeps(client);
        if (!deps.calendarEventCreations) throw new RpcError('not_configured', 'Event creation is unavailable on this server.', 503);
        return createOwnerCalendarEvent(eventDeps, deps.calendarEventCreations, args, deps.availabilityPolls?.checkCalendarSave, deps.readTaskForCalendar);
      },
      'collection.calendar.event.import.review': async (args, client) => reviewCalendarImport(calendarImportDeps(client), args),
      'collection.calendar.event.import.apply': async (args, client) => applyCalendarImport(calendarImportDeps(client), args),
      'collection.calendar.event.update': async (args, client) => {
        const eventDeps = calendarEventDeps(client);
        return withTimeBlocks(client, eventDeps, args.slug, await updateOwnerCalendarEvent(eventDeps, args));
      },
      'collection.calendar.event.respond': async (args, client) => respondToCalendarEvent(calendarEventDeps(client), args),
      'collection.calendar.event.delete': async (args, client) => deleteOwnerCalendarEvent(calendarEventDeps(client), args),
      'collection.calendar.event.checkDeletion': async (args, client) => checkOwnerCalendarEventDeletion(calendarEventDeps(client), args),
      'collection.calendar.event.series.change': async (args, client) => {
        const eventDeps = calendarEventDeps(client);
        const ids = await changeLocalWeeklySeries(eventDeps, args);
        const snapshot = await getOwnerCalendarEvent(eventDeps, { slug: args.slug, source_id: args.source_id });
        return args.action === 'reschedule' ? { snapshot, cancelled_record_ids: [], rescheduled_record_ids: ids }
          : args.action === 'alert' ? { snapshot, cancelled_record_ids: [], alerted_record_ids: ids }
          : { snapshot, cancelled_record_ids: ids };
      },
      'collection.calendar.update': async (args) =>
        handleCalendarEnrollUpdate(requireCalendarEnroll(deps), args as Parameters<typeof handleCalendarEnrollUpdate>[1]),
      'collection.calendar.delete': async (args) =>
        handleCalendarEnrollDelete(requireCalendarEnroll(deps), args as Parameters<typeof handleCalendarEnrollDelete>[1]),
      'collection.calendar.resync': async (args) =>
        handleCalendarEnrollResync(requireCalendarEnroll(deps), args as Parameters<typeof handleCalendarEnrollResync>[1]),
      'collection.calendar.reauth': async (args) =>
        handleCalendarReauth(requireCalendarEnroll(deps), args as Parameters<typeof handleCalendarReauth>[1]),
    },
  };
};
