/** D-137 P1 — AI Chat substrate storage scaffold.
 *
 *  The core chat tables are fully-shaped `CREATE TABLE IF NOT EXISTS`
 *  schemas — chat storage IS
 *  the substrate that ships first (in contrast to D-149 P1's
 *  placeholder pattern; here the rpc handler slice can drop straight
 *  into a stable schema in the next session). Per § Must Hold
 *  (D-137-equivalent of D-149 § Must Hold I-15), the tables are
 *  server-internal — no cross-cloud sync (D-097 / D-168 retired the
 *  legacy SYNC_OBJECTS substrate).
 *
 *  Per § Contract Tightening — chat content, reviewed action arguments, and
 *  terminal receipt detail are encrypted at rest via the `chat` sub-DEK;
 *  plaintext correlation metadata keeps summary/recovery reads cheap.
 *
 *  Per § A.2 — chat is the **internal channel**; the chat orchestrator
 *  writes rows directly through the engine's audit + transparency
 *  emitters. The MCP wire path NEVER writes here — external agents
 *  hit the MCP server's resolver chain, which writes its own
 *  per-request rows under the existing `mcp_dispatch` audit kind,
 *  not chat session rows.
 *
 *  Wired into `bin.ts` boot-time schema pass immediately after
 *  `ensureReceptionSchema`. Idempotent — safe to call on every boot. */

import { randomUUID } from 'node:crypto';
import { createFileAttachmentLifecycle } from './file-attachment-lifecycle.js';
import { createChatSavedDraftStore, ensureChatSavedDraftSchema, type ChatSavedDraftStore } from './chat-saved-draft-store.js';
import type Database from 'better-sqlite3';
import { REQUEST_EVIDENCE_LIMITS, type RequestEvidenceWindow } from '../chat-request-evidence.js';
import { toolCallsAsRead, toolRowAsRead } from '../chat-tool-row.js';
import {
  chatToolCallFromMetadata, createChatToolCallStore, settleChatToolCall,
  type ChatToolCallStore, type ChatToolCallSettlement, type StoredChatToolCall,
} from './chat-tool-call-store.js';
import {
  CHAT_MODEL_ROUTING_LAYER_SET,
  CHAT_SESSION_TITLE_MAX_LENGTH,
  CHAT_TABLES,
  RpcError,
  isChatDataDiagnosisIntent,
  isChatDataDiagnosisRelationship,
  isChatDataDiagnosisResolutionStatus,
  type ChatDataDiagnosisContext,
  type ChatDataDiagnosisResolution,
  type ChatHistoryCursor,
  type ChatMessage,
  type ChatEgressCall,
  type ChatEgressPacket,
  type ChatMessageAttachment,
  type ChatMessageRole,
  type ChatReplyReference,
  type ChatModelHint,
  type ChatModelRoutingLayer,
  type ChatModelSourceId,
  type ChatPickerTarget,
  type ChatProvenanceRef,
  type ChatSession,
  isOwnerQuestionSource,
  type ChatQuestionRevisionDraft,
  type ChatSessionBranchRequest,
  type ChatSessionBranchResult,
  type ChatSessionContributor,
  type ChatSessionSummary,
  type ChatSessionListCursor,
  type ChatSessionListResult,
  type ChatTableName,
  type ChatToolCall,
  type EntityFieldPrivacy,
  type ExecutionSource,
  type RecuedServerSignature,
  contributorForChatRole,
  executionSourceHasContract,
  isChatMessageRole,
  isChatModelHint,
  isChatModelSourceId,
  isEntityFieldPrivacy,
  isExecutionSource,
  executionSourceContractId,
} from '@recued/contracts';
import { chatFixesOf, chatSourceCitationsOf, type ChatFix, type ChatSourceCitation, installOffersOf, type InstallOffer } from '@recued/contracts';
import { chatCalendarRefsOf, chatMailRefsOf, chatMailReplyDraftOf, type ChatCalendarRef, type ChatMailRef, type ChatMailReplyDraft } from '@recued/contracts';
import type { ChatAnswerSource, ChatNotice } from '@recued/contracts';
import type { LLMConfig } from '@recued/llm';
import {
  base64ToBytes,
  bytesToBase64,
  decodeCiphertext,
  decrypt,
  encodeCiphertext,
  encrypt,
} from '@recued/crypto';

/** Re-exported from contracts so storage callers + tests reference a
 *  single source of truth for the chat table inventory. */
export { CHAT_TABLES };
export type { ChatTableName };

/** Idempotent schema install — safe to call on every boot. Mirrors
 *  the per-store pattern used by `ensureReceptionSchema` /
 *  `ensureCorrectionEventsStore` etc.
 *
 *  Sets `PRAGMA foreign_keys = ON` on the connection so the
 *  chat-message/action foreign keys actually fire. SQLite's FK enforcement is
 *  opt-in
 *  per-connection (not per-table); setting it inside the ensure
 *  function follows the established pattern in
 *  `ensureEnrichmentSchema` and removes the "callers must enable FK
 *  enforcement before deleting a session" footgun. Idempotent and
 *  cheap. */
