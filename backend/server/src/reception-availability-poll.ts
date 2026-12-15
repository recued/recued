import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  AVAILABILITY_POLL_LIMITS as LIMITS, DAY_MS, RECEPTION_AVAILABILITY_POLL_PATH, RpcError,
  normalizeCalendarEventGuests,
  type AvailabilityPoll, type AvailabilityPollCalendar, type AvailabilityPollChooseInput,
  type AvailabilityPollCreateInput, type AvailabilityPollEventDraft, type AvailabilityPollList,
  type AvailabilityPollRescheduleInput,
  type CalendarEventCreateRequest, type CalendarEventGuest,
} from '@recued/contracts';
import type { AvailabilityPollRescheduleCalendar } from './collections/calendar/availability-poll-calendar.js';
import { resourceReviewHash } from './resource-review.js';
import { computeBearerHmac } from './ports/reception/server-secret-pepper.js';
import { generateBearerSecret, generateEndpointId, verifyBearerSecret } from './ports/reception/token-primitives.js';
import type { CalendarEventCreationStore } from './storage/calendar-event-creations.js';
import type { PreapprovalCodec } from './storage/preapproval-codec.js';

type PollConfig = Omit<AvailabilityPollCreateInput, 'request_id'>;
type PollRow = {
  id: string;
  input_hash: string;
  payload: string;
  created_at: number;
  expires_at: number;
  revision: number;
  closed: 0 | 1;
  time_index: number | null;
  calendar: string | null;
};
type InviteRow = {
  id: string;
  poll_id: string;
  guest_index: number;
  token_hmac: Buffer | null;
  link_version: number;
  choices: number | null;
  ballot_version: number;
};
type BallotStamp = Pick<InviteRow, 'link_version' | 'ballot_version'>;
type Ballot = Pick<PollConfig, 'title' | 'timezone' | 'times'> & BallotStamp & {
  available_times: number[] | null;
  open: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OPAQUE_ID = /^[A-Za-z0-9_-]{22}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const PAGE_SIZE = 30;
const invalid = (message: string): never => { throw new RpcError('invalid_args', message, 400); };
const missing = (): never => { throw new RpcError('not_found', 'This availability poll could not be found.', 404); };
const changed = (): never => { throw new RpcError('resource_changed', 'The poll changed. Refresh the responses and review your choice.', 409); };
const indices = (mask: number | null, length: number): number[] | null => mask === null
  ? null : Array.from({ length }, (_, index) => index).filter(index => (mask & (1 << index)) !== 0);
const sameCalendar = (a: AvailabilityPollCalendar, b: AvailabilityPollCalendar): boolean =>
  a.slug === b.slug && a.calendar_id === b.calendar_id && a.incarnation === b.incarnation;

const boundedText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

const normalizeCalendar = (calendar: AvailabilityPollCalendar | undefined): AvailabilityPollCalendar => {
  if (!calendar || !boundedText(calendar.slug, 256) || !boundedText(calendar.calendar_id, 4096)
    || !boundedText(calendar.incarnation, 256)) return invalid('Choose an invitation-capable calendar.');
  return { slug: calendar.slug, calendar_id: calendar.calendar_id, incarnation: calendar.incarnation };
};

const requireRescheduleCalendar = (calendar: AvailabilityPollRescheduleCalendar | undefined): AvailabilityPollRescheduleCalendar => {
  if (!calendar) throw new RpcError('not_configured', 'Connect Google Calendar to reschedule this meeting.', 503);
  return calendar;
};

const normalizePoll = (args: AvailabilityPollCreateInput): PollConfig => {
  if (!args || typeof args.request_id !== 'string' || !UUID.test(args.request_id)) invalid('Open a new poll before saving.');
  const title = typeof args.title === 'string' ? args.title.trim() : '';
  if (!title || /[\x00-\x1f\x7f]/.test(title) || title.length > LIMITS.max_title) invalid('Enter a short title for the poll.');
  if (typeof args.timezone !== 'string' || args.timezone.length < 1 || args.timezone.length > 128) invalid('Choose a valid time zone.');
  let timezone: string;
  try { timezone = new Intl.DateTimeFormat('en', { timeZone: args.timezone }).resolvedOptions().timeZone; }
  catch { return invalid('Choose a valid time zone.'); }
  if (!Array.isArray(args.times) || args.times.length < LIMITS.min_times || args.times.length > LIMITS.max_times) {
    invalid('Offer between two and five times.');
  }
  const times = args.times.map(time => {
    if (!time || ![time.start_at, time.end_at].every(at => Number.isSafeInteger(at) && at % 60_000 === 0)
      || time.end_at <= time.start_at || time.end_at - time.start_at > DAY_MS) return invalid('Choose valid start and end times.');
    return { start_at: time.start_at, end_at: time.end_at };
  }).sort((a, b) => a.start_at - b.start_at || a.end_at - b.end_at);
  if (new Set(times.map(time => time.start_at)).size !== times.length) invalid('Each option needs a different start time.');
  if (!Array.isArray(args.guests) || args.guests.length < 1 || args.guests.length > LIMITS.max_guests) {
    invalid(`Enter from 1 to ${LIMITS.max_guests} guest email addresses.`);
  }
  let guests: CalendarEventGuest[];
  try { guests = normalizeCalendarEventGuests(args.guests); }
  catch (error) { return invalid(error instanceof Error ? error.message : 'Check the guest list.'); }
  if (guests.length !== args.guests.length) invalid('Enter each guest once.');
  const original = args.reschedule;
  if (original !== undefined) {
    if (!original || !boundedText(original.source_id, 4096) || !boundedText(original.expected_version, 4096)) {
      return invalid('Open the meeting in Calendar before starting a reschedule poll.');
    }
    const { source_id, expected_version } = original;
    return { title, timezone, times, guests, reschedule: { calendar: normalizeCalendar(original.calendar), source_id, expected_version } };
  }
  return { title, timezone, times, guests };
};

export const createReceptionAvailabilityPolls = (deps: {
  db: Database.Database;
  codec: PreapprovalCodec;
  creations: CalendarEventCreationStore;
  getPepper(): Buffer;
  shareBaseUrl(): string;
  now(): number;
}) => {
  const { db, codec, now } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS reception_availability_poll (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      input_hash TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      closed INTEGER NOT NULL DEFAULT 0,
      time_index INTEGER,
      calendar TEXT
    );
    CREATE INDEX IF NOT EXISTS reception_availability_poll_recent
      ON reception_availability_poll (created_at DESC, id DESC);
    CREATE TABLE IF NOT EXISTS reception_availability_invite (
      id TEXT PRIMARY KEY,
      poll_id TEXT NOT NULL REFERENCES reception_availability_poll (id) ON DELETE CASCADE,
      guest_index INTEGER NOT NULL,
      token_hmac BLOB,
      link_version INTEGER NOT NULL DEFAULT 0,
      choices INTEGER,
      ballot_version INTEGER NOT NULL DEFAULT 0,
      UNIQUE (poll_id, guest_index)
    );
    CREATE TABLE IF NOT EXISTS reception_availability_poll_move (
      poll_id TEXT PRIMARY KEY REFERENCES reception_availability_poll (id) ON DELETE CASCADE,
      moved_at INTEGER NOT NULL
    );
  `);
  const pollById = db.prepare('SELECT * FROM reception_availability_poll WHERE id = ?');
  const pollByRequest = db.prepare('SELECT * FROM reception_availability_poll WHERE request_id = ?');
  const requirePoll = (id: string): PollRow => {
    if (typeof id !== 'string' || !UUID.test(id)) return missing();
    return (pollById.get(id) as PollRow | undefined) ?? missing();
  };
  const invitesByPoll = db.prepare('SELECT * FROM reception_availability_invite WHERE poll_id = ? ORDER BY guest_index');
  const inviteById = db.prepare('SELECT * FROM reception_availability_invite WHERE id = ?');
  const insertPoll = db.prepare('INSERT INTO reception_availability_poll (id, request_id, input_hash, payload, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)');
  const insertInvite = db.prepare('INSERT INTO reception_availability_invite (id, poll_id, guest_index) VALUES (?, ?, ?)');
  const recentPolls = db.prepare('SELECT * FROM reception_availability_poll ORDER BY created_at DESC, id DESC LIMIT ?');
  const olderPolls = db.prepare(`SELECT * FROM reception_availability_poll
    WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?`);
  const closePoll = db.prepare('UPDATE reception_availability_poll SET closed = 1, revision = revision + 1 WHERE id = ? AND closed = 0 AND time_index IS NULL');
  const closeOpenPolls = db.prepare('UPDATE reception_availability_poll SET closed = 1, revision = revision + 1 WHERE closed = 0 AND time_index IS NULL AND expires_at > ?');
  const rotate = db.prepare('UPDATE reception_availability_invite SET token_hmac = ?, link_version = link_version + 1 WHERE id = ?');
  const recordChoices = db.prepare('UPDATE reception_availability_invite SET choices = ?, ballot_version = ballot_version + 1 WHERE id = ?');
  const bumpPoll = db.prepare('UPDATE reception_availability_poll SET revision = revision + 1 WHERE id = ?');
  const pickTime = db.prepare(`UPDATE reception_availability_poll
    SET time_index = ?, calendar = ?, revision = revision + 1
    WHERE id = ? AND closed = 0 AND time_index IS NULL AND revision = ?`);

  const getMove = db.prepare('SELECT moved_at FROM reception_availability_poll_move WHERE poll_id = ?');
  const insertMove = db.prepare('INSERT INTO reception_availability_poll_move (poll_id, moved_at) VALUES (?, ?)');
  const finishMove = db.transaction((id: string) => { insertMove.run(id, now()); bumpPoll.run(id); });
  const moving = new Set<string>();

  const status = (row: PollRow): AvailabilityPoll['status'] => {
    if (row.time_index !== null) return 'chosen';
    if (row.closed) return 'closed';
    return row.expires_at > now() ? 'open' : 'expired';
  };
  const openConfig = async (row: PollRow) => await codec.open(row.payload) as PollConfig;
  const openCalendar = async (row: PollRow): Promise<AvailabilityPollCalendar> =>
    await codec.open(row.calendar!) as AvailabilityPollCalendar;

  const view = async (row: PollRow): Promise<AvailabilityPoll> => {
    const config = await openConfig(row);
    const current = requirePoll(row.id);
    const guests = (invitesByPoll.all(row.id) as InviteRow[]).map(invite => ({
      ...config.guests[invite.guest_index]!,
      invite_id: invite.id,
      link_version: invite.link_version,
      available_times: indices(invite.choices, config.times.length),
    }));
    const original = config.reschedule;
    const receipt = current.time_index === null || original ? undefined : deps.creations.get(row.id);
    const moved = original && current.time_index !== null && getMove.get(row.id);
    return {
      poll_id: row.id, title: config.title, timezone: config.timezone,
      created_at: row.created_at, expires_at: row.expires_at, revision: current.revision, status: status(current),
      guests,
      ...(original ? { reschedule: { calendar: original.calendar, source_id: original.source_id } } : {}),
      times: config.times.map((time, index) => ({
        ...time, available_count: guests.filter(guest => guest.available_times?.includes(index)).length,
      })),
      chosen: current.time_index === null ? null : {
        time_index: current.time_index,
        calendar: await openCalendar(current),
        event: original && moved ? { status: 'rescheduled', source_id: original.source_id }
          : receipt?.source_id ? { status: 'created', source_id: receipt.source_id }
          : { status: receipt ? 'unconfirmed' : 'ready' },
      },
    };
  };

  const existing = (requestId: string, hash: string): PollRow | undefined => {
    const row = pollByRequest.get(requestId) as PollRow | undefined;
    if (row && row.input_hash !== hash) changed();
    return row;
  };

  const create = db.transaction((requestId: string, hash: string, config: PollConfig) => {
    const current = existing(requestId, hash);
    if (current) return current;
    const at = now();
    if (config.times.some(time => time.start_at <= at || time.end_at > at + LIMITS.max_days_ahead * DAY_MS)) {
      invalid(`Choose future times in the next ${LIMITS.max_days_ahead} days.`);
    }
    const id = randomUUID();
    insertPoll.run(id, requestId, hash, codec.sealSync(config), at, config.times[0]!.start_at);
    config.guests.forEach((_, index) => insertInvite.run(generateEndpointId(), id, index));
    return requirePoll(id);
  });

  const draft = (row: PollRow, config: PollConfig, calendar: AvailabilityPollCalendar): AvailabilityPollEventDraft => {
    const time = config.times[row.time_index!];
    if (!time || time.start_at <= now()) invalid('This time has already passed.');
    return { creation_id: row.id, summary: config.title, timezone: config.timezone, time: time!, guests: config.guests, calendar };
  };
  const prepareDraft = async (event: AvailabilityPollEventDraft, config: PollConfig,
    rescheduleCalendar?: AvailabilityPollRescheduleCalendar): Promise<AvailabilityPollEventDraft> => {
    if (!config.reschedule) return event;
    const reschedule = await requireRescheduleCalendar(rescheduleCalendar).review(config.reschedule, event.time);
    return { ...event, reschedule };
  };

  const verifyInvite = (inviteId: string, token: string): InviteRow | null => {
    if (!OPAQUE_ID.test(inviteId) || !TOKEN.test(token)) return null;
    const invite = inviteById.get(inviteId) as InviteRow | undefined;
    if (!invite?.token_hmac || !verifyBearerSecret({ submitted_secret: token, stored_hmac: invite.token_hmac, pepper: deps.getPepper() })) return null;
    return invite;
  };

  return {
    get: (id: string) => view(requirePoll(id)),
    async list(cursor?: string): Promise<AvailabilityPollList> {
      codec.assertUnlocked();
      const after = cursor === undefined ? null : requirePoll(cursor);
      const rows = (after ? olderPolls.all(after.created_at, after.id, PAGE_SIZE + 1) : recentPolls.all(PAGE_SIZE + 1)) as PollRow[];
      return {
        polls: await Promise.all(rows.slice(0, PAGE_SIZE).map(view)),
        next_cursor: rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1]!.id : null,
      };
    },
    create: async (input: AvailabilityPollCreateInput, rescheduleCalendar?: AvailabilityPollRescheduleCalendar) => {
      codec.assertUnlocked();
      const config = normalizePoll(input);
      const hash = computeBearerHmac(resourceReviewHash(config), deps.getPepper()).toString('base64url');
      const current = existing(input.request_id, hash);
      if (current) return view(current);
      if (config.reschedule) await requireRescheduleCalendar(rescheduleCalendar).verifyCreate(config.reschedule, config);
      return view(create.immediate(input.request_id, hash, config));
    },
    link: db.transaction((pollId: string, inviteId: string) => {
      const row = requirePoll(pollId);
      if (status(row) !== 'open') invalid('This poll is closed to responses.');
      const invite = typeof inviteId === 'string' ? inviteById.get(inviteId) as InviteRow | undefined : undefined;
      if (invite?.poll_id !== row.id) return missing();
      const base = deps.shareBaseUrl().replace(/\/+$/, '');
      const token = generateBearerSecret();
      rotate.run(computeBearerHmac(token, deps.getPepper()), inviteId);
      return { share_url_once: `${base}${RECEPTION_AVAILABILITY_POLL_PATH}/${inviteId}?t=${token}`, link_version: invite.link_version + 1 };
    }).immediate,
    close: async (id: string) => {
      codec.assertUnlocked();
      const row = requirePoll(id);
      if (row.time_index !== null) invalid('A time has already been chosen.');
      closePoll.run(id);
      return view(requirePoll(id));
    },
    closeAll: () => closeOpenPolls.run(now()).changes,
    async choose(
      input: AvailabilityPollChooseInput,
      checkCalendar: (event: AvailabilityPollEventDraft) => Promise<void>,
      rescheduleCalendar?: AvailabilityPollRescheduleCalendar,
    ): Promise<AvailabilityPollEventDraft> {
      const row = requirePoll(input?.poll_id);
      const config = await openConfig(row);
      const calendar = normalizeCalendar(input.calendar);
      if (config.reschedule && !sameCalendar(config.reschedule.calendar, calendar)) changed();
      if (row.time_index !== null) {
        const chosen = await openCalendar(row);
        if (row.time_index !== input.time_index || !sameCalendar(chosen, calendar)) changed();
        if (config.reschedule ? getMove.get(row.id) : deps.creations.get(row.id)) invalid('Check the event status on the poll.');
        return prepareDraft(draft(row, config, chosen), config, rescheduleCalendar);
      }
      if (row.closed || row.revision !== input.expected_revision) changed();
      if (!Number.isSafeInteger(input.time_index) || input.time_index < 0 || input.time_index >= config.times.length) invalid('Choose one of the offered times.');
      const selected = { ...row, time_index: input.time_index };
      const event = await prepareDraft(draft(selected, config, calendar), config, rescheduleCalendar);
      if (!config.reschedule) await checkCalendar(event);
      if (event.time.start_at <= now()) invalid('This time has already passed.');
      if (!pickTime.run(input.time_index, codec.sealSync(calendar), row.id, input.expected_revision).changes) changed();
      return event;
    },
    async reopenDraft(id: string, rescheduleCalendar?: AvailabilityPollRescheduleCalendar): Promise<AvailabilityPollEventDraft> {
      const row = requirePoll(id);
      if (row.time_index === null) return invalid('Choose a time first.');
      const config = await openConfig(row);
      if (config.reschedule ? getMove.get(row.id) : deps.creations.get(row.id)) return invalid('Check the event status on the poll.');
      return prepareDraft(draft(row, config, await openCalendar(row)), config, rescheduleCalendar);
    },
    async reschedule(input: AvailabilityPollRescheduleInput, rescheduleCalendar?: AvailabilityPollRescheduleCalendar): Promise<AvailabilityPoll> {
      const row = requirePoll(input?.poll_id);
      if (row.time_index === null || !boundedText(input.expected_version, 4096)) return invalid('Review the chosen time before saving.');
      if (getMove.get(row.id)) return view(row);
      if (moving.has(row.id)) throw new RpcError('conflict', 'This meeting is already being saved. Refresh the poll to check the result.', 409);
      moving.add(row.id);
      try {
        const config = await openConfig(row);
        const original = config.reschedule;
        if (!original) return invalid('This poll is for a new event.');
        const event = draft(row, config, original.calendar);
        await requireRescheduleCalendar(rescheduleCalendar).save(original, event.time, input.expected_version);
        finishMove.immediate(row.id);
        return view(requirePoll(row.id));
      } finally { moving.delete(row.id); }
    },
    async checkCalendarSave(input: CalendarEventCreateRequest): Promise<void> {
      const row = pollById.get(input.creation_id) as PollRow | undefined;
      if (!row) return;
      if (row.closed || row.time_index === null) return changed();
      const config = await openConfig(row);
      if (config.reschedule) return invalid('Open the chosen time in Reception to update the original meeting.');
      const binding = await openCalendar(row);
      const event = draft(row, config, binding);
      const guestEmails = (list: CalendarEventGuest[]) => list.map(guest => guest.email).sort();
      if (!sameCalendar(binding, { slug: input.slug, calendar_id: input.calendar_id, incarnation: input.expected_incarnation })
        || input.timezone !== event.timezone || input.is_all_day || input.repeat !== undefined
        || input.start_at !== event.time.start_at || input.end_at !== event.time.end_at
        || input.send_invitations !== true
        || JSON.stringify(guestEmails(input.guests ?? [])) !== JSON.stringify(guestEmails(event.guests))) {
        invalid('Open the chosen time from Reception to create the event with its poll guests.');
      }
    },
    async ballot(inviteId: string, token: string): Promise<Ballot | null> {
      const invite = verifyInvite(inviteId, token);
      if (!invite) return null;
      const row = requirePoll(invite.poll_id);
      if (row.expires_at <= now() || row.closed) return null;
      const { title, timezone, times } = await openConfig(row);
      const current = verifyInvite(inviteId, token);
      const poll = requirePoll(row.id);
      if (!current || poll.expires_at <= now() || poll.closed) return null;
      return {
        title, timezone, times, open: poll.time_index === null,
        available_times: indices(current.choices, times.length),
        link_version: current.link_version, ballot_version: current.ballot_version,
      };
    },
    vote: db.transaction((inviteId: string, token: string, stamp: BallotStamp, choices: number): 'saved' | 'stale' | 'closed' => {
      const invite = verifyInvite(inviteId, token);
      if (!invite || status(requirePoll(invite.poll_id)) !== 'open') return 'closed';
      if (invite.link_version !== stamp.link_version) return 'stale';
      if (invite.choices === choices) return 'saved';
      if (invite.ballot_version !== stamp.ballot_version) return 'stale';
      recordChoices.run(choices, inviteId);
      bumpPoll.run(invite.poll_id);
      return 'saved';
    }).immediate,
  };
};
export type ReceptionAvailabilityPolls = ReturnType<typeof createReceptionAvailabilityPolls>;
