import {
  CALENDAR_IMPORT_MAX_BYTES, RpcError, calendarDayMs,
  type CalendarCollectionCaps, type CalendarImportApplyRequest, type CalendarImportDetailChange,
  type CalendarImportResult, type CalendarImportReview,
  type CalendarImportReviewRequest, type CalendarImportRow, type CalendarImportTiming, type CanonicalEvent,
} from '@recued/contracts';
import { ICS_MAX_DESCRIPTION, ICS_MAX_EVENTS, parseIcs, type IcsEvent } from '@recued/transforms';
import { commitLocalTransaction } from '../../local-transaction.js';
import { resourceReviewHash } from '../../resource-review.js';
import { checkCalendarCreate, checkCalendarUpdate, createCalendarAtProvider, type CalendarDispatcherDeps } from './calendar-dispatcher.js';
import { DEFAULT_LOCAL_CALENDAR_ID, DEFAULT_LOCAL_CALENDAR_SLUG } from './local-provider.js';
import type { CalendarProviderPatch } from './provider.js';

const slug = DEFAULT_LOCAL_CALENDAR_SLUG;
const calendar_id = DEFAULT_LOCAL_CALENDAR_ID;
type Draft = Omit<CanonicalEvent, 'source_id' | 'created_at' | 'updated_at'>;
interface Candidate {
  row: CalendarImportRow;
  draft?: Draft;
  sourceStatus?: IcsEvent['status'];
}
interface ImportUpdate { source_id: string; version: string; patch: CalendarProviderPatch }

const validZone = (zone: unknown): zone is string => {
  if (typeof zone !== 'string' || !zone.length || zone.length > 256) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; }
  catch { return false; }
};
const badFile = (message: string) => new RpcError('invalid_args', message, 400);
const changed = () => new RpcError('resource_changed', 'The calendar changed. Review the file again before applying changes.', 409);
const timingOf = ({ start_at, end_at, timezone, is_all_day }: CalendarImportTiming): CalendarImportTiming =>
  ({ start_at, end_at, timezone, is_all_day });

const readCandidate = (event: IcsEvent, index: number, timeZone: string, duplicateId: boolean): Candidate => {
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
  if (event.recurring || event.recurrence_id !== null) row.reason = 'Part of a recurring series';
  else if (event.status === 'cancelled') row.reason = 'Cancelled in the file';
  else if (duplicateId) row.reason = 'This event ID appears more than once in the file';
  else if (uid.length > 1024 || /[\u0000-\u001f\u007f]/u.test(uid)) row.reason = 'Invalid event ID';
  else if (!row.timing || event.problems.length) row.reason = 'The event dates or time zone could not be verified';
  else if (event.description_truncated) row.reason = 'The event notes exceed the import limit';
  else return {
    row,
    sourceStatus: event.status,
    draft: {
      calendar_id, ical_uid: uid, summary: row.summary, ...row.timing,
      status: event.status ?? 'confirmed', description: event.description ?? '', location: location ?? '',
      ...(event.marked_private ? { marked_private: true } : {}), ...(event.availability ? { availability: event.availability } : {}),
    },
  };
  return { row };
};

const readImport = (input: CalendarImportReviewRequest) => {
  if (!input || typeof input.text !== 'string' || !input.text.trim()) throw badFile('Choose a calendar export (.ics).');
  if (Buffer.byteLength(input.text) > CALENDAR_IMPORT_MAX_BYTES) throw badFile('Choose a calendar file that is 512 KiB or smaller.');
  if (!validZone(input.time_zone)) throw badFile('The calendar time zone is unavailable.');
  const parsed = parseIcs(input.text, { timeZone: input.time_zone, collectDuplicateUids: true });
  if (!parsed.ok) throw badFile('This file could not be read as a calendar export.');
  if (parsed.method !== 'publish' && parsed.method !== 'none') throw badFile('Choose a calendar export. This file is a calendar message.');
  const duplicates = new Set(parsed.duplicate_uids);
  return {
    candidates: parsed.events.map((event, index) => readCandidate(event, index, input.time_zone, duplicates.has(event.uid))),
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

const compareEvent = (saved: CanonicalEvent, draft: Draft, sourceStatus: IcsEvent['status'] | undefined) => {
  const patch: CalendarProviderPatch = {};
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

const inspect = (file: ReturnType<typeof readImport>, destination: ReturnType<typeof localDestination>) => {
  const versions: Array<Array<[string, string]>> = [];
  const updates = new Map<number, ImportUpdate>();
  const rows = file.candidates.map(({ row, draft, sourceStatus }): CalendarImportRow => {
    if (!draft) return row;
    const matches = destination.collection.table.listSnapshots({ calendar_id, ical_uid: draft.ical_uid, limit: 2 });
    versions.push(matches.map(match => [match.source_id, match.resource_version]));
    if (!matches.length) return { ...row, status: 'ready' };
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
  return { review: { rows, omitted: file.omitted, revision }, updates };
};

export const reviewCalendarImport = (deps: CalendarDispatcherDeps, input: CalendarImportReviewRequest): CalendarImportReview =>
  inspect(readImport(input), localDestination(deps)).review;

export const applyCalendarImport = async (deps: CalendarDispatcherDeps, input: CalendarImportApplyRequest): Promise<CalendarImportResult> => {
  const selectedUpdates = input?.selected_updates === undefined ? [] : input.selected_updates;
  if (!input || typeof input.revision !== 'string' || !/^[a-f0-9]{64}$/u.test(input.revision)
    || !Array.isArray(input.selected) || !Array.isArray(selectedUpdates) || input.selected.length + selectedUpdates.length > ICS_MAX_EVENTS) {
    throw badFile('Choose events from the import preview.');
  }
  const indices = [...input.selected, ...selectedUpdates];
  if (!indices.length || indices.some(index => !Number.isSafeInteger(index) || index < 0) || new Set(indices).size !== indices.length) {
    throw badFile('Choose events from the import preview.');
  }
  const file = readImport(input);
  const destination = localDestination(deps);
  const current = () => {
    const latest = localDestination(deps);
    if (latest.collection !== destination.collection) throw changed();
    const result = inspect(file, latest);
    if (result.review.revision !== input.revision) throw changed();
    return result;
  };
  const { review, updates } = current();
  const drafts = input.selected.map(index => {
    if (review.rows[index]?.status !== 'ready') throw badFile('Choose events that are ready to add.');
    return file.candidates[index]!.draft!;
  });
  const replacements = selectedUpdates.map(index => {
    const update = updates.get(index);
    if (!update) throw badFile('Choose events that are ready to update.');
    return update;
  });
  const writes = await Promise.all([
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
  const first = indices.map(index => review.rows[index]!.timing!).reduce((first, next) => next.start_at < first.start_at ? next : first);
  return { added: drafts.length, updated: replacements.length, first };
};
