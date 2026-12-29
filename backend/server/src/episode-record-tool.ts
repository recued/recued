/** D-343 slice 2 (§4, ruling 18) — `episode.record`: the owner's record of a day, in their words.
 *  Each record is something they did or skipped, about an item on that day's agenda or about
 *  nothing planned, and is kept as an episode for ever (`situations/closing-records.ts`).
 *
 *  🔑 ONE CALL PER DAY. Every AI write asks (D-329), and the chat asks one held write at a time
 *  (D-337), so a record per call would make a five-item evening five approvals in a row. The
 *  owner chose a list instead (ruling 18): one call carries the day's records, and its single ask
 *  is the day's checklist ("Done: Ran 5 km, the 3pm call · Skipped: Spanish").
 *
 *  ⛔ EVERYTHING IS CHECKED BEFORE THE OWNER IS ASKED: the day (today or earlier, on the turn's
 *  clock), each record's words and outcome, and each cited item, which must exist and be one the
 *  caller may read. The approved run repeats the checks, as the write it is. On for the owner,
 *  off for every AI app until granted (`core.situation.record`, owner-on / door-off).
 *
 *  🔑 A TASK RECORDED AS DONE IS TICKED OFF BY THE SAME CALL (the owner, 2026-11-14: "it takes up
 *  two approvals which should have been just one"). Its ask lists it ("Ticks off: …",
 *  `episodeRecordTickOffs`), and the call needs the tick-off switch too
 *  (`core.work-entity.task.mark-done`), checked before the owner is asked, so a caller without it
 *  is refused rather than recording a day whose tasks stay open.
 *
 *  🔑 AND ANYTHING ELSE WITH A CLOSE OF ITS OWN IS CLOSED BY IT TOO (2026-12-24, D-343 §10.61, {@link ownCloseOf}; the
 *  owner: "if it is closable now, the item itself should already carry a close method, so what remain is how the close
 *  action is recorded?", then "yes go ahead, close bills and bookings too"): a commitment (a bill) is kept and a booking
 *  completed, a bill known only from an email through the record it becomes, each by `work.update`'s own close and every
 *  check that makes. Until then the day said "the Acme Power bill is marked paid" and the bill was due again the next
 *  morning (live, 5 of 5). ⛔ One that cannot close (a renewal waits for its new date, a switch is off) never costs the
 *  owner their day: it is recorded, and the answer says it is still open and why.
 *
 *  🔑 AND A RECORD TAKEN BACK OPENS ITS ITEM AGAIN (2026-12-24, D-343 §10.63, {@link reopens}; the owner: "can the wrong be
 *  corrected if user tells model after the wrong"): an item its day keeps as done, recorded again as skipped, replaces
 *  that record and opens by the same `work.update` a chat would send, a boiler's service date put back with its reminder.
 *  One yes, and all is as if the day had been told right. Until then a wrongly closed bill stayed closed, and none of four
 *  evenings ended right (live).
 *
 *  🔑 AND ONE LEFT OUT AFTER ALL COMES OFF ITS DAY (2026-12-25, D-343 §10.66; the owner: "go with all your recommendations"):
 *  `left_out` names something the day keeps as skipped, and its record is gone (`takes_off`), with no record needed beside
 *  it. ⛔ Only something skipped: one done was closed with its item, and is `skipped` when it was not done. ⛔ A call without
 *  a record takes nothing off, and its answer says what else the day keeps (`also_on_record`): told "leave it out", the
 *  chat had sent the day again without the run and said that it was gone.
 *
 *  🔑 A DAY'S RECORD MUST SAY SOMETHING OF EACH PURSUIT ITS EVENING ASKED ABOUT (2026-11-30, {@link checkEpisodeRecord}):
 *  a record about it, or its ref in `left_out` when the owner said nothing of it. The season drive's day 2 said "Strength
 *  session done, no run today", the close asked about two meetings, and the record that followed left the run out.
 *  Refused before the owner is asked, saying which and how. ⛔ No "send the same call again": the turn refuses a repeat
 *  of a refused call ("This exact call … was already refused in this turn"), so the first build's escape could not be
 *  taken, and its refusal, carried to the next days, had the model record a closed day again. The owner's ask names
 *  what the day leaves out ("Left out").
 *
 *  🔑 A RECORD THAT CITES NOTHING IS LINKED TO WHAT ITS OWN WORDS NAME (2026-11-30, {@link linkByName}): one of the
 *  owner's pursuits ("30 minutes of piano" → Learn piano), or an event on that day's calendar ("Spanish conversation
 *  group"), when exactly one candidate is named. The same from every door and every day: Telegram had linked a named
 *  pursuit 4 times in 9 where the app's chat, which looks matches up for the model, linked 9 in 9. Never a task: a task
 *  recorded as done is ticked off. The ask names what the day counts toward ("Counts toward"), so a wrong link is seen
 *  before the yes.
 *
 *  🔑 A RECORD OF ANOTHER DAY THEY NAME IS KEPT ON THAT DAY (2026-12-04, the owner: "go ahead with the order of the
 *  fixes"): "Ran the half marathon on Sunday", told the Saturday after, goes in the Saturday's call with that Sunday as
 *  its `day`: one approval still, its card line naming the day ("(Sun 11 Apr)"). Checked as the call's day is (today or
 *  earlier), its pursuit and its links by that day. The year time-lapse kept the race on the Saturday (2 of 2).
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */

import { TASK_PURSUITS_MAX } from '@recued/contracts';
import { EPISODE_REASON_MAX } from './storage/proactive-history-store.js';
import { addDays, approvalDayWords, COLLECTION_GRANT_PREFIX, isAssetDate, isOwnersOwnCall, readRefusalSentence, zonedWallClockToEpochMs, type ChatDispatchContext, type ChatDispatchResult, type ExecutionSource, type SituationRef } from '@recued/contracts';
import type { Tier1Handler } from '@recued/middleware/internal-tool-registry/index.js';
import { withWeekdays } from './chat-clock.js';
import { CITE_AHEAD_DAYS, doneBeforeItsDay } from './chat-closing-day.js';
import { aiAssetSourceRef, createWorkUpdateHandler, isAiToolPrincipal, isCollectionReadGrantedForDispatch, neededSwitchOff, ownerApproved, ownersCall, TASK_MARK_DONE_OP_ID, workUpdateWouldRun, type ChatToolHandlerDeps } from './chat-tool-handlers.js';
import { guardTaskMarkDone } from './work-entity-crud-handler.js';
import type { ClosingItem, ClosingRecordInput, RecordedOfDay } from './situations/closing-records.js';
import { pauseUntilFits } from './situations/pursuit-pause.js';
import { namedIn, namesAnother, telling } from './situations/record-links.js';
import { situationSourceAccess } from './situations/sources.js';

/** The grant op the contract governs: owner-on, door-off (`OWNER_DEFAULT_ONLY_GRANT_ENTRIES`). */
export const EPISODE_RECORD_OP_ID = 'core.situation.record';

const ARGS: ReadonlySet<string> = new Set(['day', 'records', 'time_zone', 'left_out']);
/** The most pursuits a day's record names as left out. */
const LEFT_OUT_MAX = 20;
const RECORD_ARGS: ReadonlySet<string> = new Set(['title', 'outcome', 'item', 'pursuit', 'pursuits', 'day', 'reason', 'until']);
/** The longest record an episode keeps (its title), and the most a day's call carries. */
const TITLE_MAX = 500;
/** 2026-12-06 (D-342 §36) — a reason as long as the store keeps. */
const REASON_MAX = EPISODE_REASON_MAX;
/** 2026-12-06 (D-342 §37) — the most pursuits one record serves, as many as a task. */
const RECORD_PURSUITS_MAX = TASK_PURSUITS_MAX;
const RECORDS_MAX = 50;

const refuse = (detail: string): ChatDispatchResult => ({ ok: false, reason: 'invalid_args', detail: `episode.record: ${detail}` });
const blocked = (detail: string): ChatDispatchResult => ({ ok: false, reason: 'classification_blocked', detail: `episode.record: ${detail}` });
const isPlainObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const named = (keys: readonly string[]): string => keys.map((key) => `\`${key}\``).join(', ');
/** A record's words as the day's records compare them. */
const plainWords = (title: string): string => title.normalize('NFKC').toLocaleLowerCase('en').replace(/\s+/gu, ' ').trim();
/** 2026-12-05 — the most of a day's records a repeat's refusal names (`keptWords`). */
export const KEPT_NAMED_MAX = 12;
/** What a day keeps, as a repeat's refusal names it: each record's words and outcome, the most `KEPT_NAMED_MAX`. */
const keptWords = (kept: ReadonlyArray<{ readonly title: string; readonly outcome: string }>): string =>
  kept.slice(0, KEPT_NAMED_MAX).map((done) => `"${done.title}" (${done.outcome})`).join(', ')
  + (kept.length > KEPT_NAMED_MAX ? `, and ${String(kept.length - KEPT_NAMED_MAX)} more` : '');

/** The contract grants the write, and the caller is an AI tool's principal. */
const admitted = (deps: ChatToolHandlerDeps, source: ExecutionSource | undefined): boolean => {
  const gate = deps.getOpAdmissionGate?.();
  return gate !== undefined && source !== undefined && isAiToolPrincipal(gate, source) && gate.isOpGranted(source, EPISODE_RECORD_OP_ID);
};
/** The switch the caller lacks to read what a record cites, among that kind of item's own read
 *  switches (its read action, then its data switch); undefined when it may read it. */
const itemReadSwitchOff = (
  deps: ChatToolHandlerDeps,
  ctx: ChatDispatchContext,
  access: { verb_op: string; collection: string },
): string | undefined => {
  const gate = deps.getOpAdmissionGate?.();
  if (gate === undefined || ctx.execution_source === undefined || !gate.isOpGranted(ctx.execution_source, access.verb_op)) {
    return access.verb_op;
  }
  return isCollectionReadGrantedForDispatch(deps, ctx, access.collection as Parameters<typeof isCollectionReadGrantedForDispatch>[2])
    ? undefined
    : `${COLLECTION_GRANT_PREFIX}${access.collection}`;
};
/** An item's `ref` as situation.query gives it; the marker a tool result carries is dropped. */
const refOf = (value: unknown): SituationRef | null => {
  if (!isPlainObject(value) || typeof value.collection !== 'string' || !value.collection.trim() || typeof value.id !== 'string' || !value.id.trim()
    || (value.field !== undefined && typeof value.field !== 'string')) return null;
  return { collection: value.collection.trim(), id: value.id.trim(), ...(typeof value.field === 'string' && value.field.trim() ? { field: value.field.trim() } : {}) };
};

