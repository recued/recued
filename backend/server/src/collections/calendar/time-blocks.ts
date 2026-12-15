import type Database from 'better-sqlite3';
import {
  CALENDAR_TIME_BLOCK_MAX_MINUTES, RpcError,
  type CalendarCollectionCaps, type CalendarEventSnapshot, type CalendarTimeBlock, type CalendarTimeBlockAddress,
  type CalendarTimeBlockReview, type CalendarTimeBlockReviewRequest, type CalendarTimeBlockSaveRequest,
  type CalendarTimeBlockSaveResult, type CalendarTimeBlockSide, type CalendarTimeBlockWindow, type CanonicalEvent,
  type CalendarLinkedTimeEntry, type CalendarLinkedTimeListRequest, type CalendarLinkedTimePage,
  type CalendarLinkedTimeReview, type CalendarLinkedTimeReviewRequest, type CalendarLinkedTimeMoveRequest, type CalendarLinkedTimeMoveResult,
  type CalendarOverlapResult,
} from '@recued/contracts';
import { commitLocalTransaction } from '../../local-transaction.js';
import { resourceReviewHash } from '../../resource-review.js';
import type { WorkEntityStore } from '../../storage/work-entity-store.js';
import { createCalendarAtProvider, type CalendarDispatcherDeps } from './calendar-dispatcher.js';
import type { CalendarRowSnapshot } from './calendar-table.js';
import { callCalendarAdapter } from './errors.js';
import { readCalendarOverlaps } from './event-overlaps.js';
import { DEFAULT_LOCAL_CALENDAR_ID, DEFAULT_LOCAL_CALENDAR_SLUG } from './local-provider.js';

interface BlockLink {
  appointment: string;
  side: CalendarTimeBlockSide;
  minutes: number;
  block: string;
  review_id: string;
}
const key = (address: CalendarTimeBlockAddress): string =>
  JSON.stringify([address.slug, address.source_id, address.calendar_id, address.record_id, address.incarnation, address.received_at]);
const addressFromKey = (value: string): CalendarTimeBlockAddress => {
  const [slug, source_id, calendar_id, record_id, incarnation, received_at] = JSON.parse(value) as [string, string, string, string, string, number];
  return { slug, source_id, calendar_id, record_id, incarnation, received_at };
};
const addressFor = (slug: string, incarnation: string, row: CalendarRowSnapshot): CalendarTimeBlockAddress =>
  ({ slug, incarnation, source_id: row.source_id, record_id: row.record_id, calendar_id: row.event.calendar_id, received_at: row.received_at });
const windowOf = ({ start_at, end_at, timezone }: CalendarTimeBlockWindow): CalendarTimeBlockWindow => ({ start_at, end_at, timezone });
const sameWindow = (a: CalendarTimeBlockWindow, b: CalendarTimeBlockWindow): boolean =>
  a.start_at === b.start_at && a.end_at === b.end_at && a.timezone === b.timezone;
const eligible = (event: CanonicalEvent): boolean => {
  if (event.is_all_day || event.recurrence_rule || event.recurring_event_id || event.status === 'cancelled'
    || !Number.isSafeInteger(event.start_at) || !Number.isSafeInteger(event.end_at) || event.end_at <= event.start_at
    || !event.timezone) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: event.timezone }); return true; } catch { return false; }
};
const windowFor = (event: CanonicalEvent, side: CalendarTimeBlockSide, minutes: number): CalendarTimeBlockWindow => side === 'before'
  ? { start_at: event.start_at - minutes * 60_000, end_at: event.start_at, timezone: event.timezone }
  : { start_at: event.end_at, end_at: event.end_at + minutes * 60_000, timezone: event.timezone };

