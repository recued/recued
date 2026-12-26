import {
  CALENDAR_IMPORT_MAX_BYTES, CALENDAR_IMPORT_MAX_DATES, CALENDAR_IMPORT_MAX_EVENTS, DAY_MS, RpcError, calendarDayMs,
  type CalendarCollectionCaps, type CalendarImportApplyRequest, type CalendarImportDateChange, type CalendarImportDetailChange,
  type CalendarImportResult, type CalendarImportReview,
  type CalendarImportReviewRequest, type CalendarImportRow, type CalendarImportTiming, type CanonicalEvent,
} from '@recued/contracts';
import { ICS_MAX_DESCRIPTION, parseIcs, type IcsEvent } from '@recued/transforms';
import { commitLocalTransaction } from '../../local-transaction.js';
import { resourceReviewHash } from '../../resource-review.js';
import { checkCalendarCreate, checkCalendarUpdate, createCalendarAtProvider, type CalendarDispatcherDeps } from './calendar-dispatcher.js';
import {
  describeImported, describeSaved, NOTES_TOO_LONG, placeDates, repeatingEventReader, savedDates, timingOf, type ImportedEvent, type ImportedRepeat, type SavedDate,
} from './event-import-series.js';
import { DEFAULT_LOCAL_CALENDAR_ID, DEFAULT_LOCAL_CALENDAR_SLUG } from './local-provider.js';
import { importedSeriesId, seriesDate, upcoming } from './local-weekly-series.js';
import { parseRRuleString } from './caldav-provider.js';
import type { CalendarProviderPatch } from './provider.js';

const slug = DEFAULT_LOCAL_CALENDAR_SLUG;
const calendar_id = DEFAULT_LOCAL_CALENDAR_ID;
type Draft = Omit<CanonicalEvent, 'source_id' | 'created_at' | 'updated_at'>;
interface Candidate {
  row: CalendarImportRow;
  draft?: Draft;
  sourceStatus?: IcsEvent['status'];
  repeating?: ImportedRepeat;
}
interface ImportUpdate { source_id: string; version: string; patch: CalendarProviderPatch }
/** What importing a repeating event writes, and its next date. A `version` is of the event it changes. */
interface SeriesPlan { writes: { event: CanonicalEvent; description_bytes: number; version: string | null }[]; first?: CalendarImportTiming }

/** Changed dates a review names. The rest are counted. */
const DATES_SHOWN = 6;
/** A repeating event that goes on gets its next dates once the saved ones end within this. */
const EXTEND_WITHIN_MS = 183 * DAY_MS;

const validZone = (zone: unknown): zone is string => {
  if (typeof zone !== 'string' || !zone.length || zone.length > 256) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; }
  catch { return false; }
};
const badFile = (message: string) => new RpcError('invalid_args', message, 400);
const changed = () => new RpcError('resource_changed', 'The calendar changed. Review the file again before applying changes.', 409);