/** One item, by its collection and id. */
const refKey = (ref: SituationRef): string => JSON.stringify([ref.collection, ref.id]);

interface Parsed { readonly day: string; readonly time_zone?: string; readonly records: readonly ClosingRecordInput[];
  /** 2026-11-30 — the pursuits the owner said nothing of (2026-12-23, D-343 §10.56: or said to leave out), by their
   *  local ids: kept nowhere, said on the ask. */
  readonly left_out: readonly string[];
  /** 2026-12-25 (D-343 §10.66) — what the day keeps as skipped that they now want left out: taken off it. */
  readonly takes_off: readonly RecordedOfDay[];
  /** Whether `left_out` names something the day keeps that does not come off it: one done, or a pause. */
  readonly names_kept: boolean }
/** The tasks a day's records tick off: each one recorded as done. */
const tickOffs = (records: readonly ClosingRecordInput[]): ClosingRecordInput[] =>
  records.filter((record) => record.outcome === 'done' && record.item?.ref.collection === 'task');

const taskTitle = (deps: ChatToolHandlerDeps, record: ClosingRecordInput): string | undefined =>
  deps.getWorkEntityCrudDeps?.()?.store.readTask(record.item!.ref.id)?.title;

/** How a record closes the item it says was done, for a kind with a close of its own beside a task's: the `work.update`
 *  call that closes it, or why it stays open. */
type OwnClose = { readonly name: string } & ({ readonly args: Readonly<Record<string, unknown>> } | { readonly open: string });
/** 2026-12-24 (D-343 §10.61) — that close, for an item still open: a commitment kept, a booking completed, a fact from the
 *  owner's mail closed through the record it becomes (or the one a pack made from it since). `undefined` for one with
 *  nothing to close: a calendar event, a pursuit (a session does not end it), a project, one closed already. (A task made
 *  from a fact is shown, and cited, as that task.)
 *  ⛔ A booking or a reservation that has not started is not one they had ("Booked a table for Friday" is about Friday's
 *  table): completing it would take it off Friday's agenda. */
const ownCloseOf = (deps: ChatToolHandlerDeps, ref: SituationRef, day: string, today: string, zone?: string): OwnClose | undefined => {
  const done_on = day < today ? { done_on: day } : {};
  const ahead = (starts_at: number | undefined): boolean => starts_at !== undefined && starts_at > (deps.now?.() ?? Date.now());
  const toCome = (name: string): OwnClose => ({ name, open: `“${name}” has not started yet, so it stays on their agenda` });
  if (ref.collection === 'mail_fact') {
    const fact = deps.getMailFacts?.()?.read(ref.id, zone);
    if (!fact || fact.closed) return undefined;
    if (fact.record) return ownCloseOf(deps, { collection: fact.record.kind, id: fact.record.id }, day, today, zone);
    if (!fact.closes.includes('done')) return undefined;
    if (fact.type !== 'reservation') return { name: fact.title, args: { kind: 'mail_fact', id: ref.id, done: true, ...done_on } };
    return ahead(fact.starts_at) ? toCome(fact.title) : { name: fact.title, args: { kind: 'mail_fact', id: ref.id, done: true } };
  }
  const store = deps.getWorkEntityCrudDeps?.()?.store;
  if (ref.collection === 'commitment') {
    const commitment = store?.readCommitment(ref.id);
    return commitment?.lifecycle_state === 'pending'
      ? { name: commitment.statement, args: { kind: 'commitment', id: commitment.id, done: true, ...done_on } } : undefined;
  }
  if (ref.collection !== 'booking') return undefined;
  const booking = store?.readBooking(ref.id);
  if (booking?.lifecycle_state !== 'pending' && booking?.lifecycle_state !== 'confirmed') return undefined;
  return ahead(booking.slot_start_at) ? toCome(booking.title) : { name: booking.title, args: { kind: 'booking', id: booking.id, state: 'completed' } };
};
/** The records of a call that say an item with a close of its own was done, each with that close and its place in the call. */
const ownCloses = (deps: ChatToolHandlerDeps, parsed: Parsed): Array<{ readonly record: ClosingRecordInput; readonly close: OwnClose; readonly at: number }> => {
  const today = deps.getClosingRecords!()!.today(parsed.time_zone);
  return parsed.records.flatMap((record, at) => {
    const close = record.outcome === 'done' && record.item !== undefined
      ? ownCloseOf(deps, record.item.ref, record.day ?? parsed.day, today, parsed.time_zone) : undefined;
    return close === undefined ? [] : [{ record, close, at }];
  });
};
/** What it takes to know an item's days: their records, the item and the email item beside it, and whether it is private. */
type ItemDays = Pick<ChatToolHandlerDeps, 'getClosingRecords' | 'getWorkEntityCrudDeps' | 'getMailFacts' | 'getSituationAccess'>;
/** The email item a record was made from, when it was (a bill's commitment): the agenda shows one of the two, and a day may
 *  keep the other. */
const mailFactOf = (deps: ItemDays, ref: SituationRef): SituationRef | undefined => {
  const store = deps.getWorkEntityCrudDeps?.()?.store;
  const row = ref.collection === 'commitment' ? store?.readCommitment(ref.id) : ref.collection === 'booking' ? store?.readBooking(ref.id)
    : ref.collection === 'task' ? store?.readTask(ref.id) : undefined;
  const blob = row?.source_extension_blob as { kind?: unknown; thing_id?: unknown } | undefined;
  return blob?.kind === 'mail_fact' && typeof blob.thing_id === 'string' ? { collection: 'mail_fact', id: blob.thing_id } : undefined;
};
/** Every ref that names the same item: itself, and the email item or the record beside it. */
const sameItemRefs = (deps: ItemDays, ref: SituationRef): readonly SituationRef[] => {
  const record = ref.collection === 'mail_fact' ? deps.getMailFacts?.()?.read(ref.id)?.record : undefined;
  const other = record ? { collection: record.kind, id: record.id } : mailFactOf(deps, ref);
  return other === undefined ? [ref] : [ref, other];
};
/** 2026-12-24 (D-343 §10.63) — the `work.update` call that opens an item closed as done again, by its own method; `undefined`
 *  for one that is not closed so. */
const reopenOf = (deps: ChatToolHandlerDeps, ref: SituationRef): { readonly name: string; readonly args: Readonly<Record<string, unknown>> } | undefined => {
  const store = deps.getWorkEntityCrudDeps?.()?.store;
  if (ref.collection === 'mail_fact') {
    const record = deps.getMailFacts?.()?.read(ref.id)?.record;
    return record ? reopenOf(deps, { collection: record.kind, id: record.id }) : undefined;
  }
  if (ref.collection === 'task') {
    const task = store?.readTask(ref.id);
    return task?.done ? { name: task.title, args: { kind: 'task', id: task.id, done: false } } : undefined;
  }
  if (ref.collection === 'commitment') {
    const commitment = store?.readCommitment(ref.id);
    return commitment?.lifecycle_state === 'fulfilled' ? { name: commitment.statement, args: { kind: 'commitment', id: commitment.id, done: false } } : undefined;
  }
  const booking = ref.collection === 'booking' ? store?.readBooking(ref.id) : undefined;
  return booking?.lifecycle_state === 'completed' ? { name: booking.title, args: { kind: 'booking', id: booking.id, state: 'confirmed' } } : undefined;
};
/** The records of a call that take back a done their day keeps, each with the call that opens its item again. Read before the
 *  day is saved: the new record replaces the one it takes back. */
const reopens = (deps: ChatToolHandlerDeps, parsed: Parsed): Array<{ readonly record: ClosingRecordInput; readonly open: NonNullable<ReturnType<typeof reopenOf>>; readonly at: number }> =>
  parsed.records.flatMap((record, at) => {
    const open = record.outcome === 'skipped' && record.item !== undefined ? reopenOf(deps, record.item.ref) : undefined;
    return open !== undefined && deps.getClosingRecords!()!.recorded(record.day ?? parsed.day, parsed.time_zone)
      .some((kept) => kept.outcome === 'done' && kept.cites_item && kept.ref !== undefined && refKey(kept.ref) === refKey(record.item!.ref)) ? [{ record, open, at }] : [];
  });
/** An item by its name, for the chat: a private one's stays out of its words. */
const shownName = (deps: ItemDays, ref: SituationRef, name: string): string =>
  deps.getSituationAccess?.()?.isPrivate({ ref, evidence: [] }) === true ? 'Reminder in Yours' : name;
/** The turn's own context for a close: the approved run carries the zone in the call, not in its context. */
const inTheirZone = (ctx: ChatDispatchContext, parsed: Parsed): ChatDispatchContext =>
  parsed.time_zone !== undefined ? { ...ctx, time_zone: parsed.time_zone } : ctx;
/** Why `work.update` would not close it, in its own words. */
const whyOpen = (refused: ChatDispatchResult): string =>
  (refused.ok ? '' : refused.detail ?? '').replace(/^work\.update(?: failed)?: /u, '') || 'it could not be closed just now';

