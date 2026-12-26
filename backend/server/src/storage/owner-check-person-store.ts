/** D-410 ruling 16, part 5c — A COLLEAGUE'S YES: the asks a check whose evidence is a person makes, and their answers
 *  (spec §3.8: "Recued asks a colleague the owner names, and their yes is the evidence. The action waits for it as it
 *  waits for an ask (§4), and their no refuses it").
 *
 *  One ask per action the gate held for a check: its run, step, op and arguments (their hash), as the gate names it. The
 *  gate reads the newest ask for its check and action at each call, so the store holds no authority of its own: a yes
 *  is only ever read back by the gate, which vouches with it once (the evidence ledger), for that action alone.
 *
 *  ⛔ THE FIRST ANSWER DECIDES, FROM ONE OF THE PEOPLE NAMED, WHILE THE ASK IS OPEN. A second answer, one from anyone
 *  else, one from an address the action is for, or one after the ask's time, changes nothing. Who sent it is the
 *  caller's to prove (5c-2: the reply's own sender authentication, read as D-158 reads the owner's); this store only
 *  keeps what was proven.
 *
 *  ⚠ A HOLD IS RECORDED BEFORE ITS ANCHOR, as a peer question's delivery plan is staged before its own: the ask is
 *  durable state, not delivery, and an anchor without it would be a hold nobody can answer. One whose anchor never
 *  lands is cancelled; one left pending past its time is expired by the sweep, which continues its run so the gate
 *  refuses the action, saying so.
 *
 *  ⛔ A QUESTION IS NO SILENCE (the owner, 2026-12-25). A colleague who wrote back "Why 400? The contract says 350." was
 *  refused a day later as "got no answer". Once one of the people named wrote back something other than an answer
 *  (`wrote_back_at`), a hold's ask has no time limit: one of them answers, or the owner stops waiting. */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  OWNER_CHECK_PERSON_ASK_PREFIX, isOneOfAddresses,
  type OwnerCheckPersonActionRow, type OwnerCheckPersonAnswer, type OwnerCheckPersonHold, type OwnerCheckPersonUnreadReply,
  type OwnerCheckPersonWait,
} from '@recued/contracts';

const TABLE = 'owner_check_person_asks';

/** D-410 ruling 16, part 5c-3 — a hold's open ask as Approvals and the run's page show it. */
export const personWaitOf = (ask: OwnerCheckPersonAsk): OwnerCheckPersonWait => ({
  ask_id: ask.ask_id, run_id: ask.run_id, ingredient_id: ask.ingredient_id, operation_id: ask.operation_id,
  check_id: ask.check_id, name: ask.name, from: ask.from, details: ask.details, asked_at: ask.asked_at,
  expires_at: ask.expires_at, delivered: ask.delivered,
  ...(ask.delivery_error !== undefined ? { delivery_error: ask.delivery_error } : {}),
  ...(ask.unread_reply !== undefined ? { unread_reply: ask.unread_reply } : {}),
  ...(ask.wrote_back_at !== undefined ? { wrote_back_at: ask.wrote_back_at } : {}),
  ...(ask.reminded_at !== undefined ? { reminded_at: ask.reminded_at } : {}),
});

/** Until when an ask waits for a reply; undefined once one of its people wrote back, as it has no time limit then. */
export const personAskWaitsUntil = (ask: Pick<OwnerCheckPersonAsk, 'expires_at' | 'wrote_back_at'>): number | undefined =>
  (ask.wrote_back_at === undefined ? ask.expires_at : undefined);

/** Whether an ask nobody answered is past its time. */
const lapsed = (ask: Pick<OwnerCheckPersonAsk, 'expires_at' | 'wrote_back_at'>, at: number): boolean => {
  const until = personAskWaitsUntil(ask);
  return until !== undefined && at >= until;
};
const HOUR_MS = 3_600_000;

/** `withdrawn` (part 5c-3): the owner stopped waiting, so its run, once continued, is refused. */
export type OwnerCheckPersonAskState = 'pending' | 'yes' | 'no' | 'expired' | 'cancelled' | 'withdrawn';

