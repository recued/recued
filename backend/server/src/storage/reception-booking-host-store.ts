import type Database from 'better-sqlite3';
import { outlookBookingCalendarKey, type AvailabilityRawCalendarEvent, type SchedulingLinkHost } from '@recued/contracts';

export const RECEPTION_BOOKING_HOST_TABLE = 'reception_booking_host';
const NOTICES = 'reception_booking_host_notice';
const COVER_NOTICES = 'reception_booking_cover_notice';
type Slot = { start_at: number; end_at: number };
export interface BookingHostAssignment {
  host: SchedulingLinkHost;
  sender: string;
  time_zone: string;
}
type BookingNoticeKind = 'confirmed' | 'moved' | 'cancelled';
type CoverNoticeKind = 'cover_assigned' | 'cover_released';
export interface BookingHostNotice {
  seq: number;
  booking_id: string;
  title: string;
  kind: BookingNoticeKind | CoverNoticeKind;
  start_at: number;
  end_at: number;
  sender: string;
  time_zone: string;
  email: string;
}
type HostCheck = (host: SchedulingLinkHost, slot: Slot, timeZone: string, checkLocal: boolean) => boolean;
type NoticeState = 'pending' | 'sending' | 'sent' | 'unconfirmed';

export function createReceptionBookingHostStore(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${RECEPTION_BOOKING_HOST_TABLE} (
      booking_id TEXT PRIMARY KEY REFERENCES data_booking(id) ON DELETE CASCADE,
      host_json TEXT NOT NULL, email TEXT NOT NULL, calendar_key TEXT NOT NULL,
      sender TEXT NOT NULL, time_zone TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reception_booking_host_email ON ${RECEPTION_BOOKING_HOST_TABLE}(email);
    CREATE INDEX IF NOT EXISTS idx_reception_booking_host_calendar ON ${RECEPTION_BOOKING_HOST_TABLE}(calendar_key);
    CREATE TABLE IF NOT EXISTS ${NOTICES} (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id TEXT NOT NULL REFERENCES ${RECEPTION_BOOKING_HOST_TABLE}(booking_id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('confirmed','moved','cancelled')),
      start_at INTEGER NOT NULL, end_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','sending','sent','unconfirmed')),
      next_attempt_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reception_booking_host_notice_booking ON ${NOTICES}(booking_id,seq);
    CREATE INDEX IF NOT EXISTS idx_reception_booking_host_notice_due ON ${NOTICES}(next_attempt_at,seq) WHERE status='pending';
    CREATE TABLE IF NOT EXISTS ${COVER_NOTICES} (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id TEXT NOT NULL REFERENCES ${RECEPTION_BOOKING_HOST_TABLE}(booking_id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('cover_assigned','cover_released')),
      start_at INTEGER NOT NULL, end_at INTEGER NOT NULL,
      sender TEXT NOT NULL, time_zone TEXT NOT NULL, email TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','sending','sent','unconfirmed')),
      next_attempt_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reception_booking_cover_notice_booking ON ${COVER_NOTICES}(booking_id,seq);
    CREATE INDEX IF NOT EXISTS idx_reception_booking_cover_notice_due ON ${COVER_NOTICES}(next_attempt_at,seq) WHERE status='pending';
  `);
  let delivering = false;
  let recovered = false;
  const identity = (host: SchedulingLinkHost) => [host.email.toLowerCase(), outlookBookingCalendarKey(host.calendar)] as const;
  const read = db.prepare<[string], { host_json: string; sender: string; time_zone: string }>(
    `SELECT host_json,sender,time_zone FROM ${RECEPTION_BOOKING_HOST_TABLE} WHERE booking_id=?`);
  const busy = db.prepare<[string, string, number, number, string | null], AvailabilityRawCalendarEvent>(`
    SELECT booking.slot_start_at AS start_at, booking.slot_end_at AS end_at
    FROM ${RECEPTION_BOOKING_HOST_TABLE} host JOIN data_booking booking ON booking.id=host.booking_id
    WHERE (host.email=? OR host.calendar_key=?) AND booking.slot_start_at<? AND booking.slot_end_at>?
      AND booking.id IS NOT ? AND booking.lifecycle_state='confirmed'
      AND booking.deleted_at IS NULL AND booking.sync_state IN ('live','stale_unreachable')
  `);
  const rotation = db.prepare<[string, string], { last: number | null }>(
    `SELECT max(rowid) AS last FROM ${RECEPTION_BOOKING_HOST_TABLE} WHERE email=? OR calendar_key=?`);
  const insert = db.prepare(`INSERT INTO ${RECEPTION_BOOKING_HOST_TABLE} (booking_id,host_json,email,calendar_key,sender,time_zone) VALUES (?,?,?,?,?,?)`);
  const update = db.prepare(`UPDATE ${RECEPTION_BOOKING_HOST_TABLE} SET host_json=?,email=?,calendar_key=?,sender=?,time_zone=? WHERE booking_id=?`);
  const touchBooking = db.prepare('UPDATE data_booking SET updated_at=MAX(updated_at+1,?) WHERE id=?');
  const latestNotice = db.prepare<[string], { seq: number; status: NoticeState }>(
    `SELECT seq,status FROM ${NOTICES} WHERE booking_id=? ORDER BY seq DESC LIMIT 1`);
  const latestCover = db.prepare<[string], { seq: number; status: NoticeState }>(`
    SELECT n.seq,n.status FROM ${COVER_NOTICES} n
      JOIN ${RECEPTION_BOOKING_HOST_TABLE} h ON h.booking_id=n.booking_id
      JOIN data_booking b ON b.id=n.booking_id
    WHERE n.booking_id=? AND n.kind='cover_assigned' AND n.email=h.email AND b.lifecycle_state='confirmed'
      AND b.deleted_at IS NULL AND n.start_at=b.slot_start_at AND n.end_at=b.slot_end_at
    ORDER BY n.seq DESC LIMIT 1`);
  const dropSuperseded = db.prepare(`DELETE FROM ${NOTICES} WHERE booking_id=? AND status<>'sending'`);
  const dropCoverAssignments = db.prepare(`DELETE FROM ${COVER_NOTICES} WHERE booking_id=? AND kind='cover_assigned' AND status<>'sending'`);
  const enqueue = db.prepare(`INSERT INTO ${NOTICES} (booking_id,kind,start_at,end_at,status,next_attempt_at)
    VALUES (?,?,?,?,'pending',?)`);
  const enqueueCover = db.prepare(`INSERT INTO ${COVER_NOTICES}
    (booking_id,kind,start_at,end_at,sender,time_zone,email,status,next_attempt_at) VALUES (?,?,?,?,?,?,?,'pending',?)`);
  const pending = db.prepare<{ at: number }, BookingHostNotice>(`
    SELECT n.seq, n.booking_id, b.title, n.kind, n.start_at, n.end_at, h.sender, h.time_zone, h.email, n.next_attempt_at
    FROM ${NOTICES} n JOIN ${RECEPTION_BOOKING_HOST_TABLE} h ON h.booking_id=n.booking_id JOIN data_booking b ON b.id=n.booking_id
    WHERE n.status='pending' AND n.next_attempt_at<=@at AND b.deleted_at IS NULL
    UNION ALL
    SELECT n.seq, n.booking_id, b.title, n.kind, n.start_at, n.end_at, n.sender, n.time_zone, n.email, n.next_attempt_at
    FROM ${COVER_NOTICES} n JOIN data_booking b ON b.id=n.booking_id
    WHERE n.status='pending' AND n.next_attempt_at<=@at AND b.deleted_at IS NULL
    ORDER BY next_attempt_at,seq LIMIT 32`);
  const noticeQueue = (table: typeof NOTICES | typeof COVER_NOTICES) => ({
    claim: db.prepare(`UPDATE ${table} SET status='sending' WHERE seq=? AND status='pending'
      AND EXISTS (SELECT 1 FROM data_booking WHERE id=${table}.booking_id AND deleted_at IS NULL)`),
    state: db.prepare<[number], { status: NoticeState }>(`SELECT status FROM ${table} WHERE seq=?`),
    discard: db.prepare(`DELETE FROM ${table} WHERE seq=? AND status='sending'`),
    defer: db.prepare(`UPDATE ${table} SET next_attempt_at=? WHERE seq=? AND status='pending'`),
    finish: db.prepare(`UPDATE ${table} SET status=? WHERE seq=? AND status='sending'`),
    recover: db.prepare(`UPDATE ${table} SET status='unconfirmed' WHERE status='sending'`),
  });
  const bookingNotices = noticeQueue(NOTICES);
  const coverNotices = noticeQueue(COVER_NOTICES);
  const bookingState = db.prepare<[string], { lifecycle_state: string; slot_start_at: number | null; slot_end_at: number | null }>(
    'SELECT lifecycle_state,slot_start_at,slot_end_at FROM data_booking WHERE id=? AND deleted_at IS NULL');

  const assignment = (id: string): BookingHostAssignment | null => {
    const row = read.get(id);
    return row ? { host: JSON.parse(row.host_json) as SchedulingLinkHost, sender: row.sender, time_zone: row.time_zone } : null;
  };
  const listBusy = (host: SchedulingLinkHost, slot: Slot, exclude?: string) =>
    busy.all(...identity(host), slot.end_at, slot.start_at, exclude ?? null);
  let check: HostCheck | undefined;
  const free = (host: SchedulingLinkHost, slot: Slot, timeZone: string, checkLocal: boolean, exclude?: string): boolean =>
    check?.(host, slot, timeZone, checkLocal) === true && listBusy(host, slot, exclude).length === 0;

  const isCurrent = (notice: BookingHostNotice, queue: ReturnType<typeof noticeQueue>): boolean => {
    const assigned = assignment(notice.booking_id);
    const booking = bookingState.get(notice.booking_id);
    if (!assigned || !booking || queue.state.get(notice.seq)?.status !== 'sending') return false;
    const sameHost = assigned.host.email.toLowerCase() === notice.email.toLowerCase();
    if (notice.kind === 'cover_released') {
      return !sameHost || booking.lifecycle_state !== 'confirmed'
        || booking.slot_start_at !== notice.start_at || booking.slot_end_at !== notice.end_at;
    }
    const cover = latestCover.get(notice.booking_id);
    return sameHost && (notice.kind === 'cover_assigned' ? cover?.seq === notice.seq
      : !cover && latestNotice.get(notice.booking_id)?.seq === notice.seq);
  };

  return {
    configureAvailability: (availability: HostCheck) => { check = availability; },
    assignment, listBusy, free,
    pick(hosts: readonly SchedulingLinkHost[], slot: Slot, timeZone: string, checkLocal: boolean): SchedulingLinkHost | undefined {
      return hosts.filter(host => free(host, slot, timeZone, checkLocal)).map(host => ({ host, last: rotation.get(...identity(host))?.last ?? 0 }))
        .sort((a, b) => a.last - b.last)[0]?.host;
    },
    save(id: string, assigned: BookingHostAssignment) {
      insert.run(id, JSON.stringify(assigned.host), ...identity(assigned.host), assigned.sender, assigned.time_zone);
    },
    enqueue(id: string, kind: BookingNoticeKind, slot: Slot, now: number) {
      dropSuperseded.run(id);
      dropCoverAssignments.run(id);
      enqueue.run(id, kind, slot.start_at, slot.end_at, now);
    },
    /** Runs inside the reviewed coverage transaction. Both recipients are
     * captured before the assignment can change again. */
    transfer(id: string, previous: BookingHostAssignment, next: BookingHostAssignment, slot: Slot, now: number) {
      if (!db.inTransaction) throw new Error('Booking coverage requires its own transaction.');
      update.run(JSON.stringify(next.host), ...identity(next.host), next.sender, next.time_zone, id);
      touchBooking.run(now, id);
      dropSuperseded.run(id);
      dropCoverAssignments.run(id);
      enqueueCover.run(id, 'cover_released', slot.start_at, slot.end_at, next.sender, previous.time_zone, previous.host.email.toLowerCase(), now);
      enqueueCover.run(id, 'cover_assigned', slot.start_at, slot.end_at, next.sender, next.time_zone, next.host.email.toLowerCase(), now);
    },
    noticeFor(id: string): 'pending' | 'sent' | 'unconfirmed' {
      const state = latestCover.get(id)?.status ?? latestNotice.get(id)?.status;
      return state === 'sent' || state === 'unconfirmed' ? state : 'pending';
    },
    async deliver(input: { now: () => number; senderReady(sender: string): boolean;
      send(notice: BookingHostNotice, current: () => boolean): Promise<void> }) {
      if (delivering) return;
      delivering = true;
      try {
        if (!recovered) {
          // Only the delivery worker recovers attempts left by a prior server.
          bookingNotices.recover.run();
          coverNotices.recover.run();
          recovered = true;
        }
        for (const notice of pending.all({ at: input.now() })) {
          const queue = notice.kind === 'cover_assigned' || notice.kind === 'cover_released' ? coverNotices : bookingNotices;
          if (!input.senderReady(notice.sender)) {
            queue.defer.run(input.now() + 60_000, notice.seq);
            continue;
          }
          if (queue.claim.run(notice.seq).changes !== 1) continue;
          const current = () => isCurrent(notice, queue);
          if (!current()) { queue.discard.run(notice.seq); continue; }
          try {
            await input.send(notice, current);
            queue.finish.run('sent', notice.seq);
          } catch {
            // A lost provider response can follow a real send. Keep that outcome
            // visible on the booking instead of sending the same notice again.
            queue.finish.run('unconfirmed', notice.seq);
          }
        }
      } finally { delivering = false; }
    },
  };
}
export type ReceptionBookingHostStore = ReturnType<typeof createReceptionBookingHostStore>;