const readCandidate = (event: IcsEvent, index: number, timeZone: string, duplicateId: boolean,
  readRepeating: () => ReturnType<typeof repeatingEventReader>): Candidate => {
  const { uid, location, time_zone } = event;
  const row: CalendarImportRow = { index, summary: event.summary?.trim() || 'Untitled event', status: 'unavailable',
    ...(location ? { location } : {}) };
  const start_at = event.all_day ? calendarDayMs(event.start_date ?? '') : event.start_ms;
  const end_at = event.all_day ? calendarDayMs(event.end_date ?? '') : event.end_ms;
  if (start_at !== null && end_at !== null && end_at > start_at) {
    const timezone = event.all_day ? timeZone : validZone(time_zone) ? time_zone : 'UTC';
    row.timing = { start_at, end_at, timezone, is_all_day: event.all_day };
    if (time_zone && time_zone !== timezone) row.source_zone = time_zone;
  }
  const rule = parseRRuleString(event.rrule ?? '');
  if (event.recurrence_id !== null) row.reason = 'Part of a recurring series';
  // Every day is every week on all seven.
  else if (rule.freq === 'DAILY' && rule.interval > 1) row.reason = 'It repeats every few days, which the Recued calendar cannot keep';
  else if (event.status === 'cancelled') row.reason = 'Cancelled in the file';
  else if (duplicateId) row.reason = 'This event ID appears more than once in the file';
  else if (uid.length > 1024 || /[\u0000-\u001f\u007f]/u.test(uid)) row.reason = 'Invalid event ID';
  else if (!row.timing || event.problems.length) row.reason = 'The event dates or time zone could not be verified';
  else if (event.description_truncated) row.reason = NOTES_TOO_LONG;
  else {
    const common = {
      calendar_id, summary: row.summary, ...row.timing,
      status: event.status ?? 'confirmed', description: event.description ?? '', location: location ?? '',
      ...(event.marked_private ? { marked_private: true as const } : {}), ...(event.availability ? { availability: event.availability } : {}),
    };
    const candidate: Candidate = { row, sourceStatus: event.status, draft: { ...common, ical_uid: uid } };
    if (!event.recurring) return candidate;
    try {
      const repeating = readRepeating()(uid, common);
      const { source_zone, ...rest } = row;
      const described = describeImported(repeating);
      return { ...candidate, repeating, row: { ...rest, ...(source_zone && described.timing.timezone === 'UTC' ? { source_zone } : {}), ...described } };
    } catch (error) { row.reason = error instanceof Error ? error.message : 'Recued cannot read how this event repeats'; }
  }
  return { row };
};

const readImport = (input: CalendarImportReviewRequest, now: number) => {
  if (!input || typeof input.text !== 'string' || !input.text.trim()) throw badFile('Choose a calendar export (.ics).');
  if (Buffer.byteLength(input.text) > CALENDAR_IMPORT_MAX_BYTES) throw badFile('Choose a calendar file that is 512 KiB or smaller.');
  if (!validZone(input.time_zone)) throw badFile('The calendar time zone is unavailable.');
  const parsed = parseIcs(input.text, { timeZone: input.time_zone, collectDuplicateUids: true, maxEvents: CALENDAR_IMPORT_MAX_EVENTS });
  if (!parsed.ok) throw badFile('This file could not be read as a calendar export.');
  if (parsed.method !== 'publish' && parsed.method !== 'none') throw badFile('Choose a calendar export. This file is a calendar message.');
  const duplicates = new Set(parsed.duplicate_uids);
  let reader: ReturnType<typeof repeatingEventReader> | undefined;
  const readRepeating = () => reader ??= repeatingEventReader(input.text, input.time_zone, now);
  // The dates a series changed or cancelled come with the series.
  const repeating = new Set(parsed.events.filter(event => event.recurring && event.recurrence_id === null).map(event => event.uid));
  return {
    candidates: parsed.events.filter(event => event.recurrence_id === null || !repeating.has(event.uid)).map((event, index) =>
      readCandidate(event, index, input.time_zone, !event.recurring && duplicates.has(event.uid), readRepeating)),
    omitted: parsed.event_count - parsed.events.length,
    fileRevision: resourceReviewHash([input.text, input.time_zone]),
  };
};

const localDestination = (deps: CalendarDispatcherDeps) => {
  const { collection } = checkCalendarCreate(deps, { slug });
  const instance = deps.instances.get('calendar', slug);
  const incarnation = deps.instances.getIncarnation?.('calendar', slug);
  if (collection.provider.kind !== 'local' || collection.stopped || !collection.prepareVerifiedUpsert
    || !incarnation || instance?.adapter_type !== 'local' || instance.config.native_write_enabled === false) {
    throw new RpcError('forbidden', 'The Recued calendar is unavailable for import.', 403);
  }
  return { collection, incarnation, canUpdate: (instance.caps as CalendarCollectionCaps).update_event === 'yes' };
};

