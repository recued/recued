/** D-343 slice 2 (§4, ruling 18) — the owner's closing records: what they did or skipped on a day,
 *  in their own words, one record per thing they report, kept as an episode for ever (ruling 8).
 *  The chat's `episode.record` writes a day's records in one call, which the owner approves once.
 *
 *  - A record is a stored, declared episode (`assembly_rule: 'owner_record.v1'`, `storage_reason:
 *    'owner_record'`) with its `outcome`. It cites the agenda item it is about as its subject and
 *    evidence, or nothing for something done that was not planned.
 *  - An event's record takes the event's window, its place and the people in it whom Recued
 *    knows; a booking's, its slot and its counterparty. Every other record spans its day, up to
 *    now when the day is today: an episode never ends in the future.
 *  - One record per item per day: recording an item again that day replaces its record.
 *  - The owner's record has the final say (D-325): the episode Recued assembled for the same item
 *    gives way to it (`episode-runtime.ts`), and a skipped one is left out of what they did. */
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  assetDateAt, eventSpanIn, parseQualifiedWorkEntityId, pursuitPauseLiftedAt, zonedWallClockToEpochMs, type Episode, type SituationRef, type SituationWindow,
  type WorkEntity, type WorkEntityKind, PURSUIT_CLASS_ID,
} from '@recued/contracts';
import type { CalendarCollectionTable } from '../collections/calendar/calendar-table.js';
import type { ContactStore } from '../storage/contact-store.js';
import type { MailFactStore } from '../storage/mail-fact-store.js';
import type { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import type { ReminderStore } from '../storage/reminder-store.js';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { pursuitTargetNumber } from './asset-types.js';
import { createPursuitEveningAsks } from './pursuit-evening-asks.js';
import { pursuitPausedUntil } from './pursuit-pause.js';
import { pursuitLastDone } from './pursuit-schedule.js';

export type ClosingOutcome = 'done' | 'skipped';
/** The agenda item a record cites, as its own store keeps it. */
export interface ClosingItem {
  readonly ref: SituationRef;
  readonly when?: SituationWindow;
  readonly place?: string;
  readonly people: readonly string[];
}
export interface ClosingRecordInput {
  readonly title: string; readonly outcome: ClosingOutcome; readonly item?: ClosingItem;
  /** 2026-11-30 — the pursuit the item served (the Spanish group for "Learn Spanish"): the record
   *  counts in its history too, as a second subject. The season drive's records of a class or a
   *  parkrun went on the event alone, and the pursuit's days missed them. */
  readonly pursuit?: ClosingItem;
  /** 2026-12-04 (the owner: "go ahead with the order of the fixes") — the day it happened, when the owner says it was
   *  another day than the one the call records ("Ran the half marathon on Sunday", told the Saturday after): kept on
   *  that day. The year time-lapse kept the race on the day it was told, six days late, its words naming the right one. */
  readonly day?: string;
  /** 2026-12-06 (D-342 §37; the owner: "or pursuits if benefit more than one") — the other pursuits it served, beside
   *  `pursuit` ("read a law article in Spanish"): the record counts in each one's history. */
  readonly also?: readonly ClosingItem[];
  /** 2026-12-06 (D-342 §36) — a skip the owner said no to (a suggestion turned down), and why in their words. */
  readonly declined?: true;
  readonly reason?: string;
  /** 2026-12-08 (D-342 §51) — on a no to a pursuit, the first day it may come up again. */
  readonly until?: string;
  /** 2026-12-11 (D-342 §53) — a no that gives no reason keeps the reason of the no it saves again (the same record: its words
   *  that day, D-343), as a pause started on a pursuit's page with no why does: the owner's words of that morning stay. */
  readonly keepReason?: true;
}
export interface ClosingRecords {
  /** The item a ref names, read from its own store; `null` when there is none. An all-day
   *  event's window is its days on `time_zone`'s clock (the server's when none is given). */
  item(ref: SituationRef, time_zone?: string): ClosingItem | null;
  /** 2026-11-30 — one of the owner's pursuits they were working toward on `day`, by its ref (local, or
   *  the id `work.search` gives): still worked toward, or ended that day or later on `time_zone`'s clock.
   *  `null` for anything else, one that ended before that day included. */
  pursuit(ref: SituationRef, day?: string, time_zone?: string): ClosingItem | null;
  /** Today on a zone's clock (the server's when none is given): the latest day a record is for. */
  today(time_zone?: string): string;
  /** A day's records, written together; one the owner said happened on another day (its `day`) is kept on that day.
   *  2026-12-25 (D-343 §10.66) — `take_off`: the ids of records the owner wants left out of the day after all
   *  (`RecordedOfDay.id`), gone in the same write; one this call records again is kept. */
  record(input:{ day: string; records: readonly ClosingRecordInput[]; time_zone?: string; take_off?: readonly string[] }): Episode[];
  /** 2026-12-25 (D-343 §10.66) — the id a record of that day is kept by: that of the one it replaces, when the day has one. */
  idOf(day: string, record: ClosingRecordInput): string;
  /** D-343 (2026-11-15) — what is already recorded for a day, from any conversation (a Telegram
   *  chat, the app's, an email's): each record's words, outcome, the item it cites if any, and when
   *  it was written. A record of the same item on the same day replaces it (`recordId`). */
  recorded(day: string, time_zone?: string): RecordedOfDay[];
  /** 2026-12-24 (D-343 §10.63) — the days whose records say the owner did this item, the latest first, each in its words. */
  doneOn(ref: SituationRef, time_zone?: string): Array<{ readonly day: string; readonly title: string }>;
  /** 2026-12-24 (D-343 §10.63) — each of those records says skipped instead, on its own day, under `title` when one is given. */
  takeBack(ref: SituationRef, title?: string): Episode[];
  /** 2026-11-30 — the pursuits the evening notice of `day` asked about (Ask me in the evening, as often as each one's How
   *  often), still worked toward: each by its ref and name, and whether it is private. None for a day no notice asked. */
  asked(day: string): Array<{ readonly ref: SituationRef; readonly name: string; readonly private: boolean }>;
  /** 2026-11-30 (the owner: "a pursuit … is actually just a tool call away, from any where and whenever") — the ids of
   *  the assets (a pursuit among them) the day's records already cite, as their item or as the pursuit one served, from
   *  any conversation: a pursuit recorded at noon is not one the evening's record leaves out. */
  citedOn(day: string, time_zone?: string): ReadonlySet<string>;
  /** 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — the day a pursuit comes up again when it is paused today
   *  (`pursuitPausedUntil`, as the morning and the evening read it), or `undefined`. */
  pausedUntil(id: string, time_zone?: string): string | undefined;
  /** 2026-11-30 (the owner: "episode.record -> this_earlier_day -> agenda has it on this date -> link it") — the
   *  owner's pursuits they were working toward on `day` (`pursuit`'s rule: still worked toward, or ended that day or
   *  later), each by its ref and name, and whether it is private: what a record of that day can be linked to by name. */
  pursuitsOn(day: string, time_zone?: string): Array<{ readonly ref: SituationRef; readonly name: string; readonly private: boolean;
    /** 2026-12-19 — its progress as it stands, for the record's answer to show beside it (`episode-record-tool`). */
    readonly progress?: { readonly value: number; readonly unit: string };
    /** 2026-12-26 — whether it works toward a number (`pursuitTargetNumber`), kept or not yet. */
    readonly target?: true }>;
  /** 2026-12-19 (the owner: "fix the still open", case 1's check-in 23) — the pursuits worked toward on `day` whose number
   *  (`readings.progress`) is dated that day on `time_zone`'s clock and was last set by `by`, the ref a conversation's or an
   *  app's write keeps (`aiAssetSourceRef`: `chat:<session>`, `mcp:<token>`): a number the owner said there. Not one an app
   *  or device feeds, nor one the owner typed in Yours. */
  numberSetOn?(day: string, by: string, time_zone?: string): Array<{ readonly ref: SituationRef; readonly name: string; readonly private: boolean;
    readonly progress: { readonly value: number; readonly unit: string } }>;
}
export interface RecordedOfDay {
  /** 2026-12-25 (D-343 §10.66) — what `record`'s `take_off` names it by. */
  readonly id: string;
  readonly title: string; readonly outcome: ClosingOutcome;
  readonly ref?: SituationRef; readonly recorded_at: number;
  /** 2026-11-30 — the pursuit it served, beside its item (its second subject), so a close marks that pursuit recorded too. */
  readonly pursuit?: SituationRef;
  /** 2026-12-08 (D-342 §51) — whether it cites an item, its id being that item's (`recordId`). Its `ref` is its first subject,
   *  which for a record citing only the pursuit it served is that pursuit: such a record cites none, its id its words. */
  readonly cites_item: boolean;
  /** 2026-12-08 (D-342 §51) — for a no to a pursuit until a day, the day (`Episode.until`). */
  readonly until?: string;
}

const DAY = 86_400_000;
const WORK_KINDS: ReadonlySet<string> = new Set(['task', 'note', 'commitment', 'booking', 'project']);
const isoDay = (at: number): string => new Date(at).toISOString().slice(0, 10);
const words = (title: string): string => title.normalize('NFKC').toLocaleLowerCase('en').replace(/\s+/gu, ' ').trim();

export const createClosingRecords = (deps: {
  db: Database.Database;
  history: ReturnType<typeof createProactiveHistoryStore>;
  work: WorkEntityStore;
  calendars: () => ReadonlyArray<{ slug: string; table: Pick<CalendarCollectionTable, 'getByRecordId'> }>;
  contacts?: Pick<ContactStore, 'getByContactIdResolved' | 'getByAnyEmail'>;
  mailFacts?: Pick<MailFactStore, 'getThing'>;
  reminders?: Pick<ReminderStore, 'get'>;
  timeZone: () => string;
  now?: () => number;
  /** A day's records were written (closing from Telegram, Slack or the chat): an open Yours or
   *  Today refreshes from it, as from any warehouse change. */
  onRecorded?: (episodes: readonly Episode[]) => void;
  /** 2026-12-25 (D-343 §10.66) — and records taken off a day, by their ids. */
  onTakenOff?: (ids: readonly string[]) => void;
}): ClosingRecords => {
  const now = deps.now ?? Date.now;
  const resolver = createWorkEntityResolver(deps.work);
  /** The people a record names: contacts Recued knows, never a bare address. */
  const known = (values: readonly (string | undefined)[]): string[] => [...new Set(values.flatMap(value => {
    if (!value) return [];
    const contact = deps.contacts?.getByContactIdResolved(value) ?? deps.contacts?.getByAnyEmail(value);
    return contact?.contact_id ? [contact.contact_id] : [];
  }))];
  /** A task, note, commitment, booking or project by its local id or the id `work.search` gives. */
  const workRow = (kind: WorkEntityKind, id: string): WorkEntity | null => {
    const qualified = parseQualifiedWorkEntityId(id);
    if (qualified === null) return resolver.readEntity(kind, id);
    if (qualified.kind !== kind) return null;
    return qualified.identity === 'source' ? resolver.readEntityBySourceIdentity(kind, qualified.source_id, qualified.record_id)
      : resolver.readEntity(kind, qualified.record_id);
  };
  const zoneOf = (time_zone?: string): string => time_zone ?? deps.timeZone();
  const item = (ref: SituationRef, time_zone?: string): ClosingItem | null => {
    if (ref.collection === 'calendar') {
      const colon = ref.id.indexOf(':');
      const calendar = colon > 0 ? deps.calendars().find(row => row.slug === ref.id.slice(0, colon)) : undefined;
      const row = calendar?.table.getByRecordId(ref.id.slice(colon + 1));
      if (!row || row.hot.status === 'cancelled') return null;
      const span = eventSpanIn(row.hot, zoneOf(time_zone));
      return { ref: { collection: 'calendar', id: ref.id }, when: { from: span.start, to: span.end },
        ...(row.hot.location ? { place: row.hot.location } : {}),
        people: known((row.event.attendees ?? []).filter(person => !person.is_self).map(person => person.email)) };
    }
    if (WORK_KINDS.has(ref.collection)) {
      const row = workRow(ref.collection as WorkEntityKind, ref.id);
      if (!row || row.deleted_at !== undefined) return null;
      const local = { collection: ref.collection, id: row.id };
      if (row._kind === 'booking') {
        return { ref: local, ...(row.slot_start_at !== undefined && row.slot_end_at !== undefined ? { when: { from: row.slot_start_at, to: row.slot_end_at } } : {}),
          people: known([row.counterparty_contact_id]) };
      }
      return { ref: local, people: row._kind === 'commitment' ? known([row.counterparty_contact_id]) : [] };
    }
    if (ref.collection === 'asset') {
      // By its local id, or the id `work.search` gives (the owner's day, 2026-11-14: a record that
      // cited a pursuit by that id was refused as naming no item).
      let qualified: ReturnType<typeof parseQualifiedWorkEntityId> = null;
      try { qualified = parseQualifiedWorkEntityId(ref.id); } catch { qualified = null; }
      const local = qualified !== null && qualified.kind === 'asset' && qualified.identity !== 'source' ? qualified.record_id : ref.id;
      const asset = deps.work.readAsset(local);
      return asset && asset.deleted_at == null ? { ref: { collection: 'asset', id: asset.id, ...(ref.field ? { field: ref.field } : {}) }, people: [] } : null;
    }
    if (ref.collection === 'occasion') return deps.history.occasion(ref.id) ? { ref: { collection: 'occasion', id: ref.id }, people: [] } : null;
    if (ref.collection === 'reminder') return deps.reminders?.get(ref.id) ? { ref: { collection: 'reminder', id: ref.id }, people: [] } : null;
    if (ref.collection === 'mail_fact') return deps.mailFacts?.getThing(ref.id) ? { ref: { collection: 'mail_fact', id: ref.id }, people: [] } : null;
    return null;
  };
  const pursuit = (ref: SituationRef, day?: string, time_zone?: string): ClosingItem | null => {
    if (ref.collection !== 'asset') return null;
    const found = item({ collection: 'asset', id: ref.id });
    const asset = found ? deps.work.readAsset(found.ref.id) : null;
    if (!asset || asset.class_id !== PURSUIT_CLASS_ID) return null;
    // 2026-11-30 (D-343 ruling 25) — or one that ended that day or later: "No Spanish — I'm going to let Spanish
    //   go for now" is ended in the close itself, before the day's record, and the season drive's day 3 then lost
    //   its link (the record went again without it). A late close of an earlier day is the same.
    const endedAt = asset.field_sources.status?.at;
    const workedThatDay = asset.status === 'active' || asset.status === 'lent'
      || (day !== undefined && endedAt !== undefined && assetDateAt(endedAt, zoneOf(time_zone)) >= day);
    return workedThatDay ? { ref: { collection: 'asset', id: asset.id }, people: [] } : null;
  };
  /** One record per item per day, and per thing said for a record with none; with `byPursuit`, per thing said of that
   *  pursuit (`idOf`). */
  const recordId = (day: string, record: Pick<ClosingRecordInput, 'title' | 'item'>, byPursuit?: string): string => `episode-${createHash('sha256').update(JSON.stringify(['closing', day,
    ...(record.item ? [record.item.ref.collection, record.item.ref.id, record.item.ref.field ?? ''] : [words(record.title), ...(byPursuit !== undefined ? [byPursuit] : [])])])).digest('hex')}`;
  /** 2026-12-08 (D-343 §10.46; the owner, asked whether two pursuits' records in the same words should stay apart: "yes")
   *  — a record citing no item is its words, as before, unless the day keeps those words for another pursuit: then its
   *  words and its pursuit. They were its words alone, so guitar's "Practice" replaced piano's. Its own pursuit's record
   *  in those words, or one in them that served none, it still replaces. */
  const idOf = (day: string, record: ClosingRecordInput): string => {
    if (record.item !== undefined || record.pursuit === undefined) return recordId(day, record);
    const pursuit = record.pursuit.ref.id;
    const own = recordId(day, record, pursuit);
    if (deps.history.episode(own) !== null) return own;
    const plain = recordId(day, record); const kept = deps.history.episode(plain);
    return kept !== null && kept.subjects[0] !== undefined && kept.subjects[0].id !== pursuit ? own : plain;
  };
  const eveningAsks = createPursuitEveningAsks(deps.db);
  /** The owner's records of a day on `time_zone`'s clock, from any conversation. */
  const ownerRecordsOf = (day: string, time_zone?: string) => {
    const zone = zoneOf(time_zone);
    const from = zonedWallClockToEpochMs(day, zone); const until = zonedWallClockToEpochMs(isoDay(Date.parse(`${day}T00:00:00Z`) + DAY), zone);
    return from === null || until === null ? [] : deps.history.ownerRecordsIn(from, until);
  };
  /** The owner's records that say this item was done, the latest first. */
  const doneRecordsOf = (ref: SituationRef): Episode[] => deps.history.listedEpisodes({ subject: ref }, 100)
    .filter(episode => episode.assembly_rule === 'owner_record.v1' && episode.outcome === 'done'
      // Its item is its first subject; one that only served it is another thing's record.
      && episode.subjects[0]?.collection === ref.collection && episode.subjects[0].id === ref.id);
  /** The day an item's record is kept on, by its id: read on another zone's clock, its time alone can be the day before's. */
  const keptOn = (episode: Episode, zone: string): string => {
    const near = assetDateAt(episode.when.from, zone); const at = Date.parse(`${near}T00:00:00Z`);
    return [near, isoDay(at - DAY), isoDay(at + DAY)]
      .find(day => recordId(day, { title: episode.title, item: { ref: episode.subjects[0]!, people: [] } }) === episode.id) ?? near;
  };
  return {
    item,
    pursuit,
    today: time_zone => assetDateAt(now(), zoneOf(time_zone)),
    asked: day => deps.work.listAssets({ asset_class: { id: PURSUIT_CLASS_ID, match: 'only' }, limit: 200 })
      .filter(asset => asset.deleted_at == null && (asset.status === 'active' || asset.status === 'lent') && asset.settings.evening === true
        && eveningAsks.asked(asset.id) === day)
      .map(asset => ({ ref: { collection: 'asset', id: asset.id }, name: asset.name, private: asset.settings.sensitive === true })),
    recorded(day, time_zone) {
      return ownerRecordsOf(day, time_zone).flatMap(episode => episode.outcome === 'done' || episode.outcome === 'skipped'
        ? [{ id: episode.id, title: episode.title, outcome: episode.outcome, ...(episode.subjects[0] ? { ref: episode.subjects[0] } : {}),
          ...(episode.subjects[1]?.collection === 'asset' ? { pursuit: episode.subjects[1] } : {}),
          // Its id is its item's, its words' or (D-343 §10.46) its words' and its pursuit's.
          cites_item: episode.subjects[0] !== undefined && episode.id !== recordId(day, { title: episode.title })
            && episode.id !== recordId(day, { title: episode.title }, episode.subjects[0].id),
          ...(episode.until !== undefined ? { until: episode.until } : {}), recorded_at: episode.recorded_at }]
        : []);
    },
    doneOn: (ref, time_zone) => doneRecordsOf(ref).map(episode => ({ day: keptOn(episode, zoneOf(time_zone)), title: episode.title })),
    takeBack: (ref, title) => {
      const at = now();
      // Why it was done says nothing of why it was not.
      const saved = deps.db.transaction(() => doneRecordsOf(ref).map(({ reason: _why, ...episode }) =>
        deps.history.saveEpisode({ ...episode, ...(title !== undefined ? { title } : {}), outcome: 'skipped' }, at)))();
      if (saved.length > 0) try { deps.onRecorded?.(saved); } catch { /* the records stand */ }
      return saved;
    },
    pausedUntil(id, time_zone) {
      const asset = deps.work.readAsset(id);
      if (asset === null || asset.deleted_at != null) return undefined;
      const zone = zoneOf(time_zone);
      const done = pursuitLastDone((scope, limit) => deps.history.listedEpisodes(scope, limit), asset,
        (child) => deps.work.listAssetChildren(child), (ids) => deps.work.listPursuitTasks(ids));
      return pursuitPausedUntil(deps.history.listedEpisodes({ subject: { collection: 'asset', id: asset.id } }, 500), assetDateAt(now(), zone),
        (at) => assetDateAt(at, zone), done !== undefined ? assetDateAt(done, zone) : undefined, pursuitPauseLiftedAt(asset.settings));
    },
    citedOn: (day, time_zone) => new Set(ownerRecordsOf(day, time_zone).flatMap(episode => episode.outcome === 'done' || episode.outcome === 'skipped'
      ? episode.subjects.flatMap(subject => (subject.collection === 'asset' ? [subject.id] : [])) : [])),
    pursuitsOn: (day, time_zone) => deps.work.listAssets({ asset_class: { id: PURSUIT_CLASS_ID, match: 'only' }, limit: 200 })
      .filter(asset => asset.deleted_at == null && pursuit({ collection: 'asset', id: asset.id }, day, time_zone) !== null)
      .map(asset => { const progress = asset.readings.progress;
        return { ref: { collection: 'asset', id: asset.id }, name: asset.name, private: asset.settings.sensitive === true,
          ...(progress && typeof progress.value === 'number' ? { progress: { value: progress.value, unit: progress.unit } } : {}),
          ...(pursuitTargetNumber(asset.attributes) !== undefined ? { target: true as const } : {}) }; }),
    numberSetOn: (day, by, time_zone) => deps.work.listAssets({ asset_class: { id: PURSUIT_CLASS_ID, match: 'only' }, limit: 200 })
      .filter(asset => asset.deleted_at == null && pursuit({ collection: 'asset', id: asset.id }, day, time_zone) !== null)
      .flatMap(asset => { const progress = asset.readings.progress;
        return progress && typeof progress.value === 'number' && asset.field_sources['readings.progress']?.ref === by
          && assetDateAt(progress.as_of, zoneOf(time_zone)) === day
          ? [{ ref: { collection: 'asset', id: asset.id }, name: asset.name, private: asset.settings.sensitive === true,
            progress: { value: progress.value, unit: progress.unit } }] : []; }),
    idOf,
    record({ day, records, time_zone, take_off = [] }) {
      const zone = zoneOf(time_zone); const at = now();
      /** A day's span on the zone's clock; a day not begun yet is refused before anything is written. */
      const spanOf = (of: string): { from: number; until: number } => {
        const from = zonedWallClockToEpochMs(of, zone); const until = zonedWallClockToEpochMs(isoDay(Date.parse(`${of}T00:00:00Z`) + DAY), zone);
        if (from === null || until === null || from > at) throw new Error(`A day's record is for a day that has begun, not ${of}`);
        return { from, until };
      };
      // 2026-12-04 — each record on its own day: the call's, or the one the owner said it happened on.
      const spans = new Map([[day, spanOf(day)]]);
      for (const record of records) if (record.day !== undefined && !spans.has(record.day)) spans.set(record.day, spanOf(record.day));
      const write = (): Episode[] => records.map(record => {
        const own = record.day ?? day;
        const { from, until } = spans.get(own)!;
        const whole = { from, to: Math.min(until, at) };
        const span = record.item?.when;
        // An item's own window when it fell on that day and has ended; otherwise the day. 2026-12-25 — of one begun on an
        //   earlier day (a concert past midnight, the last day of three), the part from that day on: a day's records are
        //   found by when they begin, so kept from its start the record was the evening before's, and gone from its own day.
        const when = span && span.to <= at && span.from < until && span.to > from ? { ...span, from: Math.max(span.from, from) } : whole;
        // The item first (`recorded` reads a record's item as its first subject), then the pursuit it served.
        // 2026-12-06 (D-342 §37) — and every other pursuit it served, each once.
        const refs = [...(record.item ? [record.item.ref] : []), ...[record.pursuit, ...(record.also ?? [])].flatMap((served) => (served ? [served.ref] : []))]
          .filter((ref, n, all) => all.findIndex((other) => other.collection === ref.collection && other.id === ref.id) === n);
        const id = idOf(own, record);
        const prior = record.keepReason && record.declined && !record.reason ? deps.history.episode(id) : null;
        const reason = record.reason ?? (prior?.declined === true ? prior.reason : undefined);
        return deps.history.saveEpisode({ id, title: record.title, when, people: [...record.item?.people ?? []],
          subjects: refs, evidence: refs, basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [],
          outcome: record.outcome, ...(record.declined && record.outcome === 'skipped' ? { declined: true as const } : {}),
          ...(reason ? { reason } : {}), ...(record.declined && record.until ? { until: record.until } : {}),
          ...(record.item?.place ? { where: deps.history.place(record.item.place) } : {}) }, at);
      });
      // What comes off the day goes first, so a record this call writes stays, whatever its id.
      const saved = deps.db.transaction(() => { for (const id of take_off) deps.history.takeOffDay(id, at); return write(); })();
      // After the commit, so an open Yours or Today re-reads what is there. A failing listener
      // never undoes the records.
      if (saved.length > 0) try { deps.onRecorded?.(saved); } catch { /* the records stand */ }
      const gone = take_off.filter(id => !saved.some(episode => episode.id === id));
      if (gone.length > 0) try { deps.onTakenOff?.(gone); } catch { /* they are off the day */ }
      return saved;
    },
  };
};