const parse = (deps: ChatToolHandlerDeps, raw: unknown, ctx: ChatDispatchContext): Parsed | ChatDispatchResult => {
  const closing = deps.getClosingRecords?.();
  if (!closing) return { ok: false, reason: 'execution_error', detail: 'episode.record: records are unavailable on this server' };
  if (!isPlainObject(raw)) return refuse('args must be an object');
  const other = Object.keys(raw).filter((key) => !ARGS.has(key) && raw[key] !== undefined);
  if (other.length > 0) return refuse(`it takes \`day\`, \`records\` and \`left_out\`, not ${named(other)}`);
  // The turn's zone, which a held call carries (`TURN_ZONE_ARGS`); the server's for a caller with none.
  const given = typeof raw.time_zone === 'string' && zonedWallClockToEpochMs('2000-01-01', raw.time_zone) !== null ? raw.time_zone : undefined;
  const zone = given ?? ctx.time_zone;
  if (typeof raw.day !== 'string' || !isAssetDate(raw.day)) return refuse('`day` is the day the records are for, as YYYY-MM-DD');
  if (raw.day > closing.today(zone)) return refuse(`\`day\` is today or an earlier day, not ${raw.day}`);
  // 2026-12-25 (D-343 §10.66) — none, for a call that only leaves something out of a day already recorded.
  const rows = raw.records ?? []; const leavesOut = Array.isArray(raw.left_out) && raw.left_out.length > 0;
  if (!Array.isArray(rows) || (rows.length === 0 && !leavesOut) || rows.length > RECORDS_MAX) {
    return refuse(`\`records\` lists what they did or skipped that day, 1 to ${RECORDS_MAX} of them`);
  }
  const seen = new Set<string>(); const records: ClosingRecordInput[] = [];
  for (const [index, row] of rows.entries()) {
    const at = `records[${index}]`;
    if (!isPlainObject(row)) return refuse(`${at} is {"title": …, "outcome": "done", "skipped" or "said_no"}, with \`item\` for an item on the agenda`);
    const extra = Object.keys(row).filter((key) => !RECORD_ARGS.has(key) && row[key] !== undefined);
    if (extra.length > 0) return refuse(`${at} takes \`title\`, \`outcome\`, \`item\`, \`pursuit\`, \`pursuits\`, \`day\`, \`reason\` and \`until\`, not ${named(extra)}`);
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    if (title.length === 0 || title.length > TITLE_MAX) return refuse(`${at}.title is what they did, in their words, at most ${TITLE_MAX} characters`);
    if (row.outcome !== 'done' && row.outcome !== 'skipped' && row.outcome !== 'said_no') {
      return refuse(`${at}.outcome is \`done\`, \`skipped\` or \`said_no\``);
    }
    // 2026-12-06 (D-342 §36; the owner: "so if the reason is I dont have the time/mood today, model can suggest again, but I
    //   hated it, model will suggest something else?") — why, in their words, when they said.
    const reason = typeof row.reason === 'string' ? row.reason.trim().replace(/\s+/gu, ' ') : '';
    if (row.reason !== undefined && (reason.length === 0 || reason.length > REASON_MAX)) {
      return refuse(`${at}.reason is why they gave, in their words, at most ${REASON_MAX} characters; leave it out when they gave none`);
    }
    // 2026-12-04 (the owner: "go ahead with the order of the fixes") — the day it happened, when they say it was another
    //   day than `day`: the year time-lapse's race, run on a Sunday and told the Saturday after, was kept on the Saturday.
    //   The call's own day given again is the call's day.
    let own: string | undefined;
    if (row.day !== undefined && row.day !== raw.day) {
      if (typeof row.day !== 'string' || !isAssetDate(row.day)) {
        return refuse(`${at}.day is the day it happened, as YYYY-MM-DD, when they say it was another day than ${raw.day}`);
      }
      if (row.day > closing.today(zone)) return refuse(`${at}.day is today or an earlier day, not ${row.day}`);
      own = row.day;
    }
    const on = own ?? raw.day;
    let item: ClosingItem | undefined;
    if (row.item !== undefined) {
      const ref = refOf(row.item);
      if (ref === null) return refuse(`${at}.item is an agenda item's \`ref\` from situation.query: {"collection": …, "id": …}`);
      const none = refuse(`${at}.item names no ${ref.collection} item \`${ref.id}\`; situation.query gives each item's \`ref\``);
      const access = situationSourceAccess(ref.collection);
      if (access === undefined) return none;
      // Read access first, so a caller learns nothing of an item it may not read.
      const off = itemReadSwitchOff(deps, ctx, access);
      if (off !== undefined) {
        return blocked(`${at}.item: ${readRefusalSentence(`Reading ${ref.collection} items`, off, isOwnersOwnCall(ctx.execution_source))}`);
      }
      const found = closing.item(ref, zone);
      if (found === null) return none;
      item = found;
    }
    // 2026-11-30 — the pursuit the item served (the Spanish group for "Learn Spanish"), so the record
    // counts in its history too. Read access as for an item: a pursuit is an asset.
    // 2026-12-06 (D-342 §37; the owner: "or pursuits if benefit more than one") — and `pursuits`, every pursuit it served:
    //   the first is its `pursuit` when it names none, the others count it too.
    if (row.pursuits !== undefined && (!Array.isArray(row.pursuits) || row.pursuits.length === 0 || row.pursuits.length > RECORD_PURSUITS_MAX)) {
      return refuse(`${at}.pursuits lists the refs of the 1 to ${String(RECORD_PURSUITS_MAX)} pursuits it served`);
    }
    let pursuit: ClosingItem | undefined; const also: ClosingItem[] = [];
    const served: Array<[unknown, string]> = [...(row.pursuit !== undefined ? [[row.pursuit, `${at}.pursuit`] as [unknown, string]] : []),
      ...(Array.isArray(row.pursuits) ? row.pursuits.map((value, k): [unknown, string] => [value, `${at}.pursuits[${String(k)}]`]) : [])];
    for (const [value, label] of served) {
      const ref = refOf(value);
      if (ref === null || ref.collection !== 'asset') return refuse(`${label} is one of their pursuits' \`ref\`: {"collection": "asset", "id": …}`);
      const access = situationSourceAccess('asset');
      const off = access === undefined ? 'asset' : itemReadSwitchOff(deps, ctx, access);
      if (off !== undefined) return blocked(`${label}: ${readRefusalSentence('Reading assets', off, isOwnersOwnCall(ctx.execution_source))}`);
      const found = closing.pursuit(ref, on, zone);
      if (found === null) return refuse(`${label} names no pursuit they were working toward on ${on} (\`${ref.id}\`)`);
      if (pursuit === undefined) pursuit = found;
      else if (found.ref.id !== pursuit.ref.id && !also.some((other) => other.ref.id === found.ref.id)) also.push(found);
    }
    // 2026-12-08 (D-342 §51; the owner: "go with the chat slice and dated pause") — a no to a pursuit until a day: the first
    //   day it may come up again, after the day of the no and within a year (longer is How often's Off).
    let until: string | undefined;
    if (row.until !== undefined) {
      if (row.outcome !== 'said_no' || pursuit === undefined) {
        return refuse(`${at}.until is for a no to one of their pursuits, given as \`pursuit\`: the first day it may come up again`);
      }
      // 2026-12-11 (D-342 §53) — the rule a pause started on a pursuit's page in Yours is held to as well.
      if (!pauseUntilFits(on, row.until)) {
        return refuse(`${at}.until is the first day it may come up again, as YYYY-MM-DD, after ${on} and within a year`);
      }
      until = row.until;
    }
    // One record per thing a day: the same thing on two days is two records.
    // 2026-12-08 (D-343 §10.46) — and the same words of two pursuits are two things.
    const key = JSON.stringify([own ?? '', ...(item ? [item.ref.collection, item.ref.id, item.ref.field ?? ''] : [title.toLocaleLowerCase('en'), pursuit?.ref.id ?? ''])]);
    if (seen.has(key)) return refuse(`${at} repeats an earlier record: send each thing once`);
    seen.add(key);
    records.push({ title, outcome: row.outcome === 'said_no' ? 'skipped' : row.outcome, ...(row.outcome === 'said_no' ? { declined: true as const } : {}),
      ...(reason ? { reason } : {}), ...(until ? { until } : {}), ...(item ? { item } : {}), ...(pursuit ? { pursuit } : {}), ...(also.length > 0 ? { also } : {}),
      ...(own !== undefined ? { day: own } : {}) });
  }
  // 2026-12-04 (the owner: "fix the remaining case") — a record the day already keeps in its other shape is refused before
  //   the owner is asked: the same words and outcome, one of the two citing an item and the other not. A record's id is its
  //   item, or its words when it cites none (`recordId`), so such a repeat was a second record of one thing: the turn after
  //   a pursuit's ending's yes recorded the day again so (live, 1 of 7), though its note said the day was recorded. A repeat
  //   in the same shape replaces its record, as before, and so does a change of words or outcome for an item; two items
  //   with one title are two records.
  //   2026-12-04 — a record of another day, against what that day keeps.
  const keptOn = new Map<string, ReturnType<typeof closing.recorded>>();
  const keptBy = (day: string): ReturnType<typeof closing.recorded> => {
    if (!keptOn.has(day)) {
      let kept: ReturnType<typeof closing.recorded> = [];
      try { kept = closing.recorded(day, zone); } catch { kept = []; }
      keptOn.set(day, kept);
    }
    return keptOn.get(day)!;
  };
  const dayOf = (record: ClosingRecordInput): string => record.day ?? raw.day as string;
  // 2026-12-24 (D-343 §10.63) — a bill from the mail is its email's item until its close makes a record of it: cited by the one
  //   its day does not keep, it is cited as the day does, or it would be two records of one bill, one of them wrong.
  for (const [n, record] of records.entries()) {
    const [cited, other] = record.item !== undefined ? sameItemRefs(deps, record.item.ref) : [];
    if (cited === undefined || other === undefined) continue;
    const keeps = (ref: SituationRef): boolean => keptBy(dayOf(record)).some((done) => done.cites_item && done.ref !== undefined && refKey(done.ref) === refKey(ref));
    const kept = !keeps(cited) && keeps(other) ? closing.item(other, zone) : null;
    if (kept !== null) records[n] = { ...record, item: kept };
  }
  // 2026-12-08 (D-342 §51) — whether the kept one cites an item is its `cites_item`, not whether it has a `ref`: one citing
  //   only the pursuit it served has that pursuit as its `ref`, so a no to a pursuit sent again in its own shape, which
  //   replaces it, was refused as one in the other, and "not until January" after the day's "skip Spanish" was lost (live).
  // 2026-12-08 (D-343 §10.46) — and of the same pursuit: one naming only other pursuits is another thing, kept apart.
  const pursuitsOf = (done: RecordedOfDay): string[] => [done.pursuit?.id, done.ref?.collection === 'asset' ? done.ref.id : undefined]
    .filter((id): id is string => id !== undefined);
  // 2026-12-19 (the owner: "fix the still open", case 1's check-in 23) — a record of an item the day already keeps as
  //   another thing: other words, none in common, toward another pursuit (or none). Recording an item again replaces its
  //   record, for a change of its words or outcome; but the close kept the owner's walk with Biscuit on the Big shop's
  //   calendar item, toward Feel well again, and the Big shop's own record then replaced it: the walk lost, and the owner,
  //   approving "Big shop, done", none the wiser. Refused below, unless the call sends the kept one again without the
  //   item (`sentApart`), which keeps both; and that one, the kept one being replaced, is then no repeat (`twinOf`).
  const servedBy = (record: ClosingRecordInput): string[] => [...new Set([record.pursuit?.ref.id, ...(record.also ?? []).map((served) => served.ref.id),
    record.item?.ref.collection === 'asset' ? record.item.ref.id : undefined].filter((id): id is string => id !== undefined))].sort();
  const sameItem = (done: RecordedOfDay, record: ClosingRecordInput): boolean => done.cites_item && done.ref !== undefined
    && record.item !== undefined && done.ref.collection === record.item.ref.collection && done.ref.id === record.item.ref.id
    && (done.ref.field ?? '') === (record.item.ref.field ?? '');
  const otherThing = (done: RecordedOfDay, record: ClosingRecordInput): boolean => sameItem(done, record)
    && plainWords(done.title) !== plainWords(record.title) && ![...telling(done.title)].some((word) => telling(record.title).has(word))
    && JSON.stringify([...new Set(pursuitsOf(done))].sort()) !== JSON.stringify(servedBy(record));
  const sentApart = (done: RecordedOfDay, day: string): boolean => records.some((other) => other.item === undefined && dayOf(other) === day
    && plainWords(other.title) === plainWords(done.title) && (done.pursuit === undefined || other.pursuit?.ref.id === done.pursuit.id));
  const replacedHere = (done: RecordedOfDay, day: string): boolean => records.some((other) => dayOf(other) === day && otherThing(done, other));
  const twinOf = (record: ClosingRecordInput) => keptBy(dayOf(record)).find((done) => done.outcome === record.outcome
    && (record.item !== undefined) !== done.cites_item && plainWords(done.title) === plainWords(record.title)
    && (record.pursuit === undefined || pursuitsOf(done).length === 0 || pursuitsOf(done).includes(record.pursuit.ref.id))
    && !replacedHere(done, dayOf(record)));
  // 2026-12-08 (D-342 §51) — a no until a day, of a no of the same pursuit the day keeps in its other shape without that
  //   day, is new about the day: it takes the kept one's shape, so it replaces it. Another pursuit's is not its to take.
  for (const [n, record] of records.entries()) {
    const twin = record.until !== undefined ? twinOf(record) : undefined;
    if (twin === undefined || twin.until === record.until || ![twin.ref?.id, twin.pursuit?.id].includes(record.pursuit?.ref.id)) continue;
    if (!twin.cites_item) { const { item: _cited, ...bare } = record; records[n] = bare; continue; }
    const cited = twin.ref !== undefined ? closing.item(twin.ref, zone) : null;
    if (cited !== null) records[n] = { ...record, item: cited };
  }
  for (const [n, record] of records.entries()) {
    const on = dayOf(record);
    const kept = keptBy(on).find((done) => otherThing(done, record) && !sentApart(done, on));
    if (kept === undefined) continue;
    let toward: string | undefined;
    if (kept.pursuit !== undefined) {
      let named: ReturnType<typeof closing.pursuitsOn> = [];
      try { named = closing.pursuitsOn(on, zone); } catch { named = []; }
      const found = named.find((pursuit) => pursuit.ref.id === kept.pursuit!.id);
      toward = found === undefined ? undefined : found.private ? 'Pursuit in Yours' : found.name;
    }
    return refuse(`records[${String(n)}] ("${record.title}") cites an item ${on} already keeps as another thing: "${kept.title}" `
      + `(${kept.outcome}${toward !== undefined ? `, toward ${toward}` : ''}). A record of an item replaces the one it keeps, so one of them `
      + `would be lost. If both happened, they are two records, and only the one of what the item is cites it: if that is "${record.title}", `
      + `send "${kept.title}" again beside it in this call, with no item${kept.pursuit !== undefined ? ' and with its pursuit' : ''}; if it is `
      + `"${kept.title}", send "${record.title}" with no item.`);
  }
  const repeats = records.filter((record) => twinOf(record) !== undefined);
  // 2026-12-05 (the owner: "build together", the year on all fixes) — told everything the day keeps, not only the repeat:
  //   told the one, the year's 48th evening sent the day's run and lesson again in new words ("Long run today: 21.1 km"
  //   beside "Long run: 21.1 km"), as new. Eight records on five days.
  if (repeats.length > 0) {
    return refuse(`${[...new Set(repeats.map(dayOf))].map((day) => `${day} already keeps ${keptWords(keptBy(day))}`).join('; ')}`
      + ': send only what is new about that day, or nothing');
  }
  // 2026-11-30 — the pursuits its evening asked about that the owner said nothing of, each by its ref; 2026-12-23
  //   (D-343 §10.56), or said to leave out. 2026-12-25 (D-343 §10.66) — and what the day keeps as skipped that they want left
  //   out after all, by its ref or its words. Something it does not keep is left out as it is: "leave the cinema out", said
  //   before anything was recorded, came as the cinema's ref in 6 of 10 replays.
  const leftOut: string[] = []; const takesOff: RecordedOfDay[] = []; const stays: RecordedOfDay[] = [];
  if (raw.left_out !== undefined) {
    if (!Array.isArray(raw.left_out) || raw.left_out.length > LEFT_OUT_MAX) {
      return refuse('`left_out` lists the pursuits they said nothing of or said to leave out, each by its `ref`, at '
        + `most ${String(LEFT_OUT_MAX)}`);
    }
    const day = raw.day; const reads = readsTheDay(deps, ctx);
    // One this call records again stays, as it is recorded.
    const kept = !leavesOut ? []
      : keptBy(day).filter((done) => !records.some((record) => dayOf(record) === day && closing.idOf(day, record) === done.id));
    for (const [index, value] of raw.left_out.entries()) {
      const at = `left_out[${String(index)}]`;
      const ref = refOf(value); const title = isPlainObject(value) && typeof value.title === 'string' ? plainWords(value.title) : '';
      if (ref === null && title === '') {
        return refuse(`${at} is the \`ref\` of one of their pursuits, or of something the day keeps as skipped (its \`title\` when it has none)`);
      }
      const access = ref === null || ref.collection === 'asset' ? undefined : situationSourceAccess(ref.collection);
      const off = access === undefined ? undefined : itemReadSwitchOff(deps, ctx, access);
      if (off !== undefined) {
        return blocked(`${at}: ${readRefusalSentence(`Reading ${ref!.collection} items`, off, isOwnersOwnCall(ctx.execution_source))}`);
      }
      const pursuit = ref?.collection === 'asset' ? closing.pursuit(ref, day, zone) : null;
      const same = ref === null ? [] : sameItemRefs(deps, pursuit?.ref ?? closing.item(ref, zone)?.ref ?? ref).map(refKey);
      const about = kept.filter((done) => ref === null ? plainWords(done.title) === title
        : [done.ref, done.pursuit].some((cited) => cited !== undefined && same.includes(refKey(cited))));
      if (ref?.collection === 'asset' && pursuit === null && about.length === 0) {
        return refuse(`${at} names no pursuit they were working toward on ${day} (\`${ref.id}\`)`);
      }
      if (pursuit !== null && !leftOut.includes(pursuit.ref.id)) leftOut.push(pursuit.ref.id);
      // A no until a day holds its pursuit off until then: that is ended, not left out of a day.
      const skipped = about.filter((done) => done.outcome === 'skipped' && done.until === undefined);
      const meant = skipped.length > 1 && title !== '' ? skipped.filter((done) => plainWords(done.title) === title) : skipped;
      if (meant.length > 1) {
        const each = meant.map((done) => `"${done.title}"${done.ref ? ` ${JSON.stringify(done.ref)}` : ''}`).join(', ');
        return refuse(`${at} fits more than one record ${day} keeps${reads ? `: ${each}` : ''}. `
          + 'Name each one they want left out by its `title` and its ref together');
      }
      takesOff.push(...meant.filter((done) => !takesOff.includes(done)));
      if (meant.length === 0) stays.push(...about);
    }
    // An approved one finds its day as it is now: gone from it already (they took it off in Yours meanwhile) is what they asked for.
    if (records.length === 0 && takesOff.length === 0 && ctx.owner_approved !== true) {
      // What the day keeps is said to a caller who may read it.
      const pause = reads ? stays.find((done) => done.until !== undefined) : undefined;
      if (pause !== undefined) {
        return refuse(`"${pause.title}" holds that pursuit off until ${pause.until!}, which leaving it out of ${day} does not end: `
          + 'if they want it back now, send work.update for that pursuit with `end_pause: true`');
      }
      return refuse(reads && stays.length > 0
        ? `${day} keeps ${keptWords(stays)}, and only something skipped comes off a day: if they did not do it after all, record it as \`skipped\`; `
          + 'if they did, they can delete it themselves in Yours'
        : `${day} keeps nothing skipped by that, so nothing would come off it${reads && kept.length > 0 ? `: it keeps ${keptWords(kept)}` : ''}. `
          + 'If the record of that day still waits for their approval, send the whole day again without it: it replaces the one waiting');
    }
  }
  const parsed: Parsed = { day: raw.day, ...(zone !== undefined ? { time_zone: zone } : {}), records, left_out: leftOut, takes_off: takesOff,
    names_kept: stays.length > 0 };
  if (tickOffs(records).length > 0 || reopens(deps, parsed).some(({ open }) => open.args.kind === 'task')) {
    const gate = deps.getOpAdmissionGate?.();
    if (gate === undefined || ctx.execution_source === undefined || !gate.isOpGranted(ctx.execution_source, TASK_MARK_DONE_OP_ID)) {
      return neededSwitchOff('episode.record', TASK_MARK_DONE_OP_ID, ctx.execution_source);
    }
    if (deps.getWorkEntityCrudDeps?.() === undefined) return { ok: false, reason: 'execution_error', detail: 'episode.record: tasks cannot be ticked off on this server' };
  }
  return parsed;
};