const compareEvent = (saved: CanonicalEvent, draft: ImportedEvent, sourceStatus: IcsEvent['status'] | undefined) => {
  const patch: Partial<CanonicalEvent> = {};
  const details: CalendarImportDetailChange[] = [];
  if (saved.summary !== draft.summary) patch.summary = draft.summary;
  const timing = timingOf(draft);
  if (saved.is_all_day && draft.is_all_day) timing.timezone = saved.timezone;
  if (saved.start_at !== timing.start_at || saved.end_at !== timing.end_at
    || saved.is_all_day !== timing.is_all_day || saved.timezone !== timing.timezone) Object.assign(patch, timing);

  const beforeLocation = saved.location ?? '';
  const location = draft.location ?? '';
  if (beforeLocation !== location) {
    patch.location = location;
    details.push({ field: 'location', before: beforeLocation, after: location });
  }
  const beforeNotes = saved.description ?? '';
  const description = draft.description ?? '';
  if (beforeNotes !== description) {
    patch.description = description;
    const before = beforeNotes.length > ICS_MAX_DESCRIPTION ? `${beforeNotes.slice(0, ICS_MAX_DESCRIPTION)}… (preview)` : beforeNotes;
    details.push({ field: 'description', before, after: description });
  }
  // Missing optional properties carry no instruction to change a local event's settings.
  if (sourceStatus && sourceStatus !== saved.status) {
    patch.status = sourceStatus;
    details.push({ field: 'status', before: saved.status, after: sourceStatus });
  }
  if (draft.availability && draft.availability !== saved.availability) {
    patch.availability = draft.availability;
    details.push({ field: 'availability', before: saved.availability ?? '', after: draft.availability });
  }
  if (draft.marked_private && !saved.marked_private) {
    patch.marked_private = true;
    details.push({ field: 'marked_private', before: 'No private marking', after: 'Private' });
  }
  return { patch, details };
};