export interface OwnerCheckPersonAsk {
  readonly ask_id: string;
  readonly ingredient_id: string;
  readonly operation_id: string;
  readonly connection_name: string;
  readonly check_id: string;
  /** The check's name, as the ask says it. */
  readonly name: string;
  readonly from: readonly string[];
  readonly counterparty: readonly string[];
  readonly action: string;
  /** The hold that waits for the answer: the run, its step, and the checkpoint its anchor names. */
  readonly run_id: string;
  readonly gated_step_id: string;
  readonly checkpoint_id: string;
  readonly asked_at: number;
  readonly expires_at: number;
  readonly state: OwnerCheckPersonAskState;
  readonly answered_by?: string;
  readonly answered_at?: number;
  /** Part 5c-2 — the action in words, as the colleague's email says it. */
  readonly details: readonly OwnerCheckPersonActionRow[];
  /** Part 5c-2 — whom the ask has been emailed to, each address once, and why the last try failed, if it did. */
  readonly delivered: readonly string[];
  readonly delivery_error?: string;
  /** Part 5c-3 — a hold's ask, or a test ask: one to one colleague in a round the owner sent to prove the whole path
   *  (their address, their domain's DMARC, the mailbox), for the check as it was written (`definition_hash`). A test
   *  ask holds no run. */
  readonly kind: 'hold' | 'test';
  readonly test_round?: string;
  readonly definition_hash?: string;
  /** Their latest reply that named no answer, while the ask is open (`noteUnreadReply`). */
  readonly unread_reply?: OwnerCheckPersonUnreadReply;
  /** When one of them first wrote back something other than an answer: a hold's ask has no time limit since. */
  readonly wrote_back_at?: number;
  /** D-410 ruling 22, slice 1c — when the owner last reminded them (`noteReminder`). */
  readonly reminded_at?: number;
  /** D-410 ruling 23, step 23f — each address's email's Message-ID, so what follows to them goes in its thread. */
  readonly sent_ids?: Readonly<Record<string, string>>;
  /** D-410 ruling 23, step 23f — the knot of a newer version that replaced its hold (§20.4); it reads cancelled. */
  readonly replaced_by?: string;
  /** D-410 ruling 23, step 23f — its run's branch replaced an earlier version's hold at its step, which started then:
   *  its email says it replaces that request. */
  readonly replaces_at?: number;
  /** D-410 ruling 23, step 23f — the colleagues whose reply after the replacement was answered, each once. */
  readonly replaced_replied?: readonly string[];
}

/** D-410 ruling 22, slice 1c — a reminder, noted before its emails go: `noted`, with the ask and the reminder it
 *  replaced, or why not. */
export type OwnerCheckPersonReminderNote =
  | { readonly kind: 'noted'; readonly ask: OwnerCheckPersonAsk; readonly at: number; readonly previous?: number }
  | { readonly kind: 'too_soon'; readonly next_at: number }
  | { readonly kind: 'not_emailed' }
  | { readonly kind: 'not_open' };

/** What became of an answer. Only `answered` changed anything. */
export type OwnerCheckPersonAnswerOutcome =
  | { readonly kind: 'answered'; readonly ask: OwnerCheckPersonAsk }
  | { readonly kind: 'unknown' }
  /** Answered already, past its time, or cancelled: the answer it has stands. */
  | { readonly kind: 'closed'; readonly ask: OwnerCheckPersonAsk }
  /** Not one of the people named, or one the action is for. */
  | { readonly kind: 'not_theirs'; readonly ask: OwnerCheckPersonAsk };