const run = (deps: ChatToolHandlerDeps, raw: unknown, ctx: ChatDispatchContext): Parsed | ChatDispatchResult => {
  if (!admitted(deps, ctx.execution_source)) return neededSwitchOff('episode.record', EPISODE_RECORD_OP_ID, ctx.execution_source);
  return parse(deps, raw, ctx);
};

/** 2026-11-30 (the owner: "episode.record -> this_earlier_day -> agenda has it on this date -> link it") — each record
 *  that cites nothing, linked to what its own words name (`namedIn`): one of the owner's pursuits worked toward that day
 *  (as the pursuit it served), and an event on that day's calendar the caller may read (as its item), unless another
 *  record of the call already cites that event. A task never: one recorded as done is ticked off. */
const linkByName = async (deps: ChatToolHandlerDeps, ctx: ChatDispatchContext, parsed: Parsed): Promise<Parsed> => {
  const closing = deps.getClosingRecords?.();
  const unlinked = parsed.records.filter((record) => record.item === undefined && record.pursuit === undefined);
  if (closing === undefined || unlinked.length === 0) return parsed;
  const access = deps.getSituationAccess?.(); const calendar = situationSourceAccess('calendar');
  const readsCalendar = access !== undefined && calendar !== undefined && itemReadSwitchOff(deps, ctx, calendar) === undefined;
  // 2026-12-04 — what a record can be linked to, by the day it is kept on: the call's, or the one it happened on.
  const candidates = new Map<string, { readonly pursuits: ReturnType<typeof closing.pursuitsOn>;
    readonly events: ReadonlyArray<{ readonly name: string; readonly ref: SituationRef }> }>();
  for (const on of new Set(unlinked.map((record) => record.day ?? parsed.day))) {
    let pursuits: ReturnType<typeof closing.pursuitsOn> = [];
    try { pursuits = closing.pursuitsOn(on, parsed.time_zone); } catch { pursuits = []; }
    let events: Array<{ readonly name: string; readonly ref: SituationRef }> = [];
    if (readsCalendar) {
      try {
        const day = await access.read({ time: on }, ctx.execution_source, undefined, parsed.time_zone);
        events = day.clusters.flatMap((cluster) => cluster.items).flatMap((item) => item.ref.collection === 'calendar'
          && typeof item.what.value === 'string' && item.what.value.trim() !== '' ? [{ name: item.what.value, ref: item.ref }] : []);
      } catch { events = []; }
    }
    candidates.set(on, { pursuits, events });
  }
  const cited = new Set(parsed.records.flatMap((record) => (record.item ? [refKey(record.item.ref)] : [])));
  const records = parsed.records.map((record): ClosingRecordInput => {
    if (record.item !== undefined || record.pursuit !== undefined) return record;
    const on = record.day ?? parsed.day;
    const { pursuits, events } = candidates.get(on)!;
    const named = namedIn(record.title, pursuits);
    const pursuit = named ? closing.pursuit(named.ref, on, parsed.time_zone) : null;
    const event = namedIn(record.title, events.filter((candidate) => !cited.has(refKey(candidate.ref))), true);
    const item = event ? closing.item(event.ref, parsed.time_zone) : null;
    if (item !== null) cited.add(refKey(item.ref));
    return { ...record, ...(item !== null ? { item } : {}), ...(pursuit !== null ? { pursuit } : {}) };
  });
  return { ...parsed, records };
};
/** The pursuits a day's records are about, as an item or as the one an item served, each named as the close names
 *  it, a private one as "Pursuit in Yours". 2026-12-26 — `done`: something was done toward it, so the day counts; one only
 *  skipped or said no to was "Counts toward: Get back in shape" on its card all the same, right under "Skipped: Walk (work
 *  was crazy)", and the chat said "the day counts even though nothing was done" (thirty evenings played, every one of the
 *  skipped ones). `numbered`: it has a number, or works toward one. */