const inspect = (file: ReturnType<typeof readImport>, destination: ReturnType<typeof localDestination>, now: number) => {
  const versions: Array<Array<[string, string]>> = [];
  const updates = new Map<number, ImportUpdate>();
  const plans = new Map<number, SeriesPlan>();
  const { table } = destination.collection;
  const stillAhead = ({ row: { event } }: SavedDate): boolean => event.status !== 'cancelled' && upcoming(event, now);
  const inspectRepeating = (row: CalendarImportRow, sourceStatus: IcsEvent['status'] | undefined, repeating: ImportedRepeat): CalendarImportRow => {
    const saved = savedDates(table, repeating.uid);
    const single = table.listSnapshots({ calendar_id, ical_uid: repeating.uid, limit: 2 });
    versions.push([...saved.map(date => date.row), ...single].map(match => [match.source_id, match.resource_version]));
    if (single.some(match => match.event.status !== 'cancelled')) return { ...row, status: 'changed', reason: 'It is a single event on your calendar' };
    const ahead = saved.filter(stillAhead).sort((a, b) => a.row.event.start_at - b.row.event.start_at);
    const last = ahead.at(-1)?.row.event.start_at ?? 0;
    // Once the calendar has had this event, only the dates still to come are the file's to change.
    const inFile = saved.length ? repeating.dates.filter(({ event }) => upcoming(event, now)) : repeating.dates;
    // As many as the calendar has, so an event the file moves later is moved, and not only removed.
    const asSaved = inFile.filter(({ event }, index) => index < ahead.length || event.start_at <= last);
    const dates = repeating.continues && asSaved.length && asSaved.at(-1)!.event.start_at > now + EXTEND_WITHIN_MS ? asSaved : inFile;
    const writes: SeriesPlan['writes'] = [];
    const changes: { date: CalendarImportDateChange; details: CalendarImportDetailChange[] }[] = [];
    const kept = new Set<string>();
    for (const { date: { event }, series, week, saved: was } of placeDates(repeating.uid, dates, saved)) {
      const after = timingOf(event);
      if (!was) {
        writes.push({ event: seriesDate(series, week, event, now), description_bytes: Buffer.byteLength(event.description ?? ''), version: null });
        changes.push({ date: { after }, details: [] });
        continue;
      }
      kept.add(was.source_id);
      const live = was.event.status !== 'cancelled';
      const { patch, details } = compareEvent(was.event, event, sourceStatus && event.status);
      if (live && !Object.keys(patch).length) continue;
      writes.push({ event: { ...was.event, ...patch, ...(live ? {} : { status: event.status }), updated_at: now }, version: was.resource_version,
        description_bytes: patch.description === undefined ? was.size_bytes : Buffer.byteLength(patch.description) });
      changes.push(live ? { date: { before: timingOf(was.event), after }, details } : { date: { after }, details: [] });
    }
    for (const { row: was } of ahead) if (!kept.has(was.source_id)) {
      writes.push({ event: { ...was.event, status: 'cancelled', updated_at: now }, description_bytes: was.size_bytes, version: was.resource_version });
      changes.push({ date: { before: timingOf(was.event) }, details: [] });
    }
    if (!changes.length) return { ...row, status: 'duplicate' };
    const next = dates.map(date => date.event).filter(event => upcoming(event, now)).sort((a, b) => a.start_at - b.start_at)[0];
    plans.set(row.index, { writes, ...(next ? { first: timingOf(next) } : {}) });
    const described = { ...row, ...(dates.length ? describeImported({ ...repeating, dates }) : {}) };
    const locked = !destination.canUpdate && writes.some(write => write.version !== null) ? { reason: 'The saved event cannot be updated' } : undefined;
    if (!ahead.length) return { ...described, status: locked ? 'changed' : 'ready', ...locked };
    const conflict: CalendarImportRow = { ...described, status: 'changed',
      existing: { summary: ahead[0]!.row.event.summary, ...describeSaved(ahead) } };
    if (locked) return { ...conflict, ...locked };
    const at = ({ date: { before, after } }: typeof changes[number]): number => (before ?? after)!.start_at;
    const shown = changes.sort((a, b) => at(a) - at(b)).slice(0, DATES_SHOWN);
    const details = new Map(shown.flatMap(change => change.details).map(detail => [JSON.stringify(detail), detail]));
    return { ...conflict, update: { details: [...details.values()], dates: shown.map(change => change.date),
      ...(changes.length > shown.length ? { more_dates: changes.length - shown.length } : {}) } };
  };
  const rows = file.candidates.map(({ row, draft, sourceStatus, repeating }): CalendarImportRow => {
    if (!draft) return row;
    if (repeating) return inspectRepeating(row, sourceStatus, repeating);
    const matches = table.listSnapshots({ calendar_id, ical_uid: draft.ical_uid, limit: 2 });
    versions.push(matches.map(match => [match.source_id, match.resource_version]));
    if (!matches.length) return savedDates(table, draft.ical_uid).some(stillAhead)
      ? { ...row, status: 'changed', reason: 'It repeats on your calendar' } : { ...row, status: 'ready' };
    if (matches.length > 1) return { ...row, status: 'changed', reason: 'More than one saved event has this ID' };
    const { event, source_id, resource_version } = matches[0]!;
    const existing = { summary: event.summary, timing: timingOf(event) };
    const conflict: CalendarImportRow = { ...row, status: 'changed', existing };
    if (event.recurring_event_id || event.recurrence_rule) return { ...conflict, reason: 'The saved event belongs to a recurring series' };
    if (event.status === 'cancelled') return { ...conflict, reason: 'The saved event is cancelled' };
    const { patch, details } = compareEvent(event, draft, sourceStatus);
    if (!Object.keys(patch).length) return { ...row, status: 'duplicate' };
    if (!destination.canUpdate || !resource_version) return { ...conflict, reason: 'The saved event cannot be updated' };
    updates.set(row.index, { source_id, version: resource_version, patch });
    return { ...conflict, update: { details } };
  });
  const revision = resourceReviewHash([file.fileRevision, destination.incarnation, destination.canUpdate, versions]);
  return { review: { rows, omitted: file.omitted, revision }, updates, plans };
};