export interface OwnerCheckPersonAskStore {
  /** The gate's question: the newest ask for this check and action, and what it says. Pending past its time reads
   *  expired; a cancelled one reads as none, so a hold that comes back asks again. */
  answerFor(input: {
    readonly ingredient_id: string; readonly operation_id: string; readonly connection_name: string;
    readonly check_id: string; readonly action: string;
  }): OwnerCheckPersonAnswer;
  /** Part 5c-3 — the owner stopped waiting (Approvals' Cancel): a hold's open ask is withdrawn, so its run, once
   *  continued, is refused, and a late reply answers nothing. Undefined when it no longer waits. */
  withdraw(ask_id: string): OwnerCheckPersonAsk | undefined;
  /** Part 5c-3 — the holds still waiting for an answer in time, oldest first. */
  waiting(): OwnerCheckPersonAsk[];
  /** Part 5c-3 — the newest hold a run waits on, when it waits on one. */
  waitingFor(run_id: string): OwnerCheckPersonAsk | undefined;
  /** A run waits on this check for this action: its open ask, pointed at this hold, or a new one. */
  hold(input: OwnerCheckPersonHold & {
    readonly run_id: string; readonly gated_step_id: string; readonly checkpoint_id: string;
    /** D-410 ruling 23, step 23f — its run's branch replaced an earlier version's hold at its step, started then. */
    readonly replaces_at?: number;
  }): OwnerCheckPersonAsk;
  /** A colleague's answer, from an address the caller proved. */
  answer(input: { readonly ask_id: string; readonly by: string; readonly answer: 'yes' | 'no' }): OwnerCheckPersonAnswerOutcome;
  /** The open asks past their time, now expired. Each has a run to continue, so the gate refuses its action. */
  expireDue(): OwnerCheckPersonAsk[];
  /** Close the open ask of a hold that never became durable, or that ended without it. */
  cancelForCheckpoint(checkpoint_id: string): void;
  /** D-410 ruling 23, step 23f — close the open ask of a hold a newer version replaced (§20.4), naming what replaced
   *  it: an answer after counts for nothing, and its colleagues are told. The asks it closed. */
  replaceForCheckpoint(checkpoint_id: string, replaced_by: string): OwnerCheckPersonAsk[];
  /** D-410 ruling 23, step 23f — note that a colleague's reply to a replaced hold was answered: true the first time
   *  only, so an auto-reply to the answer is never answered again. */
  noteReplacedReply(ask_id: string, address: string): boolean;
  get(ask_id: string): OwnerCheckPersonAsk | undefined;
  /** THE RUN IT HOLDS CONTINUES ONCE. Its answer's continuation, as `resumePeerHold` reads a peer question's journal:
   *  the hold the ask is for, and the claim that lets one process continue it (`claimed`), refuses every other
   *  (`already_claimed`), and refuses an ask still open (`not_open`). */
  getDelivery(ask_id: string): { readonly run_id: string; readonly gated_step_id: string; readonly checkpoint_id: string } | null;
  claimContinuation(ask_id: string, checkpoint_id: string): 'claimed' | 'already_claimed' | 'not_open';
  /** Its continuation is done with, whatever came of it (continued, or its run had moved on). */
  markContinued(ask_id: string): void;
  /** Asks answered or expired at or before `before` whose run was not continued: each is continued again. */
  toContinue(before: number): OwnerCheckPersonAsk[];
  /** Part 5c-2 — the open asks made at or before `before` that someone they name has not been emailed yet. */
  toDeliver(before: number): OwnerCheckPersonAsk[];
  /** It was emailed to this address, in the email whose Message-ID is `message_id` when the mailbox said it. */
  markDelivered(ask_id: string, address: string, message_id?: string): void;
  /** Why emailing it failed, kept for the next try and for the owner. */
  markDeliveryFailed(ask_id: string, error: string): void;
  /** A proven reply that named no answer, kept (the latest only) while the ask is open, for the owner to see; its text
   *  bounded. A hold's ask has no time limit from then on (`wrote_back_at`); a practice's keeps its own, as it holds
   *  nothing. ⛔ An `automatic` one (out of office) is nobody's word: it leaves the time limit, and never takes the place
   *  of what they wrote. False when nothing was kept: the ask is not open (a reply after the answer or the lapse changes
   *  nothing), or an automatic one came after their own. */
  noteUnreadReply(ask_id: string, reply: OwnerCheckPersonUnreadReply, opts?: { readonly automatic?: boolean }): boolean;
  /** D-410 ruling 22, slice 1c — note the owner's reminder of a hold's open ask, before its emails go, so two cannot go
   *  at once: not before `after_ms` since its first email or the last reminder, and only once it reached someone. */
  noteReminder(ask_id: string, after_ms: number): OwnerCheckPersonReminderNote;
  /** Take back a reminder none of whose emails went (`noted_at` is still the last), so it can be tried again at once. */
  undoReminder(ask_id: string, noted_at: number, previous?: number): void;
  /** Part 5c-3 — a test ask to each colleague a check names, in one new round; an open round before it closes. */
  startTest(input: Omit<OwnerCheckPersonHold, 'action' | 'counterparty'> & { readonly definition_hash: string }): OwnerCheckPersonAsk[];
  /** A round of a check's test asks, one per colleague; empty when the check has no round of that name. */
  testRound(ingredient_id: string, operation_id: string, check_id: string, test_round: string): OwnerCheckPersonAsk[];
}

interface Row {
  ask_id: string; ingredient_id: string; operation_id: string; connection_name: string; check_id: string; action: string;
  name: string; from_json: string; counterparty_json: string; run_id: string; gated_step_id: string; checkpoint_id: string;
  asked_at: number; expires_at: number; state: string; answered_by: string | null; answered_at: number | null;
  details_json: string | null; delivered_json: string | null; delivery_error: string | null;
  kind: string | null; test_round: string | null; definition_hash: string | null;
  unread_reply_json: string | null; wrote_back_at?: number | null; reminded_at?: number | null;
  sent_ids_json?: string | null; replaced_by?: string | null; replaces_at?: number | null;
  replaced_replied_json?: string | null;
}

const rowsOf = (json: string | null): OwnerCheckPersonActionRow[] => {
  try {
    const parsed: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(parsed) ? parsed.flatMap((row) => (row !== null && typeof row === 'object'
      && typeof (row as { label?: unknown }).label === 'string' && typeof (row as { value?: unknown }).value === 'string'
      ? [{ label: (row as { label: string }).label, value: (row as { value: string }).value }] : [])) : [];
  } catch { return []; }
};