const pursuitsOf = (deps: ChatToolHandlerDeps, parsed: Parsed)
  : Array<{ readonly id: string; readonly name: string; readonly private: boolean; readonly done: boolean; readonly numbered: boolean;
    readonly progress?: { readonly value: number; readonly unit: string } }> => {
  let pursuits: ReturnType<NonNullable<ReturnType<NonNullable<ChatToolHandlerDeps['getClosingRecords']>>>['pursuitsOn']> = [];
  try { pursuits = deps.getClosingRecords?.()?.pursuitsOn(parsed.day, parsed.time_zone) ?? []; } catch { pursuits = []; }
  const ids = citedPursuits(parsed.records); const done = citedPursuits(parsed.records.filter((record) => record.outcome === 'done'));
  return pursuits.filter((pursuit) => ids.has(pursuit.ref.id)).map((pursuit) => ({ id: pursuit.ref.id, name: pursuit.private ? 'Pursuit in Yours' : pursuit.name,
    private: pursuit.private, done: done.has(pursuit.ref.id), numbered: pursuit.progress !== undefined || pursuit.target === true,
    ...(!pursuit.private && pursuit.progress ? { progress: pursuit.progress } : {}) }));
};
/** 2026-12-19 — beside the pursuits a day counts toward, their progress as it stands and that the record changed none
 *  of it. deepseek-flash, its thinking off, read `counts_toward` alone as the progress counted ("counted toward Learn
 *  Spanish for Seville") and never sent the close's work.update for the owner's "That's 1 of 30". A private one's
 *  number is not shown, as its name is not.
 *  2026-12-26 — for one with no number that works toward none, only the number for the whole of it, should they give one: told
 *  "Get back in shape has no number yet", the chat said so after the yes of every evening, and asked for one ("tell me a
 *  target if you want one tracked"). Replayed (deepseek-flash), a number came up in 11 of 16 answers, and in 0 of 12 with
 *  these words; with no note at all "that's 3 books now" was never kept (0 of 12).
 *  2026-12-27 — and the call spelled out: told to "update it with work.update now", Claude Haiku never did, for a first number
 *  (0 of 6) and for a new one (0 of 4: "reads 2 sessions, not 3 as you said"); with these words 8 of 8 and 4 of 4, and
 *  deepseek-flash sent it at once in 22 of 24, where it read the pursuit first.
 *  2026-12-27 — and what the reply leaves out, an earlier reply included: told to "say nothing of a number", one answer in
 *  thirty still said "You didn't give a number, so I've left the pursuit's progress as it was", and from then on so did
 *  the one of every evening after (58 of 60).
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const NO_NUMBER_SAID = 'your reply does not mention it: neither that no number was given nor that the progress stays as it was, even if an earlier reply did';
const progressNote = (toward: ReturnType<typeof pursuitsOf>): string => {
  const numbered = toward.filter((pursuit) => pursuit.numbered);
  const [it, them] = toward.length === 1 ? ['it', 'it'] : ['one of these', 'them'];
  const given = `number for the whole of ${it} (“that's 3 now”, not one for this day alone)`;
  const set = 'set it now with work.update on that pursuit, `readings`: {"progress": {"value": …, "unit": …}}, without reading it first';
  if (numbered.length === 0) {
    return `If the user gave a ${given}, that is its progress, and nothing has kept it yet: ${set}. If they gave none, nothing is left to do for `
      + `${them}, and ${NO_NUMBER_SAID}.`;
  }
  const reads = numbered.flatMap((pursuit) => pursuit.private ? []
    : [pursuit.progress ? `${pursuit.name} reads ${String(pursuit.progress.value)} ${pursuit.progress.unit}` : `${pursuit.name} has no number yet`]);
  return `${reads.length > 0 ? `${reads.join('; ')}. ` : ''}A record counts the day and changes no progress. If the user gave a new ${given}, `
    + `${set}; if they gave none, leave it, and ${NO_NUMBER_SAID}.`;
};
/** 2026-11-30 — what the owner's ask names of a day's record: the pursuits it counts toward, linked by name too, and
 *  those its evening asked about that it leaves out. Undefined for a call its check would refuse.
 *  2026-12-24 (D-343 §10.61) — and what its yes closes (`closes`), each by its own name, a private one as the close names it:
 *  only one `work.update` would close, checked now, so a renewal is not said to be. §10.63 — its tasks too, for the chat's
 *  later turns, which are told these names, and what it opens again (`reopens`). */
