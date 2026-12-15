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
import { COLLECTION_GRANT_PREFIX, isAssetDate, isOwnersOwnCall, readRefusalSentence, zonedWallClockToEpochMs, type ChatDispatchContext, type ChatDispatchResult, type ExecutionSource, type SituationRef } from '@recued/contracts';
import type { Tier1Handler } from '@recued/middleware/internal-tool-registry/index.js';
import { isAiToolPrincipal, isCollectionReadGrantedForDispatch, neededSwitchOff, TASK_MARK_DONE_OP_ID, type ChatToolHandlerDeps } from './chat-tool-handlers.js';
import { guardTaskMarkDone } from './work-entity-crud-handler.js';
import type { ClosingItem, ClosingRecordInput, RecordedOfDay } from './situations/closing-records.js';
import { pauseUntilFits } from './situations/pursuit-pause.js';
import { namedIn } from './situations/record-links.js';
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

interface Parsed { readonly day: string; readonly time_zone?: string; readonly records: readonly ClosingRecordInput[];
  /** 2026-11-30 — the pursuits the owner said nothing of, by their local ids: kept nowhere, said on the ask. */
  readonly left_out: readonly string[] }
/** The tasks a day's records tick off: each one recorded as done. */
const tickOffs = (records: readonly ClosingRecordInput[]): ClosingRecordInput[] =>
  records.filter((record) => record.outcome === 'done' && record.item?.ref.collection === 'task');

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
  if (!Array.isArray(raw.records) || raw.records.length === 0 || raw.records.length > RECORDS_MAX) {
    return refuse(`\`records\` lists what they did or skipped that day, 1 to ${RECORDS_MAX} of them`);
  }
  const seen = new Set<string>(); const records: ClosingRecordInput[] = [];
  for (const [index, row] of raw.records.entries()) {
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
  // 2026-12-08 (D-342 §51) — whether the kept one cites an item is its `cites_item`, not whether it has a `ref`: one citing
  //   only the pursuit it served has that pursuit as its `ref`, so a no to a pursuit sent again in its own shape, which
  //   replaces it, was refused as one in the other, and "not until January" after the day's "skip Spanish" was lost (live).
  // 2026-12-08 (D-343 §10.46) — and of the same pursuit: one naming only other pursuits is another thing, kept apart.
  const pursuitsOf = (done: RecordedOfDay): string[] => [done.pursuit?.id, done.ref?.collection === 'asset' ? done.ref.id : undefined]
    .filter((id): id is string => id !== undefined);
  const twinOf = (record: ClosingRecordInput) => keptBy(dayOf(record)).find((done) => done.outcome === record.outcome
    && (record.item !== undefined) !== done.cites_item && plainWords(done.title) === plainWords(record.title)
    && (record.pursuit === undefined || pursuitsOf(done).length === 0 || pursuitsOf(done).includes(record.pursuit.ref.id)));
  // 2026-12-08 (D-342 §51) — a no until a day, of a no of the same pursuit the day keeps in its other shape without that
  //   day, is new about the day: it takes the kept one's shape, so it replaces it. Another pursuit's is not its to take.
  for (const [n, record] of records.entries()) {
    const twin = record.until !== undefined ? twinOf(record) : undefined;
    if (twin === undefined || twin.until === record.until || ![twin.ref?.id, twin.pursuit?.id].includes(record.pursuit?.ref.id)) continue;
    if (!twin.cites_item) { const { item: _cited, ...bare } = record; records[n] = bare; continue; }
    const cited = twin.ref !== undefined ? closing.item(twin.ref, zone) : null;
    if (cited !== null) records[n] = { ...record, item: cited };
  }
  const repeats = records.filter((record) => twinOf(record) !== undefined);
  // 2026-12-05 (the owner: "build together", the year on all fixes) — told everything the day keeps, not only the repeat:
  //   told the one, the year's 48th evening sent the day's run and lesson again in new words ("Long run today: 21.1 km"
  //   beside "Long run: 21.1 km"), as new. Eight records on five days.
  if (repeats.length > 0) {
    return refuse(`${[...new Set(repeats.map(dayOf))].map((day) => `${day} already keeps ${keptWords(keptBy(day))}`).join('; ')}`
      + ': send only what is new about that day, or nothing');
  }
  // 2026-11-30 — the pursuits its evening asked about that the owner said nothing of, each by its ref.
  const leftOut: string[] = [];
  if (raw.left_out !== undefined) {
    if (!Array.isArray(raw.left_out) || raw.left_out.length > LEFT_OUT_MAX) {
      return refuse(`\`left_out\` lists the pursuits they said nothing of, each by its \`ref\`, at most ${String(LEFT_OUT_MAX)}`);
    }
    for (const [index, value] of raw.left_out.entries()) {
      const ref = refOf(value);
      if (ref === null || ref.collection !== 'asset') return refuse(`left_out[${String(index)}] is one of their pursuits' \`ref\`: {"collection": "asset", "id": …}`);
      const found = closing.pursuit(ref, raw.day, zone);
      if (found === null) return refuse(`left_out[${String(index)}] names no pursuit they were working toward on ${raw.day} (\`${ref.id}\`)`);
      if (!leftOut.includes(found.ref.id)) leftOut.push(found.ref.id);
    }
  }
  if (tickOffs(records).length > 0) {
    const gate = deps.getOpAdmissionGate?.();
    if (gate === undefined || ctx.execution_source === undefined || !gate.isOpGranted(ctx.execution_source, TASK_MARK_DONE_OP_ID)) {
      return neededSwitchOff('episode.record', TASK_MARK_DONE_OP_ID, ctx.execution_source);
    }
    if (deps.getWorkEntityCrudDeps?.() === undefined) return { ok: false, reason: 'execution_error', detail: 'episode.record: tasks cannot be ticked off on this server' };
  }
  return { day: raw.day, ...(zone !== undefined ? { time_zone: zone } : {}), records, left_out: leftOut };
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
  const key = (ref: SituationRef): string => JSON.stringify([ref.collection, ref.id]);
  const cited = new Set(parsed.records.flatMap((record) => (record.item ? [key(record.item.ref)] : [])));
  const records = parsed.records.map((record): ClosingRecordInput => {
    if (record.item !== undefined || record.pursuit !== undefined) return record;
    const on = record.day ?? parsed.day;
    const { pursuits, events } = candidates.get(on)!;
    const named = namedIn(record.title, pursuits);
    const pursuit = named ? closing.pursuit(named.ref, on, parsed.time_zone) : null;
    const event = namedIn(record.title, events.filter((candidate) => !cited.has(key(candidate.ref))), true);
    const item = event ? closing.item(event.ref, parsed.time_zone) : null;
    if (item !== null) cited.add(key(item.ref));
    return { ...record, ...(item !== null ? { item } : {}), ...(pursuit !== null ? { pursuit } : {}) };
  });
  return { ...parsed, records };
};
/** The pursuits a day's records count toward, as an item or as the one an item served, each named as the close names
 *  it, a private one as "Pursuit in Yours". */