const list = (json: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : [];
  } catch { return []; }
};

const STATES: ReadonlySet<string> = new Set(['pending', 'yes', 'no', 'expired', 'cancelled', 'withdrawn']);

/** A reply's text is the owner's to read, not a record: bounded. */
const UNREAD_REPLY_MAX = 500;
const unreadReplyOf = (json: string | null | undefined): { unread_reply?: OwnerCheckPersonUnreadReply } => {
  if (typeof json !== 'string') return {};
  try {
    const parsed = JSON.parse(json) as Partial<OwnerCheckPersonUnreadReply> | null;
    return parsed !== null && typeof parsed.by === 'string' && typeof parsed.at === 'number' && typeof parsed.text === 'string'
      ? { unread_reply: { by: parsed.by, at: parsed.at, text: parsed.text } } : {};
  } catch { return {}; }
};

/** Each address's Message-ID, as kept: only text for text. */
const sentIdsOf = (json: string | null | undefined): { sent_ids?: Readonly<Record<string, string>> } => {
  if (typeof json !== 'string') return {};
  try {
    const parsed = JSON.parse(json) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const ids = Object.fromEntries(Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0));
    return Object.keys(ids).length > 0 ? { sent_ids: ids } : {};
  } catch { return {}; }
};

const askOf = (row: Row): OwnerCheckPersonAsk => ({
  ask_id: row.ask_id, ingredient_id: row.ingredient_id, operation_id: row.operation_id,
  connection_name: row.connection_name, check_id: row.check_id, name: row.name, from: list(row.from_json),
  counterparty: list(row.counterparty_json), action: row.action, run_id: row.run_id, gated_step_id: row.gated_step_id,
  checkpoint_id: row.checkpoint_id, asked_at: row.asked_at, expires_at: row.expires_at,
  // A state this code does not know vouches for nothing: read as cancelled, which asks again.
  state: (STATES.has(row.state) ? row.state : 'cancelled') as OwnerCheckPersonAskState,
  ...(row.answered_by !== null ? { answered_by: row.answered_by } : {}),
  ...(row.answered_at !== null ? { answered_at: row.answered_at } : {}),
  details: rowsOf(row.details_json),
  delivered: list(row.delivered_json ?? '[]'),
  ...(row.delivery_error !== null && row.delivery_error !== undefined ? { delivery_error: row.delivery_error } : {}),
  kind: row.kind === 'test' ? 'test' : 'hold',
  ...(typeof row.test_round === 'string' ? { test_round: row.test_round } : {}),
  ...(typeof row.definition_hash === 'string' ? { definition_hash: row.definition_hash } : {}),
  ...unreadReplyOf(row.unread_reply_json),
  ...(typeof row.wrote_back_at === 'number' ? { wrote_back_at: row.wrote_back_at } : {}),
  ...(typeof row.reminded_at === 'number' ? { reminded_at: row.reminded_at } : {}),
  ...sentIdsOf(row.sent_ids_json),
  ...(typeof row.replaced_by === 'string' ? { replaced_by: row.replaced_by } : {}),
  ...(typeof row.replaces_at === 'number' ? { replaces_at: row.replaces_at } : {}),
  ...(typeof row.replaced_replied_json === 'string' ? { replaced_replied: list(row.replaced_replied_json) } : {}),
});