export const episodeRecordAsk = async (deps: ChatToolHandlerDeps, raw: unknown, ctx: ChatDispatchContext)
  : Promise<{ readonly counts_toward: ReadonlyArray<{ id: string; name: string }>; readonly left_out: ReadonlyArray<{ id: string; name: string }>;
    /** 2026-12-26 — the pursuits its skipped records are about, nothing done toward them that day, and those a no until a day
     *  holds off from its yes on. */
    readonly skips_of: ReadonlyArray<{ id: string; name: string }>; readonly pauses: ReadonlyArray<{ id: string; name: string }>;
    readonly closes: ReadonlyArray<{ id: string; name: string }>; readonly reopens: ReadonlyArray<{ id: string; name: string }>;
    /** 2026-12-25 (D-343 §10.66) — what comes off the day, each record by its id, in the words the day keeps it by. */
    readonly takes_off: ReadonlyArray<{ id: string; name: string }> } | undefined> => {
  const parsed = run(deps, raw, ctx);
  if ('ok' in parsed) return undefined;
  const linked = await linkByName(deps, ctx, parsed);
  // Each under the id the call gave it (the one `work.search` gives is not the local one), as the card finds it by.
  const sent = (raw as { records?: ReadonlyArray<{ item?: { id?: unknown } }> }).records ?? [];
  const named = (record: ClosingRecordInput, at: number, name: string) => ({ id: String(sent[at]?.item?.id), name: shownName(deps, record.item!.ref, name) });
  const closes = tickOffs(linked.records).map((record) => named(record, linked.records.indexOf(record), taskTitle(deps, record) ?? record.title));
  for (const { record, close, at } of ownCloses(deps, linked)) {
    if (!('open' in close) && await workUpdateWouldRun(deps, close.args, inTheirZone(ctx, linked))) closes.push(named(record, at, close.name));
  }
  const opens: typeof closes = [];
  for (const { record, open, at } of reopens(deps, linked)) {
    if (await workUpdateWouldRun(deps, open.args, inTheirZone(ctx, linked))) opens.push(named(record, at, open.name));
  }
  // What it leaves out is what no record of that day is about, named in `left_out` or not: that is what the owner is asked to see.
  // One that only takes something off is asked about that alone.
  const about = pursuitsOf(deps, linked);
  const held = new Set(linked.records.flatMap((record) => record.until !== undefined && record.pursuit !== undefined ? [record.pursuit.ref.id] : []));
  const named_ = (which: (pursuit: typeof about[number]) => boolean) => about.filter(which).map(({ id, name }) => ({ id, name }));
  return { counts_toward: named_((pursuit) => pursuit.done), skips_of: named_((pursuit) => !pursuit.done && !held.has(pursuit.id)),
    pauses: named_((pursuit) => held.has(pursuit.id)), closes, reopens: opens,
    takes_off: linked.takes_off.map((done) => ({ id: done.id, name: keptLine(done) })),
    left_out: linked.records.length === 0 ? [] : leftOutPursuits(deps, linked.day, citedPursuits(ofTheDay(linked.records)), linked.time_zone) };
};
/** A record a day keeps, as the owner's ask and the chat name it. */
const keptLine = (done: Pick<RecordedOfDay, 'title' | 'outcome'>): string => `${done.title}${done.outcome === 'skipped' ? ' (skipped)' : ''}`;
/** 2026-12-25 (D-343 §10.66) — whether a caller may read what a day keeps: the owner's own chat, or one with that switch. A
 *  caller may record a day and not read it. */
const readsTheDay = (deps: ChatToolHandlerDeps, ctx: ChatDispatchContext): boolean => isOwnersOwnCall(ctx.execution_source)
  || (ctx.execution_source !== undefined && deps.getOpAdmissionGate?.()?.isOpGranted(ctx.execution_source, 'core.situation.read') === true);
/** 2026-12-25 (D-343 §10.66) — what a day keeps, for a caller who may read it; nothing when that read fails. */
const dayKeeps = (deps: ChatToolHandlerDeps, ctx: ChatDispatchContext, parsed: Parsed): RecordedOfDay[] => {
  if (!readsTheDay(deps, ctx)) return [];
  try { return deps.getClosingRecords!()!.recorded(parsed.day, parsed.time_zone); } catch { return []; }
};

export const createEpisodeRecordHandler = (deps: ChatToolHandlerDeps): Tier1Handler => async (raw, ctx) => {
  const checked = run(deps, raw, ctx);
  if ('ok' in checked) return checked;
  const parsed = await linkByName(deps, ctx, checked);
  try {
    const opening = reopens(deps, parsed);
    const before = dayKeeps(deps, ctx, parsed);
    const saved = deps.getClosingRecords!()!.record({ ...parsed, take_off: parsed.takes_off.map((done) => done.id) });
    // Then each task recorded as done is ticked off, as `work.update` ticks one off (its lock, and
    // no new completion time for one already done). A tick-off that fails leaves the record.
    const crud = deps.getWorkEntityCrudDeps?.();
    // A day closed after it ended (the owner, 2026-11-14: "closing an old entry many days after"):
    // its tasks were done that day, so they are ticked off at its last moment on the owner's clock,
    // not when the record was approved. Today's are ticked off now.
    const closing = deps.getClosingRecords!()!;
    const zone = parsed.time_zone;
    // 2026-12-04 — and a record of another day it happened on, at that day's last moment.
    const completedAtOn = (day: string): number | undefined => {
      const nextDay = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      const dayEnd = day < closing.today(zone) ? zonedWallClockToEpochMs(`${nextDay}T00:00`, zone ?? 'UTC') : null;
      return dayEnd !== null ? dayEnd - 1 : undefined;
    };
    const ticked: string[] = []; const notTicked: Array<{ title: string; why: string }> = [];
    for (const record of tickOffs(parsed.records)) {
      try {
        if (crud === undefined) throw new Error('unavailable');
        const completedAt = completedAtOn(record.day ?? parsed.day);
        await guardTaskMarkDone(crud, { id: record.item!.ref.id, done: true, ...(completedAt !== undefined ? { completed_at: completedAt } : {}) });
        ticked.push(shownName(deps, record.item!.ref, taskTitle(deps, record) ?? record.title));
      } catch { notTicked.push({ title: record.title, why: 'it could not be ticked off just now' }); }
    }
    // 2026-12-24 (D-343 §10.61) — then each bill, booking and other commitment recorded as done, by its own close. One that
    // stays open is said, with why: the day is recorded either way.
    const change = async (args: Readonly<Record<string, unknown>>): Promise<ChatDispatchResult> => {
      try { return await createWorkUpdateHandler(deps)(args, inTheirZone(ctx, parsed)); }
      catch (e) { return { ok: false, reason: 'execution_error', detail: e instanceof Error ? e.message : String(e) }; }
    };
    let closedOther = false;
    for (const { record, close } of ownCloses(deps, parsed)) {
      if ('open' in close) { notTicked.push({ title: record.title, why: close.open }); continue; }
      const closed = await change(close.args);
      // 2026-12-24 (D-343 §10.63; the owner: "what if the id of that item is exposed to model?") — by its own name, not the
      //   record's words: told "Paid the bill" was ticked off, the chat could not see that it was the wrong bill.
      if (closed.ok) { ticked.push(shownName(deps, record.item!.ref, close.name)); closedOther = true; } else notTicked.push({ title: record.title, why: whyOpen(closed) });
    }
    // And each done taken back, its item open again. One that stays closed is said, with why.
    const opened: string[] = []; const notOpened: Array<{ title: string; why: string }> = [];
    for (const { record, open } of opening) {
      const result = await change(open.args); const title = shownName(deps, record.item!.ref, open.name);
      if (result.ok) opened.push(title); else notOpened.push({ title, why: whyOpen(result) });
    }
    // Skipped on this day and closed as done all the same: another day's record says so, or its own mark.
    const stillDone = parsed.records.flatMap((record, at) => {
      const open = record.outcome === 'skipped' && record.item !== undefined && !opening.some((taken) => taken.at === at) ? reopenOf(deps, record.item.ref) : undefined;
      if (open === undefined) return [];
      const on = sameItemRefs(deps, record.item!.ref).flatMap((ref) => closing.doneOn(ref, zone))[0]?.day;
      return [{ title: shownName(deps, record.item!.ref, open.name), ...(on !== undefined ? { recorded_done_on: on } : { open_again_with: open.args }) }];
    });
    // D-343 (the owner's day audit, 2026-11-15) — a task recorded as skipped is still open: "Didn't call
    // the plumber" left it due that day and the chat moved on. Said here, where the reply after the
    // owner's yes is written, so the chat offers to move it.
    const stillOpen = parsed.records.flatMap((record) => {
      if (record.outcome !== 'skipped' || record.item?.ref.collection !== 'task') return [];
      const task = crud?.store.readTask(record.item.ref.id);
      return task !== null && task !== undefined && task.completed_at == null ? [{ title: task.title, id: task.id }] : [];
    });
    const about = pursuitsOf(deps, parsed); const toward = about.filter((pursuit) => pursuit.done);
    // 2026-12-27 — a no to a pursuit, or to a part of it, that holds nothing off (no `until`).
    const noTo = citedPursuits(parsed.records.filter((record) => record.declined === true && record.until === undefined));
    const skipped = citedPursuits(parsed.records.filter((record) => record.outcome === 'skipped' && record.declined !== true));
    // 2026-12-25 (D-343 §10.66) — what else the day keeps, and that it stays, when the chat may take it for gone: the day was
    //   sent again, or something it keeps was named as left out. Of a first record it said so then too, of a run skipped at
    //   noon which nobody had asked about. 2026-12-27 (§10.67) — so then it is named to be left out of the answer: with a walk
    //   told of that morning on the day, and nothing said of it here, "The walking entry is gone" followed (6 of 60; 0 of 72).
    const wasOn = (id: string): boolean => before.some((done) => done.id === id);
    const offOnly = parsed.records.length === 0;
    const again = offOnly || parsed.takes_off.length > 0 || parsed.names_kept || saved.some((episode) => wasOn(episode.id));
    const also = dayKeeps(deps, ctx, parsed).filter((done) => !saved.some((episode) => episode.id === done.id));
    // ⚠ Model-facing — `chat-prompt-optimization-log.md`. The first: "Had the boiler serviced" closes its reminder, which moves
    //   the boiler's date; told only that it was ticked off, the chat asked for a second yes to set that date (11 of 24
    //   replays; 1 of 24 with it).
    const next = [
      ...(closedOther ? ['What is in ticked_off is closed, any date that goes with it too: make no other call for it.'] : []),
      ...(notTicked.length > 0 ? ['What is in not_ticked_off is recorded but still open. Say so, with why in plain words, never that it is done; '
        + 'if its `why` names a call that closes it, make that call with what the user told you, or ask them for what it needs.'] : []),
      ...(opened.length > 0 ? ['What is in opened_again is open again as it was, with any date that had moved with it, and the day no longer says it was done: '
        + 'make no other call for it.'] : []),
      ...(notOpened.length > 0 ? ['What is in not_opened_again is recorded as skipped but still closed. Say so, with why in plain words; if its `why` names a '
        + 'call that brings it back, make that call.'] : []),
      ...(stillDone.length > 0 ? ['What is in still_done was skipped on this day but is still closed as done. If they never did it, open it again: record its '
        + '`recorded_done_on` day again with it as `skipped`, or send its `open_again_with` with work.update.'] : []),
      ...(stillOpen.length > 0 ? ['These skipped tasks are still open. Ask the user whether to move each to another day; change nothing until they say.'] : []),
      // 2026-12-27 — "no running for two weeks", recorded as they said it, was then "a skip, not a pause", with a pause of the whole
      //   pursuit offered or sent (thirty evenings played; 12 replays: 8 spoke of a pause, 5 sent another call; with this and the
      //   no told as a no, below, over 48: none called it a skip, none sent a call, one spoke of a pause).
      ...(about.some((pursuit) => noTo.has(pursuit.id)) ? ['Their no is kept as they said it: later suggestions read it, and the pursuit goes on with the '
        + 'rest. Say so in one short line and offer nothing more.'] : []),
      // 2026-12-27 — told "still sick", the chat kept the walk as skipped and said that it "counts toward Get back in shape", as its
      //   answers of the days before did: 14 of 24 replays, 0 of 48 with these words. "Say nothing of what it does for a pursuit" was
      //   read as "it does nothing for one": "So nothing counts toward Get back in shape for today", to someone who is ill, 5 of 10.
      ...(about.some((pursuit) => !pursuit.done && skipped.has(pursuit.id)) ? ['Of what was skipped, say only that it is recorded as skipped, and leave its '
        + 'pursuit out of the answer.'] : []),
      // 2026-12-25 (D-343 §10.66) — the chat sent the day again without a run it kept, and said the run was gone: 8 of 8 replays.
      //   Told what else the day keeps, 6 of 8 said that it stays; with these sentences 16 of 16, and all took it off.
      ...(also.length === 0 ? [] : !again ? ['What is in also_on_record was on this day already and stays as it is: leave it out of the answer.']
        : ['What is in also_on_record was on this day already and stays: never say it is gone.'
          + (also.some((done) => done.outcome === 'skipped') ? ' A skipped one they want left out goes in `left_out` of a new call.' : '')]),
    ];
    return { ok: true, result: { recorded: saved.length, day: parsed.day,
      // 2026-12-04 — a record kept on another day says which, so the answer can. 2026-12-24 — with its weekday: from the
      //   date alone the model counted it, and said "Wednesday 19 Feb" of a Tuesday.
      // 2026-12-27 — a no is told as the no that was sent, with the day it holds off until: it is kept as skipped with `declined`,
      //   and read "skipped" here, so the chat took its own call for one that had gone wrong.
      records: saved.map((episode, n) => ({ title: episode.title, outcome: episode.declined === true ? 'said_no' : episode.outcome,
        ...(episode.declined === true && episode.until !== undefined ? { until: withWeekdays(episode.until) } : {}),
        ...(parsed.records[n]?.day !== undefined ? { day: withWeekdays(parsed.records[n]!.day!) } : {}) })),
      // 2026-11-30 — the pursuits the day's records count toward, so the answer names them, the linked ones too.
      // 2026-12-26 — only what was done counts toward one.
      ...(toward.length > 0 ? { counts_toward: toward.map((pursuit) => pursuit.name), progress: progressNote(toward) } : {}),
      ...(ticked.length > 0 ? { ticked_off: ticked } : {}), ...(notTicked.length > 0 ? { not_ticked_off: notTicked } : {}),
      ...(opened.length > 0 ? { opened_again: opened } : {}), ...(notOpened.length > 0 ? { not_opened_again: notOpened } : {}),
      ...(stillDone.length > 0 ? { still_done: stillDone } : {}),
      ...(offOnly || parsed.takes_off.length > 0 ? { taken_off: parsed.takes_off.map(keptLine) } : {}),
      ...(also.length > 0 ? { also_on_record: [...also.slice(0, KEPT_NAMED_MAX).map(keptLine),
        ...(also.length > KEPT_NAMED_MAX ? [`and ${String(also.length - KEPT_NAMED_MAX)} more`] : [])] } : {}),
      ...(stillOpen.length > 0 ? { still_open: stillOpen } : {}), ...(next.length > 0 ? { next: next.join(' ') } : {}) } };
  } catch (e) {
    return { ok: false, reason: 'execution_error', detail: `episode.record failed: ${e instanceof Error ? e.message : String(e)}` };
  }
};