const countsToward = (deps: ChatToolHandlerDeps, parsed: Parsed): Array<{ readonly id: string; readonly name: string }> => {
  let pursuits: ReturnType<NonNullable<ReturnType<NonNullable<ChatToolHandlerDeps['getClosingRecords']>>>['pursuitsOn']> = [];
  try { pursuits = deps.getClosingRecords?.()?.pursuitsOn(parsed.day, parsed.time_zone) ?? []; } catch { pursuits = []; }
  const ids = citedPursuits(parsed.records);
  return pursuits.filter((pursuit) => ids.has(pursuit.ref.id)).map((pursuit) => ({ id: pursuit.ref.id, name: pursuit.private ? 'Pursuit in Yours' : pursuit.name }));
};
/** 2026-11-30 — what the owner's ask names of a day's record: the pursuits it counts toward, linked by name too, and
 *  those its evening asked about that it leaves out. Undefined for a call its check would refuse. */
export const episodeRecordAsk = async (deps: ChatToolHandlerDeps, raw: unknown, ctx: ChatDispatchContext)
  : Promise<{ readonly counts_toward: ReadonlyArray<{ id: string; name: string }>; readonly left_out: ReadonlyArray<{ id: string; name: string }> } | undefined> => {
  const parsed = run(deps, raw, ctx);
  if ('ok' in parsed) return undefined;
  const linked = await linkByName(deps, ctx, parsed);
  // What it leaves out is what no record of that day is about, named in `left_out` or not: that is what the owner is asked to see.
  return { counts_toward: countsToward(deps, linked), left_out: leftOutPursuits(deps, linked.day, citedPursuits(ofTheDay(linked.records)), linked.time_zone) };
};