export const reviewCalendarImport = (deps: CalendarDispatcherDeps, input: CalendarImportReviewRequest): CalendarImportReview => {
  const now = (deps.now ?? Date.now)();
  return inspect(readImport(input, now), localDestination(deps), now).review;
};

export const applyCalendarImport = async (deps: CalendarDispatcherDeps, input: CalendarImportApplyRequest): Promise<CalendarImportResult> => {
  const selectedUpdates = input?.selected_updates === undefined ? [] : input.selected_updates;
  if (!input || typeof input.revision !== 'string' || !/^[a-f0-9]{64}$/u.test(input.revision)
    || !Array.isArray(input.selected) || !Array.isArray(selectedUpdates) || input.selected.length + selectedUpdates.length > CALENDAR_IMPORT_MAX_EVENTS) {
    throw badFile('Choose events from the import preview.');
  }
  const indices = [...input.selected, ...selectedUpdates];
  if (!indices.length || indices.some(index => !Number.isSafeInteger(index) || index < 0) || new Set(indices).size !== indices.length) {
    throw badFile('Choose events from the import preview.');
  }
  const now = (deps.now ?? Date.now)();
  const file = readImport(input, now);
  const destination = localDestination(deps);
  const current = () => {
    const latest = localDestination(deps);
    if (latest.collection !== destination.collection) throw changed();
    const result = inspect(file, latest, now);
    if (result.review.revision !== input.revision) throw changed();
    return result;
  };
  const { review, updates, plans } = current();
  const drafts = input.selected.flatMap(index => {
    if (review.rows[index]?.status !== 'ready') throw badFile('Choose events that are ready to add.');
    return plans.has(index) ? [] : [file.candidates[index]!.draft!];
  });
  const replacements = selectedUpdates.flatMap(index => {
    if (plans.has(index) && review.rows[index]?.update) return [];
    const update = updates.get(index);
    if (!update) throw badFile('Choose events that are ready to update.');
    return [update];
  });
  const dates = indices.flatMap(index => plans.get(index)?.writes ?? []);
  if (dates.length + drafts.length + replacements.length > CALENDAR_IMPORT_MAX_DATES) {
    throw badFile(`These events have more than ${CALENDAR_IMPORT_MAX_DATES.toLocaleString('en')} dates. Choose fewer, then import the file again for the rest.`);
  }
  const writes = await Promise.all([
    ...dates.map(({ event, description_bytes, version }) => destination.collection.prepareVerifiedUpsert!({ event, description_bytes }, version)),
    ...drafts.map(async draft => {
      const { collection, payload } = await createCalendarAtProvider(deps, { slug, calendar_id, event: draft });
      if (collection !== destination.collection) throw changed();
      return collection.prepareVerifiedUpsert!(payload, null);
    }),
    ...replacements.map(async ({ source_id, version, patch }) => {
      const checked = checkCalendarUpdate(deps, { slug, source_id, patch });
      if (checked.collection !== destination.collection || checked.existing.resource_version !== version) throw changed();
      const payload = await checked.collection.provider.updateEvent({ calendar_id, source_id, patch: checked.patch });
      if (payload.event.calendar_id !== calendar_id || payload.event.source_id !== source_id) throw changed();
      return checked.collection.prepareVerifiedUpsert!(payload, version);
    }),
  ]);
  const db = writes[0]!.db;
  commitLocalTransaction(db, () => {
    current();
    for (const write of writes) {
      if (write.db !== db) throw new Error('Imported events must share the calendar transaction.');
      write.apply();
    }
  });
  // The agenda opens there: for a class under way, its next date.
  const first = indices.map(index => plans.get(index)?.first ?? review.rows[index]!.timing!)
    .reduce((first, next) => next.start_at < first.start_at ? next : first);
  return { added: input.selected.length, updated: selectedUpdates.length, first };
};