/** The kinds of item a day's record closes when it says it was done ({@link tickOffs}, {@link ownCloseOf}). */
const CLOSED_AS_DONE: ReadonlySet<string> = new Set(['task', 'commitment', 'booking', 'mail_fact']);
/** What a record of a day could close, as that day's close lists it for the model (`closingItemsFor`): its own items, the
 *  bills and other commitments due soon after it, and the open tasks. Each by its name, with what the close calls it: a
 *  private one's name stays out of the chat's words. */
const closeableOn = async (deps: ChatToolHandlerDeps, ctx: ChatDispatchContext, on: string, zone?: string)
  : Promise<ReadonlyArray<{ readonly name: string; readonly shown: string; readonly ref: SituationRef }>> => {
  const access = deps.getSituationAccess?.();
  if (access === undefined) return [];
  // By its ref: a task due that day is in both lists.
  const found = new Map<string, { readonly name: string; readonly shown: string; readonly ref: SituationRef }>();
  const read = async (time: unknown) => (await access.read({ time }, ctx.execution_source, undefined, zone)).clusters.flatMap((cluster) => cluster.items);
  const soon = await read({ first_day: addDays(on, 1), last_day: addDays(on, CITE_AHEAD_DAYS) });
  for (const item of [...await read(on), ...soon.filter(doneBeforeItsDay)]) {
    const name = item.what.value;
    if (!CLOSED_AS_DONE.has(item.ref.collection) || typeof name !== 'string') continue;
    found.set(refKey(item.ref), { name, shown: access.isPrivate(item) ? 'Reminder in Yours' : name, ref: item.ref });
  }
  for (const task of access.closingTasks(ctx.execution_source, on)) if (!task.private) found.set(refKey(task.ref), { name: task.title, shown: task.title, ref: task.ref });
  return [...found.values()];
};
/** 2026-12-24 (D-343 §10.62; the owner: "look into those two still go wrong now and then") — a call whose yes would close one
 *  thing while the record's own words name another (`namesAnother`): sent back before the owner is asked, saying which and
 *  its ref. Agnes filed "Service boiler" under the passport's reminder: the boiler stayed open, and the chat did not say so.
 *  A read that fails costs the owner's day nothing.
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const misfiledRefusal = async (deps: ChatToolHandlerDeps, ctx: ChatDispatchContext, parsed: Parsed): Promise<ChatDispatchResult | null> => {
  const closing = [...tickOffs(parsed.records).map((record) => ({ record, name: taskTitle(deps, record) })),
    ...ownCloses(deps, parsed).map(({ record, close }) => ({ record, name: close.name }))];
  const days = new Map<string, Awaited<ReturnType<typeof closeableOn>>>(); const misfiled: string[] = [];
  for (const { record, name } of closing) {
    const on = record.day ?? parsed.day;
    if (!days.has(on)) days.set(on, await closeableOn(deps, ctx, on, parsed.time_zone).catch(() => []));
    const other = name === undefined ? undefined : namesAnother(record.title, name, days.get(on)!);
    if (other === undefined) continue;
    const shown = shownName(deps, record.item!.ref, name!);
    misfiled.push(`records[${String(parsed.records.indexOf(record))}] ("${record.title}") would close ${shown === name ? `“${name}”` : shown}, `
      + `but its words name ${other.shown === other.name ? `“${other.name}”` : other.shown} ${JSON.stringify(other.ref)}`);
  }
  return misfiled.length === 0 ? null : refuse(`${misfiled.join('; ')}. Give each record the \`item\` its words are about, and each thing they did a `
    + 'record of its own. If one is about the item it cites after all, name that item in its title.');
};

/** The pursuits the evening of a day's record asked about that none of its records cites, as an item or as the pursuit
 *  one served, and no record of that day already kept does (2026-11-30, the owner: "a pursuit … is actually just a tool
 *  call away, from any where and whenever": one recorded at noon, in any conversation, is not left out in the evening);
 *  each named as the close names it, a private one as "Pursuit in Yours". */
export const leftOutPursuits = (
  deps: ChatToolHandlerDeps,
  day: string,
  cited: ReadonlySet<string>,
  time_zone?: string,
): Array<{ readonly id: string; readonly name: string }> => {
  let asked: ReturnType<NonNullable<ReturnType<NonNullable<ChatToolHandlerDeps['getClosingRecords']>>>['asked']> = [];
  let earlier: ReadonlySet<string> = new Set();
  try {
    const closing = deps.getClosingRecords?.();
    asked = closing?.asked(day) ?? [];
    if (asked.length > 0) earlier = closing?.citedOn(day, time_zone) ?? earlier;
  } catch { asked = []; }
  return asked.filter((pursuit) => !cited.has(pursuit.ref.id) && !earlier.has(pursuit.ref.id))
    .map((pursuit) => ({ id: pursuit.ref.id, name: pursuit.private ? 'Pursuit in Yours' : pursuit.name }));
};
const citedPursuits = (records: readonly ClosingRecordInput[]): Set<string> => new Set(records.flatMap((record) =>
  [record.item?.ref, record.pursuit?.ref, ...(record.also ?? []).map((served) => served.ref)].flatMap((ref) => (ref?.collection === 'asset' ? [ref.id] : []))));
/** 2026-12-04 — the records of the call's own day: one kept on another day says nothing of what its evening asked
 *  ("I ran the race on Sunday" is no word of today's run). */
const ofTheDay = (records: readonly ClosingRecordInput[]): ClosingRecordInput[] => records.filter((record) => record.day === undefined);

/** 2026-12-19 (the owner: "fix the still open", case 1's check-in 23) — a record that says nothing of a pursuit whose
 *  number this conversation set for that day (`numberSetOn`). The owner's evening, "ran 4.1 km without stopping", set the
 *  run's longest to 4.1 km; the close's record then kept their walk and the day's two events, the run itself in none: its
 *  number moved and its Saturday never counted. Asked about by no evening (its Ask me in the evening off), the run was no
 *  record's to name before. Only a record about it lets the call through: `left_out` is only for what the evening asked
 *  about (D-342 §78), and a number they said came from something they did. */