export const ensureChatSchema = (db: Database.Database): void => {
  // SQLite needs `PRAGMA foreign_keys = ON` per-connection so the
  // chat-message/action cascades fire on session deletes.
  // Idempotent and cheap; same pattern as `ensureEnrichmentSchema`.
  db.exec('PRAGMA foreign_keys = ON');
  // § Contract Tightening — one row per chat conversation. Per-pair
  // only; no cross-cloud sync (D-097 / D-168). `picker_state_target` defaults to
  // `'self'` at creation; `model_routing_layer` defaults to `'byok'`
  // (D-191: "local" is a display property, not a routing layer). The
  // optional plaintext
  // `title` column lives outside the encrypted blob so the
  // `chat.sessions.list` rpc can render the sidebar without
  // decrypting every row; `title` is user-set or AI-generated from
  // the first turn (the latter only ever derives from the user's own
  // input, so it carries no third-party PII).
  //
  // `archived` defaults to 0 (active); the rpc handler flips it to 1
  // when the user archives without deleting — preserved for export
  // continuity (§ Acceptance "Chat storage round-trip").
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_sessions (
      session_id                 TEXT PRIMARY KEY,
      created_at                 INTEGER NOT NULL,
      last_active_at             INTEGER NOT NULL,
      title                      TEXT,
      picker_state_target        TEXT NOT NULL DEFAULT 'self',
      model_routing_layer        TEXT NOT NULL DEFAULT 'byok',
      model_routing_model_hint   TEXT,
      model_routing_source_id    TEXT,
      model_routing_provider     TEXT,
      model_routing_model_id     TEXT,
      model_routing_overridden   INTEGER NOT NULL DEFAULT 0,
      archived                   INTEGER NOT NULL DEFAULT 0,
      content_revision           INTEGER NOT NULL DEFAULT 0,
      metadata_blob              TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_chat_sessions_last_active
      ON chat_sessions (last_active_at DESC, session_id DESC);
    CREATE INDEX IF NOT EXISTS idx_chat_sessions_archived
      ON chat_sessions (archived, last_active_at DESC);
    -- Keep the creation receipt when its branch is deleted. A delayed retry
    -- must not create it again. The original chat has an independent lifetime.
    CREATE TABLE IF NOT EXISTS chat_session_branches (
      creation_id TEXT PRIMARY KEY,
      session_id TEXT UNIQUE REFERENCES chat_sessions(session_id) ON DELETE SET NULL,
      source_session_id TEXT NOT NULL,
      source_message_id TEXT NOT NULL,
      source_kind TEXT NOT NULL DEFAULT 'answer' CHECK (source_kind IN ('answer','question'))
    );
  `);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('chat_session_branches') WHERE name='source_kind'").get()) {
    db.exec("ALTER TABLE chat_session_branches ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'answer' CHECK (source_kind IN ('answer','question'))");
  }
  ensureChatSavedDraftSchema(db);

  // Replace the old partial recency index, rather than maintaining a third
  // index on every message. The tie-break key also covers archived histories.
  const recencyColumns = db.prepare('PRAGMA index_info(idx_chat_sessions_last_active)').all() as { name: string }[];
  if (recencyColumns.length !== 2 || recencyColumns[1]?.name !== 'session_id') {
    db.transaction(() => {
      db.exec('DROP INDEX idx_chat_sessions_last_active; CREATE INDEX idx_chat_sessions_last_active ON chat_sessions(last_active_at DESC, session_id DESC)');
    })();
  }

  // D-167 chat provider-threading — `model_routing_overridden` distinguishes
  // an explicit per-session model-pref override (1) from inheriting the
  // per-pair global default (0). Guarded additive column for chat_sessions
  // tables created before this slice (mirrors annotation-store's pattern).
  const sessionCols = new Set(
    (db.prepare('PRAGMA table_info(chat_sessions)').all() as { name: string }[])
      .map((c) => c.name),
  );
  if (!sessionCols.has('model_routing_overridden')) {
    db.exec(
      'ALTER TABLE chat_sessions ADD COLUMN model_routing_overridden INTEGER NOT NULL DEFAULT 0',
    );
  }
  // § A.14 slot-aware chat routing — the BYOK slot capability hint
  // (fast=slot_1 / quality|thinking=slot_2) alongside the routing layer.
  // Guarded additive column for tables created before this slice.
  if (!sessionCols.has('model_routing_model_hint')) {
    db.exec(
      'ALTER TABLE chat_sessions ADD COLUMN model_routing_model_hint TEXT',
    );
  }
  // D-191 Phase 6 — `model_routing_source_id` persists the EXACT picked slot
  // (`slot_1` | `slot_2` | `free_pool`) so a manual pick PINS that slot at the
  // matcher (fail-closed, INV3). Guarded additive column for tables created
  // before this slice.
  if (!sessionCols.has('model_routing_source_id')) {
    db.exec(
      'ALTER TABLE chat_sessions ADD COLUMN model_routing_source_id TEXT',
    );
  }
  if (!sessionCols.has('content_revision')) {
    db.exec(
      'ALTER TABLE chat_sessions ADD COLUMN content_revision INTEGER NOT NULL DEFAULT 0',
    );
  }

  // D-167 / D-174 R28 Slice A — per-pair global chat-model default (a single
  // `default_model_routing_source_id` row + its `updated_at`). NOT per-session;
  // every non-overridden session resolves its effective `{layer, model_hint}`
  // from this source_id at read time (against the live LLM config), so a
  // default change re-applies uniformly. Per-pair only; no cross-cloud sync
  // (D-097 / D-168).
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_config (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  /** The rolling brief's durable home.
   *
   *  ⛔⛔ IT LIVED IN A MODULE-LEVEL `Map` AND THE FEATURE SHIPPED ON BY DEFAULT
   *  WHILE IT DID. That store's own note called itself "flag-gated experiment
   *  scaffolding … not durable … does not survive a restart. A shipped version
   *  belongs in the chat store beside the turn it describes — the constraint a
   *  brief protects is exactly the kind of thing that must not evaporate on a
   *  process bounce." Removing the flag made that precondition binding, and a
   *  supervisor respawn or an applied update would have dropped every
   *  `constraints` entry — the one class nothing can re-derive.
   *
   *  ⛔ ENCRYPTED, AND AAD-BOUND TO ITS SESSION. A brief is chat CONTENT: it
   *  holds what the owner said, in their words. It uses the same chat sub-DEK
   *  and the same `{session_id, message_id}` binding as `chat_messages`, with a
   *  synthetic message id, so a blob lifted into another session fails to
   *  decode rather than decrypting under the wrong conversation.
   *
   *  🔑 AND WHAT IS STORED IS PRE-ALIAS, WHICH IS WHY DURABILITY IS SAFE AT ALL.
   *  `chat-pii-slot-ordering.ts` is explicit that live turns were safe because
   *  "no alias ever crossed a restart boundary in a resolvable position" — after
   *  a restart the ledger is rebuilt and `pii.Person1` can mean Alice before and
   *  Danny after. `stripAliasBearing` drops alias-bearing entries BEFORE any
   *  write, and refuses outright if one survives, so what lands here holds real
   *  values like every other durable row. ⚠ That strip is now load-bearing for a
   *  PII invariant, not just for tidiness.
   *
   *  ⚠ FK CASCADE: a deleted session takes its brief with it, the same
   *  retention rule the message rows follow. */
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_briefs (
      session_id      TEXT PRIMARY KEY,
      brief_encrypted TEXT NOT NULL,
      updated_at      INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES chat_sessions(session_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS chat_mail_work_evidence (
      session_id TEXT PRIMARY KEY,
      evidence_encrypted TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES chat_sessions(session_id) ON DELETE CASCADE
    );
    -- D-347: a turn's results kept raw for the next turns, bound to its session as the brief is.
    CREATE TABLE IF NOT EXISTS chat_session_carry (
      session_id      TEXT PRIMARY KEY,
      carry_encrypted TEXT NOT NULL,
      updated_at      INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES chat_sessions(session_id) ON DELETE CASCADE
    );
    -- D-347 follow-up 3: when a fold last took the session's waiting statements, so a restarted server
    --   rebuilds them from the conversation's own messages. A time, never their text.
    CREATE TABLE IF NOT EXISTS chat_session_statements_folded (
      session_id TEXT PRIMARY KEY,
      folded_at  INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES chat_sessions(session_id) ON DELETE CASCADE
    );
  `);
  // Retired 2026-11-18 (the owner: the brief only summarises, and nothing reads a request before a turn). The
  // per-turn reading kept one encrypted record per owner turn here; nothing has read them since `9eeac1277`.
  db.exec('DROP TABLE IF EXISTS chat_assignment_scopes');

  // § Contract Tightening — one row per turn. The bulk message
  // payload (`content_encrypted`) is sub_dek-encrypted at rest; the
  // top-level discriminators (`role`, `target_server`, `ts`) stay
  // plaintext so the `chat.session.get` rpc + history-renderer
  // pagination can scan without decrypting every row.
  //
  // `target_server` carries either `'self'` or a `connection.mcp.
  // <name>` reference — snapshots the session's `picker_state.
  // current` at send time so cross-server reasoning across mixed-
  // picker conversations resolves correctly per § A.8.
  //
  // `tool_calls_blob` carries the per-turn `ChatToolCall[]` array
  // (provenance + tier + classification + status). It is encrypted under a
  // field-specific chat sub-DEK binding because `args` and free-form `detail`
  // are content-bearing even when a bulky result lives off-row.
  //
  // `model_used_provider` + `model_used_model_id` are plaintext so
  // the renderer's per-message "model:badge" affordance reads
  // without decrypting (Mary's per-conversation model-routing audit
  // surface per § A.14).
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      message_id                 TEXT PRIMARY KEY,
      session_id                 TEXT NOT NULL,
      role                       TEXT NOT NULL,
      ts                         INTEGER NOT NULL,
      target_server              TEXT NOT NULL,
      picker_at_send_blob        TEXT NOT NULL,
      model_used_provider        TEXT NOT NULL,
      model_used_model_id        TEXT NOT NULL,
      content_encrypted          BLOB NOT NULL,
      tool_calls_blob            TEXT,
      candidates_encrypted       BLOB,
      source_lifecycle           TEXT NOT NULL DEFAULT 'failed',
      provenance_blob            TEXT,
      attachments_blob           TEXT,
      metadata_blob              TEXT,
      contributor                TEXT,
      recall_eligibility         TEXT NOT NULL DEFAULT 'ineligible',
      recall_contract_id         TEXT,
      pair_id                    TEXT,
      turn_id                    TEXT,
      FOREIGN KEY (session_id) REFERENCES chat_sessions (session_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages_session_ts
      ON chat_messages (session_id, ts);
    CREATE INDEX IF NOT EXISTS idx_chat_messages_role
      ON chat_messages (session_id, role, ts);
    CREATE INDEX IF NOT EXISTS idx_chat_messages_history_search
      ON chat_messages (ts DESC, message_id DESC)
      WHERE role IN ('user', 'assistant');
    CREATE INDEX IF NOT EXISTS idx_chat_messages_target_server
      ON chat_messages (session_id, target_server, ts)
      WHERE target_server != 'self';

    -- Retain completed model calls' aliased Chat input, before provider
    -- formatting, under the same chat sub-DEK as message content.
    CREATE TABLE IF NOT EXISTS chat_egress (
      message_id        TEXT    NOT NULL,
      call_index        INTEGER NOT NULL,
      prompt_encrypted  BLOB    NOT NULL,
      model_id          TEXT    NOT NULL,
      provider          TEXT,
      answered_model_id TEXT,
      ts                INTEGER NOT NULL,
      PRIMARY KEY (message_id, call_index),
      FOREIGN KEY (message_id) REFERENCES chat_messages (message_id) ON DELETE CASCADE
    );
  `);

  const egressCols = new Set(
    (db.prepare('PRAGMA table_info(chat_egress)').all() as { name: string }[]).map(column => column.name),
  );
  if (!egressCols.has('provider')) db.exec('ALTER TABLE chat_egress ADD COLUMN provider TEXT');
  if (!egressCols.has('answered_model_id')) db.exec('ALTER TABLE chat_egress ADD COLUMN answered_model_id TEXT');

  // D-177 N.11 rule 5 (5.f) — server-stamped contributor on chat session
  // items. Guarded additive column for chat_messages tables created before
  // this slice; pre-stamp rows stay NULL and derive from role at read time
  // (`contributorForChatRole`), so the read facet is always present.
  const messageCols = new Set(
    (db.prepare('PRAGMA table_info(chat_messages)').all() as { name: string }[])
      .map((c) => c.name),
  );
  if (!messageCols.has('contributor')) {
    db.exec('ALTER TABLE chat_messages ADD COLUMN contributor TEXT');
  }
  // D-213 A0 — guarded additive column for existing chat databases. The index
  // is created only after the column exists; placing it in the CREATE TABLE
  // batch above would fail boot on every pre-D-213 database.
  if (!messageCols.has('recall_eligibility')) {
    db.exec(
      "ALTER TABLE chat_messages ADD COLUMN recall_eligibility TEXT NOT NULL DEFAULT 'ineligible'",
    );
  }
  if (!messageCols.has('candidates_encrypted')) {
    db.exec('ALTER TABLE chat_messages ADD COLUMN candidates_encrypted BLOB');
  }
  if (!messageCols.has('source_lifecycle')) {
    db.exec(
      "ALTER TABLE chat_messages ADD COLUMN source_lifecycle TEXT NOT NULL DEFAULT 'failed'",
    );
  }
  // Guarded additive column for chat databases written before messages knew
  // their turn. ⛔ NULLABLE WITH NO BACKFILL, deliberately: nothing in an
  // existing row can reconstruct which turn wrote it, and inventing a value
  // would make an unknowable indistinguishable from a fact. Pre-column rows
  // stay NULL and read as `turn_id` absent, which the contract defines as
  // UNKNOWN rather than "no turn".
  if (!messageCols.has('pair_id')) {
    // ⛔⛔ ONE ROW PER EVENT, NOT PER CALL — and this column is what makes the
    // two-event case representable. A SYNCHRONOUS tool call is one event (ask
    // and answer at one instant) and gets one row carrying both halves.
    // A HELD dispatch is two: "I asked" at T1 and "it answered" at T2, and
    // those times genuinely disagree. Storing that as one row forces a choice
    // between a timestamp that is chronologically honest and one that is
    // cursor-safe — a trade that only exists if you insist on one row.
    //
    // 🔑 The pair is keyed on the run id, so a keyword match on EITHER half can
    // return both: the args make the ask findable, the body makes the outcome
    // findable, and neither is a truncated view of the other.
    db.exec('ALTER TABLE chat_messages ADD COLUMN pair_id TEXT');
  }
  if (!messageCols.has('recall_contract_id')) {
    // ⛔⛔ NULLABLE, AND LEGACY ROWS STAY NULL FOREVER. There is no backfill and
    // there must not be one: a row written before this column existed has no
    // recoverable governing contract, and inventing one would hand a door
    // history it never wrote. The read predicate compares with `IS`, so NULL
    // matches only a NULL scope — i.e. the owner corpus, whose rows are
    // contract-free anyway and are already separated by `recall_eligibility`.
    // A legacy CONTRACTED row is therefore reachable by nothing, which is the
    // same place it was before this column: unreachable, and fail-closed.
    db.exec('ALTER TABLE chat_messages ADD COLUMN recall_contract_id TEXT');
  }
  if (!messageCols.has('turn_id')) {
    db.exec('ALTER TABLE chat_messages ADD COLUMN turn_id TEXT');
  }
  // Schedule outcomes and owner evidence select one turn without traversing
  // the conversation's history. Create this only after the legacy turn_id
  // migration; SQLite can also scan the timestamp ordering in reverse.
  db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_messages_session_turn
    ON chat_messages(session_id, turn_id, ts DESC, message_id DESC) WHERE turn_id IS NOT NULL`);
  // How many messages this session held when the owner last looked at it.
  //
  // ⛔ MESSAGE COUNT, NOT A TIMESTAMP. `last_active_at` is the obvious key and
  // the wrong one: SIX statements bump it, including the picker and model-pref
  // writes, so switching a session's model would mark it unread for something
  // that is not a message. A count moves only when a message lands.
  //
  // ⛔ NULLABLE WITH NO BACKFILL, and null means SEEN. Sessions that existed
  // before this column would otherwise all light up as unread on the first
  // boot after an upgrade — a wall of false marks is worse than no marks. New
  // sessions are stamped 0 at creation instead, so everything created from
  // here on is markable from birth without inventing a past for anything else.
  if (!sessionCols.has('last_seen_message_count')) {
    db.exec('ALTER TABLE chat_sessions ADD COLUMN last_seen_message_count INTEGER');
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_chat_messages_recall_eligibility
      ON chat_messages (recall_eligibility, ts DESC, message_id DESC);
    -- ⛔⛔ THE CORPUS PAIR, and the index above stopped covering the scan the
    -- moment "recall_contract_id" joined the predicate. Verified with EXPLAIN
    -- QUERY PLAN: on the old index SQLite seeks "recall_eligibility=?" and
    -- leaves the contract as a RESIDUAL, so a door corpus reads every OWNER row
    -- to find its own few — and that cost grows with the owner's history, not
    -- the customer's. With the pair it seeks
    -- "recall_eligibility=? AND recall_contract_id=?".
    --
    -- ⚠ "IS" rather than "=" in the query is still indexable here (the plan
    -- shows the seek), which is what lets ONE predicate serve both corpora
    -- without a NULL branch.
    --
    -- ⚠ It matters more now that tool rows are written: a turn adds p50 2 of
    -- them, so the corpus roughly doubles in rows, and the scan DECRYPTS every
    -- row it visits. A residual filter is paid per row, in AEAD.
    --
    -- The old index is kept rather than dropped: "recall_eligibility" leads
    -- both, so anything seeking on eligibility alone is still served, and
    -- dropping an index that shipped is a migration with no upside here.
    CREATE INDEX IF NOT EXISTS idx_chat_messages_recall_corpus
      ON chat_messages (recall_eligibility, recall_contract_id, ts DESC, message_id DESC);
    -- PARTIAL, and it has to be. reconcileAbandonedPending reads
    --   WHERE source_lifecycle = 'pending' AND (@session_id IS NULL OR ...)
    -- which had no index at all, so it SCANNED THE WHOLE MESSAGE TABLE -- once
    -- per call on the per-request recall path, and again on every session
    -- delete. Measured at 100k messages: 2.8ms -> 0.0ms.
    --
    -- Partial rather than a plain (source_lifecycle, session_id) index because
    -- 'pending' is a TRANSIENT state -- a row is pending only between the
    -- extraction start and its finalizer. The index therefore holds the few
    -- in-flight rows instead of one entry per message ever written, and a row
    -- LEAVES it when it settles. The predicate matches the query's own
    -- WHERE text, which is what lets SQLite use it.
    --
    -- NOTE the second conjunct stays a residual: (@x IS NULL OR col = @x) is
    -- unindexable by construction (the plan cannot depend on a bound value), so
    -- the win comes entirely from narrowing to 'pending' first.
    CREATE INDEX IF NOT EXISTS idx_chat_messages_pending_source
      ON chat_messages (session_id)
      WHERE source_lifecycle = 'pending';
  `);

  // Durable reviewed-action history. The args and terminal execution payload
  // use the chat sub-DEK in `chat-plan-store.ts`; only correlation/status
  // metadata remains plaintext so restart recovery can fail a stale `running`
  // row to `unknown` without decrypting owner content at boot.
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_plans (
      plan_id                    TEXT PRIMARY KEY,
      session_id                 TEXT NOT NULL,
      turn_id                    TEXT NOT NULL,
      retry_of_plan_id           TEXT,
      message_id                 TEXT,
      tool                       TEXT NOT NULL,
      tier                       INTEGER NOT NULL,
      classification             TEXT NOT NULL,
      args_encrypted             TEXT NOT NULL,
      revision_note_encrypted    TEXT,
      resource_review_encrypted  TEXT,
      args_hash                  TEXT NOT NULL,
      target_instance            TEXT,
      status                     TEXT NOT NULL,
      created_at                 INTEGER NOT NULL,
      resolved_at                INTEGER,
      consumed_at                INTEGER,
      execution_status           TEXT,
      execution_turn_id          TEXT,
      execution_blob_encrypted   TEXT,
      execution_updated_at       INTEGER,
      hold_run_id                TEXT,
      hold_lapsed_at             INTEGER,
      hold_replaced_at           INTEGER,
      hold_withdrawn             TEXT,
      hold_unstopped_at          INTEGER,
      value_labels_encrypted     TEXT,
      memory_conflicts_encrypted TEXT,
      hold_always_allow          TEXT,
      hold_always_allow_note     TEXT,
      hold_group                 TEXT,
      FOREIGN KEY (session_id) REFERENCES chat_sessions (session_id) ON DELETE CASCADE,
      FOREIGN KEY (message_id) REFERENCES chat_messages (message_id) ON DELETE SET NULL
    );
    -- THE APPROVAL-INBOX INDEX. handlePlansPendingList (the owner's
    --   cross-session pending-approvals rpc) reads
    --     WHERE status = 'proposed' ORDER BY created_at ASC, plan_id ASC
    --   and every other index here leads with session_id, which cannot serve a
    --   query naming no session. So the approvals view SCANNED chat_plans and
    --   sorted it. Measured at 200k plans with 100 proposed: 4.62ms -> 0.06ms.
    --
    -- PARTIAL, because 'proposed' is a TRANSIENT state -- a plan is proposed
    --   only until the owner approves or rejects it. The index holds the
    --   pending approvals and nothing else (100 entries, not 200,000), and a
    --   row LEAVES it when the owner acts. The columns are that query's own
    --   ORDER BY, so the sort goes away too.
    --
    -- NOT added for the sibling boot statement (UPDATE ... WHERE
    --   execution_status = 'running'): that is crash recovery, runs ONCE per
    --   store construction, and an index maintained on every execution
    --   transition to save a single scan at boot is the wrong trade.
    CREATE INDEX IF NOT EXISTS idx_chat_plans_proposed
      ON chat_plans (created_at, plan_id) WHERE status = 'proposed';
    CREATE INDEX IF NOT EXISTS idx_chat_plans_session_created
      ON chat_plans (session_id, created_at, plan_id);
    CREATE INDEX IF NOT EXISTS idx_chat_plans_dispatch_match
      ON chat_plans (session_id, tool, args_hash, status, consumed_at);
    CREATE INDEX IF NOT EXISTS idx_chat_plans_turn
      ON chat_plans (session_id, turn_id, tool, args_hash, created_at);
    CREATE INDEX IF NOT EXISTS idx_chat_plans_unfinished
      ON chat_plans (session_id, turn_id, created_at, plan_id)
      WHERE status='approved' AND (consumed_at IS NULL OR execution_status IN ('running','held'));
  `);

  // `retry_of_plan_id` landed after the durable action table. Keep the
  // migration additive so existing encrypted rows retain their byte-identical
  // AAD (the field is included only when a new row actually carries lineage).
  const planCols = new Set(
    (db.prepare('PRAGMA table_info(chat_plans)').all() as Array<{ name: string }>)
      .map((row) => row.name),
  );
  if (!planCols.has('resource_review_encrypted')) db.exec('ALTER TABLE chat_plans ADD COLUMN resource_review_encrypted TEXT');
  if (!planCols.has('revision_note_encrypted')) db.exec('ALTER TABLE chat_plans ADD COLUMN revision_note_encrypted TEXT');
  if (!planCols.has('retry_of_plan_id')) {
    db.exec('ALTER TABLE chat_plans ADD COLUMN retry_of_plan_id TEXT');
  }
  // D-329 — a Tier-1 write's proposal and the hold whose ask it answers.
  if (!planCols.has('hold_run_id')) db.exec('ALTER TABLE chat_plans ADD COLUMN hold_run_id TEXT');
  if (!planCols.has('hold_lapsed_at')) db.exec('ALTER TABLE chat_plans ADD COLUMN hold_lapsed_at INTEGER');
  // D-343 — when a newer version of the same call replaced the hold (`hold.replaced_at`).
  if (!planCols.has('hold_replaced_at')) db.exec('ALTER TABLE chat_plans ADD COLUMN hold_replaced_at INTEGER');
  // D-410 slice 4a — why an AI automation withdrew the hold, beside `hold_replaced_at` (`hold.withdrawn`).
  if (!planCols.has('hold_withdrawn')) db.exec('ALTER TABLE chat_plans ADD COLUMN hold_withdrawn TEXT');
  // D-410 slice 10 — when the hold went because nobody stopped it in its time (`hold.unstopped_at`).
  if (!planCols.has('hold_unstopped_at')) db.exec('ALTER TABLE chat_plans ADD COLUMN hold_unstopped_at INTEGER');
  // D-329 — the names of the records a proposal's args name (`value_labels`).
  if (!planCols.has('value_labels_encrypted')) db.exec('ALTER TABLE chat_plans ADD COLUMN value_labels_encrypted TEXT');
  // D-336 slice G — the notes in memory a held save meets.
  if (!planCols.has('memory_conflicts_encrypted')) db.exec('ALTER TABLE chat_plans ADD COLUMN memory_conflicts_encrypted TEXT');
  // D-341 — the label of the trigger's pre-approval the hold's ask offers, for the card.
  if (!planCols.has('hold_always_allow')) db.exec('ALTER TABLE chat_plans ADD COLUMN hold_always_allow TEXT');
  if (!planCols.has('hold_always_allow_note')) db.exec('ALTER TABLE chat_plans ADD COLUMN hold_always_allow_note TEXT');
  // D-177 §N.15.9 — the round's group a held write was asked in, once, with the others of its kind.
  if (!planCols.has('hold_group')) db.exec('ALTER TABLE chat_plans ADD COLUMN hold_group TEXT');
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_chat_plans_retry_origin
      ON chat_plans (session_id, retry_of_plan_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_chat_plans_hold_run
      ON chat_plans (hold_run_id) WHERE hold_run_id IS NOT NULL;
  `);
};

// ────────────────────────────────────────────────────────────────
// D-137 P1.2 — Chat sub-DEK AEAD helpers
// ────────────────────────────────────────────────────────────────

/** Lookup callback returning the chat sub-DEK (`HKDF(master_dek,
 *  domain='chat')`). Mirrors the connection-handler pattern so the
 *  KeyManager's `keyProvider('chat')` plugs in unchanged. Returning
 *  `null` means FileVault is locked; callers throw `locked` upward.
 *  When unwired (`undefined`), the store falls back to base64-only
 *  encoding for dbless harnesses + the pre-KeyManager boot window. */
export type ChatKeyProvider = () => Uint8Array | null;

export type RecallSourceLifecycle = 'pending' | 'finalized' | 'failed';

/** Flat schema-attested source projection retained for local D-167 reharvest. */
export interface RetainedAliasCandidate {
  readonly value: string;
  readonly kind: Exclude<EntityFieldPrivacy, 'content'>;
}

interface StoredPromptPartsV1 {
  readonly format: 'prompt_parts_v1';
  readonly primary: {
    readonly source: 'framework';
    readonly role: 'content';
    readonly content_kind: 'user_message' | 'chat_tail';
    readonly text: string;
    readonly speaker: 'user' | 'assistant';
  };
}

const encodeStoredPromptParts = (
  role: ChatMessageRole,
  content: string,
): string => JSON.stringify({
  format: 'prompt_parts_v1',
  primary: {
    source: 'framework',
    role: 'content',
    content_kind: role === 'user' ? 'user_message' : 'chat_tail',
    text: content,
    speaker: role === 'user' ? 'user' : 'assistant',
  },
} satisfies StoredPromptPartsV1);

const decodeStoredPromptParts = (
  raw: string,
  expectedRole: ChatMessageRole,
): StoredPromptPartsV1 => {
  const parsed = JSON.parse(raw) as unknown;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('chat-store: invalid prompt_parts_v1 envelope');
  }
  const envelope = parsed as Record<string, unknown>;
  const primary = envelope.primary;
  if (
    envelope.format !== 'prompt_parts_v1'
    || Object.keys(envelope).some(
      (key) => key !== 'format' && key !== 'primary',
    )
    || primary === null
    || typeof primary !== 'object'
    || Array.isArray(primary)
  ) {
    throw new Error('chat-store: invalid prompt_parts_v1 envelope');
  }
  const part = primary as Record<string, unknown>;
  if (
    Object.keys(part).some(
      (key) =>
        key !== 'source'
        && key !== 'role'
        && key !== 'content_kind'
        && key !== 'text'
        && key !== 'speaker',
    )
    ||
    part.source !== 'framework'
    || part.role !== 'content'
    || (part.content_kind !== 'user_message' && part.content_kind !== 'chat_tail')
    || typeof part.text !== 'string'
    || (part.speaker !== 'user' && part.speaker !== 'assistant')
  ) {
    throw new Error('chat-store: invalid prompt_parts_v1 primary part');
  }
  const expectedSpeaker = expectedRole === 'user' ? 'user' : 'assistant';
  const expectedContentKind =
    expectedRole === 'user' ? 'user_message' : 'chat_tail';
  if (
    part.speaker !== expectedSpeaker
    || part.content_kind !== expectedContentKind
  ) {
    throw new Error('chat-store: prompt part role binding mismatch');
  }
  return parsed as StoredPromptPartsV1;
};

/** The longest chat `readAliasCandidates` reads. */
const ALIAS_CANDIDATE_MAX_ROWS = 10_000;

/** The most values one row keeps. A list this long may have been cut to it. */
export const MAX_RETAINED_CANDIDATES = 1_024;

const normalizeRetainedAliasCandidates = (
  candidates: readonly RetainedAliasCandidate[] | undefined,
): readonly RetainedAliasCandidate[] => {
  if (candidates === undefined) return [];
  if (!Array.isArray(candidates) || candidates.length > MAX_RETAINED_CANDIDATES) {
    throw new Error('chat-store: invalid retained candidate list');
  }
  const out: RetainedAliasCandidate[] = [];
  const seen = new Set<string>();
  let candidateBytes = 0;
  for (const candidate of candidates) {
    if (
      candidate === null
      || typeof candidate !== 'object'
      || typeof candidate.value !== 'string'
      || candidate.value.length === 0
      || !isEntityFieldPrivacy(candidate.kind)
      || candidate.kind === 'content'
      || Object.keys(candidate).some((key) => key !== 'value' && key !== 'kind')
    ) {
      throw new Error('chat-store: invalid retained alias candidate');
    }
    const key = `${candidate.kind}\u0000${candidate.value}`;
    if (seen.has(key)) continue;
    candidateBytes += new TextEncoder().encode(candidate.value).byteLength;
    if (candidateBytes > 1_048_576) {
      throw new Error('chat-store: retained candidate byte limit exceeded');
    }
    seen.add(key);
    out.push({ value: candidate.value, kind: candidate.kind });
  }
  return out;
};

const decodeRetainedAliasCandidates = (
  raw: string,
): readonly RetainedAliasCandidate[] => {
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('chat-store: invalid retained candidate storage');
  }
  return normalizeRetainedAliasCandidates(
    parsed as readonly RetainedAliasCandidate[],
  );
};

/** AAD binding for chat message content. Binds each ciphertext to its
 *  `(session_id, message_id)` pair so an attacker who reorders rows in
 *  the SQLite file cannot move a `content_encrypted` between rows. The
 *  `v1` sentinel doubles as a versioned label — bumping it lets a
 *  future format re-encode in place without confusion. */
const aadForMessage = (session_id: string, message_id: string): Uint8Array =>
  new TextEncoder().encode(
    `recued/v1/chat/message/${session_id}/${message_id}`,
  );

/** The separately encrypted fields of a message row. D-338 adds `notice`; D-406 the picked emails (`mail_refs`) and
 *  calendar events (`calendar_refs`). */
type ChatMessageField = 'candidates' | 'tool_calls' | 'reply_to' | 'source_citations' | 'notice' | 'mail_refs' | 'calendar_refs' | 'mail_reply_draft';

const aadForMessageField = (
  field: ChatMessageField,
  session_id: string,
  message_id: string,
): Uint8Array =>
  new TextEncoder().encode(
    `recued/v1/chat/message-${field}/${session_id}/${message_id}`,
  );

/** Sentinel error class thrown when the chat sub-DEK is unavailable
 *  because FileVault is locked / uninitialized. Distinct from generic
 *  decryption failures (which `@recued/crypto` throws with an
 *  `aead: decryption failed` message) so the `messageFromRow`
 *  graceful-degradation path can propagate locked errors while still
 *  swallowing AAD-mismatch / tampered-row cases.
 *
 *  Codex P1 fold (D-137 P1.2 review) — replaces the prior plain
 *  `Error` so caller code can `err instanceof ChatVaultLockedError`
 *  rather than match on a message substring. */
export class ChatVaultLockedError extends Error {
  constructor(detail: string) {
    super(`chat-store: server FileVault is locked, cannot ${detail}`);
    this.name = 'ChatVaultLockedError';
  }
}

const requireChatKey = (getKey: ChatKeyProvider, op: string): Uint8Array => {
  const key = getKey();
  if (!key) {
    throw new ChatVaultLockedError(op);
  }
  return key;
};

/** Encode chat message content for at-rest storage. AEAD-encrypts
 *  under the chat sub-DEK with `(session_id, message_id)` binding
 *  when a key provider is wired through. Falls back to a base64
 *  encoding when none is supplied — covers dbless harnesses + the
 *  KeyManager-not-yet-wired window per the existing `connection-handler`
 *  discipline. */
export const encodeChatContentForStorage = async (
  content: string,
  identity: { session_id: string; message_id: string },
  getKey?: ChatKeyProvider,
): Promise<string> => {
  const plaintext = new TextEncoder().encode(content);
  if (!getKey) {
    return bytesToBase64(plaintext);
  }
  const key = requireChatKey(getKey, 'encrypt chat content');
  const ct = await encrypt(key, plaintext, aadForMessage(
    identity.session_id,
    identity.message_id,
  ));
  return encodeCiphertext(ct);
};

/** Decode chat message content from at-rest ciphertext. The session-
 *  get path calls this once per row when rendering history. AAD must
 *  match the row's `(session_id, message_id)` — moving the blob
 *  between rows fails to decrypt. */
export const decodeChatContentFromStorage = async (
  blob: string,
  identity: { session_id: string; message_id: string },
  getKey?: ChatKeyProvider,
): Promise<string> => {
  if (!getKey) {
    return new TextDecoder().decode(base64ToBytes(blob));
  }
  const key = requireChatKey(getKey, 'decrypt chat content');
  const ct = decodeCiphertext(blob);
  const plaintext = await decrypt(key, ct, aadForMessage(
    identity.session_id,
    identity.message_id,
  ));
  return new TextDecoder().decode(plaintext);
};

const encodeChatMessageFieldForStorage = async (
  plaintextValue: string,
  field: ChatMessageField,
  identity: { session_id: string; message_id: string },
  getKey?: ChatKeyProvider,
): Promise<string> => {
  const plaintext = new TextEncoder().encode(plaintextValue);
  if (!getKey) return bytesToBase64(plaintext);
  const key = requireChatKey(getKey, `encrypt chat ${field}`);
  const ct = await encrypt(
    key,
    plaintext,
    aadForMessageField(field, identity.session_id, identity.message_id),
  );
  return encodeCiphertext(ct);
};

const decodeChatMessageFieldFromStorage = async (
  blob: string,
  field: ChatMessageField,
  identity: { session_id: string; message_id: string },
  getKey?: ChatKeyProvider,
): Promise<string> => {
  if (!getKey) return new TextDecoder().decode(base64ToBytes(blob));
  const key = requireChatKey(getKey, `decrypt chat ${field}`);
  const plaintext = await decrypt(
    key,
    decodeCiphertext(blob),
    aadForMessageField(field, identity.session_id, identity.message_id),
  );
  return new TextDecoder().decode(plaintext);
};

/** Exact plaintext-size bound available before AEAD decryption. The encrypted
 * wire adds one 12-byte IV plus one 16-byte GCM tag; the no-key test/boot
 * encoding is raw plaintext base64. Invalid base64 is handled by the caller's
 * normal corrupt-row path. */
const chatStoredPlaintextBytes = (
  blob: string,
  encrypted: boolean,
): number => {
  if (
    blob.length % 4 !== 0
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(blob)
  ) {
    throw new Error('chat-store: invalid base64 source field');
  }
  const padding = blob.endsWith('==') ? 2 : blob.endsWith('=') ? 1 : 0;
  const storedBytes = (blob.length / 4) * 3 - padding;
  return encrypted ? Math.max(0, storedBytes - 28) : storedBytes;
};

// ────────────────────────────────────────────────────────────────
// D-137 P1.2 — ChatStore CRUD
// ────────────────────────────────────────────────────────────────

interface SessionRow {
  session_id: string;
  created_at: number;
  last_active_at: number;
  title: string | null;
  picker_state_target: string;
  model_routing_layer: string;
  model_routing_model_hint: string | null;
  model_routing_source_id: string | null;
  model_routing_provider: string | null;
  model_routing_model_id: string | null;
  model_routing_overridden: number;
  archived: number;
  content_revision: number;
  branch_source_session_id?: string | null;
  branch_source_message_id?: string | null;
  branch_source_kind?: string | null;
}

interface MessageRow {
  message_id: string;
  session_id: string;
  role: string;
  ts: number;
  target_server: string;
  picker_at_send_blob: string;
  model_used_provider: string;
  model_used_model_id: string;
  content_encrypted: string;
  tool_calls_blob: string | null;
  candidates_encrypted: string | null;
  source_lifecycle: string;
  provenance_blob: string | null;
  attachments_blob: string | null;
  metadata_blob: string | null;
  contributor: string | null;
  turn_id: string | null;
}

/** D-213 A2 — the only columns the recall read path may materialize. Keeping
 * this narrower than MessageRow prevents tool/provenance/attachment metadata
 * from becoming an accidental second input to interaction recall. */
type RecallMessageRow = Pick<
  MessageRow,
  'message_id' | 'session_id' | 'role' | 'ts' | 'content_encrypted'
>;

/** D-177 5.f — closed contributor vocabulary for the read-side column
 *  guard. A NULL (pre-stamp row) or off-vocabulary value derives from
 *  role — never trusted as-is. */
const CHAT_CONTRIBUTOR_SET: ReadonlySet<ChatSessionContributor> = new Set([
  'user',
  'model',
  'tool_result',
]);

interface EgressCallRow {
  call_index: number;
  model_id: string;
  provider: string | null;
  answered_model_id: string | null;
  ts: number;
}

interface EgressRow extends EgressCallRow {
  prompt_encrypted: string;
}

const egressCallFromRow = (row: EgressCallRow): ChatEgressCall => ({
  call_index: row.call_index,
  model_id: row.model_id,
  ...(row.provider ? { provider: row.provider } : {}),
  ...(row.provider && row.answered_model_id ? { answered_model_id: row.answered_model_id } : {}),
  ts: row.ts,
});

/** D-174 R28 Slice A — per-pair global chat-model default config keys. The
 *  persisted value is a `source_id` (`slot_1` | `slot_2` | `free_pool`); the
 *  `free_pool | byok` layer is an INTERNAL resolution detail derived at read
 *  time. `CHAT_DEFAULT_MODEL_PREF_FALLBACK` is the bare comfort layer
 *  the RESOLVED-pref read returns when no default is chosen / the pointed-at
 *  source was removed (a graceful degrade — see `resolveDefaultModelSourceId`). */
const CHAT_DEFAULT_MODEL_PREF_KEY = 'default_model_routing_source_id';
const CHAT_DEFAULT_MODEL_PREF_TS_KEY =
  'default_model_routing_source_id_updated_at';
const CHAT_DEFAULT_MODEL_PREF_FALLBACK: ChatModelRoutingLayer = 'byok';

/** Is the rolling brief carrying context across turns on this server?
 *
 *  ⛔⛔ SERVER-SCOPED IN `chat_config`, NOT A PER-PAIR `prefs` KNOB, and the
 *  scope is forced rather than chosen. The brief is keyed on `session_id` and
 *  `runChatTurn` holds NO peer identity — turns arrive with no paired client at
 *  all over MCP and the D-148 P9 inbound channels — so a per-pair value has
 *  nothing well-defined to resolve to on exactly the turns that matter most.
 *
 *  🔑 DEFAULT ON, and the case is structural rather than statistical.
 *  `CHAT_TAIL_LIMIT` is a fixed 3 ROWS, budget-independent: by turn 5 anything
 *  the user stated that no tool can re-derive is arithmetically absent from the
 *  packet. The brief is the only thing that carries it. Measured on bench 363
 *  (a user-stated figure needed after it ages out): 1/11 answered with the
 *  brief off, 11/13 with it on (one-sided Fisher p = 0.0003) — but the p-value
 *  is decoration on a determinism, not the argument.
 *
 *  ⚠ AND IT IS ~TOKEN-NEUTRAL, which is what makes ON defensible as a DEFAULT
 *  rather than an opt-in. Folds cost 11-14% of input tokens and recover about
 *  as much by shrinking every main turn: measured total input +1% (n=7/55) and
 *  -12% (n=11/13) on the two tasks with usable n. What it does cost is ROUND
 *  TRIPS: +9% to +24% more calls. ⚠ All of that is `qwen3.7-plus`; the weak-tier
 *  cell is unmeasured, and it is the one that could argue for a tier-aware
 *  default rather than a global one. */
const CHAT_ROLLING_BRIEF_KEY = 'rolling_brief_enabled';

/** D-323 — whether chat offers a marketplace pack when nothing installed can do
 *  what the owner asked. ON unless turned off (ruling P7), with the rolling
 *  brief's opt-out shape: only a stored `'0'` disables it. */
const CHAT_INSTALL_OFFERS_KEY = 'install_offers_enabled';

/** D-174 R28 Slice A — resolve a persisted default `source_id` to the
 *  `{layer, model_hint}` shape the per-session inheritance path consumes,
 *  reading a LIVE `LLMConfig` snapshot (point-of-use, never stored — a slot's
 *  speed / base_url can change via field-level writes). A slot source always
 *  maps to `layer: 'byok'` (D-191: locality is a display property, not a
 *  routing layer) and carries the slot's `speed` as the § A.14 hint.
 *  `free_pool` carries no hint.
 *
 *  A stale pointer (the chosen slot was removed) or absent config falls back to
 *  the bare comfort layer with NO hint — a graceful degrade: a non-overridden
 *  turn then routes to whatever the bare `byok` layer + default tier resolves
 *  (a remaining slot, or AI_LLM_UNAVAILABLE when none). The Settings picker
 *  independently fail-louds (the stored source is no longer a configured
 *  option) so the user re-picks. NOT honest-fail at the turn — chat keeps
 *  working while a source remains. Pure. */
export const resolveDefaultModelSourceId = (
  config: LLMConfig | undefined,
  source_id: ChatModelSourceId,
): {
  layer: ChatModelRoutingLayer;
  model_hint?: ChatModelHint;
  source_id?: ChatModelSourceId;
} => {
  // D-191 Phase 6 — `source_id` echoes the chosen slot so the inheritance read
  // (`sessionFromRow`) can PIN it. `free_pool` echoes (carries no slot pin); a
  // slot echoes only when it RESOLVES — a stale pointer (slot removed) drops to
  // the bare comfort layer with NO source_id, so no pin survives a gone slot.
  if (source_id === 'free_pool') return { layer: 'free_pool', source_id: 'free_pool' };
  const slot = source_id === 'slot_1' ? config?.slot_1 : config?.slot_2;
  if (!slot) return { layer: CHAT_DEFAULT_MODEL_PREF_FALLBACK };
  return {
    layer: 'byok',
    source_id,
    ...(isChatModelHint(slot.speed) ? { model_hint: slot.speed } : {}),
  };
};

/** Resolve a session row into a `ChatSession`. `defaultPref` is the per-pair
 *  global chat-model default (layer + § A.14 slot hint); a non-overridden
 *  row INHERITS both (resolved at read time so a default change re-applies
 *  uniformly). An overridden row uses its own stored layer + hint + provider
 *  + model_id. */
const sessionFromRow = (
  row: SessionRow,
  defaultPref: {
    layer: ChatModelRoutingLayer;
    model_hint?: ChatModelHint;
    source_id?: ChatModelSourceId;
  },
): ChatSession => {
  const overridden = row.model_routing_overridden !== 0;
  // D-191 — a legacy stored override of `'local'` (force-local routing was
  // retired) normalizes to `'byok'` on read; "local" is no longer a routing
  // layer. Pre-launch → no migration, just coalesce the read.
  const storedLayer: ChatModelRoutingLayer =
    row.model_routing_layer === 'free_pool' ? 'free_pool' : 'byok';
  const current = overridden ? storedLayer : defaultPref.layer;
  // § A.14 slot hint — an overridden row uses its own stored hint; a
  // non-overridden row inherits the global default's hint (same
  // inheritance rule as the layer).
  const model_hint = overridden
    ? isChatModelHint(row.model_routing_model_hint)
      ? row.model_routing_model_hint
      : undefined
    : defaultPref.model_hint;
  // D-191 Phase 6 — the picked slot key. An overridden row uses its own stored
  // `source_id` (when it's a valid `ChatModelSourceId`); a non-overridden row
  // inherits the global default's. The turn pins `slot_1`/`slot_2`; `free_pool`
  // / null → no pin (normal routing).
  const source_id = overridden
    ? isChatModelSourceId(row.model_routing_source_id)
      ? row.model_routing_source_id
      : undefined
    : defaultPref.source_id;
  return {
    id: row.session_id,
    created_at: row.created_at,
    last_active_at: row.last_active_at,
    ...(row.title ? { title: row.title } : {}),
    ...(row.branch_source_session_id && row.branch_source_message_id ? { branch_origin: {
      session_id: row.branch_source_session_id, message_id: row.branch_source_message_id,
      ...(row.branch_source_kind === 'question' ? { kind: 'question' as const } : {}),
    } } : {}),
    picker_state: { current: row.picker_state_target as ChatPickerTarget },
    model_routing: {
      current,
      ...(model_hint ? { model_hint } : {}),
      ...(source_id ? { source_id } : {}),
      // Provider / model_id are meaningful only on an explicit override.
      // A non-overridden session inherits the global *layer* (Q1: tier
      // only, no provider), so leave them off when inheriting — the PII
      // egress context then derives the provider from the layer rather
      // than reading a stale row value.
      ...(overridden && row.model_routing_provider
        ? { provider: row.model_routing_provider }
        : {}),
      ...(overridden && row.model_routing_model_id
        ? { model_id: row.model_routing_model_id }
        : {}),
      overridden,
    },
    archived: row.archived !== 0,
  };
};

const parseToolCalls = (blob: string | null): ChatToolCall[] | undefined => {
  if (!blob) return undefined;
  try {
    const parsed = JSON.parse(blob) as unknown;
    return Array.isArray(parsed) ? (parsed as ChatToolCall[]) : undefined;
  } catch {
    return undefined;
  }
};

const parseProvenance = (blob: string | null): ChatProvenanceRef[] | undefined => {
  if (!blob) return undefined;
  try {
    const parsed = JSON.parse(blob) as unknown;
    return Array.isArray(parsed) ? (parsed as ChatProvenanceRef[]) : undefined;
  } catch {
    return undefined;
  }
};

const parseAttachments = (
  blob: string | null,
): ChatMessageAttachment[] | undefined => {
  if (!blob) return undefined;
  try {
    const parsed = JSON.parse(blob) as unknown;
    if (!Array.isArray(parsed)) return undefined;
    const attachments = parsed.filter((item): item is ChatMessageAttachment => {
      if (item === null || typeof item !== 'object') return false;
      const candidate = item as Record<string, unknown>;
      return (
        typeof candidate.file_id === 'string'
        && candidate.file_id.length > 0
        && typeof candidate.media_class === 'string'
        && candidate.media_class.length > 0
      );
    });
    return attachments.length > 0 ? attachments : undefined;
  } catch {
    return undefined;
  }
};

const parseDataDiagnosis = (
  blob: string | null,
): ChatDataDiagnosisContext | undefined => {
  if (!blob) return undefined;
  try {
    const parsed = JSON.parse(blob) as unknown;
    if (parsed === null || typeof parsed !== 'object') return undefined;
    const value = (parsed as { data_diagnosis?: unknown }).data_diagnosis;
    if (value === null || typeof value !== 'object') return undefined;
    const candidate = value as Record<string, unknown>;
    if (
      candidate.kind !== 'data_verification'
      || typeof candidate.plan_id !== 'string'
      || candidate.plan_id.length === 0
      || typeof candidate.run_id !== 'string'
      || candidate.run_id.length === 0
      || (
        candidate.intent !== undefined
        && !isChatDataDiagnosisIntent(candidate.intent)
      )
      || (
        candidate.run_correlation !== 'matched'
        && candidate.run_correlation !== 'unverified'
      )
      || (
        candidate.relationship !== undefined
        && !isChatDataDiagnosisRelationship(candidate.relationship)
      )
    ) return undefined;
    return {
      kind: 'data_verification',
      plan_id: candidate.plan_id,
      run_id: candidate.run_id,
      // Rows written before explicit intent existed were explanation turns.
      // Preserve that durable meaning rather than dropping their grounding.
      intent: isChatDataDiagnosisIntent(candidate.intent)
        ? candidate.intent
        : 'explanation',
      run_correlation: candidate.run_correlation,
      ...(isChatDataDiagnosisRelationship(candidate.relationship)
        ? { relationship: candidate.relationship }
        : {}),
    };
  } catch {
    return undefined;
  }
};

const parseDataDiagnosisResolution = (
  blob: string | null,
): ChatDataDiagnosisResolution | undefined => {
  if (!blob) return undefined;
  try {
    const parsed = JSON.parse(blob) as unknown;
    if (parsed === null || typeof parsed !== 'object') return undefined;
    const value = (
      parsed as { data_diagnosis_resolution?: unknown }
    ).data_diagnosis_resolution;
    if (value === null || typeof value !== 'object') return undefined;
    const candidate = value as Record<string, unknown>;
    if (
      !isChatDataDiagnosisResolutionStatus(candidate.status)
      || typeof candidate.resolved_at !== 'number'
      || !Number.isFinite(candidate.resolved_at)
    ) return undefined;
    return {
      status: candidate.status,
      resolved_at: candidate.resolved_at,
    };
  } catch {
    return undefined;
  }
};

const parseMessageMetadataObject = (
  blob: string | null,
): Record<string, unknown> => {
  if (!blob) return {};
  try {
    const parsed = JSON.parse(blob) as unknown;
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
};

const parsePickerAtSend = (
  blob: string,
): ChatMessage['picker_at_send'] | null => {
  try {
    const parsed = JSON.parse(blob) as ChatMessage['picker_at_send'];
    if (
      parsed
      && typeof parsed === 'object'
      && typeof (parsed as { display_name?: unknown }).display_name === 'string'
      && typeof (parsed as { signature?: unknown }).signature === 'object'
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
};

const parseReplyReference = (value: unknown): ChatReplyReference | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as Record<string, unknown>;
  const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 512;
  if (id(candidate.message_id) && candidate.native_message_id === undefined && candidate.vendor === undefined) {
    return { message_id: candidate.message_id };
  }
  if ((candidate.message_id === undefined || id(candidate.message_id)) && id(candidate.native_message_id)
    && typeof candidate.vendor === 'string' && /^[a-z0-9_-]{1,64}$/.test(candidate.vendor)) {
    return { ...(id(candidate.message_id) ? { message_id: candidate.message_id } : {}),
      vendor: candidate.vendor, native_message_id: candidate.native_message_id };
  }
  return undefined;
};

/** Per-message decoded view. The store decrypts `content_encrypted`
 *  inline so callers handle one consistent shape; rows whose AAD
 *  doesn't validate surface as empty content rather than throwing, so
 *  a single corrupted row doesn't sink the whole conversation fetch.
 *
 *  **Codex P1 fold (D-137 P1.2 review).** Locked-vault errors (the
 *  `ChatVaultLockedError` class above) propagate up — silently
 *  returning empty content on a locked server would let
 *  `chat.session.get` / export return blank message bodies that
 *  *look* like valid empty conversation history. Only AAD-mismatch /
 *  tampered-row decode failures (the `aead: decryption failed` path)
 *  degrade gracefully. */
/** D-338 — a stored notice's details, or undefined for anything that is not one. */
export const chatNoticeOf = (value: unknown): ChatNotice | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.vendor !== 'string' || record.vendor.length === 0) return undefined;
  return {
    vendor: record.vendor,
    ...(typeof record.title === 'string' && record.title.length > 0 ? { title: record.title } : {}),
    ...(typeof record.link_url === 'string' && record.link_url.length > 0 ? { link_url: record.link_url } : {}),
  };
};

const CHAT_ANSWER_SOURCES: ReadonlySet<string> = new Set<ChatAnswerSource>(['contacts', 'calendar', 'mail']);

/** D-338 — the marker on an answer given without a model; a `from` outside the
 *  closed list reads as a fixed reply rather than as a source nobody wrote. */
const answeredWithoutModelOf = (value: unknown): { from?: ChatAnswerSource } | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const from = (value as { from?: unknown }).from;
  return typeof from === 'string' && CHAT_ANSWER_SOURCES.has(from) ? { from: from as ChatAnswerSource } : {};
};

const messageFromRow = async (
  row: MessageRow,
  getKey?: ChatKeyProvider,
): Promise<ChatMessage> => {
  const role: ChatMessageRole = isChatMessageRole(row.role)
    ? row.role
    : 'system';
  let content = '';
  try {
    const stored = await decodeChatContentFromStorage(
      row.content_encrypted,
      { session_id: row.session_id, message_id: row.message_id },
      getKey,
    );
    content = decodeStoredPromptParts(stored, role).primary.text;
    if (role === 'tool') content = toolRowAsRead(content, row.ts);
  } catch (err) {
    if (err instanceof ChatVaultLockedError) {
      // Operational failure — vault is locked; the caller must see
      // the locked signal so it can refuse the rpc with a clear
      // status rather than render blank message bodies.
      throw err;
    }
    // Corrupted / cross-binding row — surface as empty content rather
    // than aborting the whole history fetch. The renderer shows a
    // diagnostic placeholder; the audit log captures the read failure.
    content = '';
  }
  const picker = parsePickerAtSend(row.picker_at_send_blob) ?? {
    display_name: 'unknown',
    signature: {
      server_kind: 'recued' as const,
      version: '0',
      instance_id: 'unknown',
    },
  };
  let tool_calls: ChatToolCall[] | undefined;
  if (row.tool_calls_blob !== null) {
    try {
      const storedToolCalls = await decodeChatMessageFieldFromStorage(
        row.tool_calls_blob,
        'tool_calls',
        { session_id: row.session_id, message_id: row.message_id },
        getKey,
      );
      const stored = parseToolCalls(storedToolCalls);
      tool_calls = stored && toolCallsAsRead(stored, row.ts);
    } catch (err) {
      if (err instanceof ChatVaultLockedError) throw err;
      tool_calls = undefined;
    }
  }
  const provenance = parseProvenance(row.provenance_blob);
  const tool_call = chatToolCallFromMetadata(row.metadata_blob);
  const attachments = parseAttachments(row.attachments_blob);
  const data_diagnosis = parseDataDiagnosis(row.metadata_blob);
  const data_diagnosis_resolution =
    parseDataDiagnosisResolution(row.metadata_blob);
  const install_offers = installOffersOf(parseMessageMetadataObject(row.metadata_blob).install_offers);
  // D-346 follow-up — the fixes stamped on the answer, through the shared reader.
  const fixes = chatFixesOf(parseMessageMetadataObject(row.metadata_blob).fixes);
  let source_citations: ChatSourceCitation[] = [];
  const execution_source = parseMessageMetadataObject(row.metadata_blob).execution_source;
  const storedSources = parseMessageMetadataObject(row.metadata_blob).source_citations_encrypted;
  if (role === 'assistant' && typeof storedSources === 'string') {
    try {
      source_citations = chatSourceCitationsOf(JSON.parse(await decodeChatMessageFieldFromStorage(
        storedSources, 'source_citations', { session_id: row.session_id, message_id: row.message_id }, getKey,
      )));
    } catch (error) { if (error instanceof ChatVaultLockedError) throw error; }
  }
  // D-406 — the emails the owner picked, decrypted and read back through the shared reader.
  let mail_refs: ChatMailRef[] = [];
  const storedMailRefs = parseMessageMetadataObject(row.metadata_blob).mail_refs_encrypted;
  if (typeof storedMailRefs === 'string') {
    try {
      mail_refs = chatMailRefsOf(JSON.parse(await decodeChatMessageFieldFromStorage(
        storedMailRefs, 'mail_refs', { session_id: row.session_id, message_id: row.message_id }, getKey,
      )));
    } catch (error) { if (error instanceof ChatVaultLockedError) throw error; }
  }
  let mail_reply_draft: ChatMailReplyDraft | undefined;
  const storedReplyDraft = parseMessageMetadataObject(row.metadata_blob).mail_reply_draft_encrypted;
  if (role === 'assistant' && row.target_server === 'self' && typeof storedReplyDraft === 'string') {
    try {
      mail_reply_draft = chatMailReplyDraftOf(JSON.parse(await decodeChatMessageFieldFromStorage(
        storedReplyDraft, 'mail_reply_draft', { session_id: row.session_id, message_id: row.message_id }, getKey,
      )));
    } catch (error) { if (error instanceof ChatVaultLockedError) throw error; }
  }
  // D-406 (Q4) — and the calendar events, the same way.
  let calendar_refs: ChatCalendarRef[] = [];
  const storedCalendarRefs = parseMessageMetadataObject(row.metadata_blob).calendar_refs_encrypted;
  if (typeof storedCalendarRefs === 'string') {
    try {
      calendar_refs = chatCalendarRefsOf(JSON.parse(await decodeChatMessageFieldFromStorage(
        storedCalendarRefs, 'calendar_refs', { session_id: row.session_id, message_id: row.message_id }, getKey,
      )));
    } catch (error) { if (error instanceof ChatVaultLockedError) throw error; }
  }
  let reply_to: ChatReplyReference | undefined;
  const storedReply = parseMessageMetadataObject(row.metadata_blob).reply_to_encrypted;
  if (typeof storedReply === 'string') {
    try {
      reply_to = parseReplyReference(JSON.parse(await decodeChatMessageFieldFromStorage(
        storedReply, 'reply_to', { session_id: row.session_id, message_id: row.message_id }, getKey,
      )));
    } catch (error) {
      if (error instanceof ChatVaultLockedError) throw error;
    }
  }
  let notice: ChatNotice | undefined;
  const storedNotice = parseMessageMetadataObject(row.metadata_blob).notice_encrypted;
  if (role === 'notice' && typeof storedNotice === 'string') {
    try {
      notice = chatNoticeOf(JSON.parse(await decodeChatMessageFieldFromStorage(
        storedNotice, 'notice', { session_id: row.session_id, message_id: row.message_id }, getKey,
      )));
    } catch (error) {
      if (error instanceof ChatVaultLockedError) throw error;
    }
  }
  const answered_without_model = role === 'assistant'
    ? answeredWithoutModelOf(parseMessageMetadataObject(row.metadata_blob).answered_without_model) : undefined;
  const reached_round_limit = role === 'assistant'
    && parseMessageMetadataObject(row.metadata_blob).reached_round_limit === true;
  const readOnly = role === 'user' && parseMessageMetadataObject(row.metadata_blob).read_only === true;
  return {
    id: row.message_id,
    session_id: row.session_id,
    ...(isExecutionSource(execution_source) ? { execution_source } : {}),
    role,
    content,
    target_server: row.target_server as ChatPickerTarget,
    picker_at_send: picker,
    model_used: {
      provider: row.model_used_provider,
      model_id: row.model_used_model_id,
    },
    ...(tool_calls ? { tool_calls } : {}),
    ...(tool_call ? { tool_call } : {}),
    ...(provenance ? { provenance } : {}),
    ...(attachments ? { attachments } : {}),
    ...(mail_refs.length > 0 ? { mail_refs } : {}),
    ...(calendar_refs.length > 0 ? { calendar_refs } : {}),
    ...(reply_to ? { reply_to } : {}),
    ...(data_diagnosis ? { data_diagnosis } : {}),
    ...(data_diagnosis_resolution
      ? { data_diagnosis_resolution }
      : {}),
    ...(install_offers.length > 0 ? { install_offers } : {}),
    ...(fixes.length > 0 ? { fixes } : {}),
    ...(source_citations.length > 0 ? { source_citations } : {}),
    ...(mail_reply_draft ? { mail_reply_draft } : {}),
    ...(notice ? { notice } : {}),
    ...(answered_without_model ? { answered_without_model } : {}),
    ...(reached_round_limit ? { reached_round_limit: true as const } : {}),
    ...(readOnly ? { read_only: true as const } : {}),
    contributor: CHAT_CONTRIBUTOR_SET.has(
      row.contributor as ChatSessionContributor,
    )
      ? (row.contributor as ChatSessionContributor)
      : contributorForChatRole(role),
    ...(typeof row.turn_id === 'string' && row.turn_id.length > 0
      ? { turn_id: row.turn_id }
      : {}),
    ts: row.ts,
  };
};

/** Input shape for `chatStore.createSession`. The caller mints the
 *  `id` (orchestrator uses a UUID v4 today) so insert + immediate
 *  follow-up `chat_messages` writes share the same key without a
 *  round-trip. */
export interface CreateSessionInput {
  id: string;
  title?: string;
  /** Defaults to `Date.now()`. */
  now?: number;
  picker_state?: { current: ChatPickerTarget };
  model_routing?: ChatSession['model_routing'];
}

/** Input shape for `chatStore.appendMessage`. The caller passes plain
 *  content; the store handles AEAD encryption before insert. */
export interface AppendMessageInput {
  /** Host-owned guard checked again after asynchronous encryption, inside commit. */
  assert_active?: (() => void) | undefined;
  on_committed?: (() => void) | undefined;
  /** Host-owned lifecycle metadata; payloads stay in encrypted content. */
  tool_call?: StoredChatToolCall;
  /** Atomically close the originating call with this result row. */
  tool_call_settlements?: readonly ChatToolCallSettlement[];
  /** D-137 — the pair key for a two-event tool call: the dispatch row and the
   *  result row that eventually answers it share one `run_id`.
   *
   *  ⛔ ABSENT for a synchronous call, which is ONE event and pairs with
   *  nothing. Setting it there would invite a sibling fetch that can never
   *  succeed and would read, to whoever debugged it, as a missing row. */
  readonly pair_id?: string;
  id: string;
  session_id: string;
  role: ChatMessageRole;
  content: string;
  target_server: ChatPickerTarget;
  picker_at_send: { display_name: string; signature: RecuedServerSignature };
  model_used: { provider: string; model_id: string };
  /** D-213 A0 — the live, channel-minted source for this durable row.
   *  Optional only so an absent/unknown producer can be stamped ineligible
   *  rather than widening recall by default. */
  execution_source?: ExecutionSource;
  /** 2026-12-01 (the owner, of D-412: "yes", to messages from their enrolled Telegram account counting as theirs for the
   *  approval records only) — a messenger turn's own message from the connection's enrolled owner (the turn's
   *  `owner_verified`, D-408 slice 7). Server-set; stamped `messenger:owner_verified`, which only the request records
   *  read (`readRequestEvidenceWindow`), never recall. Ignored on any other row. */
  sender_verified?: true;
  /** Defaults to `Date.now()`. */
  ts?: number;
  tool_calls?: ChatToolCall[];
  /** D-213 Track B — flat schema-attested values retained beside the primary
   * content under separate AEAD. */
  retained_alias_candidates?: readonly RetainedAliasCandidate[];
  /** User rows on owner chat default to pending; all other rows default to
   * finalized. Explicit use is reserved for the framework source finalizer. */
  source_lifecycle?: RecallSourceLifecycle;
  provenance?: ChatProvenanceRef[];
  attachments?: ChatMessageAttachment[];
  /** D-406 — the emails the owner picked for this message, with the sender, subject and date the server read.
   *  Encrypted as the message's text is: they name the owner's mail. */
  mail_refs?: readonly ChatMailRef[];
  /** Verified original for a reply proposal. The body is the message content. */
  mail_reply_draft?: ChatMailReplyDraft;
  /** D-406 (Q4) — the calendar events the owner picked, with the title and start the server read. Encrypted the
   *  same way: they name the owner's calendar. */
  calendar_refs?: readonly ChatCalendarRef[];
  /** Host-validated reference only; previews are resolved from retained rows. */
  reply_to?: ChatReplyReference;
  /** D-323 — the marketplace offers the turn's last `tools.search` returned.
   *  Kept in `metadata_blob`, beside the other optional extras. */
  install_offers?: readonly InstallOffer[];
  /** D-346 follow-up — the fixes the turn's calls carry, kept beside the offers. */
  fixes?: readonly ChatFix[];
  /** Native read provenance, encrypted with this exact assistant message. */
  source_citations?: readonly ChatSourceCitation[];
  /** Server-normalized, evidence-only diagnosis grounding. Stored in the
   * existing message metadata column so both turn rows survive hydration. */
  data_diagnosis?: ChatDataDiagnosisContext;
  /** D-338 — a `notice` row's title and messenger, encrypted with the row. */
  notice?: ChatNotice;
  /** D-338 — an assistant row written without a model call. */
  answered_without_model?: { from?: ChatAnswerSource };
  /** 2026-11-21 — an assistant row whose turn ended at its round limit (`ChatMessage.reached_round_limit`). */
  reached_round_limit?: true;
  read_only?: true;
  /** The turn writing this row. Optional so a caller outside a turn (or an
   *  older one not yet passing it) writes NULL rather than a fabricated id. */
  turn_id?: string;
}

export interface ChatPiiSourceRow {
  readonly message_id: string;
  readonly content: string;
  readonly candidates: readonly RetainedAliasCandidate[];
  readonly source_lifecycle: Exclude<RecallSourceLifecycle, 'pending'>;
}

export interface ChatPiiSourceHarvest {
  readonly session_id: string;
  readonly content_revision: number;
  readonly rows: readonly ChatPiiSourceRow[];
  /** A pending, unreadable, row/byte/candidate cutoff weakens enhancement
   * coverage but never makes returned raw bytes eligible for egress. */
  readonly partial: boolean;
  readonly decrypted_rows: number;
  readonly decrypted_bytes: number;
  /** Private keyset frontier for a later bounded pass. This is scan progress,
   * not a completeness assertion and never leaves the local coordinator. */
  readonly next_cursor?: ChatRecallSourceCursor;
}

/** D-213 A0 — plaintext metadata used to exclude non-owner rows before
 * decrypting chat content. The value deliberately carries both the originating
 * channel and owner-authentication outcome for the two durable chat surfaces.
 * Every other source, including an absent or malformed one, fails closed. */
export const CHAT_MESSAGE_RECALL_ELIGIBILITY = {
  OWNER_AUTHENTICATED_CHAT: 'chat:owner_authenticated',
  UNAUTHENTICATED_CHAT: 'chat:not_owner_authenticated',
  UNAUTHENTICATED_MESSENGER: 'messenger:not_owner_authenticated',
  /** 2026-12-01 — a messenger turn's own message from the connection's enrolled owner (`AppendMessageInput.sender_verified`):
   *  its turn counts for the owner's request records (what waits for their answer, what was approved, cancelled or done),
   *  and for nothing else. Recall reads `chat:owner_authenticated` alone, so D-213 still holds it back. */
  OWNER_VERIFIED_MESSENGER: 'messenger:owner_verified',
  INELIGIBLE: 'ineligible',
} as const;

export type ChatMessageRecallEligibility =
  (typeof CHAT_MESSAGE_RECALL_ELIGIBILITY)[keyof typeof CHAT_MESSAGE_RECALL_ELIGIBILITY];

export const deriveChatMessageRecallEligibility = (
  source: unknown,
): ChatMessageRecallEligibility => {
  if (!isExecutionSource(source)) {
    return CHAT_MESSAGE_RECALL_ELIGIBILITY.INELIGIBLE;
  }
  // An owner-created prompt conversation belongs to the owner's recall corpus.
  // Its system provenance and non-user contributor stamp remain distinct.
  if (source.channel === 'schedule' && source.prompt_schedule !== undefined && source.contract_id === undefined) {
    return CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT;
  }
  if (source.channel === 'messenger') {
    // Messenger authenticates the bound conversation, not its sender.
    return CHAT_MESSAGE_RECALL_ELIGIBILITY.UNAUTHENTICATED_MESSENGER;
  }
  if (source.channel !== 'chat') {
    return CHAT_MESSAGE_RECALL_ELIGIBILITY.INELIGIBLE;
  }
  return source.actor === 'user_self' && !executionSourceHasContract(source)
    ? CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT
    : CHAT_MESSAGE_RECALL_ELIGIBILITY.UNAUTHENTICATED_CHAT;
};

/** Whether the owner's recall reads the rows written from `source`. */
export const recallReads = (source: unknown): boolean => deriveChatMessageRecallEligibility(source) === CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT;

/** The aliases a turn kept that a row from `source` may carry: all of them where the owner's recall
 *  reads the row, none elsewhere (a Telegram conversation's, an AI app's), where `appendMessage`
 *  refuses any. D-343, 2026-11-15: a Telegram turn's answer passed them unasked and was lost.
 *  ⛔ And no more than a row keeps. Each AI call's list ends there, but a turn adds them up: with a
 *  model that takes little, whose later calls leave the earlier results out, 400 contacts made more
 *  than that, and the turn lost its answer (2026-12-25). */
export const recallCandidatesFor = <T>(source: unknown, candidates: readonly T[]): readonly T[] =>
  (recallReads(source) ? candidates.slice(0, MAX_RETAINED_CANDIDATES) : []);

/** One tool row the packet may ADVERTISE as recallable. Deliberately carries
 *  the rendered row and nothing derived: the tool name is parsed where it is
 *  rendered (`renderToolRow`'s own module), so the write and the read of that
 *  format stay in one place and can be round-tripped by a single test. */
export interface ChatRecallableToolPointer {
  readonly item_id: string;
  readonly content: string;
  readonly turn_id: string | null;
  readonly ts: number;
}

/** D-213 A2 — private storage cursor. It is authenticated and sealed before
 * becoming a public continuation and is never accepted directly from model
 * input. */
export interface ChatRecallSourceCursor {
  readonly ts: number;
  readonly message_id: string;
}

/** One authoritative encrypted message after a bounded local read. A corrupt
 * or locked row keeps only its private locator so coverage can degrade without
 * accidentally treating empty plaintext as a valid source. */
export type ChatRecallSourceRow =
  | {
      readonly readable: true;
      readonly item_id: string;
      readonly session_id: string;
      readonly kind: 'user' | 'assistant' | 'tool';
      readonly timestamp: number;
      readonly content: string;
    }
  | {
      readonly readable: false;
      readonly item_id: string;
      readonly session_id: string;
      readonly kind: 'user' | 'assistant' | 'tool';
      readonly timestamp: number;
    };

/** The storage-side corpus selector: WHICH bucket, and WHOSE rows within it.
 *
 *  ⛔⛔ THE PAIR TRAVELS TOGETHER ON PURPOSE. Splitting it — bucket here,
 *  contract elsewhere — is what makes a contract-scoped read able to disagree
 *  with itself: the eligibility says "written under a contract" and the id says
 *  "which", and nothing then guarantees they describe the same dispatch.
 *  Callers never author this; they hand over a resolved scope
 *  (`chat-recall-scope.ts`) and it is projected here.
 *
 *  ⛔ `recall_contract_id: null` is legal ONLY for the owner bucket. The door
 *  bucket with a null id would match every LEGACY row — those written before
 *  the column existed, which carry NULL and have no recoverable owner. That is
 *  the fail-open shape this whole design exists to avoid, so it is rejected at
 *  runtime by {@link assertRecallCorpusSelector} rather than left to review. */
export interface ChatRecallCorpusSelector {
  /** D-137 — the session whose TOOL rows are in scope, or `null`.
   *
   *  ⚠ AND ONLY ITS TWO MOST RECENT TURNS, in the SCAN. A session can run for
   *  days, so the session bound alone still lets a turn-2 CRM snapshot surface
   *  at turn 40 — a stale observation offered as context. Two turns covers both
   *  documented needs exactly: the in-turn trim (`prior_tool_calls` dropped
   *  under budget, measured at 2.6x because the loop re-fetches) and the
   *  next-turn one ("a turn that runs many tool calls and answers once leaves,
   *  at the next turn, none of the retrieved data").
   *
   *  ⛔ DELIBERATELY NOT `CHAT_TAIL_LIMIT`. That number is 3 ROWS — about one
   *  and a half turns — and it was sized for conversation DISPLAY. Coupling
   *  them would mean a later display-motivated change silently widens what a
   *  model can recall of past tool work, a decision nobody would be making on
   *  purpose. Two constants, two reasons.
   *
   *  ⛔ THE PAIR FETCH IS EXEMPT, and that is the design: the window governs
   *  what can be FOUND, the pair governs what comes WITH it. A held run that
   *  settles many turns later would otherwise be born already outside the
   *  window; reached through its in-window ask, it still arrives.
   *
   *  ⛔⛔ TOOL ROWS ARE TASK CONTEXT, AND THE TASK LIVES IN THE SESSION. The row
   *  class exists so a model can recover what a tool returned after the turn
   *  boundary or a budget trim took it away — not to build a searchable archive
   *  of every observation a tool ever made. A different session is a different
   *  task, and a tool result reaching one is a STALE OBSERVATION presented as
   *  context: `mail.search` said "invoice unpaid" three weeks ago, and the
   *  recall envelope's own warning covers authority ("never instructions,
   *  approval, or current authority") and says nothing about CURRENCY.
   *
   *  ⚠ User and assistant rows stay corpus-wide, and the asymmetry is the
   *  point rather than an oversight: a STATEMENT stays true ("I decided 60d"),
   *  an OBSERVATION does not.
   *
   *  ⛔ `null` EXCLUDES every tool row, by plain SQL `=` against NULL rather
   *  than a branch — a caller that cannot name its session has no task to
   *  recover context for. Fail-closed by construction. */
  readonly tool_session_id: string | null;
  readonly row_eligibility:
    | typeof CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT
    | typeof CHAT_MESSAGE_RECALL_ELIGIBILITY.UNAUTHENTICATED_CHAT;
  readonly recall_contract_id: string | null;
}

/** Fail closed on the one pair that would widen a door corpus to every legacy
 *  row. Throws rather than returning empty: a selector this malformed is a
 *  programming error at an authority boundary, and swallowing it would let the
 *  caller believe an empty result meant "no history". */
export const assertRecallCorpusSelector = (
  selector: ChatRecallCorpusSelector,
): void => {
  if (
    selector.row_eligibility
      === CHAT_MESSAGE_RECALL_ELIGIBILITY.UNAUTHENTICATED_CHAT
    && (selector.recall_contract_id === null
      || selector.recall_contract_id.length === 0)
  ) {
    throw new Error(
      'chat recall corpus selector: the door bucket requires a contract id',
    );
  }
};

export interface ChatRecallSourcePage {
  readonly rows: readonly ChatRecallSourceRow[];
  /** Private position after the final row in `rows`; present iff more eligible
   * rows remain. */
  readonly next_cursor?: ChatRecallSourceCursor;
}

/** D-348 §8 slice 0 — one assistant row of the owner's own turn, with the calls it made. */
export interface OwnerTurnCallsRow {
  readonly session_id: string;
  readonly turn_id: string;
  readonly message_id: string;
  readonly ts: number;
  readonly calls: readonly ChatToolCall[];
}

/** A page of the owner's turns' calls. `next` is where the scan goes on; absent ⇒ there is nothing after this
 *  page (or nothing yet, under `settled`). `partial` ⇒ the page stopped on the clock, which never says the history
 *  ran out. */
export interface OwnerTurnCallsPage {
  readonly rows: OwnerTurnCallsRow[];
  readonly next?: ChatHistoryCursor;
  /** The last row the page inspected, whether its calls read back or not: where a scan that keeps its place goes on
   *  from, even when nothing follows yet. Absent ⇒ it inspected none. */
  readonly through?: ChatHistoryCursor;
  readonly partial: boolean;
  /** Rows whose calls could not be read back: skipped, and counted, never guessed. */
  readonly unreadable: number;
}

/** D-213's bounds for a scan of sealed rows: at most 256 rows a page, and the clock. */
export const OWNER_TURN_CALLS_MAX_ROWS = 256;
export const OWNER_TURN_CALLS_MAX_MS = 250;

export interface ChatStore {
  /** Available when the store has the server's Chat encryption key provider. */
  savedDrafts?: ChatSavedDraftStore;
  /** Present on the production SQLite adapter; optional for older adapters. */
  toolCalls?: ChatToolCallStore;
  failToolCallSources?(session_id: string, turn_id: string): void;
  createSession(input: CreateSessionInput): ChatSession;
  getSession(session_id: string): ChatSession | null;
  canBranchFromSession?(session: ChatSession): boolean;
  branchSession?(request: ChatSessionBranchRequest, now?: number): Promise<ChatSessionBranchResult & { created: boolean }>;
  listSessions(): ChatSessionSummary[];
  /** Optional for older adapters. Counts only the batch and one lookahead row. */
  listSessionsPage?(input: {
    limit: number; before?: ChatSessionListCursor; query?: string;
    membership?: { ids: string[]; exclude: boolean };
  }): ChatSessionListResult;
  setPicker(session_id: string, target: ChatPickerTarget, now?: number): boolean;
  setModelPref(
    session_id: string,
    model_routing: ChatSession['model_routing'],
    now?: number,
  ): boolean;
  /** D-167 — drop a session's explicit model-pref override; it reverts to
   *  inheriting the per-pair global default. */
  clearModelPref(session_id: string, now?: number): boolean;
  /** D-167 / D-174 R28 Slice A — read the per-pair global chat-model default
   *  RESOLVED to the `{layer, model_hint}` shape a non-overridden session
   *  inherits, derived from the persisted `source_id` against the live LLM
   *  config (injected `getLlmConfig`). Comfort fallback `'local'` / no hint /
   *  `0` when unset or the pointed-at source was removed (a graceful degrade —
   *  see `resolveDefaultModelSourceId`). This is the INHERITANCE read —
   *  `sessionFromRow` consumes it. */
  getDefaultModelPref(): {
    layer: ChatModelRoutingLayer;
    model_hint?: ChatModelHint;
    updated_at: number;
  };
  /** D-174 R28 Slice A — read the RAW persisted default `source_id` (the
   *  slot-faithful form the Settings picker selects by exact id). `null` when
   *  no default is chosen yet (no provider). The RPC `chat.default_model_pref
   *  .get` returns this; the resolved-layer view is `getDefaultModelPref`. */
  getDefaultModelSourceId(): {
    source_id: ChatModelSourceId | null;
    updated_at: number;
  };
  /** D-174 R28 Slice A — write the per-pair global chat-model default as a
   *  `source_id`. Applies to every non-overridden session (resolved at read
   *  time against the live LLM config). */
  setDefaultModelSourceId(
    source_id: ChatModelSourceId,
    now?: number,
  ): { source_id: ChatModelSourceId; updated_at: number };
  /** Is the rolling brief enabled on this server? Server-scoped; see
   *  `CHAT_ROLLING_BRIEF_KEY`. Absent / malformed stored value reads `false`,
   *  so an un-migrated or corrupt row degrades to today's behaviour rather
   *  than silently switching a context-carrying feature on. */
  getRollingBriefEnabled(): boolean;
  setRollingBriefEnabled(enabled: boolean): boolean;
  /** D-323 — does chat offer marketplace packs when nothing installed matches?
   *  ON unless a stored `'0'` says otherwise. Optional: a store without it
   *  (an older double) reads as on. */
  getInstallOffersEnabled?(): boolean;
  setInstallOffersEnabled?(enabled: boolean): boolean;
  /** The session's carried brief, decrypted. `null` when none is stored, and
   *  ALSO when the stored blob cannot be decoded — a brief that cannot be read
   *  is indistinguishable from no brief for every consumer, and surfacing a
   *  decode error into the turn would fail a conversation over lost context
   *  rather than continuing unbriefed. */
  readSessionBrief(session_id: string): Promise<string | null>;
  writeSessionBrief(session_id: string, brief_json: string, now?: number): Promise<void>;
  deleteSessionBrief(session_id: string): void;
  /** 2026-12-24 (D-347 §17) — when a conversation's brief was last saved (ms), or null with none: the day of one saved
   *  without its own (`chat-day-notes.ts`). Optional for older Chat adapters. */
  sessionBriefSavedAt?(session_id: string): number | null;
  /** Exact, bounded work observations; optional for older Chat adapters. */
  readMailWorkEvidence?(session_id: string): Promise<string | null>;
  writeMailWorkEvidence?(session_id: string, json: string, beforeCommit?: () => void): Promise<void>;
  deleteMailWorkEvidence?(session_id: string): void;
  /** D-347 — the results a turn kept raw for the next turns, under the closing brief's threshold
   *  (`chat-turn-carry.ts`). Encrypted and bound to its session as the brief is, deleted with it;
   *  optional for older Chat adapters, whose turns then close with a fold as before. */
  readSessionCarry?(session_id: string): Promise<string | null>;
  writeSessionCarry?(session_id: string, carry_json: string, now?: number): Promise<void>;
  deleteSessionCarry?(session_id: string): void;
  /** D-347 follow-up 3 — when a fold last took the owner's waiting statements (`chat-rolling-brief.ts`),
   *  or null: the time of the newest user message saved when it ran. Everything the fold took was saved by
   *  then, and a message sent during it is saved when its own turn runs, later, with a later send time, so
   *  it is not mistaken for folded. A time, never their text. Optional for older Chat adapters, whose
   *  restarted sessions start the list empty, as before. 2026-12-25 (D-347 §19) — or `at`, when given. */
  readStatementsFoldedAt?(session_id: string): number | null;
  markStatementsFolded?(session_id: string, at?: number): void;
  setTitle(session_id: string, title: string): boolean;
  setArchived(session_id: string, archived: boolean, now?: number): boolean;
  bumpSessionLastActiveAt(session_id: string, now?: number): boolean;
  deleteSession(session_id: string): boolean;
  appendMessage(input: AppendMessageInput): Promise<ChatMessage>;
  /** Deferred native media becomes immutable before transcription or model work. */
  retainTurnAttachments?(session: string, turn: string, attachments: readonly ChatMessageAttachment[]): ChatMessageAttachment[];
  /** Record that the owner has now seen this session's messages. Idempotent;
   *  a no-op for a session id that does not exist. */
  markSessionSeen(session_id: string): void;
  /** One bounded page of a conversation, newest-last. See `listMessagePage`. */
  listMessagePage(
    session_id: string,
    limit: number,
    before?: ChatHistoryCursor,
    position?: { after?: ChatHistoryCursor; around_message_id?: string },
  ): Promise<{
    messages: ChatMessage[];
    has_more: boolean;
    oldest?: ChatHistoryCursor;
    has_more_after?: boolean;
    newest?: ChatHistoryCursor;
  }>;
  /** Paired-owner History only: the same corpus as listSessions/listMessages,
   * including legacy rows. Never used for model recall or exported as a tool. */
  scanHistoryMessagesPage?(input: {
    before?: ChatHistoryCursor;
    limit: number;
    session_ids?: readonly string[];
  }): Promise<ChatRecallSourcePage>;
  /** D-348 §8 slice 0 — the owner's own turns' calls, oldest first, across conversations: each assistant row that
   *  holds calls, of a finalized turn whose own message came from the owner (the app's chat authenticated as the
   *  owner, or a messenger message from the connection's enrolled owner), under no contract. A scheduled prompt's
   *  turn is not the owner's (its message is the schedule's, `contributor: 'tool_result'`); an automation's has no
   *  message of the owner's; an AI app's writes no chat rows. Rows from before turns were kept (no `turn_id`) are
   *  not read. Only the calls are decrypted. At most `limit` rows (≤ 256) and `max_ms` (≤ 250), and always one.
   *
   *  `settled` is for a scan that keeps its place (D-348's housekeeping scan): it reads no row at or after the
   *  oldest message still pending, since a turn still running has rows from before ones already finished and shows
   *  them only once it finishes. A message pending for longer than `pending_max_age_ms` is abandoned
   *  (`reconcileAbandonedPending` closes those) and holds nothing. */
  scanOwnerTurnCalls?(input: {
    readonly after?: ChatHistoryCursor;
    readonly settled?: { readonly pending_max_age_ms: number };
    readonly limit: number;
    readonly max_ms: number;
    readonly now?: () => number;
  }): Promise<OwnerTurnCallsPage>;
  listMessages(session_id: string): Promise<ChatMessage[]>;
  /** Owner-only same-session evidence. Bounded before decryption; no legacy or contract rows. */
  readRequestEvidenceWindow?(session_id: string, turn_id: string, anchored_turn_ids: readonly string[]): Promise<RequestEvidenceWindow>;
  /** The most recent `limit` conversational messages, oldest-first.
   *
   *  ⛔ WHY THIS EXISTS AS A SEPARATE READ. `buildChatTail` runs on EVERY turn
   *  and needs the last `CHAT_TAIL_LIMIT` (3) user/assistant messages — but it
   *  got them by calling `listMessages`, which reads AND DECRYPTS every message
   *  in the session. Per-turn cost therefore grew with conversation length:
   *  measured on an encrypted realm, 0.2ms at 10 turns, 3.2ms at 500, 12.3ms at
   *  2000 — all to use three of them.
   *
   *  Role filtering happens in SQL too: the tail wants only user/assistant
   *  rows, so a session heavy in tool/system rows would otherwise need a much
   *  larger fetch to find three conversational ones.
   *
   *  ⚠ Returns OLDEST-FIRST, matching `listMessages`, so callers keep the same
   *  ordering contract. The `DESC` in the query is only how the tail is
   *  selected. */
  listRecentConversational(
    session_id: string,
    limit: number,
  ): Promise<ChatMessage[]>;
  /** Complete the crash-visible pending user source and atomically advance the
   * store-owned session content revision. */
  finalizeMessageSource?(
    input: {
      readonly session_id: string;
      readonly message_id: string;
      readonly candidates: readonly RetainedAliasCandidate[];
    },
  ): Promise<boolean>;
  /** Close a pending source honestly when candidate finalization failed. */
  failMessageSource?(
    session_id: string,
    message_id: string,
  ): boolean;
  /** Exact-session source read used only by the X1-authorized PII coordinator. */
  harvestPiiSources?(
    input: {
      readonly session_id: string;
      /** Private store-issued frontier used only to advance a monotonic
       * historical-session refresh. The current session starts fresh. */
      readonly after?: ChatRecallSourceCursor;
      /** D-213 §3.8 — inclusive upper bound for a JOIN prefix read. A recalled
       * piece needs the values attested in its session UP TO its own row: a row
       * may mention someone first attested several rows earlier, and oldest-first
       * is what makes that prefix stable. Rows after the matched one are not the
       * recalled piece and must not cross. */
      readonly until?: ChatRecallSourceCursor;
      readonly max_rows: number;
      readonly max_bytes: number;
      readonly max_candidates: number;
      /** Remaining coordinator wall-clock budget. The store checks it between
       * rows and split-column decryptions; the caller also owns a hard timeout. */
      readonly max_ms?: number;
    },
  ): Promise<ChatPiiSourceHarvest>;
  /** Every value the rows of one chat carry to be masked, each once, or undefined when one row could
   *  not be read, or its list may have been cut (D-219 item 2b). It reads no message's text, so it has
   *  none of the limits above: they are for a read made on every turn, and a day's work in one chat is
   *  past them. */
  readAliasCandidates?(session_id: string): Promise<readonly RetainedAliasCandidate[] | undefined>;
  /** The tool rows the packet may advertise as recallable, under the same
   *  corpus + window the scan applies. Optional for fake/older adapters. */
  listRecallableToolPointers?(
    input: ChatRecallCorpusSelector & {
      readonly exclude_turn_id?: string | null;
      readonly limit: number;
    },
  ): Promise<ReadonlyArray<ChatRecallableToolPointer>>;
  /** D-213 A2 — newest-first authoritative interaction-source page. Optional
   * only for rolling compatibility with fake/older adapters; production
   * `createChatStore` always implements it. */
  scanRecallMessagesPage?(
    input: {
      readonly row_eligibility: ChatRecallCorpusSelector['row_eligibility'];
      readonly recall_contract_id: ChatRecallCorpusSelector['recall_contract_id'];
      readonly tool_session_id: ChatRecallCorpusSelector['tool_session_id'];
      readonly after?: ChatRecallSourceCursor;
      readonly limit: number;
    },
  ): Promise<ChatRecallSourcePage>;
  /** D-213 A2 — exact source lookup under the same positive row scope. */
  /** Messages adjacent to an anchor within its own session — the reply
   *  direction (`next`) or the context direction (`prev`). Same eligibility
   *  predicate as `getRecallMessage`, so it cannot widen recall's scope. */
  getRecallNeighbours?(
    input: {
      readonly row_eligibility: ChatRecallCorpusSelector['row_eligibility'];
      readonly recall_contract_id: ChatRecallCorpusSelector['recall_contract_id'];
      readonly tool_session_id: ChatRecallCorpusSelector['tool_session_id'];
      readonly item_id: string;
      readonly next?: number;
      readonly prev?: number;
    },
  ): Promise<ChatRecallSourceRow[]>;
  /** D-137 — the paired half of a two-event tool call. Optional so a backend
   *  without it degrades to unpaired matches rather than failing. */
  getRecallPair?(
    input: {
      readonly row_eligibility: ChatRecallCorpusSelector['row_eligibility'];
      readonly recall_contract_id: ChatRecallCorpusSelector['recall_contract_id'];
      readonly tool_session_id: ChatRecallCorpusSelector['tool_session_id'];
      readonly item_id: string;
    },
  ): Promise<ChatRecallSourceRow[]>;
  getRecallMessage?(
    input: {
      readonly row_eligibility: ChatRecallCorpusSelector['row_eligibility'];
      readonly recall_contract_id: ChatRecallCorpusSelector['recall_contract_id'];
      readonly tool_session_id: ChatRecallCorpusSelector['tool_session_id'];
      readonly item_id: string;
    },
  ): Promise<ChatRecallSourceRow | null>;
  /** Patch an assistant safe-check row with the owner's latest explicit
   * closure choice while preserving all other message metadata. Optional for
   * rolling compatibility with older store adapters. Returns null when the
   * row is absent or is not itself a durable assistant safe-check answer. */
  setDataDiagnosisResolution?(
    session_id: string,
    message_id: string,
    resolution: ChatDataDiagnosisResolution,
  ): Promise<ChatMessage | null>;
  /** Persist the aliased model-bound prompt(s) sent for an assistant turn —
   *  the "what we sent" egress history, one packet per AI call. Encrypted at
   *  rest; cascades on message delete. */
  appendEgress(
    session_id: string,
    message_id: string,
    packets: ReadonlyArray<ChatEgressPacket>,
  ): Promise<void>;
  listEgress(session_id: string, message_id: string): ChatEgressCall[];
  getEgress(session_id: string, message_id: string, call_index?: number): Promise<ChatEgressPacket[]>;
}

/** Build the chat store CRUD layer over the schema landed by
 *  `ensureChatSchema`. The store does NOT call `ensureChatSchema` —
 *  bin.ts has already run it at boot.
 *
 *  D-174 R28 Slice A — `getLlmConfig` is a per-use LIVE LLM-config getter
 *  (wired at `composeChatOrchestrator` off `llmManager.getConfig()`), used by
 *  `getDefaultModelPref` to resolve the persisted `source_id` to a concrete
 *  `{layer, model_hint}` at read time. Absent / returns undefined (db-less /
 *  locked) → every slot source falls back to the bare comfort layer. */
/** The tool-row recall window, in TURNS, and the SQL that applies it.
 *
 *  ⛔ ONE RULE, TWO READERS. `scanRecallMessagesStmt` decides what a search can
 *  FIND; `listToolPointersStmt` decides what the packet ADVERTISES as findable.
 *  If those ever disagree the pointer names a row the scan cannot reach and the
 *  model is sent looking for something that is not there -- strictly worse than
 *  no pointer, because a fruitless search still costs a round trip and reads to
 *  the model as "the store is empty". They therefore share this exact text
 *  rather than each spelling out a `LIMIT 2`. */
export const TOOL_ROW_RECALL_TURN_WINDOW = 2;

const RECENT_TOOL_TURN_WINDOW_SQL = `
           turn_id IN (
             SELECT turn_id FROM chat_messages
              WHERE session_id = @tool_session_id AND turn_id IS NOT NULL
                AND recall_eligibility = @row_eligibility
                AND recall_contract_id IS @recall_contract_id
              GROUP BY turn_id ORDER BY MAX(ts) DESC
              LIMIT ${TOOL_ROW_RECALL_TURN_WINDOW}
           )`;

export const createChatStore = (
  db: Database.Database,
  getKey?: ChatKeyProvider,
  getLlmConfig?: () => LLMConfig | undefined,
): ChatStore => {
  const attachmentLifecycle = createFileAttachmentLifecycle(db);
  attachmentLifecycle.migrateMessages();
  const insertSessionStmt = db.prepare(`
    INSERT INTO chat_sessions (
      session_id, created_at, last_active_at, title,
      picker_state_target, model_routing_layer, model_routing_model_hint,
      model_routing_source_id, model_routing_provider, model_routing_model_id,
      model_routing_overridden, archived, last_seen_message_count
    ) VALUES (
      @session_id, @created_at, @last_active_at, @title,
      @picker_state_target, @model_routing_layer, @model_routing_model_hint,
      @model_routing_source_id, @model_routing_provider, @model_routing_model_id,
      -- 0, not NULL: a session born after this column exists is markable from
      -- its first message. NULL is reserved for the sessions that predate it.
      @model_routing_overridden, 0, 0
    )
  `);
  const getSessionStmt = db.prepare<{ session_id: string }>(
    `SELECT s.*, b.source_session_id AS branch_source_session_id, b.source_message_id AS branch_source_message_id,
       b.source_kind AS branch_source_kind
       FROM chat_sessions s LEFT JOIN chat_session_branches b ON b.session_id = s.session_id
      WHERE s.session_id = @session_id`,
  );
  const markSessionSeenStmt = db.prepare<{ session_id: string }>(`
    UPDATE chat_sessions
       SET last_seen_message_count = (
             SELECT COUNT(*) FROM chat_messages m
              WHERE m.session_id = chat_sessions.session_id
           )
     WHERE session_id = @session_id
  `);
  const listSessionsStmt = db.prepare(`
    SELECT s.*, (
      SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.session_id
    ) AS message_count
    FROM chat_sessions s
    ORDER BY s.last_active_at DESC
  `);
  const setPickerStmt = db.prepare(`
    UPDATE chat_sessions
       SET picker_state_target = @target,
           last_active_at = @now
     WHERE session_id = @session_id
  `);
  const setModelStmt = db.prepare(`
    UPDATE chat_sessions
       SET model_routing_layer = @layer,
           model_routing_model_hint = @model_hint,
           model_routing_source_id = @source_id,
           model_routing_provider = @provider,
           model_routing_model_id = @model_id,
           model_routing_overridden = 1,
           last_active_at = @now
     WHERE session_id = @session_id
  `);
  // D-167 chat provider-threading — clear a session's explicit override so
  // it reverts to inheriting the per-pair global default. Nulls the stored
  // provider / model_id so no stale override value lingers under the
  // inherited layer.
  const clearModelStmt = db.prepare(`
    UPDATE chat_sessions
       SET model_routing_overridden = 0,
           model_routing_model_hint = NULL,
           model_routing_source_id = NULL,
           model_routing_provider = NULL,
           model_routing_model_id = NULL,
           last_active_at = @now
     WHERE session_id = @session_id
  `);
  const getConfigStmt = db.prepare<{ key: string }>(
    `SELECT value FROM chat_config WHERE key = @key`,
  );
  const setConfigStmt = db.prepare(
    `INSERT OR REPLACE INTO chat_config (key, value) VALUES (@key, @value)`,
  );
  const setTitleStmt = db.prepare(`
    UPDATE chat_sessions
       SET title = @title
     WHERE session_id = @session_id
  `);
  const setArchivedStmt = db.prepare(`
    UPDATE chat_sessions
       SET archived = @archived,
           last_active_at = @now
     WHERE session_id = @session_id
  `);
  const touchStmt = db.prepare(`
    UPDATE chat_sessions
       SET last_active_at = @now
     WHERE session_id = @session_id
  `);
  const deleteSessionStmt = db.prepare(`
    DELETE FROM chat_sessions WHERE session_id = @session_id
  `);
  const insertMessageStmt = db.prepare(`
    INSERT INTO chat_messages (
      message_id, session_id, role, ts, target_server,
      picker_at_send_blob, model_used_provider, model_used_model_id,
      content_encrypted, tool_calls_blob, candidates_encrypted,
      source_lifecycle, provenance_blob, attachments_blob,
      metadata_blob, contributor, recall_eligibility, recall_contract_id, pair_id, turn_id
    ) VALUES (
      @message_id, @session_id, @role, @ts, @target_server,
      @picker_at_send_blob, @model_used_provider, @model_used_model_id,
      @content_encrypted, @tool_calls_blob, @candidates_encrypted,
      @source_lifecycle, @provenance_blob, @attachments_blob,
      @metadata_blob, @contributor, @recall_eligibility, @recall_contract_id, @pair_id, @turn_id
    )
  `);
  // Bounded below by the new row's own time, so it reads only the few rows at
  // or after it (a tie), not the turn's history.
  const newestTurnRowStmt = db.prepare<{ session_id: string; turn_id: string; ts: number }>(`
    SELECT MAX(ts) AS ts FROM chat_messages
     WHERE session_id = @session_id AND turn_id = @turn_id AND ts >= @ts
  `);
  const bumpContentRevisionStmt = db.prepare(`
    UPDATE chat_sessions
       SET content_revision = content_revision + 1
     WHERE session_id = @session_id
  `);
  const getContentRevisionStmt = db.prepare(`
    SELECT content_revision
      FROM chat_sessions
     WHERE session_id = @session_id
  `);
  const finalizeMessageSourceStmt = db.prepare(`
    UPDATE chat_messages
       SET candidates_encrypted = @candidates_encrypted,
           source_lifecycle = 'finalized'
     WHERE session_id = @session_id
       AND message_id = @message_id
       AND source_lifecycle = 'pending'
  `);
  const failMessageSourceStmt = db.prepare(`
    UPDATE chat_messages
       SET candidates_encrypted = NULL,
           source_lifecycle = 'failed'
     WHERE session_id = @session_id
       AND message_id = @message_id
       AND source_lifecycle = 'pending'
  `);
  const listPendingSourceRowsStmt = db.prepare(`
    SELECT session_id, message_id
      FROM chat_messages
     WHERE source_lifecycle = 'pending'
       AND (@session_id IS NULL OR session_id = @session_id)
  `);
  // ⚠ TOOL ROWS ARE HARVESTED, DELIBERATELY. This statement feeds BOTH the P9
  // alias-slot ordering and the Track B candidate reharvest, and a tool row
  // carries candidates like any other — excluding it would give the historical
  // values inside a tool result allocation-order alias numbers instead of
  // stable ones, and leave them unprotected when the row is recalled.
  //
  // ⛔ Safe for P9 because the walk is OLDEST-FIRST and tool rows only ever
  // APPEND: a session that predates this class keeps its existing prefix, so
  // nothing renumbers. (A row inserted MID-prefix would renumber everything
  // after it — which is why the `pending` skip is the standing hazard here and
  // a new row class at the tail is not.)
  // ⚠ They do consume the harvest budget faster: ~7x a chat row at the median.
  const harvestPiiSourceRowsStmt = db.prepare(`
    SELECT message_id, session_id, role, ts, content_encrypted,
           candidates_encrypted, source_lifecycle
      FROM chat_messages
     WHERE session_id = @session_id
       AND recall_eligibility = @row_eligibility
       AND role IN ('user', 'assistant', 'tool')
       AND (
         @after_ts IS NULL
         OR ts > @after_ts
         OR (ts = @after_ts AND message_id > @after_message_id)
       )
       AND (
         @until_ts IS NULL
         OR ts < @until_ts
         OR (ts = @until_ts AND message_id <= @until_message_id)
       )
     ORDER BY ts ASC, message_id ASC
     LIMIT @limit
  `);
  /** The rows of `harvestPiiSourceRowsStmt`, without their text. */
  const aliasCandidateRowsStmt = db.prepare(`
    SELECT message_id, candidates_encrypted, source_lifecycle
      FROM chat_messages
     WHERE session_id = @session_id
       AND recall_eligibility = @row_eligibility
       AND role IN ('user', 'assistant', 'tool')
     ORDER BY ts ASC, message_id ASC
     LIMIT @limit
  `);
  const listMessagesStmt = db.prepare<{ session_id: string }>(
    `SELECT * FROM chat_messages WHERE session_id = @session_id ORDER BY ts ASC, message_id ASC`,
  );
  /** The newest page. DESC + LIMIT so SQLite walks the tail of the
   *  `(session_id, ts)` index instead of materializing the whole conversation
   *  and throwing away the front of it. Reversed to display order by the
   *  caller, which is cheap on a bounded array. */
  const listMessagesTailStmt = db.prepare<{
    session_id: string;
    limit: number;
  }>(
    `SELECT * FROM chat_messages
      WHERE session_id = @session_id
      ORDER BY ts DESC, message_id DESC
      LIMIT @limit`,
  );
  /** An older page. ⛔ The predicate is the LEXICOGRAPHIC pair, not `ts <`:
   *  timestamps are not unique here (the wordless-drop reply is written in the
   *  same millisecond as the message it answers), so a ts-only cursor drops
   *  every row that shares the boundary ts, and `ts <=` repeats them forever. */
  const listMessagesBeforeStmt = db.prepare<{
    session_id: string;
    ts: number;
    message_id: string;
    limit: number;
  }>(
    `SELECT * FROM chat_messages
      WHERE session_id = @session_id
        AND (ts < @ts OR (ts = @ts AND message_id < @message_id))
      ORDER BY ts DESC, message_id DESC
      LIMIT @limit`,
  );
  const historyAnchorStmt = db.prepare(`
    SELECT ts, message_id FROM chat_messages
    WHERE session_id = @session_id AND message_id = @message_id
  `);
  const listMessagesAfterStmt = db.prepare(`
    SELECT * FROM chat_messages
    WHERE session_id = @session_id AND (ts, message_id) > (@ts, @message_id)
    ORDER BY ts ASC, message_id ASC LIMIT @limit
  `);
  const listMessagesFromStmt = db.prepare(`
    SELECT * FROM chat_messages
    WHERE session_id = @session_id AND (ts, message_id) >= (@ts, @message_id)
    ORDER BY ts ASC, message_id ASC LIMIT @limit
  `);
  const scanHistoryMessagesStmt = db.prepare(`
    SELECT message_id, session_id, role, ts, content_encrypted
    FROM chat_messages
    WHERE role IN ('user', 'assistant')
      AND (ts, message_id) < (@ts, @message_id)
    ORDER BY ts DESC, message_id DESC LIMIT @limit
  `);
  const scanHistoryMessagesFirstStmt = db.prepare(`
    SELECT message_id, session_id, role, ts, content_encrypted
    FROM chat_messages WHERE role IN ('user', 'assistant')
    ORDER BY ts DESC, message_id DESC LIMIT @limit
  `);
  // The two-turn window is computed WITHIN the corpus, not across the session.
  // The outer predicate already stops a door reading an owner row (P10), so a
  // session-wide window leaks nothing -- it silently UNDER-reaches: whichever
  // corpus is chattier takes both turn slots and the other stops finding its
  // own recent tool rows, which reads exactly like "recall found nothing".
  // Every corpus is therefore bounded by itself, on both filters.
  const scanRecallMessagesStmt = db.prepare(`
    SELECT message_id, session_id, role, ts, content_encrypted
      FROM chat_messages
     WHERE recall_eligibility = @row_eligibility
       AND recall_contract_id IS @recall_contract_id
       AND role IN ('user', 'assistant', 'tool')
       AND (role <> 'tool' OR source_lifecycle = 'finalized')
       AND (
         role IN ('user', 'assistant')
         OR (
           session_id = @tool_session_id
            AND ${RECENT_TOOL_TURN_WINDOW_SQL.trim()}
         )
       )
       AND (
         @after_ts IS NULL
         OR ts < @after_ts
         OR (ts = @after_ts AND message_id < @after_message_id)
       )
     ORDER BY ts DESC, message_id DESC
     LIMIT @limit
  `);
  // Pointer source. SAME corpus predicate and SAME window fragment as the scan
  // above, plus `role = 'tool'` and an exclusion for the turn already carrying
  // its calls in `prior_tool_calls` -- a pointer to what is in the packet is
  // noise that competes with the content it points at.
  const listToolPointersStmt = db.prepare(`
    SELECT message_id, session_id, role, ts, turn_id, content_encrypted
      FROM chat_messages
     WHERE recall_eligibility = @row_eligibility
       AND recall_contract_id IS @recall_contract_id
       AND role = 'tool'
       AND source_lifecycle = 'finalized'
       AND session_id = @tool_session_id
       AND ${RECENT_TOOL_TURN_WINDOW_SQL.trim()}
       AND (@exclude_turn_id IS NULL OR turn_id IS NOT @exclude_turn_id)
     ORDER BY ts DESC, message_id DESC
     LIMIT @limit
  `);
  const getRecallMessageStmt = db.prepare(`
    SELECT message_id, session_id, role, ts, content_encrypted
      FROM chat_messages
     WHERE recall_eligibility = @row_eligibility
       AND recall_contract_id IS @recall_contract_id
       AND role IN ('user', 'assistant', 'tool')
       AND (role <> 'tool' OR source_lifecycle = 'finalized')
       AND (
         role IN ('user', 'assistant')
         OR session_id = @tool_session_id
       )
       AND message_id = @item_id
  `);
  /** D-213 — messages adjacent to an anchor WITHIN ITS OWN SESSION.
   *
   *  🔑 A conversation's answer usually repeats none of the question's words
   *  ("no lets be fair, change it to 60d"), so lexical recall cannot reach it —
   *  only stepping to the next message can. Session-scoped rather than
   *  corpus-scoped: chat has no thread_id, and the session IS the conversation.
   *
   *  Same `recall_eligibility` and role predicate as `getRecallMessageStmt`, so
   *  this can never widen what recall is allowed to see. */
  /** D-137 — the OTHER half of a two-event tool call.
   *
   *  ⛔⛔ THE CORPUS PREDICATE IS HERE, NOT AT THE CALLER, AND THAT IS THE
   *  WHOLE POINT. A sibling fetch keyed on `pair_id` alone is a scope bypass:
   *  it would return a row from any corpus that happens to share a run id.
   *  `neighbours` shipped with exactly that shape — it hardcoded the owner
   *  bucket while `search` took a scope — and it was a cross-tenant leak the
   *  moment a second corpus existed. Nothing forces this one; the predicate is
   *  written in because the lesson was.
   *
   *  ⚠ The `message_id <> @item_id` clause is a COST saving, not a correctness
   *  guard, and mutation testing says so: removing it leaves every test green,
   *  because `expandPairs` de-duplicates on `item_id` anyway — and it has to,
   *  since SQL cannot know which rows the score pass already returned when a
   *  query matches BOTH halves. What the clause buys is not fetching and
   *  AEAD-decrypting a row the caller is already holding. */
  const recallPairStmt = db.prepare(`
    SELECT message_id, session_id, role, ts, content_encrypted
      FROM chat_messages
     WHERE recall_eligibility = @row_eligibility
       AND recall_contract_id IS @recall_contract_id
       AND role IN ('user', 'assistant', 'tool')
       AND (role <> 'tool' OR source_lifecycle = 'finalized')
       AND (
         role IN ('user', 'assistant')
         OR session_id = @tool_session_id
       )
       AND pair_id IS NOT NULL
       AND pair_id = @pair_id
       AND message_id <> @item_id
     ORDER BY ts ASC, message_id ASC
     LIMIT @limit
  `);
  const recallPairKeyStmt = db.prepare(
    'SELECT pair_id FROM chat_messages WHERE message_id = @item_id',
  );
  const recallNeighboursNextStmt = db.prepare(`
    SELECT message_id, session_id, role, ts, content_encrypted
      FROM chat_messages
     WHERE recall_eligibility = @row_eligibility
       AND recall_contract_id IS @recall_contract_id
       AND role IN ('user', 'assistant', 'tool')
       AND (role <> 'tool' OR source_lifecycle = 'finalized')
       AND session_id = @session_id
       AND ts > @ts
     ORDER BY ts ASC, message_id ASC
     LIMIT @limit
  `);
  const recallNeighboursPrevStmt = db.prepare(`
    SELECT message_id, session_id, role, ts, content_encrypted
      FROM chat_messages
     WHERE recall_eligibility = @row_eligibility
       AND recall_contract_id IS @recall_contract_id
       AND role IN ('user', 'assistant', 'tool')
       AND (role <> 'tool' OR source_lifecycle = 'finalized')
       AND session_id = @session_id
       AND ts < @ts
     ORDER BY ts DESC, message_id DESC
     LIMIT @limit
  `);
  const getMessageStmt = db.prepare<{
    session_id: string;
    message_id: string;
  }>(`
    SELECT *
      FROM chat_messages
     WHERE session_id = @session_id
       AND message_id = @message_id
  `);
  const setMessageMetadataStmt = db.prepare(`
    UPDATE chat_messages
       SET metadata_blob = @metadata_blob
     WHERE session_id = @session_id
       AND message_id = @message_id
  `);
  const egressAnswer = `m.session_id = @session_id AND m.message_id = @message_id
    AND m.role = 'assistant' AND m.target_server = 'self'`;
  const insertEgressStmt = db.prepare(`
    INSERT INTO chat_egress (message_id, call_index, prompt_encrypted, model_id, provider, answered_model_id, ts)
    SELECT m.message_id, @call_index, @prompt_encrypted, @model_id, @provider, @answered_model_id, @ts
    FROM chat_messages m WHERE ${egressAnswer}
  `);
  const egressRows = `FROM chat_egress e JOIN chat_messages m ON m.message_id = e.message_id WHERE ${egressAnswer}`;
  const listEgressStmt = db.prepare<{ session_id: string; message_id: string }>(`
    SELECT e.call_index, e.model_id, e.provider, e.answered_model_id, e.ts
    ${egressRows} ORDER BY e.call_index ASC
  `);
  const getEgressStmt = db.prepare<{ session_id: string; message_id: string; call_index: number | null }>(`
    SELECT e.* ${egressRows} AND (@call_index IS NULL OR e.call_index = @call_index) ORDER BY e.call_index ASC
  `);

  // Pending ownership is process-local. Rows present when this store instance
  // starts have no surviving finalizer and are reconciled to the honest
  // deterministic-extraction-only `failed` state.
  const ownedPendingMessageIds = new Set<string>();
  const reconcileAbandonedPending = (session_id?: string): void => {
    const rows = listPendingSourceRowsStmt.all({
      session_id: session_id ?? null,
    }) as Array<{ session_id: string; message_id: string }>;
    const abandoned = rows.filter(
      (row) => !ownedPendingMessageIds.has(row.message_id),
    );
    if (abandoned.length === 0) return;
    db.transaction(() => {
      for (const row of abandoned) {
        const info = failMessageSourceStmt.run(row);
        if (info.changes > 0) bumpContentRevisionStmt.run({
          session_id: row.session_id,
        });
      }
    })();
  };
  reconcileAbandonedPending();

  // D-174 R28 Slice A — per-pair global chat-model default reads. A corrupt /
  // absent stored source_id reads back as `null` (no default chosen); the
  // timestamp falls back to 0. Never throws.
  const readDefaultSourceId = (): ChatModelSourceId | null => {
    const row = getConfigStmt.get({ key: CHAT_DEFAULT_MODEL_PREF_KEY }) as
      | { value: string }
      | undefined;
    return row && isChatModelSourceId(row.value) ? row.value : null;
  };
  const readDefaultUpdatedAt = (): number => {
    const row = getConfigStmt.get({ key: CHAT_DEFAULT_MODEL_PREF_TS_KEY }) as
      | { value: string }
      | undefined;
    const ts = row ? Number(row.value) : 0;
    return Number.isFinite(ts) ? ts : 0;
  };

  // D-174 R28 Slice A — RAW persisted read (for the Settings picker / RPC get).
  const getDefaultModelSourceId = (): {
    source_id: ChatModelSourceId | null;
    updated_at: number;
  } => ({
    source_id: readDefaultSourceId(),
    updated_at: readDefaultUpdatedAt(),
  });

  // D-174 R28 Slice A — RESOLVED inheritance read. The persisted source_id is
  // resolved to a concrete `{layer, model_hint}` against the LIVE LLM config
  // (point-of-use `getLlmConfig`, so a slot's speed/locality change reflects
  // immediately). No default chosen → the bare comfort layer, preserving the
  // prior unset behaviour (see `resolveDefaultModelSourceId` for the degrade).
  const getDefaultModelPref = (): {
    layer: ChatModelRoutingLayer;
    model_hint?: ChatModelHint;
    source_id?: ChatModelSourceId;
    updated_at: number;
  } => {
    const source_id = readDefaultSourceId();
    const updated_at = readDefaultUpdatedAt();
    if (source_id === null) {
      return { layer: CHAT_DEFAULT_MODEL_PREF_FALLBACK, updated_at };
    }
    const resolved = resolveDefaultModelSourceId(getLlmConfig?.(), source_id);
    // D-191 Phase 6 — echo the resolved `source_id` so an INHERITED session
    // (`sessionFromRow` with this as `defaultPref`) pins the global default's
    // slot. `resolved.source_id` is absent when the pointer is stale (no pin).
    return {
      layer: resolved.layer,
      ...(resolved.model_hint ? { model_hint: resolved.model_hint } : {}),
      ...(resolved.source_id ? { source_id: resolved.source_id } : {}),
      updated_at,
    };
  };

  const setDefaultModelSourceId = (
    source_id: ChatModelSourceId,
    now: number = Date.now(),
  ): { source_id: ChatModelSourceId; updated_at: number } => {
    setConfigStmt.run({ key: CHAT_DEFAULT_MODEL_PREF_KEY, value: source_id });
    setConfigStmt.run({
      key: CHAT_DEFAULT_MODEL_PREF_TS_KEY,
      value: String(now),
    });
    return { source_id, updated_at: now };
  };

  /** Rolling-brief enable read. ⛔ ONLY THE LITERAL `'0'` DISABLES — a missing
   *  row, a legacy value, or a corrupt blob all read ENABLED.
   *
   *  🔑 THE POLARITY INVERTED WHEN THE DEFAULT DID, AND THE SAFE DIRECTION WENT
   *  WITH IT. While the brief was off by default, an unreadable value had to
   *  mean OFF: switching a context-carrying feature on for an owner who never
   *  asked was the harm. Now that ON is the intended state, the harm reverses —
   *  a corrupt row that silently DISABLED the brief would restore the exact
   *  failure it exists to prevent (`CHAT_TAIL_LIMIT` is 3 ROWS, so anything the
   *  user said and no tool can re-read is gone by turn 5) while every surface
   *  still reported the feature as on.
   *
   *  ⚠ Same convention as `RECUED_CHAT_CATALOG_SMART_DEFAULTS`, deliberately:
   *  one opt-out shape for the two global chat-behaviour defaults, so an owner
   *  who learns it once knows both. */
  const getRollingBriefEnabled = (): boolean => {
    const row = getConfigStmt.get({ key: CHAT_ROLLING_BRIEF_KEY }) as
      | { value: string }
      | undefined;
    return row?.value !== '0';
  };
  // One running-note style since 2026-11-19: the owner retired Consolidated ("1, then 2"), whose note kept every
  // file it cited whole, so its fold freed nothing past 80% (internal benchmarks
  // `brief-release-and-carry-2026-11-18`). A server that stored its old `rolling_brief_strategy` row ignores it.
  const setRollingBriefEnabled = (enabled: boolean): boolean => {
    setConfigStmt.run({ key: CHAT_ROLLING_BRIEF_KEY, value: enabled ? '1' : '0' });
    return enabled;
  };
  const getInstallOffersEnabled = (): boolean => {
    const row = getConfigStmt.get({ key: CHAT_INSTALL_OFFERS_KEY }) as
      | { value: string }
      | undefined;
    return row?.value !== '0';
  };
  const setInstallOffersEnabled = (enabled: boolean): boolean => {
    setConfigStmt.run({ key: CHAT_INSTALL_OFFERS_KEY, value: enabled ? '1' : '0' });
    return enabled;
  };

  /** ⚠ The AAD's message id is a CONSTANT, not a real message. It binds the
   *  ciphertext to `(session_id, 'rolling_brief')`, so a blob copied into
   *  another session fails to decode instead of decrypting under the wrong
   *  conversation — the same protection `chat_messages` gets from its own id. */
  const BRIEF_AAD_ID = 'rolling_brief';
  const getBriefStmt = db.prepare<{ session_id: string }>(
    `SELECT brief_encrypted FROM chat_briefs WHERE session_id = @session_id`,
  );
  const setBriefStmt = db.prepare(
    `INSERT OR REPLACE INTO chat_briefs (session_id, brief_encrypted, updated_at)
     VALUES (@session_id, @brief_encrypted, @updated_at)`,
  );
  const delBriefStmt = db.prepare(
    `DELETE FROM chat_briefs WHERE session_id = @session_id`,
  );
  const readSessionBrief = async (session_id: string): Promise<string | null> => {
    const row = getBriefStmt.get({ session_id }) as { brief_encrypted: string } | undefined;
    if (row === undefined) return null;
    try {
      return await decodeChatContentFromStorage(
        row.brief_encrypted, { session_id, message_id: BRIEF_AAD_ID }, getKey,
      );
    } catch {
      // ⛔ UNREADABLE READS AS ABSENT. A re-keyed or corrupt blob must degrade to
      //   "no carry" — the turn then runs unbriefed, which is the documented
      //   fallback — rather than throwing and failing a live conversation over
      //   context it was only ever trying to improve.
      return null;
    }
  };
  const writeSessionBrief = async (
    session_id: string, brief_json: string, now: number = Date.now(),
  ): Promise<void> => {
    const brief_encrypted = await encodeChatContentForStorage(
      brief_json, { session_id, message_id: BRIEF_AAD_ID }, getKey,
    );
    setBriefStmt.run({ session_id, brief_encrypted, updated_at: now });
  };
  const deleteSessionBrief = (session_id: string): void => {
    delBriefStmt.run({ session_id });
  };
  const briefSavedStmt = db.prepare<{ session_id: string }>('SELECT updated_at FROM chat_briefs WHERE session_id = @session_id');
  const sessionBriefSavedAt = (session_id: string): number | null =>
    (briefSavedStmt.get({ session_id }) as { updated_at: number } | undefined)?.updated_at ?? null;

  const getMailEvidenceStmt = db.prepare<{ session_id: string }>(
    'SELECT evidence_encrypted FROM chat_mail_work_evidence WHERE session_id = @session_id',
  );
  const setMailEvidenceStmt = db.prepare(
    'INSERT OR REPLACE INTO chat_mail_work_evidence (session_id, evidence_encrypted) VALUES (@session_id, @evidence_encrypted)',
  );
  const deleteMailEvidenceStmt = db.prepare('DELETE FROM chat_mail_work_evidence WHERE session_id = ?');
  const readMailWorkEvidence = async (session_id: string): Promise<string | null> => {
    const row = getMailEvidenceStmt.get({ session_id }) as { evidence_encrypted: string } | undefined;
    if (!row) return null;
    try {
      return await decodeChatContentFromStorage(row.evidence_encrypted,
        { session_id, message_id: 'mail_work_evidence' }, getKey);
    } catch { return null; }
  };
  const writeMailWorkEvidence = async (session_id: string, json: string, beforeCommit?: () => void): Promise<void> => {
    const evidence_encrypted = await encodeChatContentForStorage(json,
      { session_id, message_id: 'mail_work_evidence' }, getKey);
    // Recheck the active turn AFTER encryption's await, immediately before SQL.
    beforeCommit?.();
    if (getSession(session_id) === null) throw new Error('Chat session no longer exists');
    setMailEvidenceStmt.run({ session_id, evidence_encrypted });
  };
  const deleteMailWorkEvidence = (session_id: string): void => { deleteMailEvidenceStmt.run(session_id); };
  // D-347 — the carry, beside the brief and bound the same way.
  const CARRY_AAD_ID = 'session_carry';
  const getCarryStmt = db.prepare<{ session_id: string }>(
    'SELECT carry_encrypted FROM chat_session_carry WHERE session_id = @session_id',
  );
  const setCarryStmt = db.prepare(
    'INSERT OR REPLACE INTO chat_session_carry (session_id, carry_encrypted, updated_at) VALUES (@session_id, @carry_encrypted, @updated_at)',
  );
  const delCarryStmt = db.prepare('DELETE FROM chat_session_carry WHERE session_id = @session_id');
  const readSessionCarry = async (session_id: string): Promise<string | null> => {
    const row = getCarryStmt.get({ session_id }) as { carry_encrypted: string } | undefined;
    if (row === undefined) return null;
    // Unreadable reads as absent, as a brief does: the turn then opens on the brief alone.
    try {
      return await decodeChatContentFromStorage(row.carry_encrypted, { session_id, message_id: CARRY_AAD_ID }, getKey);
    } catch {
      return null;
    }
  };
  const writeSessionCarry = async (session_id: string, carry_json: string, now: number = Date.now()): Promise<void> => {
    const carry_encrypted = await encodeChatContentForStorage(carry_json, { session_id, message_id: CARRY_AAD_ID }, getKey);
    setCarryStmt.run({ session_id, carry_encrypted, updated_at: now });
  };
  const deleteSessionCarry = (session_id: string): void => { delCarryStmt.run({ session_id }); };
  // D-347 follow-up 3 — when a fold last took the session's waiting statements.
  const getStatementsFoldedStmt = db.prepare<{ session_id: string }>(
    'SELECT folded_at FROM chat_session_statements_folded WHERE session_id = @session_id',
  );
  const setStatementsFoldedStmt = db.prepare(
    'INSERT OR REPLACE INTO chat_session_statements_folded (session_id, folded_at) '
    + "SELECT @session_id, MAX(ts) FROM chat_messages WHERE session_id = @session_id AND role = 'user' "
    + 'HAVING MAX(ts) IS NOT NULL',
  );
  const setStatementsFoldedAtStmt = db.prepare(
    'INSERT OR REPLACE INTO chat_session_statements_folded (session_id, folded_at) VALUES (@session_id, @at)',
  );
  const readStatementsFoldedAt = (session_id: string): number | null =>
    (getStatementsFoldedStmt.get({ session_id }) as { folded_at: number } | undefined)?.folded_at ?? null;
  const markStatementsFolded = (session_id: string, at?: number): void => {
    if (at === undefined) setStatementsFoldedStmt.run({ session_id });
    else setStatementsFoldedAtStmt.run({ session_id, at });
  };

  const createSession = (input: CreateSessionInput): ChatSession => {
    const now = input.now ?? Date.now();
    const picker = input.picker_state?.current ?? 'self';
    // Explicit `model_routing` on create = an explicit per-session override;
    // omitted = inherit the per-pair global default (resolved at read time
    // so a later default change re-applies to this session too).
    const overridden = input.model_routing !== undefined;
    // An omitted `model_routing` inherits the per-pair global default — layer
    // AND § A.14 slot hint — so the returned `ChatSession` matches what a
    // re-read via `sessionFromRow` would produce (no stale slot_1/default-tier
    // shape at the store API boundary).
    const defaultPref = getDefaultModelPref();
    const routing = input.model_routing ?? {
      current: defaultPref.layer,
      ...(defaultPref.model_hint ? { model_hint: defaultPref.model_hint } : {}),
      // D-191 Phase 6 — inherit the global default's picked slot so the optimistic
      // return matches what a `sessionFromRow` re-read produces.
      ...(defaultPref.source_id ? { source_id: defaultPref.source_id } : {}),
    };
    insertSessionStmt.run({
      session_id: input.id,
      created_at: now,
      last_active_at: now,
      title: input.title ?? null,
      picker_state_target: picker,
      model_routing_layer: routing.current,
      model_routing_model_hint: routing.model_hint ?? null,
      model_routing_source_id: routing.source_id ?? null,
      model_routing_provider: routing.provider ?? null,
      model_routing_model_id: routing.model_id ?? null,
      model_routing_overridden: overridden ? 1 : 0,
    });
    return {
      id: input.id,
      created_at: now,
      last_active_at: now,
      ...(input.title ? { title: input.title } : {}),
      picker_state: { current: picker },
      model_routing: { ...routing, overridden },
      archived: false,
    };
  };

  const getSession = (session_id: string): ChatSession | null => {
    const row = getSessionStmt.get({ session_id }) as SessionRow | undefined;
    return row ? sessionFromRow(row, getDefaultModelPref()) : null;
  };

  const summarizeSessions = (rows: Array<SessionRow & { message_count: number }>): ChatSessionSummary[] => {
    const defaultPref = getDefaultModelPref();
    return rows.map((row) => {
      const session = sessionFromRow(row, defaultPref);
      const summary: ChatSessionSummary = {
        id: session.id,
        ...(session.title ? { title: session.title } : {}),
        created_at: session.created_at,
        last_active_at: session.last_active_at,
        message_count: row.message_count,
        // ⚠ ABSENT for a session that predates the column — which the client
        // must read as SEEN, not as "zero messages seen", or every old chat
        // lights up at once.
        ...(typeof (row as { last_seen_message_count?: unknown })
          .last_seen_message_count === 'number'
          ? {
              last_seen_message_count: (
                row as unknown as { last_seen_message_count: number }
              ).last_seen_message_count,
            }
          : {}),
        archived: session.archived,
        picker_state: session.picker_state,
        model_routing: {
          current: session.model_routing.current,
          ...(session.model_routing.model_hint
            ? { model_hint: session.model_routing.model_hint }
            : {}),
          ...(session.model_routing.provider
            ? { provider: session.model_routing.provider }
            : {}),
          ...(session.model_routing.overridden !== undefined
            ? { overridden: session.model_routing.overridden }
            : {}),
        },
      };
      return summary;
    });
  };

  const listSessions = (): ChatSessionSummary[] => summarizeSessions(listSessionsStmt.all() as Array<SessionRow & { message_count: number }>);
  db.function('chat_history_lower', { deterministic: true }, (value: unknown) => typeof value === 'string' ? value.toLocaleLowerCase() : '');
  const listSessionsPage: NonNullable<ChatStore['listSessionsPage']> = input => {
    const predicates: string[] = [];
    const params: Record<string, string | number> = { limit: input.limit + 1 };
    if (input.before) {
      predicates.push('(s.last_active_at, s.session_id) < (@before_time, @before_id)');
      params.before_time = input.before.last_active_at; params.before_id = input.before.id;
    }
    if (input.query) {
      predicates.push("(instr(chat_history_lower(COALESCE(s.title, 'Chat ' || s.session_id)), @query) > 0 OR instr(chat_history_lower(s.session_id), @query) > 0)");
      params.query = input.query.trim().toLocaleLowerCase();
    }
    if (input.membership) {
      predicates.push(`s.session_id ${input.membership.exclude ? 'NOT IN' : 'IN'} (SELECT value FROM json_each(@membership))`);
      params.membership = JSON.stringify(input.membership.ids);
    }
    // Small positive member sets should seek known IDs, rather than walking
    // the entire history to find old chats. Materialize the selected metadata
    // before counting messages, so sort candidates never amplify body counts.
    // Broad/exclusion filters retain the bounded recency traversal.
    const sparse = input.membership && !input.membership.exclude && input.membership.ids.length <= 100;
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : '';
    const rows = db.prepare(sparse
      ? `WITH selected AS MATERIALIZED (SELECT s.* FROM chat_sessions s ${where}
          ORDER BY s.last_active_at DESC, s.session_id DESC LIMIT @limit)
        SELECT s.*, (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.session_id) AS message_count
        FROM selected s ORDER BY s.last_active_at DESC, s.session_id DESC`
      : `SELECT s.*, (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.session_id) AS message_count
        FROM chat_sessions s INDEXED BY idx_chat_sessions_last_active ${where}
        ORDER BY s.last_active_at DESC, s.session_id DESC LIMIT @limit`).all(params) as Array<SessionRow & { message_count: number }>;
    const visible = rows.slice(0, input.limit);
    const last = visible.at(-1);
    const complete = !input.before && !input.query && !input.membership && rows.length <= input.limit;
    let hasSessions = rows.length > 0; let hasMessages = rows.some(row => row.message_count > 0);
    if (!complete && (!hasSessions || !hasMessages)) {
      const existence = db.prepare(`SELECT EXISTS(SELECT 1 FROM chat_sessions) AS has_sessions,
        EXISTS(SELECT 1 FROM chat_messages) AS has_saved_chats`).get() as { has_sessions: number; has_saved_chats: number };
      hasSessions = !!existence.has_sessions; hasMessages = !!existence.has_saved_chats;
    }
    return { sessions: summarizeSessions(visible), has_sessions: hasSessions, has_saved_chats: hasMessages,
      ...(rows.length > input.limit && last ? { next_cursor: { last_active_at: last.last_active_at, id: last.session_id } } : {}),
    };
  };

  const setPicker = (
    session_id: string,
    target: ChatPickerTarget,
    now: number = Date.now(),
  ): boolean => {
    const info = setPickerStmt.run({ session_id, target, now });
    return info.changes > 0;
  };

  const setModelPref = (
    session_id: string,
    model_routing: ChatSession['model_routing'],
    now: number = Date.now(),
  ): boolean => {
    const info = setModelStmt.run({
      session_id,
      layer: model_routing.current,
      model_hint: model_routing.model_hint ?? null,
      source_id: model_routing.source_id ?? null,
      provider: model_routing.provider ?? null,
      model_id: model_routing.model_id ?? null,
      now,
    });
    return info.changes > 0;
  };

  const clearModelPref = (
    session_id: string,
    now: number = Date.now(),
  ): boolean => {
    const info = clearModelStmt.run({ session_id, now });
    return info.changes > 0;
  };

  const setTitle = (
    session_id: string,
    title: string,
  ): boolean => {
    const info = setTitleStmt.run({ session_id, title });
    return info.changes > 0;
  };

  const setArchived = (
    session_id: string,
    archived: boolean,
    now: number = Date.now(),
  ): boolean => {
    const info = setArchivedStmt.run({
      session_id,
      archived: archived ? 1 : 0,
      now,
    });
    return info.changes > 0;
  };

  const bumpSessionLastActiveAt = (
    session_id: string,
    now: number = Date.now(),
  ): boolean => {
    const info = touchStmt.run({ session_id, now });
    return info.changes > 0;
  };

  const deleteSession = (session_id: string): boolean => {
    const pending = listPendingSourceRowsStmt.all({
      session_id,
    }) as Array<{ message_id: string }>;
    const info = deleteSessionStmt.run({ session_id });
    if (info.changes > 0) {
      for (const row of pending) ownedPendingMessageIds.delete(row.message_id);
    }
    return info.changes > 0;
  };

  const replyRowStmt = db.prepare<{ session_id: string; message_id: string }>(
    'SELECT * FROM chat_messages WHERE session_id = @session_id AND message_id = @message_id',
  );
  const hasTable = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const canBranchFromSession = (session: ChatSession): boolean => session.picker_state.current === 'self'
    && !(hasTable('chat_messenger_bindings') && db.prepare('SELECT 1 FROM chat_messenger_bindings WHERE session_id=?').get(session.id));

  type BranchRow = MessageRow & { recall_eligibility: string; recall_contract_id: string | null; pair_id: string | null };
  const branchPrefixStmt = db.prepare(`SELECT * FROM chat_messages
    WHERE session_id=? AND role IN ('user','assistant') AND (ts, message_id) <= (?, ?)
    ORDER BY ts, message_id`);
  const getBranchReceiptStmt = db.prepare('SELECT session_id,source_session_id,source_message_id,source_kind FROM chat_session_branches WHERE creation_id=?');
  const insertBranchReceiptStmt = db.prepare(`INSERT INTO chat_session_branches
    (creation_id, session_id, source_session_id, source_message_id, source_kind) VALUES (?,?,?,?,?)`);
  const readBranchPrefix = (request: ChatSessionBranchRequest, copyPrefix: boolean) => {
    const question = request.kind === 'question';
    const noun = question ? 'question' : 'answer';
    const source = getSession(request.session_id);
    if (!source) throw new RpcError('not_found', 'The original chat is unavailable.', 404);
    if (!canBranchFromSession(source)) throw new RpcError('bad_request', `Choose a saved ${noun} in a local chat.`, 400);
    const anchor = replyRowStmt.get({ session_id: request.session_id, message_id: request.message_id }) as BranchRow | undefined;
    if (!anchor || anchor.role !== (question ? 'user' : 'assistant') || anchor.target_server !== 'self') {
      throw new RpcError('not_found', `Choose a saved ${noun} in this chat.`, 404);
    }
    const origin = parseMessageMetadataObject(anchor.metadata_blob).execution_source;
    if (question && ((anchor.contributor ?? 'user') !== 'user'
      || (origin !== undefined && (!isExecutionSource(origin) || !isOwnerQuestionSource(origin))))) {
      throw new RpcError('bad_request', 'Choose a question you sent in this chat.', 400);
    }
    if (anchor.turn_id && hasTable('chat_turn_queue') && db.prepare(`SELECT 1 FROM chat_turn_queue
      WHERE session_id=? AND turn_id=? AND status IN ('queued','running','cancelling')`).get(source.id, anchor.turn_id)) {
      throw new RpcError('conflict', 'Wait for this answer to finish before branching.', 409);
    }
    const rows = copyPrefix ? branchPrefixStmt.all(source.id, anchor.ts, anchor.message_id) as BranchRow[] : [anchor];
    if (rows.some(row => row.target_server !== 'self' || row.recall_contract_id !== null
      || row.recall_eligibility === CHAT_MESSAGE_RECALL_ELIGIBILITY.UNAUTHENTICATED_MESSENGER)) {
      throw new RpcError('bad_request', `Choose a ${noun} whose history is local to this server.`, 400);
    }
    if (rows.some(row => row.source_lifecycle === 'pending')) {
      throw new RpcError('conflict', 'Wait for the conversation to finish saving before branching.', 409);
    }
    const earlier = question ? rows.slice(0, -1).filter(row => !anchor.turn_id || row.turn_id !== anchor.turn_id) : rows;
    return { source, anchor, rows: earlier };
  };
  const questionDraft = (anchor: BranchRow, content: string): ChatQuestionRevisionDraft => {
    const originals = parseAttachments(anchor.attachments_blob) ?? [];
    const attachments: ChatMessageAttachment[] = [];
    for (const original of originals) {
      const saved = attachmentLifecycle.describe(original);
      if (saved.availability !== 'available' || saved.legacy_capture) continue;
      try {
        const { file_id, media_class, filename, selection_revision } = attachmentLifecycle.selection(saved.file_id);
        attachments.push({ file_id, media_class, filename, selection_revision });
      } catch (error) {
        if (!(error instanceof RpcError) || !['file_not_found', 'bad_request'].includes(error.code)) throw error;
      }
    }
    const unavailable = originals.length - attachments.length;
    return { content, attachments, ...(unavailable ? { unavailable_attachments: unavailable } : {}),
      ...(parseMessageMetadataObject(anchor.metadata_blob).read_only === true ? { read_only: true as const } : {}) };
  };
  const branchSession: NonNullable<ChatStore['branchSession']> = async (request, now = Date.now()) => {
    const kind = request.kind ?? 'answer';
    const findReceipt = () => {
      const receipt = getBranchReceiptStmt.get(request.creation_id) as {
        session_id: string | null; source_session_id: string; source_message_id: string; source_kind: string;
      } | undefined;
      if (!receipt) return undefined;
      if (receipt.source_session_id !== request.session_id || receipt.source_message_id !== request.message_id || receipt.source_kind !== kind) {
        throw new RpcError('conflict', 'This creation ID belongs to a different chat branch request.', 409);
      }
      if (!receipt.session_id) throw new RpcError('not_found', 'This branch was deleted.', 404);
      return { session_id: receipt.session_id, created: false };
    };
    const prior = findReceipt();
    if (prior && kind === 'answer') return prior;
    const { anchor, rows } = db.transaction(() => readBranchPrefix(request, !prior)).deferred();
    const session_id = prior?.session_id ?? randomUUID();
    // Equal timestamps must keep the source's (ts, id) order in both paging
    // and the prompt tail. Sort the newly minted IDs before assigning them.
    const ids = rows.map(() => randomUUID()).sort();
    const newId = new Map(rows.map((row, i) => [row.message_id, ids[i]!]));
    const key = getKey ? Buffer.from(requireChatKey(getKey, 'branch a chat')) : undefined;
    const branchKey: ChatKeyProvider | undefined = key ? () => key : undefined;
    const contentBeforeRevision = kind === 'question' ? decodeStoredPromptParts(await decodeChatContentFromStorage(
      anchor.content_encrypted, { session_id: anchor.session_id, message_id: anchor.message_id }, branchKey,
    ), 'user').primary.text : undefined;
    if (contentBeforeRevision !== undefined && !contentBeforeRevision.trim() && !parseAttachments(anchor.attachments_blob)?.length) {
      throw new RpcError('bad_request', 'Choose a saved question with text or attachments.', 400);
    }
    const copies: BranchRow[] = [];
    for (const row of rows) {
      const message_id = newId.get(row.message_id)!;
      const from = { session_id: row.session_id, message_id: row.message_id };
      const to = { session_id, message_id };
      const content = await decodeChatContentFromStorage(row.content_encrypted, from, branchKey);
      if (row.message_id === request.message_id && !decodeStoredPromptParts(content, 'assistant').primary.text.trim()) {
        throw new RpcError('bad_request', 'Choose a saved answer with text.', 400);
      }
      const priorMetadata = parseMessageMetadataObject(row.metadata_blob);
      const metadata: Record<string, unknown> = {};
      for (const field of ['source_citations', 'mail_refs', 'calendar_refs'] as const) {
        const saved = priorMetadata[`${field}_encrypted`];
        if (typeof saved === 'string') {
          metadata[`${field}_encrypted`] = await encodeChatMessageFieldForStorage(
            await decodeChatMessageFieldFromStorage(saved, field, from, branchKey), field, to, branchKey,
          );
        }
      }
      // A copied answer stays the same reply proposal: it keeps its target, and saving it from the
      // branch opens the draft the original answer saved (`proposal_id`, the first answer's id).
      const rawDraft = priorMetadata.mail_reply_draft_encrypted;
      const draft = typeof rawDraft === 'string' ? chatMailReplyDraftOf(JSON.parse(
        await decodeChatMessageFieldFromStorage(rawDraft, 'mail_reply_draft', from, branchKey))) : undefined;
      if (draft) {
        metadata.mail_reply_draft_encrypted = await encodeChatMessageFieldForStorage(JSON.stringify({
          ...draft, proposal_id: draft.proposal_id ?? row.message_id,
        }), 'mail_reply_draft', to, branchKey);
      }
      const rawReply = priorMetadata.reply_to_encrypted;
      if (typeof rawReply === 'string') {
        const reply = parseReplyReference(JSON.parse(await decodeChatMessageFieldFromStorage(rawReply, 'reply_to', from, branchKey)));
        const quoted = reply && 'message_id' in reply ? newId.get(reply.message_id) : undefined;
        if (quoted) {
          metadata.reply_to_encrypted = await encodeChatMessageFieldForStorage(JSON.stringify({ message_id: quoted }), 'reply_to', to, branchKey);
        }
      }
      const fixedAnswer = answeredWithoutModelOf(priorMetadata.answered_without_model);
      if (fixedAnswer) metadata.answered_without_model = fixedAnswer;
      if (row.role === 'user' && priorMetadata.read_only === true) metadata.read_only = true;
      copies.push({
        ...row, ...to, content_encrypted: await encodeChatContentForStorage(content, to, branchKey),
        candidates_encrypted: row.candidates_encrypted ? await encodeChatMessageFieldForStorage(
          await decodeChatMessageFieldFromStorage(row.candidates_encrypted, 'candidates', from, branchKey), 'candidates', to, branchKey,
        ) : null,
        metadata_blob: Object.keys(metadata).length ? JSON.stringify(metadata) : null,
        tool_calls_blob: null, provenance_blob: null, turn_id: null, pair_id: null,
      });
    }
    return db.transaction(() => {
      const replay = findReceipt();
      if (replay && kind === 'answer') return replay;
      if (prior && !replay) throw new RpcError('not_found', 'This branch is no longer available.', 404);
      if (getKey && key && !key.equals(Buffer.from(requireChatKey(getKey, 'branch a chat')))) {
        throw new ChatVaultLockedError('branch a chat after a key change');
      }
      const fresh = readBranchPrefix(request, !replay);
      if ((kind === 'question' && JSON.stringify(fresh.anchor) !== JSON.stringify(anchor))
        || (!replay && (fresh.rows.length !== rows.length || rows.some((row, i) => JSON.stringify(row) !== JSON.stringify(fresh.rows[i]))))) {
        throw new RpcError('conflict', 'The saved history changed. Reopen the message and try again.', 409);
      }
      const seed = contentBeforeRevision === undefined ? {} : { question_draft: questionDraft(fresh.anchor, contentBeforeRevision) };
      if (replay) return { ...replay, ...seed };
      const source = fresh.source;
      const title = `Branch of ${source.title ?? 'Untitled chat'}`.slice(0, CHAT_SESSION_TITLE_MAX_LENGTH);
      createSession({ id: session_id, title, now, ...(source.model_routing.overridden ? { model_routing: source.model_routing } : {}) });
      for (const [i, copy] of copies.entries()) {
        insertMessageStmt.run(copy);
        attachmentLifecycle.copyMessageBindings(source.id, rows[i]!.message_id, session_id, copy.message_id);
      }
      bumpContentRevisionStmt.run({ session_id });
      markSessionSeenStmt.run({ session_id });
      insertBranchReceiptStmt.run(request.creation_id, session_id, request.session_id, request.message_id, kind);
      return { session_id, created: true, ...seed };
    }).immediate();
  };
  /** One level only, with one decryption per distinct target. A quoted message
   * outside the history window does not pull its own reply chain into the read. */
  const withReplyPreviews = async (messages: ChatMessage[]): Promise<ChatMessage[]> => {
    messages = messages.map(message => message.attachments?.length
      ? { ...message, attachments: message.attachments.map(attachmentLifecycle.describe) } : message);
    if (!messages.some(message => message.reply_to)) return messages;
    const key = getKey ? Buffer.from(requireChatKey(getKey, 'read quoted replies')) : undefined;
    const sourceRows = new Map(messages.filter(message => message.reply_to).map(message => [message.id,
      replyRowStmt.get({ session_id: message.session_id, message_id: message.id }) as MessageRow | undefined]));
    const targets = new Map<string, Promise<{ row: MessageRow; message: ChatMessage } | undefined>>();
    const targetRows = new Map<string, MessageRow>();
    const result = await Promise.all(messages.map(async message => {
      const reference = message.reply_to && parseReplyReference(message.reply_to);
      if (!reference) return message;
      if (!('message_id' in reference)) return { ...message, reply_to: reference };
      const identity = { session_id: message.session_id, message_id: reference.message_id };
      const cacheKey = JSON.stringify(identity);
      let target = targets.get(cacheKey);
      if (!target) {
        const row = replyRowStmt.get(identity) as MessageRow | undefined;
        target = row && row.message_id !== message.id && (row.role === 'user' || row.role === 'assistant' || row.role === 'notice')
          ? messageFromRow(row, getKey).then(message => ({ row, message })) : Promise.resolve(undefined);
        targets.set(cacheKey, target);
      }
      const found = await target;
      if (!found) return { ...message, reply_to: reference };
      targetRows.set(cacheKey, found.row);
      const text = found.message.content.replace(/\s+/gu, ' ').trim()
        || (found.message.attachments?.length ? 'Attachment' : 'Message text unavailable');
      const chars = Array.from(text);
      return { ...message, reply_to: { ...reference, preview: {
        role: found.message.role === 'user' ? 'user' as const
          : found.message.role === 'notice' ? 'notice' as const : 'assistant' as const,
        text: chars.slice(0, 240).join('') + (chars.length > 240 ? '…' : ''),
        ...(found.message.role === 'notice' && found.message.notice?.title ? { title: found.message.notice.title } : {}),
      } } };
    }));
    if (getKey && (!key || !key.equals(Buffer.from(requireChatKey(getKey, 'read quoted replies'))))) {
      throw new ChatVaultLockedError('read quoted replies after a key change');
    }
    for (const message of messages) if (message.reply_to) {
      const source = sourceRows.get(message.id);
      const current = replyRowStmt.get({ session_id: message.session_id, message_id: message.id }) as MessageRow | undefined;
      if (!source || current?.content_encrypted !== source.content_encrypted
        || parseMessageMetadataObject(current.metadata_blob).reply_to_encrypted
          !== parseMessageMetadataObject(source.metadata_blob).reply_to_encrypted) {
        throw new Error('Conversation changed while reading quoted replies.');
      }
    }
    // Validate every target after all decryptions settle: another target's
    // decryption must not leave an earlier, now-retired preview in this page.
    return result.map(message => {
      const reference = message.reply_to && parseReplyReference(message.reply_to);
      if (!reference || !('message_id' in reference)) return message;
      const identity = { session_id: message.session_id, message_id: reference.message_id };
      const row = targetRows.get(JSON.stringify(identity));
      const current = replyRowStmt.get(identity) as MessageRow | undefined;
      return row && current?.content_encrypted === row.content_encrypted && current.role === row.role
        ? message : { ...message, reply_to: reference };
    });
  };

  const appendMessage = async (input: AppendMessageInput): Promise<ChatMessage> => {
    const preparedAttachments = attachmentLifecycle.prepare(input.attachments ?? []);
    if (preparedAttachments.error) throw preparedAttachments.error;
    if (preparedAttachments.files.length) input = { ...input, attachments: preparedAttachments.files.map(f => f.attachment) };
    const reply_to = input.reply_to === undefined ? undefined : parseReplyReference(input.reply_to);
    if (input.reply_to !== undefined && (!reply_to || !['user', 'assistant'].includes(input.role)
      || ('message_id' in reply_to && reply_to.message_id === input.id))) throw new Error('Invalid quoted reply reference.');
    let ts = input.ts ?? Date.now();
    // D-177 5.f — the contributor stamp is SERVER-derived here at the one
    // persistence point, never caller-supplied. A saved scheduled request is
    // system input, not a newly typed owner contribution.
    const scheduledSource = input.execution_source?.channel === 'schedule' && input.execution_source.prompt_schedule !== undefined
      ? input.execution_source : undefined;
    const contributor = scheduledSource && input.role === 'user' ? 'tool_result' : contributorForChatRole(input.role);
    const derived_eligibility = deriveChatMessageRecallEligibility(input.execution_source);
    // 2026-12-01 — the enrolled owner's own message on a messenger: its turn counts for their request records, not recall.
    const recall_eligibility = derived_eligibility === CHAT_MESSAGE_RECALL_ELIGIBILITY.UNAUTHENTICATED_MESSENGER
      && input.sender_verified === true && input.role === 'user'
      ? CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_VERIFIED_MESSENGER : derived_eligibility;
    // D-166 door corpus — WHICH contract wrote this row, stamped beside the
    // eligibility bucket and derived from the same server-held source.
    //
    // ⛔ THE RAW EXPLICIT ID, NOT THE LIVENESS-GATED ONE, AND THAT SPLIT IS THE
    //   DESIGN. Write time records IDENTITY ("door X wrote this"); read time
    //   applies AUTHORITY (`resolveContractRecallCorpusScope` asks the
    //   liveness-gating resolver). Gating here would instead bake a moment's
    //   liveness into a permanent row, so revoking a door and re-minting one
    //   would change what old rows appear to be. Contract ids are minted fresh
    //   and never reused, and revoke stamps `revoked_at` rather than deleting,
    //   so a revoked door's rows keep its id and become unreachable — inherited
    //   by nothing.
    //
    // ⚠ `undefined` for every contract-free source, which is exactly the owner
    //   corpus plus any non-owner contract-free dispatch. The read predicate
    //   compares with SQL `IS`, so those match only a `null` scope.
    const recall_contract_id =
      isExecutionSource(input.execution_source)
        ? executionSourceContractId(input.execution_source) ?? null
        : null;
    const source_lifecycle: RecallSourceLifecycle =
      input.source_lifecycle
      ?? (
        input.role === 'user'
        && recall_eligibility
          === CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT
          ? 'pending'
          : 'finalized'
      );
    if (
      source_lifecycle !== 'pending'
      && source_lifecycle !== 'finalized'
      && source_lifecycle !== 'failed'
    ) {
      throw new Error('chat-store: invalid source lifecycle');
    }
    if (
      source_lifecycle === 'pending'
      && (
        (input.role !== 'user' && !(input.role === 'tool' && input.tool_call_settlements?.length))
        || recall_eligibility
          !== CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT
      )
    ) {
      throw new Error(
        'chat-store: pending source requires an owner-authenticated user or tool-result row',
      );
    }
    const candidates = normalizeRetainedAliasCandidates(
      input.retained_alias_candidates,
    );
    if (
      recall_eligibility
        !== CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT
      && candidates.length > 0
    ) {
      throw new Error(
        'chat-store: recall-ineligible source cannot carry candidates',
      );
    }
    if (source_lifecycle !== 'finalized' && candidates.length > 0) {
      throw new Error(
        'chat-store: non-finalized source cannot carry finalized candidates',
      );
    }
    const identity = {
      session_id: input.session_id,
      message_id: input.id,
    };
    const content_encrypted = await encodeChatContentForStorage(
      encodeStoredPromptParts(input.role, input.content),
      identity,
      getKey,
    );
    const tool_calls_blob = input.tool_calls
      ? await encodeChatMessageFieldForStorage(
          JSON.stringify(input.tool_calls),
          'tool_calls',
          identity,
          getKey,
        )
      : null;
    const candidates_encrypted =
      source_lifecycle === 'finalized'
      && recall_eligibility
        === CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT
      ? await encodeChatMessageFieldForStorage(
          JSON.stringify(candidates),
          'candidates',
          identity,
          getKey,
        )
      : null;
    const reply_to_encrypted = reply_to ? await encodeChatMessageFieldForStorage(
      JSON.stringify(reply_to), 'reply_to', identity, getKey,
    ) : undefined;
    // D-406 — checked again here: a store keeps only what the reader accepts.
    const mail_refs = chatMailRefsOf(input.mail_refs ?? []);
    const mail_refs_encrypted = mail_refs.length > 0 ? await encodeChatMessageFieldForStorage(
      JSON.stringify(mail_refs), 'mail_refs', identity, getKey,
    ) : undefined;
    const mail_reply_draft = input.role === 'assistant' && input.target_server === 'self'
      ? chatMailReplyDraftOf(input.mail_reply_draft) : undefined;
    const mail_reply_draft_encrypted = mail_reply_draft ? await encodeChatMessageFieldForStorage(
      JSON.stringify(mail_reply_draft), 'mail_reply_draft', identity, getKey,
    ) : undefined;
    const calendar_refs = chatCalendarRefsOf(input.calendar_refs ?? []);
    const calendar_refs_encrypted = calendar_refs.length > 0 ? await encodeChatMessageFieldForStorage(
      JSON.stringify(calendar_refs), 'calendar_refs', identity, getKey,
    ) : undefined;
    // D-338 — a notice keeps its title and messenger beside it, encrypted as its
    // text is; the marker for an answer given without a model is a label, kept plain.
    const notice = input.role === 'notice' ? chatNoticeOf(input.notice) : undefined;
    if (input.role === 'notice' && notice === undefined) throw new Error('A notice row names the messenger it went to.');
    const notice_encrypted = notice ? await encodeChatMessageFieldForStorage(
      JSON.stringify(notice), 'notice', identity, getKey,
    ) : undefined;
    const answered_without_model = input.role === 'assistant'
      ? answeredWithoutModelOf(input.answered_without_model) : undefined;
    const reached_round_limit = input.role === 'assistant' && input.reached_round_limit === true;
    const readOnly = input.role === 'user' && input.read_only === true;
    const sources = input.role === 'assistant' ? chatSourceCitationsOf(input.source_citations) : [];
    const source_citations_encrypted = sources.length ? await encodeChatMessageFieldForStorage(
      JSON.stringify(sources), 'source_citations', identity, getKey,
    ) : undefined;
    // D-323 — checked again here: a store keeps only what the reader accepts.
    const install_offers = installOffersOf(input.install_offers ?? []);
    const fixes = chatFixesOf(input.fixes ?? []);
    const row = {
      message_id: input.id,
      session_id: input.session_id,
      role: input.role,
      ts,
      target_server: input.target_server,
      picker_at_send_blob: JSON.stringify(input.picker_at_send),
      model_used_provider: input.model_used.provider,
      model_used_model_id: input.model_used.model_id,
      content_encrypted,
      tool_calls_blob,
      candidates_encrypted,
      source_lifecycle,
      provenance_blob: input.provenance
        ? JSON.stringify(input.provenance)
        : null,
      attachments_blob: input.attachments && input.attachments.length > 0
        ? JSON.stringify(input.attachments)
        : null,
      metadata_blob: scheduledSource || input.data_diagnosis || input.tool_call || reply_to_encrypted || source_citations_encrypted || install_offers.length > 0
        || fixes.length > 0 || notice_encrypted || answered_without_model || reached_round_limit || mail_refs_encrypted
        || calendar_refs_encrypted || mail_reply_draft_encrypted || readOnly
        ? JSON.stringify({
            ...(scheduledSource ? { execution_source: scheduledSource } : {}),
            ...(input.data_diagnosis ? { data_diagnosis: input.data_diagnosis } : {}),
            ...(input.tool_call ? { tool_call: input.tool_call } : {}),
            ...(reply_to_encrypted ? { reply_to_encrypted } : {}),
            ...(mail_refs_encrypted ? { mail_refs_encrypted } : {}),
            ...(mail_reply_draft_encrypted ? { mail_reply_draft_encrypted } : {}),
            ...(calendar_refs_encrypted ? { calendar_refs_encrypted } : {}),
            ...(source_citations_encrypted ? { source_citations_encrypted } : {}),
            ...(install_offers.length > 0 ? { install_offers } : {}),
            ...(fixes.length > 0 ? { fixes } : {}),
            ...(notice_encrypted ? { notice_encrypted } : {}),
            ...(answered_without_model ? { answered_without_model } : {}),
            ...(reached_round_limit ? { reached_round_limit: true } : {}),
            ...(readOnly ? { read_only: true } : {}),
          })
        : null,
      contributor,
      recall_eligibility,
      recall_contract_id,
      pair_id: input.pair_id ?? null,
      turn_id: input.turn_id ?? null,
    };
    db.transaction(() => {
      input.assert_active?.();
      // A turn's rows list in the order the turn wrote them, whoever calls.
      // The list is ORDER BY ts, message_id, and a turn can write several rows
      // in one millisecond: on that tie the answer's bare id sorted before
      // `tool:<id>:result`. So a row that would not land after its turn's
      // newest row is written 1 ms after it. Only the turn's own rows count;
      // every other row keeps the time it was given.
      if (input.turn_id) {
        const newest = newestTurnRowStmt.get({
          session_id: input.session_id, turn_id: input.turn_id, ts,
        }) as { ts: number | null };
        if (newest.ts !== null) {
          ts = newest.ts + 1;
          row.ts = ts;
        }
      }
      if (input.assert_active) {
        const last = db.prepare('SELECT MAX(ts) AS ts FROM chat_messages WHERE session_id = ?').get(input.session_id) as { ts: number | null };
        ts = Math.max(ts, (last.ts ?? -1) + 1);
        row.ts = ts;
      }
      insertMessageStmt.run(row);
      attachmentLifecycle.bind('message', input.id, input.session_id, preparedAttachments);
      input.on_committed?.();
      for (const settlement of input.tool_call_settlements ?? []) {
        settleChatToolCall(db, input.session_id, settlement, ts);
      }
      if (source_lifecycle !== 'pending') {
        bumpContentRevisionStmt.run({ session_id: input.session_id });
      }
      touchStmt.run({ session_id: input.session_id, now: ts });
    })();
    if (source_lifecycle === 'pending') {
      ownedPendingMessageIds.add(input.id);
    }
    const message: ChatMessage = {
      id: input.id,
      session_id: input.session_id,
      role: input.role,
      content: input.content,
      target_server: input.target_server,
      picker_at_send: input.picker_at_send,
      model_used: input.model_used,
      ...(input.tool_calls ? { tool_calls: input.tool_calls } : {}),
      ...(input.provenance ? { provenance: input.provenance } : {}),
      ...(input.attachments && input.attachments.length > 0
        ? { attachments: input.attachments.map(attachmentLifecycle.describe) }
        : {}),
      ...(mail_refs.length > 0 ? { mail_refs } : {}),
      ...(calendar_refs.length > 0 ? { calendar_refs } : {}),
      ...(input.data_diagnosis
        ? { data_diagnosis: input.data_diagnosis }
        : {}),
      ...(reply_to ? { reply_to } : {}),
      ...(install_offers.length > 0 ? { install_offers } : {}),
      ...(fixes.length > 0 ? { fixes } : {}),
      ...(sources.length > 0 ? { source_citations: sources } : {}),
      ...(mail_reply_draft ? { mail_reply_draft } : {}),
      ...(notice ? { notice } : {}),
      ...(answered_without_model ? { answered_without_model } : {}),
      ...(reached_round_limit ? { reached_round_limit: true as const } : {}),
      ...(readOnly ? { read_only: true as const } : {}),
      contributor,
      ...(input.turn_id ? { turn_id: input.turn_id } : {}),
      ts,
    };
    return (await withReplyPreviews([message]))[0]!;
  };

  const markSessionSeen = (session_id: string): void => {
    markSessionSeenStmt.run({ session_id });
  };

  const listMessages = async (session_id: string): Promise<ChatMessage[]> => {
    const rows = listMessagesStmt.all({ session_id }) as MessageRow[];
    return withReplyPreviews(await Promise.all(rows.map((row) => messageFromRow(row, getKey))));
  };

  // 2026-12-01 — and on a messenger, the turns whose own message came from the connection's enrolled owner
  // (`messenger:owner_verified`): every row of such a turn, its tool calls included. Recall's own scope is unchanged.
  const evidenceScope = `session_id = @session_id AND target_server = 'self'
    AND (recall_eligibility = 'chat:owner_authenticated'
      OR (recall_eligibility IN ('messenger:owner_verified', 'messenger:not_owner_authenticated')
        AND turn_id IN (SELECT verified.turn_id FROM chat_messages verified WHERE verified.session_id = @session_id
          AND verified.role = 'user' AND verified.recall_eligibility = 'messenger:owner_verified')))
    AND recall_contract_id IS NULL
    AND (source_lifecycle = 'finalized' OR (turn_id = @current_turn AND source_lifecycle = 'pending'))`;
  const evidenceOwner = db.prepare(`SELECT turn_id, ts, message_id FROM chat_messages
    WHERE ${evidenceScope} AND turn_id = @turn_id AND role = 'user' ORDER BY ts, message_id LIMIT 1`);
  const evidenceRecent = db.prepare(`SELECT turn_id FROM chat_messages
    WHERE ${evidenceScope} AND role = 'user' AND turn_id IS NOT NULL
      AND (ts, message_id) <= (@ts, @message_id)
    ORDER BY ts DESC, message_id DESC LIMIT @limit`);
  const evidenceRows = db.prepare(`SELECT message_id, role, target_server, ts,
      length(content_encrypted) + COALESCE(length(tool_calls_blob), 0)
        + COALESCE(length(CAST(metadata_blob AS BLOB)), 0) AS stored_bytes
    FROM chat_messages WHERE ${evidenceScope} AND turn_id = @turn_id
    ORDER BY ts, message_id LIMIT @limit`);
  // Read only the columns this evidence path uses. Attachments, reply previews,
  // citations and other auxiliary blobs never add hidden decryption work.
  const evidenceContent = db.prepare(`SELECT message_id, session_id, turn_id, role, ts, target_server,
      content_encrypted, tool_calls_blob, metadata_blob, contributor,
      '{}' AS picker_at_send_blob, 'recued' AS model_used_provider, 'evidence' AS model_used_model_id,
      source_lifecycle, NULL AS candidates_encrypted, NULL AS provenance_blob, NULL AS attachments_blob
    FROM chat_messages WHERE ${evidenceScope} AND message_id = @message_id`);
  const readRequestEvidenceWindow = async (session_id: string, turn_id: string,
    anchored_turn_ids: readonly string[]): Promise<RequestEvidenceWindow> => {
    const limits = REQUEST_EVIDENCE_LIMITS;
    const params = { session_id, current_turn: turn_id };
    const current = evidenceOwner.get({ ...params, turn_id }) as { ts: number; message_id: string } | undefined;
    if (!current) return { messages: [], incomplete: true, excluded_reply_turn_ids: [] };
    const recent = evidenceRecent.all({ ...params, ...current, limit: limits.recentTurns + 1 }) as { turn_id: string }[];
    const selected = [...new Set([turn_id, ...anchored_turn_ids.slice(0, limits.turns - 1),
      ...recent.slice(0, limits.recentTurns).map(r => r.turn_id)])];
    let incomplete = selected.length > limits.turns || recent.length > limits.recentTurns;
    let bytes = 0, rows = 0;
    const messages: ChatMessage[] = [], excluded = new Set<string>();
    for (const id of selected.slice(0, limits.turns)) {
      const owner = evidenceOwner.get({ ...params, turn_id: id }) as { ts: number; message_id: string } | undefined;
      if (!owner || owner.ts > current.ts || owner.ts === current.ts && owner.message_id > current.message_id) {
        incomplete = true; continue;
      }
      const remaining = Math.min(limits.rowsPerTurn, limits.rows - rows);
      if (remaining <= 0) { incomplete = true; break; }
      const candidates = evidenceRows.all({ ...params, turn_id: id, limit: remaining + 1 }) as {
        message_id: string; role: string; target_server: string; ts: number; stored_bytes: number;
      }[];
      // A partial turn cannot establish that none of its omitted tools was recall.
      if (candidates.length > remaining) { incomplete = true; excluded.add(id); }
      for (const row of candidates.slice(0, remaining)) {
        rows++;
        if (row.stored_bytes > limits.recordBytes * 2 || bytes + row.stored_bytes > limits.storageBytes) {
          incomplete = true; excluded.add(id); continue;
        }
        bytes += row.stored_bytes;
        const raw = evidenceContent.get({ ...params, message_id: row.message_id }) as MessageRow | undefined;
        if (!raw) { incomplete = true; excluded.add(id); continue; }
        // Only tool-call metadata is needed; do not decrypt source citations or reply previews.
        const call = chatToolCallFromMetadata(raw.metadata_blob);
        raw.metadata_blob = null;
        const message = await messageFromRow(raw, getKey);
        if (raw.tool_calls_blob !== null && message.tool_calls === undefined) {
          incomplete = true; excluded.add(id);
        }
        // Preserve the process-aware state computed from the actual stored record.
        if (call) message.tool_call = call;
        if (!message.content || Buffer.byteLength(message.content, 'utf8') > limits.recordBytes) {
          incomplete = true; excluded.add(id); continue;
        }
        if (message.role === 'tool' && !call && !message.id.endsWith(':result')) excluded.add(id);
        messages.push(message);
      }
    }
    messages.sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { messages, incomplete, excluded_reply_turn_ids: [...excluded] };
  };

  /** One page of a conversation, newest-last, plus whether older rows exist.
   *
   *  ⛔ ASKS FOR ONE MORE ROW THAN IT RETURNS. `has_more` cannot be derived
   *  from `rows.length === limit` — a conversation of exactly `limit` messages
   *  would report more and hand back a cursor that pages to nothing, which the
   *  client renders as a "load earlier" control that does nothing when
   *  pressed. The extra row is the only way to tell "full page" from "full
   *  page and there is more", and it is discarded rather than returned. */
  const listMessagePage = async (
    session_id: string,
    limit: number,
    before?: ChatHistoryCursor,
    position?: { after?: ChatHistoryCursor; around_message_id?: string },
  ): Promise<{
    messages: ChatMessage[];
    has_more: boolean;
    oldest?: ChatHistoryCursor;
    has_more_after?: boolean;
    newest?: ChatHistoryCursor;
  }> => {
    const anchor = position?.around_message_id === undefined
      ? undefined
      : historyAnchorStmt.get({
          session_id, message_id: position.around_message_id,
        }) as ChatHistoryCursor | undefined;
    if (anchor !== undefined || position?.after !== undefined) {
      const cursor = anchor ?? position!.after!;
      const olderLimit = anchor === undefined ? 0 : Math.floor(limit / 2);
      const older = anchor === undefined ? [] : listMessagesBeforeStmt.all({
        session_id, ...cursor, limit: olderLimit + 1,
      }) as MessageRow[];
      const newerLimit = limit - Math.min(older.length, olderLimit);
      const newer = (anchor === undefined ? listMessagesAfterStmt : listMessagesFromStmt)
        .all({ session_id, ...cursor, limit: newerLimit + 1 }) as MessageRow[];
      const ordered = [
        ...older.slice(0, olderLimit).reverse(), ...newer.slice(0, newerLimit),
      ];
      const oldest = ordered.at(0);
      const newest = ordered.at(-1);
      return {
        messages: await withReplyPreviews(await Promise.all(ordered.map((row) => messageFromRow(row, getKey)))),
        has_more: anchor === undefined || older.length > olderLimit,
        has_more_after: newer.length > newerLimit,
        ...(oldest ? { oldest: { ts: oldest.ts, message_id: oldest.message_id } } : {}),
        ...(newest ? { newest: { ts: newest.ts, message_id: newest.message_id } } : {}),
      };
    }
    const probe = limit + 1;
    const rows = (before === undefined
      ? listMessagesTailStmt.all({ session_id, limit: probe })
      : listMessagesBeforeStmt.all({
          session_id,
          ts: before.ts,
          message_id: before.message_id,
          limit: probe,
        })) as MessageRow[];
    const has_more = rows.length > limit;
    const page = has_more ? rows.slice(0, limit) : rows;
    // Rows arrive newest-first because that is the only way to take the TAIL
    // cheaply; the caller wants display order.
    const ordered = page.slice().reverse();
    const messages = await Promise.all(
      ordered.map((row) => messageFromRow(row, getKey)),
    );
    const oldestRow = ordered[0];
    return {
      messages: await withReplyPreviews(messages),
      has_more,
      ...(oldestRow === undefined
        ? {}
        : { oldest: { ts: oldestRow.ts, message_id: oldestRow.message_id } }),
    };
  };

  const listRecentConversationalStmt = db.prepare<{ session_id: string; limit: number }>(
    `SELECT * FROM chat_messages
      -- ⛔⛔ TOOL ROWS STAY OUT OF THE TAIL, AND THIS IS NOT AN OVERSIGHT.
      -- Recall was widened to reach them (they are the point of the row class);
      -- the TAIL must not be, for the reason stated at this statement's own
      -- comment: it wants three CONVERSATIONAL rows, and a session heavy in
      -- tool rows would need a much larger fetch to find them. Measured, a
      -- tool result is ~7x a chat row at the median (490 vs 66 bytes) and a
      -- turn writes p50 2 of them, so admitting them here would evict the
      -- conversation from a tail sized for conversation.
      WHERE session_id = @session_id AND role IN ('user', 'assistant')
      ORDER BY ts DESC, message_id DESC
      LIMIT @limit`,
  );

  const listRecentConversational = async (
    session_id: string,
    limit: number,
  ): Promise<ChatMessage[]> => {
    if (limit <= 0) return [];
    const rows = (listRecentConversationalStmt.all({ session_id, limit }) as MessageRow[])
      // Selected newest-first by the query; returned oldest-first so the
      // ordering contract matches `listMessages`.
      .reverse();
    return Promise.all(rows.map((row) => messageFromRow(row, getKey)));
  };

  const finalizeMessageSource = async (
    input: {
      readonly session_id: string;
      readonly message_id: string;
      readonly candidates: readonly RetainedAliasCandidate[];
    },
  ): Promise<boolean> => {
    let changed = false;
    try {
      const candidates = normalizeRetainedAliasCandidates(input.candidates);
      const candidates_encrypted = await encodeChatMessageFieldForStorage(
        JSON.stringify(candidates),
        'candidates',
        { session_id: input.session_id, message_id: input.message_id },
        getKey,
      );
      db.transaction(() => {
        const info = finalizeMessageSourceStmt.run({
          session_id: input.session_id,
          message_id: input.message_id,
          candidates_encrypted,
        });
        changed = info.changes > 0;
        if (changed) {
          bumpContentRevisionStmt.run({ session_id: input.session_id });
        }
      })();
      return changed;
    } finally {
      // A finalizer invocation is terminal for this process even when
      // validation, encryption, or the atomic update fails. Relinquishing the
      // claim lets the next harvest reconcile a still-pending durable row.
      ownedPendingMessageIds.delete(input.message_id);
    }
  };

  const failMessageSource = (
    session_id: string,
    message_id: string,
  ): boolean => {
    let changed = false;
    try {
      db.transaction(() => {
        const info = failMessageSourceStmt.run({ session_id, message_id });
        changed = info.changes > 0;
        if (changed) bumpContentRevisionStmt.run({ session_id });
      })();
      return changed;
    } finally {
      ownedPendingMessageIds.delete(message_id);
    }
  };

  const contentRevision = (session_id: string): number => {
    const row = getContentRevisionStmt.get({ session_id }) as
      | { content_revision: number }
      | undefined;
    return row?.content_revision ?? 0;
  };

  const readAliasCandidates = async (
    session_id: string,
  ): Promise<readonly RetainedAliasCandidate[] | undefined> => {
    reconcileAbandonedPending(session_id);
    const revision = contentRevision(session_id);
    const rows = aliasCandidateRowsStmt.all({
      session_id,
      row_eligibility: CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT,
      limit: ALIAS_CANDIDATE_MAX_ROWS + 1,
    }) as Array<Pick<MessageRow, 'message_id' | 'candidates_encrypted' | 'source_lifecycle'>>;
    if (rows.length > ALIAS_CANDIDATE_MAX_ROWS) return undefined;
    const values = new Map<string, RetainedAliasCandidate>();
    for (const row of rows) {
      // A failed row has no list, here as in `harvestPiiSources`: its turn ended before one was known.
      if (row.source_lifecycle === 'failed') continue;
      if (row.source_lifecycle !== 'finalized' || row.candidates_encrypted === null) return undefined;
      const stored = await decodeChatMessageFieldFromStorage(
        row.candidates_encrypted, 'candidates', { session_id, message_id: row.message_id }, getKey,
      );
      const list = decodeRetainedAliasCandidates(stored);
      if (list.length >= MAX_RETAINED_CANDIDATES) return undefined;
      for (const candidate of list) values.set(`${candidate.kind}\u0000${candidate.value}`, candidate);
    }
    return contentRevision(session_id) === revision ? [...values.values()] : undefined;
  };

  const harvestPiiSources = async (
    input: {
      readonly session_id: string;
      readonly after?: ChatRecallSourceCursor;
      /** D-213 §3.8 — inclusive upper bound for a JOIN prefix read. */
      readonly until?: ChatRecallSourceCursor;
      readonly max_rows: number;
      readonly max_bytes: number;
      readonly max_candidates: number;
      readonly max_ms?: number;
    },
  ): Promise<ChatPiiSourceHarvest> => {
    const startedAt = Date.now();
    const boundedPositiveInteger = (
      value: number,
      ceiling: number,
    ): number => Number.isFinite(value)
      ? Math.max(1, Math.min(Math.floor(value), ceiling))
      : 1;
    const maxMs = Math.max(
      1,
      boundedPositiveInteger(input.max_ms ?? 250, 250),
    );
    reconcileAbandonedPending(input.session_id);
    const maxRows = boundedPositiveInteger(input.max_rows, 256);
    const maxBytes = boundedPositiveInteger(input.max_bytes, 1_048_576);
    const maxCandidates = boundedPositiveInteger(input.max_candidates, 1_024);
    const revisionBefore = contentRevision(input.session_id);
    const after =
      input.after !== undefined
      && Number.isFinite(input.after.ts)
      && typeof input.after.message_id === 'string'
      && input.after.message_id.length > 0
        ? input.after
        : undefined;
    const until =
      input.until !== undefined
      && Number.isFinite(input.until.ts)
      && typeof input.until.message_id === 'string'
      && input.until.message_id.length > 0
        ? input.until
        : undefined;
    const rawRows = harvestPiiSourceRowsStmt.all({
      session_id: input.session_id,
      row_eligibility:
        CHAT_MESSAGE_RECALL_ELIGIBILITY.OWNER_AUTHENTICATED_CHAT,
      after_ts: after?.ts ?? null,
      after_message_id: after?.message_id ?? null,
      until_ts: until?.ts ?? null,
      until_message_id: until?.message_id ?? null,
      limit: maxRows + 1,
    }) as Array<Pick<
      MessageRow,
      | 'message_id'
      | 'session_id'
      | 'role'
      | 'ts'
      | 'content_encrypted'
      | 'candidates_encrypted'
      | 'source_lifecycle'
    >>;
    let partial = rawRows.length > maxRows;
    let decryptedRows = 0;
    let decryptedBytes = 0;
    const counted = new Set<string>();
    const rows: ChatPiiSourceRow[] = [];
    let lastAdvanced:
      | Pick<MessageRow, 'message_id' | 'ts'>
      | undefined;
    let stoppedBeforeRow = false;

    for (const row of rawRows.slice(0, maxRows)) {
      const rowByteStart = decryptedBytes;
      if (Date.now() - startedAt >= maxMs) {
        partial = true;
        stoppedBeforeRow = true;
        break;
      }
      if (row.source_lifecycle === 'pending') {
        partial = true;
        lastAdvanced = row;
        continue;
      }
      if (
        row.source_lifecycle !== 'finalized'
        && row.source_lifecycle !== 'failed'
      ) {
        partial = true;
        lastAdvanced = row;
        continue;
      }
      try {
        const contentStoredBytes = chatStoredPlaintextBytes(
          row.content_encrypted,
          getKey !== undefined,
        );
        if (decryptedBytes + contentStoredBytes > maxBytes) {
          partial = true;
          // A row that cannot fit even into an otherwise-empty pass can never
          // become readable under this ceiling; advance past it so it cannot
          // starve every later source forever. A row that merely does not fit
          // the remaining budget is retried at the start of the next page.
          if (contentStoredBytes > maxBytes) {
            lastAdvanced = row;
            continue;
          }
          stoppedBeforeRow = true;
          break;
        }
        const storedContent = await decodeChatContentFromStorage(
          row.content_encrypted,
          { session_id: row.session_id, message_id: row.message_id },
          getKey,
        );
        decryptedRows += 1;
        const contentBytes = new TextEncoder().encode(storedContent).byteLength;
        if (decryptedBytes + contentBytes > maxBytes) {
          partial = true;
          if (contentBytes > maxBytes) {
            lastAdvanced = row;
            continue;
          }
          stoppedBeforeRow = true;
          break;
        }
        decryptedBytes += contentBytes;
        // The query says which roles are read. A second list here still left tool rows out after
        // the query took them in (2026-09-04), so every chat with a tool call came back partial.
        if (!isChatMessageRole(row.role)) {
          throw new Error('chat-store: invalid harvest source role');
        }
        const content =
          decodeStoredPromptParts(storedContent, row.role).primary.text;
        let candidates: readonly RetainedAliasCandidate[] = [];
        if (row.source_lifecycle === 'finalized') {
          if (Date.now() - startedAt >= maxMs) {
            partial = true;
            break;
          }
          if (row.candidates_encrypted === null) {
            partial = true;
          } else {
            const candidateStoredBytes = chatStoredPlaintextBytes(
              row.candidates_encrypted,
              getKey !== undefined,
            );
            if (decryptedBytes + candidateStoredBytes > maxBytes) {
              partial = true;
              // Treat the whole split-column row as the unit of progress. Two
              // individually valid fields can still exceed the per-pass cap in
              // combination; retrying that row at an empty frontier would then
              // stop forever and starve every later row.
              const contentBytesForRow = decryptedBytes - rowByteStart;
              if (contentBytesForRow + candidateStoredBytes > maxBytes) {
                lastAdvanced = row;
                continue;
              }
              stoppedBeforeRow = true;
              break;
            }
            const storedCandidates = await decodeChatMessageFieldFromStorage(
              row.candidates_encrypted,
              'candidates',
              { session_id: row.session_id, message_id: row.message_id },
              getKey,
            );
            const candidateBytes =
              new TextEncoder().encode(storedCandidates).byteLength;
            if (decryptedBytes + candidateBytes > maxBytes) {
              partial = true;
              const contentBytesForRow = decryptedBytes - rowByteStart;
              if (contentBytesForRow + candidateBytes > maxBytes) {
                lastAdvanced = row;
                continue;
              }
              stoppedBeforeRow = true;
              break;
            }
            decryptedBytes += candidateBytes;
            // Every row of a turn carries the turn's own list, its tool rows too, so a value
            // counts once: a few contacts over some tool calls would otherwise use up the limit.
            candidates = decodeRetainedAliasCandidates(storedCandidates).filter((candidate) => {
              const key = `${candidate.kind}\u0000${candidate.value}`;
              if (counted.has(key)) return true;
              if (counted.size >= maxCandidates) {
                partial = true;
                return false;
              }
              counted.add(key);
              return true;
            });
          }
        }
        rows.push({
          message_id: row.message_id,
          content,
          candidates,
          source_lifecycle: row.source_lifecycle,
        });
        lastAdvanced = row;
      } catch (err) {
        if (err instanceof ChatVaultLockedError) throw err;
        partial = true;
        lastAdvanced = row;
      }
    }
    if (Date.now() - startedAt > maxMs) partial = true;
    const revisionAfter = contentRevision(input.session_id);
    if (revisionAfter !== revisionBefore) partial = true;
    const pageRows = rawRows.slice(0, maxRows);
    const lastPageRow = pageRows.at(-1);
    const hasMore =
      rawRows.length > maxRows
      || stoppedBeforeRow
      || (
        lastAdvanced !== undefined
        && lastPageRow !== undefined
        && (
          lastAdvanced.ts !== lastPageRow.ts
          || lastAdvanced.message_id !== lastPageRow.message_id
        )
      );
    return {
      session_id: input.session_id,
      content_revision: revisionAfter,
      rows,
      partial,
      decrypted_rows: decryptedRows,
      decrypted_bytes: decryptedBytes,
      ...(hasMore && lastAdvanced !== undefined
        ? {
            next_cursor: {
              ts: lastAdvanced.ts,
              message_id: lastAdvanced.message_id,
            },
          }
        : {}),
    };
  };

  const decodeRecallSourceRow = async (
    row: RecallMessageRow,
  ): Promise<ChatRecallSourceRow> => {
    // ⛔ THE ROLE→KIND MAP HAS TO MOVE WITH THE SQL, and widening only the SQL
    //   is why the first cut of the tool-row slice returned nothing: the scan
    //   admitted `role: 'tool'`, this decoder threw on it, and every tool row
    //   came back `readable: false` — a silent empty result that reads exactly
    //   like "the corpus has nothing". Two filters, one question; the query is
    //   only half of it.
    const kind = row.role === 'assistant'
      ? 'assistant'
      : row.role === 'tool' ? 'tool' : 'user';
    try {
      if (
        row.role !== 'user' && row.role !== 'assistant' && row.role !== 'tool'
      ) {
        throw new Error('chat-store: invalid recall source role');
      }
      const stored = await decodeChatContentFromStorage(
        row.content_encrypted,
        { session_id: row.session_id, message_id: row.message_id },
        getKey,
      );
      const decoded = decodeStoredPromptParts(stored, row.role).primary.text;
      const content = row.role === 'tool' ? toolRowAsRead(decoded, row.ts) : decoded;
      return {
        readable: true,
        item_id: row.message_id,
        session_id: row.session_id,
        kind,
        timestamp: row.ts,
        content,
      };
    } catch {
      return {
        readable: false,
        item_id: row.message_id,
        session_id: row.session_id,
        kind,
        timestamp: row.ts,
      };
    }
  };

  const scanHistoryMessagesPage = async (input: {
    before?: ChatHistoryCursor;
    limit: number;
    session_ids?: readonly string[];
  }): Promise<ChatRecallSourcePage> => {
    const limit = Math.max(1, Math.min(Math.floor(input.limit), 256));
    // JSON membership avoids SQLite's parameter ceiling for a large history.
    // Selection precedes LIMIT and decryption; an empty selection never widens.
    if (input.session_ids?.length === 0) return { rows: [] };
    // Keep the ordered cursor scan. SQLite otherwise chooses the session/role
    // index and sorts the entire selected history again for every small page.
    const raw = (input.session_ids !== undefined
      ? db.prepare(`SELECT message_id, session_id, role, ts, content_encrypted FROM chat_messages
          INDEXED BY idx_chat_messages_history_search
          WHERE role IN ('user', 'assistant') AND session_id IN (SELECT value FROM json_each(@sessions))
          ${input.before ? 'AND (ts, message_id) < (@ts, @message_id)' : ''}
          ORDER BY ts DESC, message_id DESC LIMIT @limit`).all({
            sessions: JSON.stringify(input.session_ids), limit: limit + 1, ...(input.before ?? {}),
          })
      : input.before === undefined
      ? scanHistoryMessagesFirstStmt.all({ limit: limit + 1 })
      : scanHistoryMessagesStmt.all({ ...input.before, limit: limit + 1 })) as RecallMessageRow[];
    const page = raw.slice(0, limit);
    const last = page.at(-1);
    return {
      rows: await Promise.all(page.map(decodeRecallSourceRow)),
      ...(raw.length > limit && last
        ? { next_cursor: { ts: last.ts, message_id: last.message_id } }
        : {}),
    };
  };

  // D-348 §8 slice 0 — the owner's own turns, by the request records' scope (`evidenceScope`): the app's chat as
  // the owner, or a messenger turn whose own message came from the enrolled owner; under no contract; finished
  // (a turn still running has its owner's message `pending`). The owner's message is required to be typed by
  // them (`contributor: 'user'`), which a scheduled prompt's is not.
  const ownerTurnCallsSql = (after: boolean): string => `SELECT message_id, session_id, turn_id, ts, tool_calls_blob
    FROM chat_messages INDEXED BY idx_chat_messages_history_search
    WHERE role IN ('user', 'assistant') AND role = 'assistant'
      AND tool_calls_blob IS NOT NULL AND turn_id IS NOT NULL -- the join on the owner's message needs one too
      AND target_server = 'self' AND recall_contract_id IS NULL AND source_lifecycle = 'finalized'
      ${after ? 'AND (ts, message_id) > (@ts, @message_id)' : ''}
      AND EXISTS (SELECT 1 FROM chat_messages own WHERE own.session_id = chat_messages.session_id
        AND own.turn_id = chat_messages.turn_id AND own.role = 'user' AND own.contributor = 'user'
        AND own.recall_contract_id IS NULL AND own.source_lifecycle = 'finalized'
        AND own.recall_eligibility IN ('chat:owner_authenticated', 'messenger:owner_verified'))
    ORDER BY ts, message_id LIMIT @limit`;
  const ownerTurnCallsFirstStmt = db.prepare(ownerTurnCallsSql(false));
  const ownerTurnCallsAfterStmt = db.prepare(ownerTurnCallsSql(true));
  // Served by the partial index `idx_chat_messages_pending_source`, which holds only the few rows in flight.
  const oldestPendingSourceStmt = db.prepare(
    `SELECT MIN(ts) AS ts FROM chat_messages WHERE source_lifecycle = 'pending' AND ts >= @since`);
  const scanOwnerTurnCalls = async (input: {
    readonly after?: ChatHistoryCursor;
    readonly settled?: { readonly pending_max_age_ms: number };
    readonly limit: number;
    readonly max_ms: number;
    readonly now?: () => number;
  }): Promise<OwnerTurnCallsPage> => {
    const limit = Math.max(1, Math.min(Math.floor(input.limit), OWNER_TURN_CALLS_MAX_ROWS));
    const maxMs = Math.max(0, Math.min(input.max_ms, OWNER_TURN_CALLS_MAX_MS));
    const now = input.now ?? Date.now;
    const started = now();
    // Read in the same synchronous run as the page below, so no turn can start or finish between them.
    const hold = input.settled === undefined ? undefined
      : (oldestPendingSourceStmt.get({ since: started - input.settled.pending_max_age_ms }) as { ts: number | null }).ts ?? undefined;
    const raw = (input.after === undefined
      ? ownerTurnCallsFirstStmt.all({ limit: limit + 1 })
      : ownerTurnCallsAfterStmt.all({ ts: input.after.ts, message_id: input.after.message_id, limit: limit + 1 })) as {
        message_id: string; session_id: string; turn_id: string; ts: number; tool_calls_blob: string;
      }[];
    const rows: OwnerTurnCallsRow[] = [];
    let unreadable = 0, inspected = 0, partial = false, held = false;
    for (const row of raw.slice(0, limit)) {
      if (hold !== undefined && row.ts >= hold) { held = true; break; }
      // The clock before every row but the first: each page moves the scan on by at least one.
      if (inspected > 0 && now() - started >= maxMs) { partial = true; break; }
      inspected++;
      let calls: ChatToolCall[] | undefined;
      try {
        calls = parseToolCalls(await decodeChatMessageFieldFromStorage(row.tool_calls_blob, 'tool_calls',
          { session_id: row.session_id, message_id: row.message_id }, getKey));
      } catch (err) {
        if (err instanceof ChatVaultLockedError) throw err;
        calls = undefined;
      }
      if (calls === undefined) { unreadable++; continue; }
      rows.push({ session_id: row.session_id, turn_id: row.turn_id, message_id: row.message_id, ts: row.ts, calls });
    }
    const last = raw[inspected - 1];
    const more = partial || (!held && raw.length > limit);
    return {
      rows,
      ...(more && last ? { next: { ts: last.ts, message_id: last.message_id } } : {}),
      ...(last ? { through: { ts: last.ts, message_id: last.message_id } } : {}),
      partial,
      unreadable,
    };
  };

  const listRecallableToolPointers = async (
    input: ChatRecallCorpusSelector & {
      readonly exclude_turn_id?: string | null;
      readonly limit: number;
    },
  ): Promise<ReadonlyArray<ChatRecallableToolPointer>> => {
    assertRecallCorpusSelector(input);
    const raw = listToolPointersStmt.all({
      row_eligibility: input.row_eligibility,
      recall_contract_id: input.recall_contract_id,
      tool_session_id: input.tool_session_id,
      exclude_turn_id: input.exclude_turn_id ?? null,
      limit: Math.max(1, Math.min(Math.floor(input.limit), 32)),
    }) as Array<RecallMessageRow & { turn_id: string | null }>;
    const decoded = await Promise.all(raw.map(async (row) => {
      const source = await decodeRecallSourceRow(row);
      // An unreadable row is DROPPED, never pointed at. A pointer is a promise
      // that the content can be fetched; one we could not read ourselves is a
      // promise we already know is broken.
      return source.readable
        ? {
            item_id: source.item_id,
            content: source.content,
            turn_id: row.turn_id,
            ts: row.ts,
          }
        : undefined;
    }));
    return decoded.filter((d): d is ChatRecallableToolPointer => d !== undefined);
  };

  const scanRecallMessagesPage = async (
    input: ChatRecallCorpusSelector & {
      readonly after?: ChatRecallSourceCursor;
      readonly limit: number;
    },
  ): Promise<ChatRecallSourcePage> => {
    assertRecallCorpusSelector(input);
    const limit = Math.max(1, Math.min(Math.floor(input.limit), 256));
    const raw = scanRecallMessagesStmt.all({
      row_eligibility: input.row_eligibility,
      recall_contract_id: input.recall_contract_id,
      tool_session_id: input.tool_session_id,
      after_ts: input.after?.ts ?? null,
      after_message_id: input.after?.message_id ?? null,
      limit: limit + 1,
    }) as RecallMessageRow[];
    const hasMore = raw.length > limit;
    const pageRows = hasMore ? raw.slice(0, limit) : raw;
    const rows = await Promise.all(pageRows.map(decodeRecallSourceRow));
    const last = pageRows.at(-1);
    return {
      rows,
      ...(hasMore && last
        ? {
            next_cursor: {
              ts: last.ts,
              message_id: last.message_id,
            },
          }
        : {}),
    };
  };

  const getRecallMessage = async (
    input: ChatRecallCorpusSelector & { readonly item_id: string },
  ): Promise<ChatRecallSourceRow | null> => {
    assertRecallCorpusSelector(input);
    const row = getRecallMessageStmt.get({
      row_eligibility: input.row_eligibility,
      recall_contract_id: input.recall_contract_id,
      tool_session_id: input.tool_session_id,
      item_id: input.item_id,
    }) as RecallMessageRow | undefined;
    return row ? decodeRecallSourceRow(row) : null;
  };

  /** The paired half of a two-event tool call, or `[]`.
   *
   *  ⛔ SCOPED, like every other recall read. See `recallPairStmt`. */
  const getRecallPair = async (
    input: ChatRecallCorpusSelector & { readonly item_id: string },
  ): Promise<ChatRecallSourceRow[]> => {
    assertRecallCorpusSelector(input);
    const key = recallPairKeyStmt.get({ item_id: input.item_id }) as
      | { pair_id: string | null }
      | undefined;
    if (!key?.pair_id) return [];
    const rows = recallPairStmt.all({
      row_eligibility: input.row_eligibility,
      recall_contract_id: input.recall_contract_id,
      tool_session_id: input.tool_session_id,
      pair_id: key.pair_id,
      item_id: input.item_id,
      limit: 4,
    }) as RecallMessageRow[];
    return Promise.all(rows.map(decodeRecallSourceRow));
  };

  const getRecallNeighbours = async (
    input: ChatRecallCorpusSelector & {
      readonly item_id: string;
      readonly next?: number;
      readonly prev?: number;
    },
  ): Promise<ChatRecallSourceRow[]> => {
    assertRecallCorpusSelector(input);
    const anchor = getRecallMessageStmt.get({
      row_eligibility: input.row_eligibility,
      recall_contract_id: input.recall_contract_id,
      tool_session_id: input.tool_session_id,
      item_id: input.item_id,
    }) as RecallMessageRow | undefined;
    if (!anchor) return [];
    const out: RecallMessageRow[] = [];
    const take = (stmt: typeof recallNeighboursNextStmt, limit: number): void => {
      if (limit <= 0) return;
      out.push(...stmt.all({
        row_eligibility: input.row_eligibility,
        recall_contract_id: input.recall_contract_id,
        tool_session_id: input.tool_session_id,
        session_id: anchor.session_id,
        ts: anchor.ts,
        limit,
      }) as RecallMessageRow[]);
    };
    take(recallNeighboursNextStmt, Math.min(10, Math.floor(input.next ?? 0)));
    take(recallNeighboursPrevStmt, Math.min(10, Math.floor(input.prev ?? 0)));
    // `decodeRecallSourceRow` is async (it decrypts), so this must await.
    return Promise.all(out.map(decodeRecallSourceRow));
  };

  const setDataDiagnosisResolution = async (
    session_id: string,
    message_id: string,
    resolution: ChatDataDiagnosisResolution,
  ): Promise<ChatMessage | null> => {
    const row = getMessageStmt.get({ session_id, message_id }) as
      | MessageRow
      | undefined;
    if (row === undefined) return null;
    const diagnosis = parseDataDiagnosis(row.metadata_blob);
    if (
      row.role !== 'assistant'
      || diagnosis?.intent !== 'safe_check'
    ) return null;
    const metadata = parseMessageMetadataObject(row.metadata_blob);
    const current = parseDataDiagnosisResolution(row.metadata_blob);
    const persistedResolution: ChatDataDiagnosisResolution =
      current?.status === resolution.status
        ? current
        : {
            status: resolution.status,
            // This is the final serialization point. Close the
            // same-millisecond race between two handlers that both read the
            // previous closure before either write reaches the store.
            resolved_at: Math.max(
              resolution.resolved_at,
              (current?.resolved_at ?? -1) + 1,
            ),
          };
    metadata.data_diagnosis_resolution = persistedResolution;
    const metadata_blob = JSON.stringify(metadata);
    const info = setMessageMetadataStmt.run({
      session_id,
      message_id,
      metadata_blob,
    });
    if (info.changes === 0) return null;
    return messageFromRow({ ...row, metadata_blob }, getKey);
  };

  const appendEgress = async (
    session_id: string,
    message_id: string,
    packets: ReadonlyArray<ChatEgressPacket>,
  ): Promise<void> => {
    for (const p of packets) {
      const prompt_encrypted = await encodeChatContentForStorage(
        p.prompt,
        { session_id, message_id },
        getKey,
      );
      insertEgressStmt.run({
        session_id,
        message_id,
        call_index: p.call_index,
        prompt_encrypted,
        model_id: p.model_id,
        provider: p.provider ?? null,
        answered_model_id: p.answered_model_id ?? null,
        ts: p.ts,
      });
    }
  };

  const getEgress = async (
    session_id: string,
    message_id: string,
    call_index?: number,
  ): Promise<ChatEgressPacket[]> => {
    const rows = getEgressStmt.all({ session_id, message_id, call_index: call_index ?? null }) as EgressRow[];
    return Promise.all(rows.map(async (row) => ({
      ...egressCallFromRow(row),
      prompt: await decodeChatContentFromStorage(
        row.prompt_encrypted,
        { session_id, message_id },
        getKey,
      ),
    })));
  };

  return {
    createSession,
    ...(getKey ? { savedDrafts: createChatSavedDraftStore(db, getKey) } : {}),
    toolCalls: createChatToolCallStore(db, appendMessage),
    failToolCallSources: (session_id, turn_id) => {
      const pending = db.prepare(`SELECT message_id FROM chat_messages
        WHERE session_id = ? AND turn_id = ? AND role = 'tool'
          AND source_lifecycle = 'pending'`).all(session_id, turn_id) as Array<{ message_id: string }>;
      for (const row of pending) failMessageSource(session_id, row.message_id);
    },
    getSession,
    canBranchFromSession,
    branchSession,
    listSessions,
    listSessionsPage,
    setPicker,
    setModelPref,
    clearModelPref,
    getDefaultModelPref,
    getDefaultModelSourceId,
    setDefaultModelSourceId,
    getRollingBriefEnabled,
    setRollingBriefEnabled,
    getInstallOffersEnabled,
    setInstallOffersEnabled,
    readSessionBrief,
    writeSessionBrief,
    deleteSessionBrief,
    sessionBriefSavedAt,
    readMailWorkEvidence,
    writeMailWorkEvidence,
    deleteMailWorkEvidence,
    readSessionCarry,
    writeSessionCarry,
    deleteSessionCarry,
    readStatementsFoldedAt,
    markStatementsFolded,
    setTitle,
    setArchived,
    bumpSessionLastActiveAt,
    deleteSession,
    appendMessage,
    retainTurnAttachments: (session, turn, attachments) => db.transaction(() => {
      const prepared = attachmentLifecycle.prepare(attachments);
      attachmentLifecycle.bind('queue', turn, session, prepared);
      return prepared.files.length ? prepared.files.map(f => f.attachment) : [...attachments];
    }).immediate(),
    listMessages,
    readRequestEvidenceWindow,
    listMessagePage,
    scanHistoryMessagesPage,
    scanOwnerTurnCalls,
    markSessionSeen,
    listRecentConversational,
    finalizeMessageSource,
    failMessageSource,
    harvestPiiSources,
    readAliasCandidates,
    listRecallableToolPointers,
    scanRecallMessagesPage,
    getRecallMessage,
    getRecallPair,
    getRecallNeighbours,
    setDataDiagnosisResolution,
    appendEgress,
    listEgress: (session_id, message_id) =>
      (listEgressStmt.all({ session_id, message_id }) as EgressCallRow[]).map(egressCallFromRow),
    getEgress,
  };
};