export const createEpisodeRecordHandler = (deps: ChatToolHandlerDeps): Tier1Handler => async (raw, ctx) => {
  const checked = run(deps, raw, ctx);
  if ('ok' in checked) return checked;
  const parsed = await linkByName(deps, ctx, checked);
  try {
    const saved = deps.getClosingRecords!()!.record(parsed);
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
    const ticked: string[] = []; const notTicked: string[] = [];
    for (const record of tickOffs(parsed.records)) {
      try {
        if (crud === undefined) throw new Error('unavailable');
        const completedAt = completedAtOn(record.day ?? parsed.day);
        await guardTaskMarkDone(crud, { id: record.item!.ref.id, done: true, ...(completedAt !== undefined ? { completed_at: completedAt } : {}) });
        ticked.push(record.title);
      } catch { notTicked.push(record.title); }
    }
    // D-343 (the owner's day audit, 2026-11-15) — a task recorded as skipped is still open: "Didn't call
    // the plumber" left it due that day and the chat moved on. Said here, where the reply after the
    // owner's yes is written, so the chat offers to move it.
    const stillOpen = parsed.records.flatMap((record) => {
      if (record.outcome !== 'skipped' || record.item?.ref.collection !== 'task') return [];
      const task = crud?.store.readTask(record.item.ref.id);
      return task !== null && task !== undefined && task.completed_at == null ? [{ title: task.title, id: task.id }] : [];
    });
    const toward = countsToward(deps, parsed);
    return { ok: true, result: { recorded: saved.length, day: parsed.day,
      // 2026-12-04 — a record kept on another day says which, so the answer can.
      records: saved.map((episode, n) => ({ title: episode.title, outcome: episode.outcome,
        ...(parsed.records[n]?.day !== undefined ? { day: parsed.records[n]!.day } : {}) })),
      // 2026-11-30 — the pursuits the day's records count toward, so the answer names them, the linked ones too.
      ...(toward.length > 0 ? { counts_toward: toward.map((pursuit) => pursuit.name) } : {}),
      ...(ticked.length > 0 ? { ticked_off: ticked } : {}), ...(notTicked.length > 0 ? { not_ticked_off: notTicked } : {}),
      ...(stillOpen.length > 0 ? { still_open: stillOpen,
        next: 'These skipped tasks are still open. Ask the user whether to move each to another day; change nothing until they say.' } : {}) } };
  } catch (e) {
    return { ok: false, reason: 'execution_error', detail: `episode.record failed: ${e instanceof Error ? e.message : String(e)}` };
  }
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

/** What an `episode.record` call would be refused for, before the owner is asked; `null` when it
 *  would run. 2026-11-30: and a record that says nothing of a pursuit its evening asked about: no record about it, and
 *  not in `left_out`. The approved run never checks it: the owner said yes to what their ask showed. */
export const checkEpisodeRecord = async (deps: ChatToolHandlerDeps, raw: unknown, ctx: ChatDispatchContext): Promise<ChatDispatchResult | null> => {
  const checked = run(deps, raw, ctx);
  if ('ok' in checked) return checked;
  // A record linked by its own words is about its pursuit (`linkByName`).
  const parsed = await linkByName(deps, ctx, checked);
  const left = leftOutPursuits(deps, parsed.day, new Set([...citedPursuits(ofTheDay(parsed.records)), ...parsed.left_out]), parsed.time_zone);
  if (left.length === 0) return null;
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
  return refuse(`the evening of ${parsed.day} asked them about ${list}, and no record here is about ${one ? 'it' : 'them'}. `
    + (otherDays.length === 0 ? '' : `The record${otherDays.length > 1 ? 's' : ''} of ${one ? 'it' : 'them'} on ${otherDays.join(' and ')} `
      + `${otherDays.length > 1 ? 'are' : 'is'} of ${otherDays.length > 1 ? 'those days' : 'that day'}, not of ${parsed.day}. `)
    + `If they said anything about ${one ? 'it' : 'one'}, even in passing ("no run today" is skipped), add it, done or skipped, in their words, `
    + `with its ref as \`item\`. If they said nothing of ${one ? 'it' : 'one'}, name it in \`left_out\`${one ? `: [${refs[0]!}]` : ' by its ref'}.`);
};
