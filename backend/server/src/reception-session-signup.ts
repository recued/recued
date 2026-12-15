import { timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  normalizeCalendarEventGuests, RpcError, SESSION_SIGNUP_PAGE_MAX_DATES,
  type SessionSignup, type SessionSignupAttendanceInput, type SessionSignupCreateInput, type SessionSignupDetails,
  type SessionSignupEventRef, type SessionSignupList, type SessionSignupMoveInput, type SessionSignupMoveResult, type SessionSignupRoster,
  type SaveSessionSignupPage, type SessionSignupPage, type SessionSignupPageSummary, type SessionSignupPagesInput, type SessionSignupPagesResult,
} from '@recued/contracts';
import type { SessionSignupCalendarSource } from './collections/calendar/session-signup-events.js';
import { computeBearerHmac } from './ports/reception/server-secret-pepper.js';
import { generateBearerSecret, generateEndpointId } from './ports/reception/token-primitives.js';
import type { PreapprovalCodec } from './storage/preapproval-codec.js';

export const RECEPTION_SESSION_SIGNUP_PATH = '/reception/session';
export const SESSION_SIGNUP_ID = /^[A-Za-z0-9_-]{22}$/u;
export const SESSION_SIGNUP_SECRET = /^[A-Za-z0-9_-]{43}$/u;
export const SESSION_SIGNUP_LINK_KEY = /^(?:[A-Za-z0-9_-]{22}\.)?[A-Za-z0-9_-]{43}$/u;
const FORM_MAX_AGE_MS = 30 * 60_000;
const OFFER_MAX_AGE_MS = 24 * 60 * 60_000;
const MAX_CAPACITY = 200;
const MAX_WAITLIST = 200;
const PAGE_SIZE = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

type SignupRow = {
  id: string; request_id: string; request_hmac: Buffer; title_blob: string;
  calendar_slug: string; event_source_id: string; event_record_id: string; calendar_incarnation: string;
  start_at: number; end_at: number; timezone: string; capacity: number; created_at: number; closed_at: number | null;
};
type SignupPageRow = {
  id: string; publish_id: string; publish_hmac: Buffer; last_save_hmac: Buffer;
  title_blob: string; signup_ids: string; revision: number; created_at: number; unpublished_at: number | null;
};
type ReservationRow = {
  id: string; signup_id: string; request_hmac: Buffer; input_hmac: Buffer | null;
  visitor_blob: string | null; reserved_at: number; released_at: number | null;
  checked_in_at: number | null; attendance_revision: number;
  moved_to_reservation_id: string | null;
};
type Visitor = { name: string; email: string };
type ReserveResult = { kind: 'confirmed'; receipt: string }
  | { kind: 'unavailable' | 'expired_form' | 'invalid' | 'already_used' | 'already_registered' | 'full' | 'event_changed' | 'waitlist' };
type JoinResult = { kind: 'waiting'; receipt: string }
  | { kind: 'unavailable' | 'expired_form' | 'invalid' | 'already_used' | 'already_registered' | 'event_changed' | 'seat_available' | 'waitlist_full' };
type WaitlistRow = {
  id: string; request_hmac: Buffer; input_hmac: Buffer; visitor_blob: string | null;
  email_hmac: Buffer | null; joined_at: number; offer_expires_at: number | null; claimed_at: number | null;
};
type OfferState = 'held' | 'claimed' | 'expired_offer' | 'unavailable' | 'event_changed';
type ClaimResult = { kind: 'confirmed'; receipt: string } | { kind: Exclude<OfferState, 'held' | 'claimed'> };
type PrivateReceipt = SessionSignupDetails & {
  reservation_id: string; released: boolean; event_changed: boolean; moved?: true; cancel_proof?: string;
};

const validText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/u.test(value);
const invalid = (message: string): never => { throw new RpcError('invalid_args', message, 400); };
const missing = (): never => { throw new RpcError('not_found', 'This session sign-up could not be found.', 404); };
const changed = (message: string): never => { throw new RpcError('resource_changed', message, 409); };
const normalizeVisitor = (name: string, email: string): Visitor | undefined => {
  if (!validText(name, 100) || !validText(email, 254)) return;
  try {
    const [guest] = normalizeCalendarEventGuests([{ email }]);
    if (guest) return { name, email: guest.email };
  } catch { return; }
};
const eventRef = (row: SignupRow): SessionSignupEventRef => ({
  slug: row.calendar_slug, source_id: row.event_source_id,
  record_id: row.event_record_id, incarnation: row.calendar_incarnation,
});