const numberSetRefusal = (deps: ChatToolHandlerDeps, ctx: ChatDispatchContext, parsed: Parsed): ChatDispatchResult | null => {
  const closing = deps.getClosingRecords?.();
  if (closing?.numberSetOn === undefined) return null;
  let set: ReturnType<NonNullable<typeof closing.numberSetOn>> = [];
  try { set = closing.numberSetOn(parsed.day, aiAssetSourceRef(ctx), parsed.time_zone); } catch { set = []; }
  if (set.length === 0) return null;
  const cited = citedPursuits(ofTheDay(parsed.records));
  let earlier: ReadonlySet<string> = new Set();
  try { earlier = closing.citedOn(parsed.day, parsed.time_zone); } catch { earlier = new Set(); }
  const unrecorded = set.filter((pursuit) => !cited.has(pursuit.ref.id) && !earlier.has(pursuit.ref.id));
  if (unrecorded.length === 0) return null;
  const named = unrecorded.map((pursuit) => `${pursuit.private ? 'Pursuit in Yours' : pursuit.name} ${JSON.stringify(pursuit.ref)}`
    + (pursuit.private ? '' : ` (${String(pursuit.progress.value)} ${pursuit.progress.unit})`));
  const one = named.length === 1;
  const list = one ? named[0]! : `${named.slice(0, -1).join(', ')} and ${named.at(-1)!}`;
  return refuse(`this conversation set the number of ${list} for ${parsed.day}, and no record here is about ${one ? 'it' : 'them'}. `
    + `A number they said comes from something they did: add ${one ? 'it' : 'each'} as a record of its own, done, in their words, with its ref `
    + 'as `pursuit` (not in `left_out`, which is only for what the evening asked about).');
};

/** What an `episode.record` call would be refused for, before the owner is asked; `null` when it
 *  would run. 2026-11-30: and a record that says nothing of a pursuit its evening asked about: no record about it, and
 *  not in `left_out`. The approved run never checks it: the owner said yes to what their ask showed. */
export const checkEpisodeRecord = async (deps: ChatToolHandlerDeps, raw: unknown, ctx: ChatDispatchContext): Promise<ChatDispatchResult | null> => {
  const checked = run(deps, raw, ctx);
  if ('ok' in checked) return checked;
  // 2026-12-25 (D-343 §10.66) — one that only takes something off a day records nothing, so it owes no word of what its evening asked.
  if (checked.records.length === 0) return null;
  const misfiled = await misfiledRefusal(deps, ctx, checked);
  if (misfiled !== null) return misfiled;
  // A record linked by its own words is about its pursuit (`linkByName`).
  const parsed = await linkByName(deps, ctx, checked);
  const left = leftOutPursuits(deps, parsed.day, new Set([...citedPursuits(ofTheDay(parsed.records)), ...parsed.left_out]), parsed.time_zone);
  if (left.length === 0) return numberSetRefusal(deps, ctx, parsed);
  const one = left.length === 1;
  const refs = left.map((pursuit) => JSON.stringify({ collection: 'asset', id: pursuit.id }));
  const named = left.map((pursuit, n) => `${pursuit.name} ${refs[n]!}`);
  const list = named.length === 1 ? named[0]! : `${named.slice(0, -1).join(', ')} and ${named.at(-1)!}`;
  // 2026-12-11 (D-342 §56 slice 2) — and a record of one kept on another day, named as that day's: told only that no record
  //   was about it, a close that kept "I ran it on Sunday" on its Sunday resent it unchanged (live, 3 of 3 turns looped to their
  //   last round with no answer); told this, the run of the evening's own day came back 5 of 6 (replayed), from 0 of 6.
  const leftIds = new Set(left.map((pursuit) => pursuit.id));
  const otherDays = [...new Set(parsed.records.filter((record) => record.day !== undefined && record.day !== parsed.day
    && [...citedPursuits([record])].some((id) => leftIds.has(id))).map((record) => record.day!))].sort();
  // 2026-12-23 (D-343 §10.56; the owner: "Fix, then rerun") — and one they said to leave out: told only "If they said
  //   anything about it … add it, done or skipped", case 1's "Leave Work that helps people out: we're away" came back
  //   skipped (run 1 of year 2's part 3). Replayed after this refusal, in `left_out` 7 of 8 as it was, 8 of 8.
  return refuse(`the evening of ${parsed.day} asked them about ${list}, and no record here is about ${one ? 'it' : 'them'}. `
    + (otherDays.length === 0 ? '' : `The record${otherDays.length > 1 ? 's' : ''} of ${one ? 'it' : 'them'} on ${otherDays.join(' and ')} `
      + `${otherDays.length > 1 ? 'are' : 'is'} of ${otherDays.length > 1 ? 'those days' : 'that day'}, not of ${parsed.day}. `)
    + `If they said anything about ${one ? 'it' : 'one'}, even in passing ("no run today" is skipped), add it, done or skipped, in their words, `
    + `with its ref as \`item\`. If they said nothing of ${one ? 'it' : 'one'}, or said to leave `
    + `${one ? 'it' : 'one'} out, name it in \`left_out\`${one ? `: [${refs[0]!}]` : ' by its ref'}.`);
};

/** The days whose records say they did an item, the earliest first. */
const daysDone = (deps: ItemDays, ref: SituationRef, time_zone?: string): string[] =>
  [...new Set(sameItemRefs(deps, ref).flatMap((same) => (deps.getClosingRecords?.()?.doneOn(same, time_zone) ?? []).map(({ day }) => day)))].sort();
/** Each of those days says skipped now, by the item's own name (the record's words may be another thing's: "Paid the City Water
 *  bill", filed under Acme Power); a private one's in the words it had. */
const correctDays = (deps: ItemDays, ref: SituationRef, name: string): void => {
  const title = shownName(deps, ref, name) === name ? name : undefined;
  for (const same of sameItemRefs(deps, ref)) deps.getClosingRecords?.()?.takeBack(same, title);
};
/** 2026-12-24 (D-343 §10.64) — both at once, for an item the owner opened again in the app: the days it corrected. */
export const takeBackDays = (deps: ItemDays, ref: SituationRef, name: string): string[] => {
  const days = daysDone(deps, ref);
  if (days.length > 0) correctDays(deps, ref, name);
  return days;
};

/** 2026-12-24 (D-343 §10.63) — a commitment or a booking a `work.update` opens again on the owner's yes, by its name, and the
 *  days whose records say they did it. A task is opened again for more work as well as for a mistake, so its day stands.
 *  `undefined` when no record says so, or the caller may not record a day. */
const takenBackBy = (deps: ChatToolHandlerDeps, raw: unknown, ctx: ChatDispatchContext)
  : { readonly ref: SituationRef; readonly name: string; readonly days: readonly string[] } | undefined => {
  const args = isPlainObject(raw) ? raw : {};
  const takesBack = args.kind === 'commitment' ? args.done === false : args.kind === 'booking' && args.state === 'confirmed' && args.starts_at === undefined;
  const closing = deps.getClosingRecords?.();
  if (!takesBack || closing === undefined || typeof args.id !== 'string' || !ownersCall(ctx) || !admitted(deps, ctx.execution_source)) return undefined;
  const ref = closing.item({ collection: args.kind as string, id: args.id.trim() })?.ref;
  const open = ref === undefined ? undefined : reopenOf(deps, ref);
  if (ref === undefined || open === undefined) return undefined;
  const days = daysDone(deps, ref, ctx.time_zone);
  return days.length === 0 ? undefined : { ref, name: open.name, days };
};

/** `work.update`, whose yes that opens a commitment or a booking again also corrects each day that says they did it
 *  ({@link correctDays}). 2026-12-24 (D-343 §10.63) — both models take a mistake back with this call, and
 *  sent from here to the day's own record Agnes never made it, and said the bill was open; DeepSeek did, for a second yes.
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
export const createItemUpdateHandler = (deps: ChatToolHandlerDeps): Tier1Handler => async (raw, ctx) => {
  const wrong = ownerApproved(ctx) ? takenBackBy(deps, raw, ctx) : undefined;
  const result = await createWorkUpdateHandler(deps)(raw, ctx);
  if (!result.ok || wrong === undefined) return result;
  try { correctDays(deps, wrong.ref, wrong.name); } catch { return result; }
  return { ok: true, result: { ...result.result as Record<string, unknown>, days_corrected: wrong.days,
    next: 'It is open again as it was, and the record of each day in days_corrected says skipped now, not done: make no other call for it.' } };
};

/** 2026-12-24 (D-343 §10.63) — the item a `work.update` closes, or opens again, by its name, as {@link episodeRecordAsk} names a
 *  day's: for the chat's later turns, whose record of the call holds only its id. And the days its yes corrects, for the
 *  owner's card. */
export const itemChangeLabels = (deps: ChatToolHandlerDeps, raw: unknown, ctx: ChatDispatchContext)
  : { readonly closes?: Record<string, string>; readonly reopens?: Record<string, string>; readonly corrects?: Record<string, string> } => {
  const args = isPlainObject(raw) ? raw : {};
  const { kind, id } = args;
  if (typeof id !== 'string' || typeof kind !== 'string' || !CLOSED_AS_DONE.has(kind)) return {};
  const ended = typeof args.done === 'boolean' ? args.done : args.state === 'confirmed' ? false : args.state !== undefined && kind !== 'task' ? true : undefined;
  if (ended === undefined) return {};
  const item = deps.getClosingRecords?.()?.item({ collection: kind, id: id.trim() })?.ref;
  const store = deps.getWorkEntityCrudDeps?.()?.store;
  const name = item === undefined ? undefined : kind === 'mail_fact' ? deps.getMailFacts?.()?.read(item.id)?.title
    : kind === 'task' ? store?.readTask(item.id)?.title : kind === 'commitment' ? store?.readCommitment(item.id)?.statement : store?.readBooking(item.id)?.title;
  if (item === undefined || name === undefined) return {};
  const days = takenBackBy(deps, raw, ctx)?.days ?? [];
  return { [ended ? 'closes' : 'reopens']: { [id]: shownName(deps, item, name) },
    ...(days.length > 0 ? { corrects: Object.fromEntries(days.map((day) => [day, approvalDayWords(day)])) } : {}) };
};