export const createOwnerCheckPersonAskStore = (
  db: Database.Database, opts: { readonly now?: () => number } = {},
): OwnerCheckPersonAskStore => {
  const now = opts.now ?? Date.now;
  db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    ask_id TEXT PRIMARY KEY,
    ingredient_id TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    connection_name TEXT NOT NULL,
    check_id TEXT NOT NULL,
    action TEXT NOT NULL,
    name TEXT NOT NULL,
    from_json TEXT NOT NULL,
    counterparty_json TEXT NOT NULL,
    run_id TEXT NOT NULL,
    gated_step_id TEXT NOT NULL,
    checkpoint_id TEXT NOT NULL,
    asked_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    state TEXT NOT NULL,
    answered_by TEXT,
    answered_at INTEGER,
    closed_at INTEGER,
    continuation_claimed INTEGER NOT NULL DEFAULT 0,
    details_json TEXT NOT NULL DEFAULT '[]',
    delivered_json TEXT NOT NULL DEFAULT '[]',
    delivery_error TEXT,
    kind TEXT NOT NULL DEFAULT 'hold',
    test_round TEXT,
    definition_hash TEXT,
    unread_reply_json TEXT,
    wrote_back_at INTEGER,
    reminded_at INTEGER,
    sent_ids_json TEXT,
    replaced_by TEXT,
    replaces_at INTEGER,
    replaced_replied_json TEXT
  );
  CREATE INDEX IF NOT EXISTS ${TABLE}_action ON ${TABLE} (ingredient_id, operation_id, connection_name, check_id, action, asked_at);
  CREATE INDEX IF NOT EXISTS ${TABLE}_open ON ${TABLE} (state, expires_at);
  CREATE INDEX IF NOT EXISTS ${TABLE}_checkpoint ON ${TABLE} (checkpoint_id);
  CREATE INDEX IF NOT EXISTS ${TABLE}_continue ON ${TABLE} (continuation_claimed, closed_at);`);
  // Part 5c-2's columns, on a table part 5c-1 made.
  const columns = new Set((db.prepare(`PRAGMA table_info(${TABLE})`).all() as Array<{ name: string }>).map((column) => column.name));
  if (!columns.has('details_json')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN details_json TEXT NOT NULL DEFAULT '[]'`);
  if (!columns.has('delivered_json')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN delivered_json TEXT NOT NULL DEFAULT '[]'`);
  if (!columns.has('delivery_error')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN delivery_error TEXT`);
  // Part 5c-3's.
  if (!columns.has('kind')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN kind TEXT NOT NULL DEFAULT 'hold'`);
  if (!columns.has('test_round')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN test_round TEXT`);
  if (!columns.has('definition_hash')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN definition_hash TEXT`);
  // 2026-12-05: a reply that named no answer.
  if (!columns.has('unread_reply_json')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN unread_reply_json TEXT`);
  // 2026-12-25: when they first wrote back. An ask open at the update keeps the time limit it was asked with.
  if (!columns.has('wrote_back_at')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN wrote_back_at INTEGER`);
  // D-410 ruling 22, slice 1c: the owner's reminder.
  if (!columns.has('reminded_at')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN reminded_at INTEGER`);
  // D-410 ruling 23, step 23f: the thread each email began, and the replacement either way.
  if (!columns.has('sent_ids_json')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN sent_ids_json TEXT`);
  if (!columns.has('replaced_by')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN replaced_by TEXT`);
  if (!columns.has('replaces_at')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN replaces_at INTEGER`);
  if (!columns.has('replaced_replied_json')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN replaced_replied_json TEXT`);
  db.exec(`CREATE INDEX IF NOT EXISTS ${TABLE}_test ON ${TABLE} (ingredient_id, operation_id, check_id, kind, asked_at)`);
  // An open ask with time left, or with none to run out (`lapsed`, in SQL).
  const IN_TIME = '(wrote_back_at IS NOT NULL OR expires_at > ?)';
  // A hold's ask only: a test ask (part 5c-3) holds no run, and the gate's question never reads one.
  const newest = db.prepare(`SELECT * FROM ${TABLE} WHERE ingredient_id = ? AND operation_id = ? AND connection_name = ?
    AND check_id = ? AND action = ? AND kind = 'hold' ORDER BY asked_at DESC, rowid DESC LIMIT 1`);
  const byId = db.prepare(`SELECT * FROM ${TABLE} WHERE ask_id = ?`);
  const insert = db.prepare(`INSERT INTO ${TABLE} (ask_id, ingredient_id, operation_id, connection_name, check_id, action,
    name, from_json, counterparty_json, run_id, gated_step_id, checkpoint_id, asked_at, expires_at, state, details_json,
    replaces_at)
    VALUES (@ask_id, @ingredient_id, @operation_id, @connection_name, @check_id, @action, @name, @from_json,
    @counterparty_json, @run_id, @gated_step_id, @checkpoint_id, @asked_at, @expires_at, 'pending', @details_json,
    @replaces_at)`);
  // ⛔ By the ask's first time limit, whatever was written back: an address no email reaches is not tried for ever.
  const undelivered = db.prepare(`SELECT * FROM ${TABLE} WHERE state = 'pending' AND asked_at <= ? AND expires_at > ?
    ORDER BY asked_at LIMIT 100`);
  const delivered = db.prepare(`UPDATE ${TABLE} SET delivered_json = ?, sent_ids_json = ?, delivery_error = NULL
    WHERE ask_id = ?`);
  const insertTest = db.prepare(`INSERT INTO ${TABLE} (ask_id, ingredient_id, operation_id, connection_name, check_id, action,
    name, from_json, counterparty_json, run_id, gated_step_id, checkpoint_id, asked_at, expires_at, state, details_json, kind,
    test_round, definition_hash)
    VALUES (@ask_id, @ingredient_id, @operation_id, @connection_name, @check_id, @action, @name, @from_json, '[]', '', '', '',
    @asked_at, @expires_at, 'pending', @details_json, 'test', @test_round, @definition_hash)`);
  // An earlier round still open is closed by a new one: a late reply to it proves nothing now.
  const closeOpenTests = db.prepare(`UPDATE ${TABLE} SET state = 'cancelled', closed_at = ?, continuation_claimed = 1
    WHERE ingredient_id = ? AND operation_id = ? AND check_id = ? AND kind = 'test' AND state = 'pending'`);
  const roundRows = db.prepare(`SELECT * FROM ${TABLE} WHERE test_round = ? AND ingredient_id = ? AND operation_id = ?
    AND check_id = ? AND kind = 'test' ORDER BY rowid`);
  const deliveryFailed = db.prepare(`UPDATE ${TABLE} SET delivery_error = ? WHERE ask_id = ?`);
  const unreadReply = db.prepare(`UPDATE ${TABLE} SET unread_reply_json = ?,
    wrote_back_at = CASE WHEN kind = 'hold' THEN COALESCE(wrote_back_at, ?) END
    WHERE ask_id = ? AND state = 'pending' AND ${IN_TIME}`);
  const automaticReply = db.prepare(`UPDATE ${TABLE} SET unread_reply_json = ? WHERE ask_id = ? AND state = 'pending'
    AND wrote_back_at IS NULL AND expires_at > ?`);
  const remindAt = db.prepare(`UPDATE ${TABLE} SET reminded_at = ? WHERE ask_id = ? AND state = 'pending' AND kind = 'hold'`);
  const unremind = db.prepare(`UPDATE ${TABLE} SET reminded_at = ? WHERE ask_id = ? AND reminded_at = ?`);
  const repoint = db.prepare(`UPDATE ${TABLE} SET run_id = ?, gated_step_id = ?, checkpoint_id = ?
    WHERE ask_id = ? AND state = 'pending'`);
  const settle = db.prepare(`UPDATE ${TABLE} SET state = ?, answered_by = ?, answered_at = ?, closed_at = ?
    WHERE ask_id = ? AND state = 'pending'`);
  const expire = db.prepare(`UPDATE ${TABLE} SET state = 'expired', closed_at = ? WHERE ask_id = ? AND state = 'pending'`);
  const due = db.prepare(`SELECT * FROM ${TABLE} WHERE state = 'pending' AND NOT ${IN_TIME} ORDER BY expires_at`);
  const cancel = db.prepare(`UPDATE ${TABLE} SET state = 'cancelled', closed_at = ?, continuation_claimed = 1
    WHERE checkpoint_id = ? AND state = 'pending' AND kind = 'hold'`);
  const openOfCheckpoint = db.prepare(`SELECT ask_id FROM ${TABLE} WHERE checkpoint_id = ? AND state = 'pending'
    AND kind = 'hold'`);
  const replace = db.prepare(`UPDATE ${TABLE} SET state = 'cancelled', closed_at = ?, continuation_claimed = 1,
    replaced_by = ? WHERE ask_id = ? AND state = 'pending' AND kind = 'hold'`);
  const replacedReplied = db.prepare(`UPDATE ${TABLE} SET replaced_replied_json = ? WHERE ask_id = ?
    AND replaced_by IS NOT NULL`);
  // Only an ask that has its answer (or its time ran out) continues its run, and only the hold it names.
  const claim = db.prepare(`UPDATE ${TABLE} SET continuation_claimed = 1 WHERE ask_id = ? AND checkpoint_id = ?
    AND state IN ('yes', 'no', 'expired', 'withdrawn') AND continuation_claimed = 0`);
  const claimed = db.prepare(`SELECT continuation_claimed, state FROM ${TABLE} WHERE ask_id = ? AND checkpoint_id = ?`);
  const markDone = db.prepare(`UPDATE ${TABLE} SET continuation_claimed = 1 WHERE ask_id = ?`);
  const unfinished = db.prepare(`SELECT * FROM ${TABLE} WHERE continuation_claimed = 0
    AND state IN ('yes', 'no', 'expired', 'withdrawn') AND closed_at <= ? ORDER BY closed_at LIMIT 100`);
  // Part 5c-3 — only a hold's ask, and only while it waits: a test ask holds no run, and an answered one waits for nothing.
  const withdrawOpen = db.prepare(`UPDATE ${TABLE} SET state = 'withdrawn', closed_at = ? WHERE ask_id = ?
    AND state = 'pending' AND kind = 'hold'`);
  const openHolds = db.prepare(`SELECT * FROM ${TABLE} WHERE kind = 'hold' AND state = 'pending' AND ${IN_TIME}
    ORDER BY asked_at, rowid LIMIT 200`);
  const openHoldOfRun = db.prepare(`SELECT * FROM ${TABLE} WHERE kind = 'hold' AND state = 'pending' AND run_id = ?
    AND ${IN_TIME} ORDER BY asked_at DESC, rowid DESC LIMIT 1`);

  const read = (ask_id: string): OwnerCheckPersonAsk | undefined => {
    const row = byId.get(ask_id) as Row | undefined;
    return row === undefined ? undefined : askOf(row);
  };

  const hold = db.transaction((input: Parameters<OwnerCheckPersonAskStore['hold']>[0]): OwnerCheckPersonAsk => {
    const at = now();
    const open = newest.get(input.ingredient_id, input.operation_id, input.connection_name, input.check_id,
      input.action) as Row | undefined;
    if (open !== undefined && open.state === 'pending' && !lapsed(askOf(open), at)) {
      repoint.run(input.run_id, input.gated_step_id, input.checkpoint_id, open.ask_id);
      return read(open.ask_id)!;
    }
    const ask_id = `${OWNER_CHECK_PERSON_ASK_PREFIX}${randomUUID()}`;
    insert.run({
      ask_id, ingredient_id: input.ingredient_id, operation_id: input.operation_id,
      connection_name: input.connection_name, check_id: input.check_id, action: input.action, name: input.name,
      from_json: JSON.stringify(input.from), counterparty_json: JSON.stringify(input.counterparty), run_id: input.run_id,
      gated_step_id: input.gated_step_id, checkpoint_id: input.checkpoint_id, asked_at: at,
      expires_at: at + Math.max(1, input.within_hours) * HOUR_MS,
      details_json: JSON.stringify(input.details ?? []),
      replaces_at: typeof input.replaces_at === 'number' ? input.replaces_at : null,
    });
    return read(ask_id)!;
  });

  const answer = db.transaction((input: Parameters<OwnerCheckPersonAskStore['answer']>[0]): OwnerCheckPersonAnswerOutcome => {
    const row = byId.get(input.ask_id) as Row | undefined;
    if (row === undefined) return { kind: 'unknown' };
    const ask = askOf(row);
    if (ask.state !== 'pending') return { kind: 'closed', ask };
    const at = now();
    if (lapsed(ask, at)) {
      expire.run(at, ask.ask_id);
      return { kind: 'closed', ask: read(ask.ask_id)! };
    }
    // Only the people named, and never one the action is for: nobody vouches for an action toward themselves.
    if (!isOneOfAddresses(input.by, ask.from) || ask.counterparty.some((party) => isOneOfAddresses(party, [input.by]))) {
      return { kind: 'not_theirs', ask };
    }
    const changed = settle.run(input.answer, input.by.trim().toLowerCase(), at, at, ask.ask_id).changes;
    const after = read(ask.ask_id)!;
    return changed === 1 ? { kind: 'answered', ask: after } : { kind: 'closed', ask: after };
  });

  return {
    answerFor: (input) => {
      const row = newest.get(input.ingredient_id, input.operation_id, input.connection_name, input.check_id,
        input.action) as Row | undefined;
      if (row === undefined) return { state: 'none' };
      const ask = askOf(row);
      switch (ask.state) {
        case 'pending': return lapsed(ask, now()) ? { state: 'expired', ask_id: ask.ask_id } : { state: 'pending', ask_id: ask.ask_id };
        case 'yes': return { state: 'yes', ask_id: ask.ask_id, by: ask.answered_by ?? '' };
        case 'no': return { state: 'no', ask_id: ask.ask_id, by: ask.answered_by ?? '' };
        case 'expired': return { state: 'expired', ask_id: ask.ask_id };
        case 'withdrawn': return { state: 'withdrawn', ask_id: ask.ask_id };
        case 'cancelled': return { state: 'none' };
      }
    },
    withdraw: (ask_id) => (withdrawOpen.run(now(), ask_id).changes === 1 ? read(ask_id) : undefined),
    waiting: () => (openHolds.all(now()) as Row[]).map(askOf),
    waitingFor: (run_id) => {
      const row = openHoldOfRun.get(run_id, now()) as Row | undefined;
      return row === undefined ? undefined : askOf(row);
    },
    hold: (input) => hold(input),
    answer: (input) => answer(input),
    expireDue: () => {
      const at = now();
      const expired: OwnerCheckPersonAsk[] = [];
      for (const row of due.all(at) as Row[]) {
        if (expire.run(at, row.ask_id).changes === 1) expired.push(read(row.ask_id)!);
      }
      return expired;
    },
    cancelForCheckpoint: (checkpoint_id) => { cancel.run(now(), checkpoint_id); },
    replaceForCheckpoint: (checkpoint_id, replaced_by) => db.transaction((): OwnerCheckPersonAsk[] => {
      const at = now();
      return (openOfCheckpoint.all(checkpoint_id) as Array<{ ask_id: string }>)
        .filter((row) => replace.run(at, replaced_by, row.ask_id).changes === 1)
        .map((row) => read(row.ask_id)!);
    })(),
    noteReplacedReply: (ask_id, address) => db.transaction((): boolean => {
      const ask = read(ask_id);
      if (ask === undefined || ask.replaced_by === undefined) return false;
      const told = ask.replaced_replied ?? [];
      if (isOneOfAddresses(address, told)) return false;
      return replacedReplied.run(JSON.stringify([...told, address.trim().toLowerCase()]), ask_id).changes === 1;
    })(),
    get: read,
    getDelivery: (ask_id) => {
      const ask = read(ask_id);
      return ask === undefined ? null
        : { run_id: ask.run_id, gated_step_id: ask.gated_step_id, checkpoint_id: ask.checkpoint_id };
    },
    claimContinuation: (ask_id, checkpoint_id) => {
      if (ask_id === '' || checkpoint_id === '') return 'not_open';
      if (claim.run(ask_id, checkpoint_id).changes === 1) return 'claimed';
      const row = claimed.get(ask_id, checkpoint_id) as { continuation_claimed: number; state: string } | undefined;
      return row?.continuation_claimed === 1 ? 'already_claimed' : 'not_open';
    },
    markContinued: (ask_id) => { markDone.run(ask_id); },
    toContinue: (before) => (unfinished.all(before) as Row[]).map(askOf),
    toDeliver: (before) => (undelivered.all(before, now()) as Row[]).map(askOf)
      .filter((ask) => ask.from.some((address) => !isOneOfAddresses(address, ask.delivered))),
    markDelivered: (ask_id, address, message_id) => {
      const ask = read(ask_id);
      if (ask === undefined || isOneOfAddresses(address, ask.delivered)) return;
      const normal = address.trim().toLowerCase();
      const ids = { ...(ask.sent_ids ?? {}), ...(typeof message_id === 'string' && message_id.length > 0 ? { [normal]: message_id } : {}) };
      delivered.run(JSON.stringify([...ask.delivered, normal]), Object.keys(ids).length > 0 ? JSON.stringify(ids) : null, ask_id);
    },
    markDeliveryFailed: (ask_id, error) => { deliveryFailed.run(error.slice(0, 500), ask_id); },
    noteReminder: (ask_id, after_ms) => db.transaction((): OwnerCheckPersonReminderNote => {
      const at = now();
      const ask = read(ask_id);
      if (ask === undefined || ask.kind !== 'hold' || ask.state !== 'pending' || lapsed(ask, at)) return { kind: 'not_open' };
      if (ask.delivered.length === 0) return { kind: 'not_emailed' };
      const last = ask.reminded_at ?? ask.asked_at;
      // The hour keeps the owner from nagging them. They wrote since (2026-12-25): this goes on with them, at once.
      const wroteSince = ask.wrote_back_at !== undefined && (ask.unread_reply?.at ?? 0) > last;
      if (!wroteSince && at < last + after_ms) return { kind: 'too_soon', next_at: last + after_ms };
      remindAt.run(at, ask_id);
      return { kind: 'noted', ask: read(ask_id)!, at, ...(ask.reminded_at !== undefined ? { previous: ask.reminded_at } : {}) };
    })(),
    undoReminder: (ask_id, noted_at, previous) => { unremind.run(previous ?? null, ask_id, noted_at); },
    noteUnreadReply: (ask_id, reply, noted) => {
      const kept = JSON.stringify({ by: reply.by, at: reply.at,
        text: reply.text.length > UNREAD_REPLY_MAX ? `${reply.text.slice(0, UNREAD_REPLY_MAX - 1)}…` : reply.text });
      return (noted?.automatic === true ? automaticReply.run(kept, ask_id, now())
        : unreadReply.run(kept, reply.at, ask_id, now())).changes === 1;
    },
    startTest: (input) => db.transaction((): OwnerCheckPersonAsk[] => {
      const at = now();
      closeOpenTests.run(at, input.ingredient_id, input.operation_id, input.check_id);
      const test_round = `round-${randomUUID()}`;
      const ids = input.from.map((address) => {
        const ask_id = `${OWNER_CHECK_PERSON_ASK_PREFIX}test-${randomUUID()}`;
        insertTest.run({
          ask_id, ingredient_id: input.ingredient_id, operation_id: input.operation_id,
          connection_name: input.connection_name, check_id: input.check_id, action: `test:${test_round}:${address}`,
          name: input.name, from_json: JSON.stringify([address]), asked_at: at,
          expires_at: at + Math.max(1, input.within_hours) * HOUR_MS, details_json: JSON.stringify(input.details ?? []),
          test_round, definition_hash: input.definition_hash,
        });
        return ask_id;
      });
      return ids.map((ask_id) => read(ask_id)!);
    })(),
    testRound: (ingredient_id, operation_id, check_id, test_round) =>
      (roundRows.all(test_round, ingredient_id, operation_id, check_id) as Row[]).map(askOf),
  };
};