const changed = () => new RpcError('resource_changed', 'The appointment, time block or conflicts changed. Review the time again.', 409);
const invalid = () => new RpcError('invalid_args', 'Choose an appointment and a duration from 1 to 1440 minutes.', 400);
const invalidLinked = () => new RpcError('invalid_args', 'Choose an appointment and the linked blocks to review.', 400);
const readAddress = (ref: CalendarTimeBlockAddress | undefined, invalidArgs: () => RpcError): CalendarTimeBlockAddress => {
  if (!ref || ![ref.slug, ref.source_id, ref.calendar_id, ref.record_id, ref.incarnation].every(value =>
    typeof value === 'string' && value.length > 0 && value.length <= 4096 && !value.includes('\0'))
    || !Number.isSafeInteger(ref.received_at) || ref.received_at < 0) throw invalidArgs();
  return addressFromKey(key(ref));
};
const validate = (input: CalendarTimeBlockReviewRequest): CalendarTimeBlockReviewRequest => {
  const appointment = readAddress(input?.appointment, invalid);
  if ((input.side !== 'before' && input.side !== 'after')
    || !Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > CALENDAR_TIME_BLOCK_MAX_MINUTES) throw invalid();
  return { appointment, side: input.side, minutes: input.minutes };
};
const validateLinked = (input: CalendarLinkedTimeReviewRequest): CalendarLinkedTimeReviewRequest => {
  const appointment = readAddress(input?.appointment, invalidLinked);
  if (!Array.isArray(input.sides) || !input.sides.length || input.sides.length > 2
    || new Set(input.sides).size !== input.sides.length || input.sides.some(side => side !== 'before' && side !== 'after')) throw invalidLinked();
  return { appointment, sides: [...input.sides].sort().reverse() };
};

const savedRow = (deps: CalendarDispatcherDeps, address: CalendarTimeBlockAddress): CalendarRowSnapshot | null => {
  const instance = deps.instances.get('calendar', address.slug);
  const collection = deps.getCollection(address.slug);
  if (!instance || !collection || collection.stopped || instance.adapter_type !== collection.provider.kind
    || deps.instances.getIncarnation?.('calendar', address.slug) !== address.incarnation) return null;
  const row = collection.table.get(address.source_id);
  return row && row.record_id === address.record_id && row.received_at === address.received_at
    && row.event.calendar_id === address.calendar_id ? row : null;
};

const localDestination = (deps: CalendarDispatcherDeps, action: 'create_event' | 'update_event' = 'create_event') => {
  const slug = DEFAULT_LOCAL_CALENDAR_SLUG;
  const instance = deps.instances.get('calendar', slug), collection = deps.getCollection(slug);
  const incarnation = deps.instances.getIncarnation?.('calendar', slug);
  if (instance?.adapter_type !== 'local' || collection?.provider.kind !== 'local' || collection.stopped
    || instance.auth_state !== 'healthy' || instance.config.native_write_enabled === false
    || (instance.caps as CalendarCollectionCaps)[action] !== 'yes' || !incarnation || !collection.prepareVerifiedUpsert) return null;
  return { slug, incarnation, collection, prepare: collection.prepareVerifiedUpsert };
};

type LocalDestination = NonNullable<ReturnType<typeof localDestination>>;
const calendarUnavailable = () => new RpcError('not_configured', 'The Recued calendar is unavailable for changing these time blocks.', 503);
const busyWindow = (window: CalendarTimeBlockWindow) => ({ ...window, availability: 'busy' as const });
const patchBlock = (dest: LocalDestination, existing: CalendarRowSnapshot, patch: ReturnType<typeof busyWindow>) =>
  callCalendarAdapter(dest.slug, 'calendar-update', () => dest.collection.provider.updateEvent({
    calendar_id: DEFAULT_LOCAL_CALENDAR_ID, source_id: existing.source_id, scope: 'this_instance', patch,
  }));
const overlapRevision = (conflicts: CalendarOverlapResult) =>
  [conflicts.events, conflicts.sources.map(source => [source.slug, source.name, source.status]), conflicts.truncated, conflicts.bookings ?? null];