export const createReceptionSessionSignups = (deps: {
  db: Database.Database;
  codec: PreapprovalCodec;
  calendar: SessionSignupCalendarSource;
  getPepper(): Buffer;
  shareBaseUrl(): string;
  isPaused(): boolean;
  now(): number;
}) => {
  const { db, codec, now } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS reception_session_signup (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      request_hmac BLOB NOT NULL,
      title_blob TEXT NOT NULL,
      calendar_slug TEXT NOT NULL,
      event_source_id TEXT NOT NULL,
      event_record_id TEXT NOT NULL,
      calendar_incarnation TEXT NOT NULL,
      start_at INTEGER NOT NULL,
      end_at INTEGER NOT NULL,
      timezone TEXT NOT NULL,
      capacity INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      closed_at INTEGER,
      UNIQUE(calendar_incarnation, event_record_id)
    );
    CREATE INDEX IF NOT EXISTS reception_session_signup_recent
      ON reception_session_signup (created_at DESC, id DESC);
    CREATE TABLE IF NOT EXISTS reception_session_signup_page (
      id TEXT PRIMARY KEY,
      publish_id TEXT NOT NULL UNIQUE,
      publish_hmac BLOB NOT NULL,
      last_save_hmac BLOB NOT NULL,
      title_blob TEXT NOT NULL,
      signup_ids TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      unpublished_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS reception_session_signup_page_recent
      ON reception_session_signup_page (created_at DESC, id DESC) WHERE unpublished_at IS NULL;
    CREATE TABLE IF NOT EXISTS reception_session_reservation (
      id TEXT PRIMARY KEY,
      signup_id TEXT NOT NULL REFERENCES reception_session_signup(id) ON DELETE CASCADE,
      request_hmac BLOB NOT NULL,
      input_hmac BLOB,
      email_hmac BLOB,
      visitor_blob TEXT,
      reserved_at INTEGER NOT NULL,
      released_at INTEGER,
      checked_in_at INTEGER,
      attendance_revision INTEGER NOT NULL DEFAULT 0,
      moved_to_reservation_id TEXT REFERENCES reception_session_reservation(id) ON DELETE SET NULL,
      UNIQUE(signup_id, request_hmac)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS reception_session_reserved_email
      ON reception_session_reservation(signup_id, email_hmac) WHERE released_at IS NULL;
    CREATE TABLE IF NOT EXISTS reception_session_waitlist (
      position INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      signup_id TEXT NOT NULL REFERENCES reception_session_signup(id) ON DELETE CASCADE,
      request_hmac BLOB NOT NULL,
      input_hmac BLOB NOT NULL,
      email_hmac BLOB,
      visitor_blob TEXT,
      joined_at INTEGER NOT NULL,
      offer_expires_at INTEGER,
      claimed_at INTEGER,
      UNIQUE(signup_id, request_hmac)
    );
    CREATE INDEX IF NOT EXISTS reception_session_waitlist_order
      ON reception_session_waitlist(signup_id, position);
    CREATE TRIGGER IF NOT EXISTS reception_session_waitlist_close
      AFTER UPDATE OF closed_at ON reception_session_signup WHEN NEW.closed_at IS NOT NULL
      BEGIN
        UPDATE reception_session_waitlist SET visitor_blob=NULL, email_hmac=NULL WHERE signup_id=NEW.id;
      END;
  `);
  db.transaction(() => {
    const columns = db.prepare("SELECT name FROM pragma_table_info('reception_session_reservation')").pluck().all();
    if (!columns.includes('checked_in_at')) {
      db.exec('ALTER TABLE reception_session_reservation ADD COLUMN checked_in_at INTEGER');
    }
    if (!columns.includes('attendance_revision')) {
      db.exec('ALTER TABLE reception_session_reservation ADD COLUMN attendance_revision INTEGER NOT NULL DEFAULT 0');
    }
    if (!columns.includes('moved_to_reservation_id')) {
      db.exec('ALTER TABLE reception_session_reservation ADD COLUMN moved_to_reservation_id TEXT REFERENCES reception_session_reservation(id) ON DELETE SET NULL');
    }
  }).immediate();
  const byId = db.prepare('SELECT * FROM reception_session_signup WHERE id=?');
  const byRequest = db.prepare('SELECT * FROM reception_session_signup WHERE request_id=?');
  const byEvent = db.prepare('SELECT id FROM reception_session_signup WHERE calendar_incarnation=? AND event_record_id=?');
  const recent = db.prepare('SELECT * FROM reception_session_signup ORDER BY created_at DESC, id DESC LIMIT ?');
  const more = db.prepare(`SELECT * FROM reception_session_signup WHERE (created_at, id) < (?, ?)
    ORDER BY created_at DESC, id DESC LIMIT ?`);
  const insert = db.prepare(`INSERT INTO reception_session_signup
    (id, request_id, request_hmac, title_blob, calendar_slug, event_source_id, event_record_id, calendar_incarnation,
     start_at, end_at, timezone, capacity, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const close = db.prepare('UPDATE reception_session_signup SET closed_at=? WHERE id=? AND closed_at IS NULL');
  const closeAll = db.prepare('UPDATE reception_session_signup SET closed_at=? WHERE closed_at IS NULL');
  const pageById = db.prepare('SELECT * FROM reception_session_signup_page WHERE id=?');
  const pageByRequest = db.prepare('SELECT * FROM reception_session_signup_page WHERE publish_id=?');
  const recentPages = db.prepare(`SELECT * FROM reception_session_signup_page WHERE unpublished_at IS NULL
    ORDER BY created_at DESC, id DESC LIMIT ?`);
  const morePages = db.prepare(`SELECT * FROM reception_session_signup_page WHERE unpublished_at IS NULL
    AND (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?`);
  const insertPage = db.prepare(`INSERT INTO reception_session_signup_page
    (id, publish_id, publish_hmac, last_save_hmac, title_blob, signup_ids, created_at) VALUES (?,?,?,?,?,?,?)`);
  const updatePage = db.prepare(`UPDATE reception_session_signup_page SET
    title_blob=?, signup_ids=?, last_save_hmac=?, revision=revision+1 WHERE id=?`);
  const unpublishPage = db.prepare(`UPDATE reception_session_signup_page SET unpublished_at=?, revision=revision+1
    WHERE id=? AND unpublished_at IS NULL`);
  const unpublishAll = db.prepare(`UPDATE reception_session_signup_page SET unpublished_at=?, revision=revision+1
    WHERE unpublished_at IS NULL`);
  const count = db.prepare('SELECT count(*) FROM reception_session_reservation WHERE signup_id=? AND released_at IS NULL').pluck();
  const roster = db.prepare(`SELECT * FROM reception_session_reservation
    WHERE signup_id=? AND released_at IS NULL ORDER BY reserved_at, id`);
  const byReceipt = db.prepare('SELECT * FROM reception_session_reservation WHERE signup_id=? AND request_hmac=?');
  const byEmail = db.prepare('SELECT id FROM reception_session_reservation WHERE signup_id=? AND email_hmac=? AND released_at IS NULL');
  const guestInSignup = db.prepare('SELECT * FROM reception_session_reservation WHERE signup_id=? AND id=?');
  const reservationById = db.prepare('SELECT * FROM reception_session_reservation WHERE id=?');
  const latestReservation = db.prepare(`WITH RECURSIVE moves(id, next_id) AS (
    SELECT id, moved_to_reservation_id FROM reception_session_reservation WHERE id=?
    UNION
    SELECT r.id, r.moved_to_reservation_id FROM reception_session_reservation r JOIN moves m ON r.id=m.next_id
  ) SELECT r.* FROM reception_session_reservation r JOIN moves m ON r.id=m.id WHERE m.next_id IS NULL`);
  const addGuest = db.prepare(`INSERT INTO reception_session_reservation
    (id, signup_id, request_hmac, input_hmac, email_hmac, visitor_blob, reserved_at) VALUES (?,?,?,?,?,?,?)`);
  const releaseGuest = db.prepare(`UPDATE reception_session_reservation
    SET released_at=?, moved_to_reservation_id=?, visitor_blob=NULL, email_hmac=NULL, input_hmac=NULL,
      checked_in_at=NULL, attendance_revision=0
    WHERE signup_id=? AND id=? AND released_at IS NULL`);
  const guestAttendance = db.prepare(`SELECT checked_in_at, attendance_revision FROM reception_session_reservation
    WHERE signup_id=? AND id=? AND released_at IS NULL`);
  const updateAttendance = db.prepare(`UPDATE reception_session_reservation
    SET checked_in_at=?, attendance_revision=attendance_revision+1
    WHERE signup_id=? AND id=? AND released_at IS NULL`);
  const activeQueue = 'signup_id=? AND claimed_at IS NULL AND (offer_expires_at IS NULL OR offer_expires_at>?)';
  const queue = db.prepare(`SELECT * FROM reception_session_waitlist WHERE ${activeQueue} ORDER BY position`);
  const countQueue = db.prepare(`SELECT count(*) FROM reception_session_waitlist WHERE ${activeQueue}`).pluck();
  const queueEmail = db.prepare(`SELECT id FROM reception_session_waitlist WHERE ${activeQueue} AND email_hmac=?`);
  const waitById = db.prepare('SELECT * FROM reception_session_waitlist WHERE signup_id=? AND id=?');
  const waitByReceipt = db.prepare('SELECT * FROM reception_session_waitlist WHERE signup_id=? AND request_hmac=?');
  const addWaiting = db.prepare(`INSERT INTO reception_session_waitlist
    (id, signup_id, request_hmac, input_hmac, email_hmac, visitor_blob, joined_at) VALUES (?,?,?,?,?,?,?)`);
  const setOffer = db.prepare('UPDATE reception_session_waitlist SET offer_expires_at=? WHERE signup_id=? AND id=?');
  const markClaimed = db.prepare(`UPDATE reception_session_waitlist
    SET claimed_at=?, visitor_blob=NULL, email_hmac=NULL WHERE signup_id=? AND id=?`);
  const forgetExpired = db.prepare(`UPDATE reception_session_waitlist
    SET visitor_blob=NULL, email_hmac=NULL WHERE signup_id=? AND visitor_blob IS NOT NULL AND offer_expires_at<=?`);

  const hmac = (...value: unknown[]) => computeBearerHmac(JSON.stringify(['session-signup', ...value]), deps.getPepper());
  const token = (kind: string, ...value: string[]) => hmac(kind, ...value).toString('base64url');
  const sameToken = (provided: string, expected: string) =>
    SESSION_SIGNUP_SECRET.test(provided) && timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
  const lookup = (id: unknown): SignupRow | undefined =>
    typeof id === 'string' && SESSION_SIGNUP_ID.test(id) ? byId.get(id) as SignupRow | undefined : undefined;
  const requireSignup = (id: unknown): SignupRow => lookup(id) ?? missing();
  const availableToVisitor = (): boolean => {
    if (deps.isPaused()) return false;
    codec.assertUnlocked();
    return true;
  };
  const lookupPage = (id: unknown): SignupPageRow | undefined =>
    typeof id === 'string' && SESSION_SIGNUP_ID.test(id) ? pageById.get(id) as SignupPageRow | undefined : undefined;
  const requirePage = (id: unknown): SignupPageRow => {
    const row = lookupPage(id);
    if (!row) throw new RpcError('not_found', 'This sign-up page could not be found.', 404);
    return row;
  };
  const pageChanged = () => changed('This sign-up page changed. Reopen it and review the current dates.');
  const pageMembers = (row: SignupPageRow): string[] => JSON.parse(row.signup_ids) as string[];
  const sharedRow = (id: string, key: string): SignupRow | undefined => {
    if (!availableToVisitor() || !SESSION_SIGNUP_LINK_KEY.test(key)) return undefined;
    if (SESSION_SIGNUP_SECRET.test(key)) return sameToken(key, token('link', id)) ? lookup(id) : undefined;
    const [pageId, signature] = key.split('.') as [string, string];
    if (!sameToken(signature, token('page-entry', pageId, id))) return undefined;
    const page = lookupPage(pageId);
    return page?.unpublished_at === null && pageMembers(page).includes(id) ? lookup(id) : undefined;
  };
  const reservationFor = (id: string, receipt: string): ReservationRow | undefined =>
    byReceipt.get(id, hmac('receipt', id, receipt)) as ReservationRow | undefined;
  const privateReservation = (id: string, key: string) => {
    if (!availableToVisitor() || !SESSION_SIGNUP_SECRET.test(key)) return;
    const claim = reservationFor(id, key);
    if (!claim) return;
    // The original bearer secret can only follow moves made for this seat.
    const current = claim.moved_to_reservation_id
      ? (latestReservation.get(claim.id) as ReservationRow | undefined) ?? claim : claim;
    const row = lookup(current.signup_id);
    if (row) return { row, current, moved: current.id !== claim.id };
  };
  const waitingFor = (id: string, receipt: string): WaitlistRow | undefined =>
    waitByReceipt.get(id, hmac('waiting', id, receipt)) as WaitlistRow | undefined;
  const waitCount = (id: string, at: number): number => countQueue.get(id, at) as number;
  const entries = (id: string, at: number): WaitlistRow[] => queue.all(id, at) as WaitlistRow[];
  const nextWaiting = (rows: WaitlistRow[], free: number): WaitlistRow | undefined =>
    rows.filter(row => row.offer_expires_at !== null).length < free
      ? rows.find(row => row.offer_expires_at === null) : undefined;
  const reserved = (id: string): number => count.get(id) as number;
  const stillSameEvent = (row: SignupRow): boolean => {
    const current = deps.calendar.read(eventRef(row));
    return !!current && current.start_at === row.start_at && current.end_at === row.end_at && current.timezone === row.timezone;
  };
  const status = (row: SignupRow, seats: number, at = now()): SessionSignup['status'] => {
    if (row.closed_at !== null) return 'closed';
    if (row.start_at <= at) return 'started';
    if (!stillSameEvent(row)) return 'event_changed';
    return seats < row.capacity ? 'open' : 'full';
  };
  const details = async (row: SignupRow): Promise<SessionSignupDetails> => ({
    title: await codec.open(row.title_blob) as string, start_at: row.start_at, end_at: row.end_at, timezone: row.timezone,
  });
  const availableSeats = (row: SignupRow, seats: number, waiting: number): number => Math.max(0, row.capacity - seats - waiting);
  const summary = (row: SignupRow, event: SessionSignupDetails, seats = reserved(row.id), at = now()): SessionSignup => {
    const state = status(row, seats, at);
    return { ...event, signup_id: row.id, capacity: row.capacity, reserved: seats, status: state,
      available_seats: state === 'open' ? availableSeats(row, seats, waitCount(row.id, at)) : 0 };
  };
  const url = (id: string, query: string): string | null => {
    try { return `${deps.shareBaseUrl().replace(/\/+$/u, '')}${RECEPTION_SESSION_SIGNUP_PATH}/${id}?${query}`; }
    catch (error) {
      if (error instanceof RpcError && error.code === 'not_configured') return null;
      throw error;
    }
  };
  const offerKey = (id: string, waitingId: string) => `${waitingId}.${token('seat-offer', id, waitingId)}`;
  const pageSummary = async (row: SignupPageRow): Promise<SessionSignupPageSummary> => ({
    page_id: row.id, title: await codec.open(row.title_blob) as string, revision: row.revision,
    date_count: pageMembers(row).length,
    share_url: row.unpublished_at === null ? url(row.id, `dates=${token('page-link', row.id)}`) : null,
  });

  const pageDates = async (page: SignupPageRow): Promise<SessionSignup[]> => {
    const rows = pageMembers(page).map(lookup).filter((row): row is SignupRow => row !== undefined);
    const events = await Promise.all(rows.map(details));
    return rows.flatMap((row, index) => {
      const current = lookup(row.id);
      return current ? [summary(current, events[index]!)] : [];
    }).sort((a, b) => a.start_at - b.start_at || a.signup_id.localeCompare(b.signup_id));
  };

  const getSignupPage = async (row: SignupPageRow): Promise<SessionSignupPage> => {
    const [info, signups] = await Promise.all([pageSummary(row), pageDates(row)]);
    if (lookupPage(row.id)?.revision !== row.revision) return pageChanged();
    return { ...info, signups };
  };

  const saveSignupPage = db.transaction((input: SaveSessionSignupPage): SignupPageRow => {
    const { request_id, previous, signup_ids } = input;
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!validText(title, 160) || typeof request_id !== 'string' || !UUID.test(request_id)) {
      return invalid('Enter a public title of up to 160 characters.');
    }
    if (!Array.isArray(signup_ids) || !signup_ids.length || signup_ids.length > SESSION_SIGNUP_PAGE_MAX_DATES
      || signup_ids.some(id => typeof id !== 'string' || !SESSION_SIGNUP_ID.test(id))
      || new Set(signup_ids).size !== signup_ids.length) {
      return invalid(`Choose 1 to ${SESSION_SIGNUP_PAGE_MAX_DATES} different sessions.`);
    }
    if (previous !== undefined && (!previous || typeof previous.page_id !== 'string'
      || !SESSION_SIGNUP_ID.test(previous.page_id) || !Number.isSafeInteger(previous.revision) || previous.revision < 1)) {
      return invalid('Open the current sign-up page before saving changes.');
    }
    const members = [...signup_ids].sort();
    const fingerprint = hmac('save-page', request_id, previous?.page_id ?? null, previous?.revision ?? null, title, members);
    const row = previous ? requirePage(previous.page_id) : pageByRequest.get(request_id) as SignupPageRow | undefined;
    if (row?.unpublished_at != null) return pageChanged();
    if (row) {
      if (!previous) {
        if (!row.publish_hmac.equals(fingerprint)) return changed('This publish request was already used.');
        return row;
      }
      if (row.revision === previous.revision + 1 && row.last_save_hmac.equals(fingerprint)) return row;
      if (row.revision !== previous.revision) return pageChanged();
    }
    const at = now();
    for (const id of members) {
      const signup = lookup(id);
      if (!signup || signup.closed_at !== null || signup.start_at <= at || !stillSameEvent(signup)) {
        return changed('A selected session is no longer open for sign-ups. Reload dates and review the page again.');
      }
    }
    deps.shareBaseUrl();
    const titleBlob = codec.sealSync(title);
    if (row) {
      updatePage.run(titleBlob, JSON.stringify(members), fingerprint, row.id);
      return requirePage(row.id);
    }
    const id = generateEndpointId();
    insertPage.run(id, request_id, fingerprint, fingerprint, titleBlob, JSON.stringify(members), at);
    return requirePage(id);
  }).immediate;

  const unpublishSignupPage = db.transaction((id: unknown, revision: number): void => {
    const row = requirePage(id);
    if (row.unpublished_at !== null && row.revision === revision + 1) return;
    if (row.revision !== revision || row.unpublished_at !== null) return pageChanged();
    unpublishPage.run(now(), row.id);
  }).immediate;

  const pages = async (input: SessionSignupPagesInput): Promise<SessionSignupPagesResult> => {
    codec.assertUnlocked();
    switch (input?.action) {
      case 'list': {
        const cursor = input.cursor === undefined ? undefined : requirePage(input.cursor);
        const rows = (cursor ? morePages.all(cursor.created_at, cursor.id, PAGE_SIZE + 1)
          : recentPages.all(PAGE_SIZE + 1)) as SignupPageRow[];
        const results = await Promise.all(rows.slice(0, PAGE_SIZE).map(pageSummary));
        return { kind: 'list', pages: results, next_cursor: rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1]!.id : null };
      }
      case 'get': {
        const row = requirePage(input.page_id);
        if (row.unpublished_at !== null) return pageChanged();
        return { kind: 'page', page: await getSignupPage(row) };
      }
      case 'save': return { kind: 'page', page: await getSignupPage(saveSignupPage(input)) };
      case 'unpublish':
        if (!Number.isSafeInteger(input.revision) || input.revision < 1) return invalid('Open the current sign-up page before unpublishing.');
        unpublishSignupPage(input.page_id, input.revision);
        return { kind: 'unpublished' };
      default: return invalid('Choose an action for the sign-up page.');
    }
  };

  const publicSignupPage = async (id: string, key: string) => {
    if (!availableToVisitor() || !sameToken(key, token('page-link', id))) return null;
    const row = lookupPage(id);
    if (!row || row.unpublished_at !== null) return null;
    const [title, dates] = await Promise.all([codec.open(row.title_blob) as Promise<string>, pageDates(row)]);
    if (!availableToVisitor() || lookupPage(id)?.revision !== row.revision) return null;
    const at = now();
    const sessions = dates.flatMap(date => {
      if (date.status !== 'open' && date.status !== 'full') return [];
      const { title, start_at, end_at, timezone, signup_id } = date;
      const remaining = date.available_seats ?? 0;
      const access = `${row.id}.${token('page-entry', row.id, signup_id)}`;
      return [{ title, start_at, end_at, timezone, remaining,
        waitlist_full: remaining === 0 && waitCount(signup_id, at) >= MAX_WAITLIST,
        path: `${RECEPTION_SESSION_SIGNUP_PATH}/${signup_id}?t=${access}` }];
    });
    return { title, sessions };
  };

  const get = async (id: unknown): Promise<SessionSignupRoster> => {
    codec.assertUnlocked();
    const event = await details(requireSignup(id));
    const row = requireSignup(id);
    const rows = roster.all(row.id) as ReservationRow[];
    const at = now();
    const current = summary(row, event, rows.length, at);
    const open = current.status === 'open' || current.status === 'full';
    const share = open ? url(row.id, `t=${token('link', row.id)}`) : null;
    const waitlist = open ? entries(row.id, at) : [];
    const next = share ? nextWaiting(waitlist, row.capacity - rows.length) : undefined;
    const decoded = await Promise.all(rows.map(async row => ({
      ...await codec.open(row.visitor_blob!) as Visitor, reservation_id: row.id, reserved_at: row.reserved_at,
      attendance: { checked_in_at: row.checked_in_at, revision: row.attendance_revision },
    })));
    return {
      ...current, reservations: decoded,
      ...(open || current.status === 'closed' && row.start_at > at && stillSameEvent(row)
        ? { reservation_moves_available: true as const } : {}),
      share_url: share,
      waitlist: {
        entries: await Promise.all(waitlist.map(async entry => ({
          ...await codec.open(entry.visitor_blob!) as Visitor, waitlist_id: entry.id, joined_at: entry.joined_at,
          ...(entry.offer_expires_at === null ? {} : {
            offer: { claim_url: url(row.id, `offer=${offerKey(row.id, entry.id)}`), expires_at: entry.offer_expires_at },
          }),
        }))),
        ...(next ? { next_offer_id: next.id } : {}),
      },
    };
  };

  const create = db.transaction((input: SessionSignupCreateInput): string => {
    codec.assertUnlocked();
    const title = typeof input?.title === 'string' ? input.title.trim() : '';
    const event = input?.event;
    if (!input || typeof input.request_id !== 'string' || !UUID.test(input.request_id)
      || !event || !validText(event.slug, 256) || !validText(event.source_id, 4096) || !validText(event.record_id, 4096)
      || !validText(event.incarnation, 256) || !validText(event.version, 256)) return invalid('Choose a Calendar event before publishing.');
    if (!validText(title, 160)) return invalid('Enter a public title of up to 160 characters.');
    if (!Number.isSafeInteger(input.capacity) || input.capacity < 1 || input.capacity > MAX_CAPACITY)
      return invalid(`Choose from 1 to ${MAX_CAPACITY} seats.`);
    const fingerprint = hmac('publish', event.slug, event.source_id, event.record_id, event.incarnation, event.version, title, input.capacity);
    const existing = byRequest.get(input.request_id) as SignupRow | undefined;
    if (existing) {
      if (!existing.request_hmac.equals(fingerprint)) return changed('This publish request was already used. Open a new sign-up.');
      return existing.id;
    }
    const saved = deps.calendar.read(event);
    if (!saved || saved.version !== event.version || saved.start_at <= now())
      return changed('This Calendar event changed. Reload events and review it again.');
    if (byEvent.get(saved.incarnation, saved.record_id)) return changed('This Calendar event already has a sign-up.');
    deps.shareBaseUrl();
    const id = generateEndpointId();
    insert.run(id, input.request_id, fingerprint, codec.sealSync(title), saved.slug, saved.source_id,
      saved.record_id, saved.incarnation, saved.start_at, saved.end_at, saved.timezone, input.capacity, now());
    return id;
  }).immediate;

  const proofToken = (mode: 'form' | 'waitlist-form', id: string, key: string, issued: string, receipt: string) =>
    SESSION_SIGNUP_SECRET.test(key) ? token(mode, id, issued, receipt) : token(mode, id, issued, receipt, key);
  const readProof = (id: string, key: string, proof: string, mode: 'form' | 'waitlist-form') => {
    const [issued, receipt, signature, extra] = proof.split('.');
    if (!issued || !receipt || !signature || extra !== undefined || !/^\d{1,16}$/u.test(issued) || !SESSION_SIGNUP_SECRET.test(receipt)
      || !sameToken(signature, proofToken(mode, id, key, issued, receipt))) return undefined;
    return { receipt, issuedAt: Number(issued) };
  };
  const reserve = db.transaction((id: string, key: string, proof: string, name: string, email: string): ReserveResult => {
    const row = sharedRow(id, key);
    if (!row) return { kind: 'unavailable' };
    const request = readProof(id, key, proof, 'form');
    if (!request) return { kind: 'expired_form' };
    const { receipt, issuedAt } = request;
    const existing = reservationFor(id, receipt);
    // Replay is checked first so a lost response stays recoverable after the
    // session fills, closes, or the form's admission window ends.
    if (existing?.released_at != null) return { kind: 'confirmed', receipt };
    const visitor = normalizeVisitor(name.trim(), email.trim());
    if (!visitor) return { kind: 'invalid' };
    const fingerprint = hmac('input', id, visitor.name, visitor.email);
    if (existing) return existing.input_hmac?.equals(fingerprint) ? { kind: 'confirmed', receipt } : { kind: 'already_used' };
    const at = now();
    if (at < issuedAt || at - issuedAt > FORM_MAX_AGE_MS) return { kind: 'expired_form' };
    const seats = reserved(id);
    const state = status(row, seats, at);
    if (state !== 'open') return { kind: state === 'full' || state === 'event_changed' ? state : 'unavailable' };
    if (availableSeats(row, seats, waitCount(id, at)) === 0) return { kind: 'waitlist' };
    const emailKey = hmac('email', id, visitor.email);
    if (byEmail.get(id, emailKey) || queueEmail.get(id, at, emailKey)) return { kind: 'already_registered' };
    addGuest.run(generateEndpointId(), id, hmac('receipt', id, receipt), fingerprint, emailKey, codec.sealSync(visitor), at);
    return { kind: 'confirmed', receipt };
  }).immediate;

  const joinWaitlist = db.transaction((id: string, key: string, proof: string, name: string, email: string): JoinResult => {
    const row = sharedRow(id, key);
    if (!row) return { kind: 'unavailable' };
    const request = readProof(id, key, proof, 'waitlist-form');
    if (!request) return { kind: 'expired_form' };
    const visitor = normalizeVisitor(name.trim(), email.trim());
    if (!visitor) return { kind: 'invalid' };
    const { receipt, issuedAt } = request;
    const fingerprint = hmac('input', id, visitor.name, visitor.email);
    const previous = waitingFor(id, receipt);
    if (previous) return previous.input_hmac.equals(fingerprint) ? { kind: 'waiting', receipt } : { kind: 'already_used' };
    const at = now();
    if (at < issuedAt || at - issuedAt > FORM_MAX_AGE_MS) return { kind: 'expired_form' };
    const seats = reserved(id);
    const state = status(row, seats, at);
    if (state === 'event_changed') return { kind: state };
    if (state !== 'open' && state !== 'full') return { kind: 'unavailable' };
    const waiting = waitCount(id, at);
    if (row.capacity - seats > waiting) return { kind: 'seat_available' };
    const emailKey = hmac('email', id, visitor.email);
    if (byEmail.get(id, emailKey) || queueEmail.get(id, at, emailKey)) return { kind: 'already_registered' };
    if (waiting >= MAX_WAITLIST) return { kind: 'waitlist_full' };
    forgetExpired.run(id, at);
    addWaiting.run(generateEndpointId(), id, hmac('waiting', id, receipt), fingerprint, emailKey, codec.sealSync(visitor), at);
    return { kind: 'waiting', receipt };
  }).immediate;

  const issueOffer = db.transaction((id: string, waitingId: string): void => {
    codec.assertUnlocked();
    const row = requireSignup(id);
    const at = now();
    const seats = reserved(id);
    if (status(row, seats, at) !== 'open') return changed('Refresh the roster to see which seats can be offered.');
    const waiting = entries(id, at);
    const prior = waiting.find(entry => entry.id === waitingId);
    if (prior?.offer_expires_at != null) return;
    const next = nextWaiting(waiting, row.capacity - seats);
    if (!next || next.id !== waitingId) return changed('The waitlist changed. Refresh the roster to offer the next seat.');
    deps.shareBaseUrl();
    forgetExpired.run(id, at);
    setOffer.run(Math.min(at + OFFER_MAX_AGE_MS, row.start_at), id, next.id);
  }).immediate;

  const lookupOffer = (id: string, key: string) => {
    if (!availableToVisitor()) return null;
    const [waitingId, signature, extra] = key.split('.');
    if (!waitingId || !signature || extra !== undefined || !SESSION_SIGNUP_ID.test(waitingId)
      || !sameToken(signature, token('seat-offer', id, waitingId))) return null;
    const row = lookup(id);
    const offer = row ? waitById.get(id, waitingId) as WaitlistRow | undefined : undefined;
    if (!row || !offer || offer.offer_expires_at === null) return null;
    return { row, offer, expires_at: offer.offer_expires_at, receipt: token('claim-receipt', id, waitingId) };
  };
  const offerState = (current: NonNullable<ReturnType<typeof lookupOffer>>, at: number): OfferState => {
    if (current.offer.claimed_at !== null) return 'claimed';
    if (current.expires_at <= at) return 'expired_offer';
    const state = status(current.row, reserved(current.row.id), at);
    if (state === 'event_changed') return state;
    return state === 'open' ? 'held' : 'unavailable';
  };
  const claimOffer = db.transaction((id: string, key: string): ClaimResult => {
    const current = lookupOffer(id, key);
    if (!current) return { kind: 'unavailable' };
    const at = now(), state = offerState(current, at);
    const { offer, receipt } = current;
    if (state === 'claimed') return { kind: 'confirmed', receipt };
    if (state !== 'held') return { kind: state };
    if (!offer.email_hmac || !offer.visitor_blob || byEmail.get(id, offer.email_hmac)) return { kind: 'unavailable' };
    addGuest.run(generateEndpointId(), id, hmac('receipt', id, receipt), offer.input_hmac,
      offer.email_hmac, offer.visitor_blob, at);
    markClaimed.run(at, id, offer.id);
    forgetExpired.run(id, at);
    return { kind: 'confirmed', receipt };
  }).immediate;

  const commitMove = db.transaction((input: SessionSignupMoveInput, visitorBlob: string | null, visitor: Visitor | null): SignupRow => {
    codec.assertUnlocked();
    const source = requireSignup(input.signup_id);
    const destination = requireSignup(input.destination_signup_id);
    const guest = guestInSignup.get(source.id, input.reservation_id) as ReservationRow | undefined;
    if (!guest) throw new RpcError('not_found', 'This reservation was not found in the session.', 404);

    // A lost reply can replay this exact move. A competing choice of
    // destination never claims a second seat for the same reservation.
    if (guest.moved_to_reservation_id) {
      const moved = reservationById.get(guest.moved_to_reservation_id) as ReservationRow | undefined;
      if (moved?.signup_id === destination.id) return destination;
      return changed('This reservation was already moved. Refresh the roster.');
    }
    if (guest.released_at !== null || guest.visitor_blob !== visitorBlob || !visitor) {
      return changed('This reservation changed. Refresh the roster.');
    }
    if (guest.checked_in_at !== null) return changed('Undo the guest’s check-in before moving their reservation.');

    const at = now();
    if (source.start_at <= at || !stillSameEvent(source)) return changed('The original session is no longer upcoming as published.');
    const seats = reserved(destination.id);
    const destinationState = status(destination, seats, at);
    if (destinationState !== 'open' && destinationState !== 'full') {
      return changed('The destination changed or closed. Choose another session.');
    }
    const emailKey = hmac('email', destination.id, visitor.email);
    if (byEmail.get(destination.id, emailKey) || queueEmail.get(destination.id, at, emailKey)) {
      return changed('This guest already has a reservation or waitlist place in the destination.');
    }
    if (availableSeats(destination, seats, waitCount(destination.id, at)) === 0) {
      return changed('The destination has no seat available. Choose another session.');
    }

    const id = generateEndpointId();
    const receipt = token('moved-receipt', destination.id, id);
    addGuest.run(id, destination.id, hmac('receipt', destination.id, receipt),
      hmac('input', destination.id, visitor.name, visitor.email), emailKey, codec.sealSync(visitor), at);
    if (releaseGuest.run(at, id, source.id, guest.id).changes !== 1) return changed('This reservation changed. Refresh the roster.');
    return destination;
  }).immediate;

  const move = async (input: SessionSignupMoveInput): Promise<SessionSignupMoveResult> => {
    codec.assertUnlocked();
    if (!input || ![input.signup_id, input.reservation_id, input.destination_signup_id]
      .every(id => typeof id === 'string' && SESSION_SIGNUP_ID.test(id)) || input.signup_id === input.destination_signup_id) {
      return invalid('Choose a reservation and another session.');
    }
    const guest = guestInSignup.get(input.signup_id, input.reservation_id) as ReservationRow | undefined;
    if (!guest) throw new RpcError('not_found', 'This reservation was not found in the session.', 404);
    const { visitor_blob } = guest;
    // The vault open is asynchronous. The writer rechecks the same ciphertext
    // and both rosters' current admission state under the SQLite write lock.
    const visitor = visitor_blob === null ? null : await codec.open(visitor_blob) as Visitor;
    const destination = commitMove(input, visitor_blob, visitor);
    const [source, event] = await Promise.all([get(input.signup_id), details(destination)]);
    return { source, destination: summary(requireSignup(destination.id), event) };
  };

  const release = db.transaction((id: string, reservationId: string): string => {
    codec.assertUnlocked();
    const row = requireSignup(id);
    const guest = typeof reservationId === 'string' && SESSION_SIGNUP_ID.test(reservationId)
      ? guestInSignup.get(row.id, reservationId) as ReservationRow | undefined : undefined;
    if (!guest) throw new RpcError('not_found', 'This reservation was not found in the session.', 404);
    if (guest.moved_to_reservation_id) return changed('This reservation moved to another session. Open that roster to release it.');
    releaseGuest.run(now(), null, row.id, reservationId);
    return row.id;
  }).immediate;

  const cancellationProof = (id: string, key: string, row: SignupRow, guest: ReservationRow): string =>
    hmac('cancel-seat', id, key, row.id, guest.id, row.start_at, row.end_at, row.timezone).toString('base64url');

  const canCancelReservation = (row: SignupRow, guest: ReservationRow, at: number): boolean =>
    guest.released_at === null && guest.checked_in_at === null && row.start_at > at;

  const cancelReservation = db.transaction((id: string, key: string, proof: string): 'released' | 'changed' | 'unavailable' => {
    const seat = privateReservation(id, key);
    if (!seat) return 'unavailable';
    const { row, current } = seat;
    // A form showing an earlier seat cannot cancel a later move.
    if (!sameToken(proof, cancellationProof(id, key, row, current))) return 'changed';
    if (current.released_at !== null) return 'released';
    const at = now();
    if (!canCancelReservation(row, current, at) || !stillSameEvent(row)) return 'changed';
    return releaseGuest.run(at, null, row.id, current.id).changes === 1 ? 'released' : 'changed';
  }).immediate;

  const setAttendance = db.transaction((input: SessionSignupAttendanceInput): string => {
    codec.assertUnlocked();
    if (!input || typeof input.reservation_id !== 'string' || !SESSION_SIGNUP_ID.test(input.reservation_id)
      || typeof input.checked_in !== 'boolean' || !Number.isSafeInteger(input.expected_revision) || input.expected_revision < 0) {
      return invalid('Choose a reservation and its check-in status.');
    }
    const row = requireSignup(input.signup_id);
    const guest = guestAttendance.get(row.id, input.reservation_id) as Pick<ReservationRow, 'checked_in_at' | 'attendance_revision'> | undefined;
    if (!guest) throw new RpcError('not_found', 'This reservation is no longer on the roster.', 404);
    if ((guest.checked_in_at !== null) === input.checked_in) return row.id;
    if (guest.attendance_revision !== input.expected_revision) {
      return changed('Check-in changed. Refresh the roster before trying again.');
    }
    updateAttendance.run(input.checked_in ? now() : null, row.id, input.reservation_id);
    return row.id;
  }).immediate;

  return {
    events(input?: { slug?: string; offset?: number }) {
      codec.assertUnlocked();
      const offset = input?.offset ?? 0;
      if ((input?.slug !== undefined && !validText(input.slug, 256))
        || !Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) return invalid('Choose a calendar and reload its events.');
      return deps.calendar.list({ ...(input?.slug !== undefined ? { slug: input.slug } : {}), offset, after: now() });
    },
    async list(cursor?: string): Promise<SessionSignupList> {
      codec.assertUnlocked();
      const cursorRow = cursor === undefined ? undefined : requireSignup(cursor);
      const rows = (cursorRow ? more.all(cursorRow.created_at, cursorRow.id, PAGE_SIZE + 1) : recent.all(PAGE_SIZE + 1)) as SignupRow[];
      const signups = await Promise.all(rows.slice(0, PAGE_SIZE).map(async row => {
        const event = await details(row);
        return summary(requireSignup(row.id), event);
      }));
      return { signups, next_cursor: rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1]!.id : null };
    },
    get,
    create: (input: SessionSignupCreateInput) => get(create(input)),
    setAttendance: (input: SessionSignupAttendanceInput) => get(setAttendance(input)),
    move,
    close(id: string) {
      codec.assertUnlocked();
      close.run(now(), requireSignup(id).id);
      return get(id);
    },
    pages,
    publicSignupPage,
    closeAll: db.transaction(() => {
      const at = now();
      return closeAll.run(at).changes + unpublishAll.run(at).changes;
    }).immediate,
    release: (id: string, reservationId: string) => get(release(id, reservationId)),
    offerNext(id: string, waitingId: string) {
      issueOffer(id, waitingId);
      return get(id);
    },
    async page(id: string, key: string) {
      const row = sharedRow(id, key);
      if (!row || row.closed_at !== null) return null;
      const event = await details(row);
      const current = sharedRow(id, key);
      if (!current || current.closed_at !== null) return null;
      const seats = reserved(id);
      const at = now(), state = status(current, seats, at);
      if (state !== 'open' && state !== 'full') return { event, state, remaining: 0 };
      const waiting = waitCount(id, at);
      const remaining = availableSeats(current, seats, waiting);
      const waitlist = remaining === 0;
      if (waitlist && waiting >= MAX_WAITLIST) return { event, state, remaining, waitlist_full: true };
      const issued = String(at);
      const receipt = generateBearerSecret();
      const proof = `${issued}.${receipt}.${proofToken(waitlist ? 'waitlist-form' : 'form', id, key, issued, receipt)}`;
      return { event, state, remaining, proof, waitlist };
    },
    reserve,
    joinWaitlist,
    async waiting(id: string, key: string) {
      if (!availableToVisitor() || !SESSION_SIGNUP_SECRET.test(key)) return null;
      const row = lookup(id);
      if (!row || !waitingFor(id, key)) return null;
      const event = await details(row);
      if (!availableToVisitor()) return null;
      const current = lookup(id), entry = waitingFor(id, key);
      if (!current || !entry) return null;
      const at = now();
      const state: 'claimed' | 'closed' | 'waiting' | 'offered' | 'expired' = entry.claimed_at !== null ? 'claimed'
        : current.closed_at !== null || current.start_at <= at ? 'closed'
          : entry.offer_expires_at === null ? 'waiting'
            : entry.offer_expires_at > at ? 'offered' : 'expired';
      return { event, state };
    },
    async offer(id: string, key: string) {
      const initial = lookupOffer(id, key);
      if (!initial) return null;
      const event = await details(initial.row);
      const current = lookupOffer(id, key);
      if (!current) return null;
      return { event, state: offerState(current, now()), expires_at: current.expires_at, receipt: current.receipt };
    },
    claimOffer,
    cancelReservation,
    async receipt(id: string, key: string): Promise<PrivateReceipt | null> {
      const seat = privateReservation(id, key);
      if (!seat) return null;
      const { row, current, moved } = seat;
      const event = await details(row);
      if (!availableToVisitor()) return null;
      const event_changed = !stillSameEvent(row);
      return { ...event, reservation_id: current.id, released: current.released_at !== null,
        event_changed, ...(moved ? { moved: true as const } : {}),
        ...(!event_changed && canCancelReservation(row, current, now()) ? { cancel_proof: cancellationProof(id, key, row, current) } : {}) };
    },
  };
};
export type ReceptionSessionSignups = ReturnType<typeof createReceptionSessionSignups>;