export const createCalendarTimeBlocks = (db: Database.Database) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS calendar_event_time_blocks (
      appointment TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('before', 'after')),
      minutes INTEGER NOT NULL,
      block TEXT NOT NULL UNIQUE,
      review_id TEXT NOT NULL,
      PRIMARY KEY (appointment, side)
    ) WITHOUT ROWID;
  `);
  const bySide = db.prepare<[string, CalendarTimeBlockSide], BlockLink>('SELECT * FROM calendar_event_time_blocks WHERE appointment=? AND side=?');
  const byAppointment = db.prepare<[string], BlockLink>('SELECT * FROM calendar_event_time_blocks WHERE appointment=? ORDER BY side DESC');
  const byBlock = db.prepare<[string], BlockLink>('SELECT * FROM calendar_event_time_blocks WHERE block=?');
  const appointments = db.prepare<[], { appointment: string }>('SELECT DISTINCT appointment FROM calendar_event_time_blocks');
  const writeLink = db.prepare(`INSERT INTO calendar_event_time_blocks (appointment, side, minutes, block, review_id) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(appointment, side) DO UPDATE SET minutes=excluded.minutes, block=excluded.block, review_id=excluded.review_id`);

  const linkedBlocks = (deps: CalendarDispatcherDeps, address: CalendarTimeBlockAddress, parent: CalendarRowSnapshot) =>
    byAppointment.all(key(address)).flatMap(link => {
      const block = addressFromKey(link.block);
      const row = savedRow(deps, block);
      if (!row || !eligible(row.event)) return [];
      return [{ link, row, address: block, change: { side: link.side, minutes: link.minutes,
        saved: windowOf(row.event), proposed: windowFor(parent.event, link.side, link.minutes) } }];
    });

  const plan = (deps: CalendarDispatcherDeps, input: CalendarTimeBlockReviewRequest, readBookings?: WorkEntityStore['listConfirmedBookingOverlaps']) => {
    const { appointment, side, minutes } = input;
    const event = savedRow(deps, appointment);
    if (!event || !eligible(event.event) || byBlock.get(key(appointment))) throw changed();
    const link = bySide.get(key(appointment), side);
    const existingAddress = link ? addressFromKey(link.block) : null;
    const existing = existingAddress ? savedRow(deps, existingAddress) : null;
    if (existing && !eligible(existing.event)) throw changed();
    const dest = localDestination(deps, existing ? 'update_event' : 'create_event');
    if (!dest) throw new RpcError('not_configured', 'The Recued calendar is unavailable for saving this time block.', 503);
    const proposed = windowFor(event.event, side, minutes);
    const conflicts = readCalendarOverlaps(deps, { ...proposed, is_all_day: false, include_bookings: !!readBookings,
      ...(existing && existingAddress && existingAddress.incarnation === dest.incarnation
        ? { exclude: { slug: existingAddress.slug, source_id: existingAddress.source_id, expected_incarnation: existingAddress.incarnation } } : {}) }, readBookings);
    const review_id = resourceReviewHash([input, event.resource_version, dest.incarnation, link ?? null, existing?.resource_version ?? null,
      proposed, ...overlapRevision(conflicts)]);
    const review: CalendarTimeBlockReview = { review_id, proposed, conflicts,
      ...(existing ? { saved: windowOf(existing.event) } : {}),
      unchanged: !!existing && link?.minutes === minutes && sameWindow(existing.event, proposed) && existing.event.availability === 'busy' };
    return { review, event, dest, existing };
  };

  const replay = (deps: CalendarDispatcherDeps, input: CalendarTimeBlockSaveRequest): CalendarTimeBlockSaveResult | undefined => {
    const prior = bySide.get(key(input.appointment), input.side);
    if (prior?.review_id !== input.review_id) return undefined;
    const block = addressFromKey(prior.block);
    if (prior.minutes !== input.minutes || !savedRow(deps, block)) throw changed();
    return { review_id: input.review_id, block };
  };

  const shiftedBlocks = (deps: CalendarDispatcherDeps, address: CalendarTimeBlockAddress, parent: CalendarRowSnapshot, dest: LocalDestination) =>
    linkedBlocks(deps, address, parent).filter(block => block.address.slug === dest.slug && block.address.incarnation === dest.incarnation
      && !sameWindow(block.change.saved, block.change.proposed));

  const listLinkedTime = (deps: CalendarDispatcherDeps, input: CalendarLinkedTimeListRequest): CalendarLinkedTimePage => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalidLinked();
    const after = input.after;
    const afterKey = after ? key(readAddress(after.appointment, invalidLinked)) : '';
    if (after !== undefined && (!after || !Number.isSafeInteger(after.start_at))) throw invalidLinked();
    return db.transaction(() => {
      const dest = localDestination(deps, 'update_event');
      if (!dest) throw calendarUnavailable();
      const now = (deps.now ?? Date.now)();
      const items: CalendarLinkedTimeEntry[] = [];
      for (const { appointment: savedKey } of appointments.all()) {
        const appointment = addressFromKey(savedKey);
        const parent = savedRow(deps, appointment);
        if (!parent || !eligible(parent.event)) continue;
        const { start_at, end_at, summary } = parent.event;
        if (after && (start_at < after.start_at || start_at === after.start_at && savedKey <= afterKey)) continue;
        const blocks = shiftedBlocks(deps, appointment, parent, dest).map(block => block.change);
        if (!blocks.length || end_at <= now && blocks.every(block => block.saved.end_at <= now && block.proposed.end_at <= now)) continue;
        items.push({ appointment, window: windowOf(parent.event), summary: summary.trim().slice(0, 1024) || 'Untitled appointment', blocks });
      }
      items.sort((a, b) => a.window.start_at - b.window.start_at || (key(a.appointment) < key(b.appointment) ? -1 : 1));
      const page = items.slice(0, 40);
      const last = page.at(-1);
      return { appointments: page, ...(items.length > page.length && last
        ? { next: { appointment: last.appointment, start_at: last.window.start_at } } : {}) };
    }).deferred();
  };

  const planLinkedTime = (deps: CalendarDispatcherDeps, input: CalendarLinkedTimeReviewRequest,
    readBookings?: WorkEntityStore['listConfirmedBookingOverlaps']) => {
    const parent = savedRow(deps, input.appointment);
    if (!parent || !eligible(parent.event)) throw changed();
    const dest = localDestination(deps, 'update_event');
    if (!dest) throw calendarUnavailable();
    const selected = shiftedBlocks(deps, input.appointment, parent, dest).filter(block => input.sides.includes(block.link.side));
    if (selected.length !== input.sides.length) throw changed();
    const moving = new Set(selected.map(block => block.row.source_id));
    const blocks = selected.map(block => ({ ...block.change, conflicts: readCalendarOverlaps(deps,
      { ...block.change.proposed, is_all_day: false, include_bookings: true }, readBookings,
      (slug, sourceId) => slug === dest.slug && moving.has(sourceId)) }));
    const review: CalendarLinkedTimeReview = {
      blocks,
      review_id: resourceReviewHash(['linked-time', input, parent.resource_version, dest.incarnation,
        selected.map((block, index) => [block.link, block.row.resource_version, block.change, overlapRevision(blocks[index]!.conflicts)])]),
    };
    return { dest, selected, review };
  };

  const moveLinkedTime = async (deps: CalendarDispatcherDeps, raw: CalendarLinkedTimeMoveRequest,
    readBookings?: WorkEntityStore['listConfirmedBookingOverlaps']): Promise<CalendarLinkedTimeMoveResult> => {
    const input = validateLinked(raw);
    const { review_id } = raw;
    if (typeof review_id !== 'string' || !/^[0-9a-f]{64}$/u.test(review_id)) throw invalidLinked();
    const appointmentKey = key(input.appointment);
    // Bind the receipt to the full selection even when only one side is retried.
    const receipt = resourceReviewHash(['linked-time-move', input, review_id]);
    const replayMove = () => {
      const links = input.sides.map(side => bySide.get(appointmentKey, side));
      if (!links.every(link => link?.review_id === receipt)) return undefined;
      const blocks = links.map(link => addressFromKey(link!.block));
      if (!blocks.every(block => savedRow(deps, block))) throw changed();
      return { review_id, blocks };
    };
    const previous = replayMove();
    if (previous) return previous;
    const plan = db.transaction(() => planLinkedTime(deps, input, readBookings)).deferred();
    if (plan.review.review_id !== review_id) throw changed();
    const { dest } = plan;
    const writes = await Promise.all(plan.selected.map(async block => {
      const patch = busyWindow(block.change.proposed);
      const payload = await patchBlock(dest, block.row, patch);
      if (payload.event.source_id !== block.row.source_id || payload.event.calendar_id !== DEFAULT_LOCAL_CALENDAR_ID
        || !sameWindow(payload.event, patch) || payload.event.availability !== 'busy') throw changed();
      const prepared = await dest.prepare(payload, block.row.resource_version);
      if (prepared.db !== db) throw new Error('Calendar time blocks must share the realm database.');
      return { ...block, patch, prepared };
    }));
    return commitLocalTransaction(db, () => {
      const retried = replayMove();
      if (retried) return retried;
      const latest = planLinkedTime(deps, input, readBookings);
      if (latest.dest.collection !== dest.collection || latest.review.review_id !== review_id) throw changed();
      const blocks = writes.map(({ link, row, patch, prepared }) => {
        prepared.apply();
        const written = dest.collection.table.get(row.source_id);
        if (!written || written.event.availability !== 'busy' || !sameWindow(written.event, patch)) throw changed();
        const address = addressFor(dest.slug, dest.incarnation, written);
        writeLink.run(appointmentKey, link.side, link.minutes, key(address), receipt);
        return address;
      });
      return { review_id, blocks };
    });
  };

  return {
    listLinkedTime,
    reviewLinkedTime(deps: CalendarDispatcherDeps, input: CalendarLinkedTimeReviewRequest,
      readBookings?: WorkEntityStore['listConfirmedBookingOverlaps']): CalendarLinkedTimeReview {
      return db.transaction(() => planLinkedTime(deps, validateLinked(input), readBookings).review).deferred();
    },
    moveLinkedTime,
    decorate(deps: CalendarDispatcherDeps, slug: string, snapshot: CalendarEventSnapshot): CalendarEventSnapshot {
      if (!snapshot.incarnation) return snapshot;
      const address: CalendarTimeBlockAddress = { slug, incarnation: snapshot.incarnation,
        source_id: snapshot.event.source_id, calendar_id: snapshot.event.calendar_id, record_id: snapshot.event.record_id,
        received_at: snapshot.record.received_at };
      const from = byBlock.get(key(address));
      if (from) {
        const appointment = addressFromKey(from.appointment);
        const source = savedRow(deps, appointment);
        return { ...snapshot, time_block_appointment: { appointment, available: !!source && eligible(source.event) } };
      }
      const parent = savedRow(deps, address);
      if (!parent || !eligible(parent.event) || !localDestination(deps)) return snapshot;
      const blocks: CalendarTimeBlock[] = linkedBlocks(deps, address, parent).map(({ address: block, row, change }) => ({
        ...change.saved, side: change.side, minutes: change.minutes, address: block,
        needs_review: !sameWindow(change.saved, change.proposed) || row.event.availability !== 'busy',
      }));
      return { ...snapshot, time_blocks: { appointment: address, blocks } };
    },
    review(deps: CalendarDispatcherDeps, raw: CalendarTimeBlockReviewRequest, readBookings?: WorkEntityStore['listConfirmedBookingOverlaps']): CalendarTimeBlockReview {
      return db.transaction(() => plan(deps, validate(raw), readBookings).review).deferred();
    },
    async save(deps: CalendarDispatcherDeps, raw: CalendarTimeBlockSaveRequest, readBookings?: WorkEntityStore['listConfirmedBookingOverlaps']): Promise<CalendarTimeBlockSaveResult> {
      const selected = validate(raw), review_id = raw.review_id;
      if (typeof review_id !== 'string' || !/^[0-9a-f]{64}$/u.test(review_id)) throw invalid();
      const input = { ...selected, review_id };
      const previous = replay(deps, input);
      if (previous) return previous;
      const current = plan(deps, selected, readBookings);
      if (current.review.review_id !== review_id) throw changed();
      const { dest, existing, event, review } = current;
      if (review.unchanged && existing) return { review_id, block: addressFor(dest.slug, dest.incarnation, existing) };
      const patch = busyWindow(review.proposed);
      const payload = existing
        ? await patchBlock(dest, existing, patch)
        : (await createCalendarAtProvider(deps, { slug: dest.slug, calendar_id: DEFAULT_LOCAL_CALENDAR_ID, event: {
          ...patch, calendar_id: DEFAULT_LOCAL_CALENDAR_ID, is_all_day: false, status: 'confirmed',
          summary: (selected.side === 'before' ? 'Time before ' : 'Time after ')
            + (event.event.marked_private ? 'an appointment' : event.event.summary.trim().slice(0, 160) || 'an appointment'),
          ...(event.event.marked_private ? { marked_private: true as const } : {}),
        } })).payload;
      if (payload.event.calendar_id !== DEFAULT_LOCAL_CALENDAR_ID || existing && payload.event.source_id !== existing.source_id
        || !sameWindow(payload.event, patch) || payload.event.availability !== 'busy') throw changed();
      const prepared = await dest.prepare(payload, existing?.resource_version ?? null);
      if (prepared.db !== db) throw new Error('Calendar time blocks must share the realm database.');
      return commitLocalTransaction(db, () => {
        const retried = replay(deps, input);
        if (retried) return retried;
        const latest = plan(deps, selected, readBookings);
        if (latest.dest.collection !== dest.collection || latest.review.review_id !== review_id) throw changed();
        prepared.apply();
        const row = dest.collection.table.get(payload.event.source_id);
        if (!row || row.event.availability !== 'busy' || !sameWindow(row.event, patch)) throw changed();
        const block = addressFor(dest.slug, dest.incarnation, row);
        writeLink.run(key(selected.appointment), selected.side, selected.minutes, key(block), review_id);
        return { review_id, block };
      });
    },
  };
};

export type CalendarTimeBlocks = ReturnType<typeof createCalendarTimeBlocks>;
