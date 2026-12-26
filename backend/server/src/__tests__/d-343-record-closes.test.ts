/** D-343 §10.61 (2026-12-24; the owner: "if it is closable now, the item itself should already carry a close method, so what
 *  remain is how the close action is recorded?", then "yes go ahead, close bills and bookings too") — the evening's one
 *  approval closes what it records as done by the item's own close: a commitment (a bill) kept, a booking completed, a bill
 *  known only from an email through the record it becomes, as it already ticked off tasks. Live, the chat answered "the Acme
 *  Power bill is marked paid" five evenings of five, and the bill was due again the next morning.
 *
 *  ⛔ DRIVEN ON THE REAL STORES, DISPATCHERS, OCCURRENCE SERVICE, RENEWAL GUARD, AGENDA SOURCES AND HANDLERS, composed as
 *  the server composes them (`compose-collection-context.ts`). */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { qualifyWorkEntityId, tier1CallDetails, type AssetRule, type ExecutionSource, type MailFactThing } from '@recued/contracts';
import { BOOKING_UPDATE_OP_ID, buildChatTier1Handlers, buildChatToolRegistryInputs, COMMITMENT_FULFILL_OP_ID, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { checkEpisodeRecord, episodeRecordAsk } from '../episode-record-tool.js';
import { createCalendarTable } from '../collections/calendar/calendar-table.js';
import { createSituationAccess } from '../situations/access.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { assetTypeApplication, assetTypes } from '../situations/asset-types.js';
import { createClosingRecords } from '../situations/closing-records.js';
import { createMailFactClose } from '../situations/mail-fact-records.js';
import { createOwnerCompletionWriter } from '../situations/owner-completion.js';
import { createSituationQuery } from '../situations/query.js';
import { createReminderDateGuard, createRenewalFulfillGuard } from '../situations/renewal-guard.js';
import { createScheduledSituations } from '../situations/scheduled-situations.js';
import { buildSituationSources } from '../situations/sources.js';
import { createAssetOccurrenceStore } from '../storage/asset-occurrence-store.js';
import { createContactStore } from '../storage/contact-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { createMailFactStore } from '../storage/mail-fact-store.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';

const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'user-1' };
/** The owner's chat before they are asked, and the approved run, which carries the turn's zone in its arguments only. */
const inChat = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner, time_zone: 'Europe/Paris' } as never;
const approved = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner, owner_approved: true } as never;
type Answer = { ok: true; result: { recorded: number; ticked_off?: string[]; not_ticked_off?: Array<{ title: string; why: string }>; next?: string } };
/** Friday 6 November 2026, 21:00 in Paris, an hour ahead of UTC in November. */
const NOW = Date.parse('2026-11-06T20:00:00Z');
const FRIDAY = '2026-11-06';
const DAY = 86_400_000; const HOUR = 3_600_000;
const service: AssetRule = { id: 'service', title: 'Service boiler', enabled: true, muted: false, pinned: false, consequence: 'routine',
  expiry_policy: 'escalate_overdue', when: { kind: 'interval', field: 'last_serviced_on', every: { amount: 12, unit: 'months' } },
  reaction: { notify: true, occurrence: 'action', emit: false }, schedule: { before: [{ amount: 1, unit: 'months' }], on_day: true } };

let db: Database.Database;
beforeEach(() => { db = new Database(':memory:'); });
afterEach(() => db.close());

const harness = (granted: (op: string) => boolean = () => true, hidden: ReadonlySet<string> = new Set()) => {
  ensureWorkEntitySchema(db); const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  const resolver = createWorkEntityResolver(work); const mailFacts = createMailFactStore(db); const contacts = createContactStore(db);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver, now: () => NOW, assetTypes: assetTypes(db),
    ownerCompletionWrite: createOwnerCompletionWriter(db, work), commitmentFulfillGuard: createRenewalFulfillGuard(db, work),
    aiAssetDateGuard: createReminderDateGuard(db, work) });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone: () => 'Europe/Paris', now: () => NOW,
    withdraw: async () => {}, emitRule: async () => {}, outcome: async () => {} });
  const history = createProactiveHistoryStore(db, createProactiveProposalStore(db));
  const calendar = createCalendarTable({ db, slug: 'local' });
  const closing = createClosingRecords({ db, history, work, calendars: () => [{ slug: 'local', table: calendar }], contacts, mailFacts,
    timeZone: () => 'Europe/Paris', now: () => NOW });
  const facts = createMailFactClose({ db, mailFacts, dispatchers });
  const deps = {
    getClosingRecords: () => closing, getMailFacts: () => facts, getAssetTypes: () => assetTypes(db),
    getWorkEntityCrudDeps: () => ({ store: work, resolver, dispatchers }),
    getSituationAccess: () => reads.access,
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOwnerGoverned: () => true, isOpGranted: (_source: ExecutionSource, op?: string) => op === undefined || granted(op) }),
    now: () => NOW,
  } as unknown as ChatToolHandlerDeps;
  const query = createSituationQuery({ now: () => NOW, sourceForCollection: (collection) => ({ verb_op: 'core.work-entity.read', collection }),
    sources: buildSituationSources({ db, work, reminders: createReminderStore(db), contacts, mailFacts, calendars: () => [], now: () => NOW, timeZone: () => 'Europe/Paris' }) });
  // The day as the chat reads it, with the open tasks beside it, wired as `compose-execution-context.ts` wires it.
  const scheduled = createScheduledSituations({ db, work, store: createSituationStore(db), query, timeZone: () => 'Europe/Paris', isVaultUnlocked: () => true,
    isQuiet: () => false, now: () => NOW, overview: async () => ({ proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true }),
    send: async () => ({ delivered_to: [] }) });
  const reads = { access: createSituationAccess({ contracts: createContractStore(db), query, now: () => NOW, isVaultUnlocked: () => true, timeZone: () => 'Europe/Paris',
    isPrivate: (item) => hidden.has(item.ref.id) || scheduled.isPrivateItem(item), closingTasks: (day) => scheduled.closingTasks(day) }) };
  /** What the agenda still shows, a week either side of now. */
  const agenda = async () => (await query({ time: { from: NOW - 7 * DAY, to: NOW + 7 * DAY } },
    { owner: true, grants: { isVerbOpGranted: () => true, isCollectionReadGranted: () => true, isTopicReadGranted: () => true } }))
    .clusters.flatMap((cluster) => cluster.items).map((item) => item.what.value).sort();
  const handler = buildChatTier1Handlers(deps)['episode.record']!;
  const call = (records: ReadonlyArray<Record<string, unknown>>, day = FRIDAY) => ({ day, time_zone: 'Europe/Paris', records });
  const promise = async (statement: string, patch: Record<string, unknown> = {}) => (await dispatchers.commitmentCreate({
    direction: 'outbound', statement, derivation: 'user_declared', promised_for_at: NOW - 3 * HOUR, ...patch } as never)).commitment;
  const book = async (title: string, start: number, patch: Record<string, unknown> = {}) => (await dispatchers.bookingCreate({
    title, slot_start_at: start, slot_end_at: start + HOUR, ...patch } as never)).booking;
  /** A thing with a clock, its due item made as the server makes it. */
  const dueItem = async (name: string, rules: AssetRule[] | string, dates: Record<string, string>) => {
    const made = work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name, dates,
      ...(typeof rules === 'string' ? {} : { rules }) } as never, NOW - DAY);
    const type = typeof rules === 'string' ? assetTypes(db).get(rules)! : null;
    const asset = type ? work.writeAsset({ ...assetTypeApplication(type), id: made.id, source_id: made.source_id }, NOW - DAY) : made;
    await occurrences.reconcileAsset(asset.id);
    const [row] = createAssetOccurrenceStore(db).byAsset(asset.id);
    return { asset, row: row!, commitment: work.readCommitment(row!.commitment_id!)! };
  };
  const mailed = (thing_id: string, type: string, variables: Record<string, unknown>) => mailFacts.saveThing({ thing_id, type,
    identity_keys: [`${type}:${thing_id}`], variables, passes: {}, variable_email_at: {}, last_email_at: NOW - DAY, missing: [], complete: true,
    created_at: NOW - DAY, updated_at: NOW - DAY } as MailFactThing);
  const water = () => mailed('mthing_water', 'bill', { issuer: 'City Water', amount_due: { amount: '82.40', currency: 'EUR' }, due_at: FRIDAY,
    invoice_number: '4471', state: 'issued' });
  /** The records kept of a day, by title. */
  const kept = (day = FRIDAY) => closing.recorded(day, 'Europe/Paris').map((done) => `${done.title}: ${done.outcome}`).sort();
  return { work, dispatchers, occurrences, deps, reads, facts, agenda, call, promise, book, dueItem, mailed, water, kept, rows: createAssetOccurrenceStore(db),
    record: async (args: unknown) => await handler(args, approved) as Answer };
};
const cite = (collection: string, id: string) => ({ item: { collection, id } });
/** What the answer says of what it closed beside tasks: closing the boiler's reminder moves its date, and the chat asked for a second yes to set it. */
const CLOSED = 'What is in ticked_off is closed, any date that goes with it too: make no other call for it.';

describe('D-343 §10.61 — the evening’s one approval closes what it records as done', () => {
  it('a bill, a booking and an email’s bill, by the item’s own close, with the task beside them', async () => {
    const f = harness(); f.water();
    const power = await f.promise('Pay the Acme Power bill'); const cut = await f.book('Haircut', NOW - 5 * HOUR);
    const task = (await f.dispatchers.taskCreate({ title: 'Book the dentist' } as never)).task;
    expect(await f.agenda()).toEqual(['Bill: City Water', 'Haircut', 'Pay the Acme Power bill']);
    const day = f.call([
      { title: 'Booked the dentist', outcome: 'done', ...cite('task', task.id) },
      { title: 'Paid the Acme Power bill', outcome: 'done', ...cite('commitment', power.id) },
      { title: 'Had my hair cut', outcome: 'done', ...cite('booking', cut.id) },
      { title: 'Paid City Water', outcome: 'done', ...cite('mail_fact', 'mthing_water') },
    ]);
    // Nothing is closed before the owner's yes, whose card names each: beside the task, by the item's own name.
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    const ask = await episodeRecordAsk(f.deps, day, inChat);
    expect(ask!.closes).toEqual([{ id: task.id, name: 'Book the dentist' }, { id: power.id, name: 'Pay the Acme Power bill' }, { id: cut.id, name: 'Haircut' }, { id: 'mthing_water', name: 'Bill: City Water' }]);
    expect(f.work.readCommitment(power.id)!.lifecycle_state).toBe('pending');
    expect(f.work.readBooking(cut.id)!.lifecycle_state).toBe('confirmed');
    expect(f.facts.read('mthing_water')!.record).toBeNull();

    const said = await f.record(day);
    expect(said.result).toMatchObject({ recorded: 4, ticked_off: ['Book the dentist', 'Pay the Acme Power bill', 'Haircut', 'Bill: City Water'] });
    expect(said.result).not.toHaveProperty('not_ticked_off'); expect(said.result.next).toBe(CLOSED);
    expect(f.work.readTask(task.id)!.done).toBe(true);
    expect(f.work.readCommitment(power.id)).toMatchObject({ lifecycle_state: 'fulfilled', lifecycle_changed_at: NOW });
    expect(f.work.readBooking(cut.id)!.lifecycle_state).toBe('completed');
    const water = f.facts.read('mthing_water')!.record!;
    expect(f.work.readCommitment(water.id)).toMatchObject({ statement: 'Pay City Water invoice 4471 (82.40 EUR)', lifecycle_state: 'fulfilled' });
    // The day keeps all four, and none is on the agenda any more.
    expect(f.kept()).toEqual(['Booked the dentist: done', 'Had my hair cut: done', 'Paid City Water: done', 'Paid the Acme Power bill: done']);
    expect(await f.agenda()).toEqual([]);
  });

  it('nothing for one skipped, one with no close of its own, or one closed already', async () => {
    const f = harness();
    const skipped = await f.promise('Send Anna the signed quote'); const paid = await f.promise('Pay the rent'); const kept = await f.book('Dentist', NOW - 4 * HOUR);
    await f.dispatchers.commitmentFulfill({ id: paid.id, fulfilled_at: NOW - 2 * HOUR } as never);
    await f.dispatchers.bookingUpdate({ id: kept.id, lifecycle_state: 'completed' } as never);
    const project = (await f.dispatchers.projectCreate({ title: 'Kitchen' } as never)).project;
    const day = f.call([
      { title: 'Send Anna the quote', outcome: 'skipped', ...cite('commitment', skipped.id) },
      { title: 'Paid the rent', outcome: 'done', ...cite('commitment', paid.id) },
      { title: 'Went to the dentist', outcome: 'done', ...cite('booking', kept.id) },
      { title: 'Worked on the kitchen', outcome: 'done', ...cite('project', project.id) },
    ]);
    expect((await episodeRecordAsk(f.deps, day, inChat))!.closes).toEqual([]);
    const said = await f.record(day);
    expect(said.result.recorded).toBe(4);
    for (const none of ['ticked_off', 'not_ticked_off', 'next']) expect(said.result).not.toHaveProperty(none);
    expect(f.work.readCommitment(skipped.id)!.lifecycle_state).toBe('pending');
    // Kept earlier, at its own time: the evening's record does not close it again.
    expect(f.work.readCommitment(paid.id)).toMatchObject({ lifecycle_state: 'fulfilled', lifecycle_changed_at: NOW - 2 * HOUR });
    expect(f.work.readProject(project.id)!.state).toBe(project.state);
  });

  it('one done on an earlier day is closed as of that day: its clock runs from then', async () => {
    const f = harness(); f.water();
    const boiler = await f.dueItem('Boiler', [service], { last_serviced_on: '2025-11-20' });
    const cut = await f.book('Haircut', Date.parse('2026-11-04T10:00:00Z'));
    f.mailed('mthing_lumen', 'reservation', { kind: 'lodging', provider: 'Hotel Lumen', confirmation_code: 'QX7Y', starts_at: '2026-11-03', ends_at: '2026-11-04', state: 'confirmed' });
    // Wednesday's record, made on the Friday; and the bill's own day, inside the Friday's record.
    expect((await f.record(f.call([{ title: 'Had the boiler serviced', outcome: 'done', ...cite('commitment', boiler.commitment.id) },
      { title: 'Had my hair cut', outcome: 'done', ...cite('booking', cut.id) },
      { title: 'Stayed at the Lumen', outcome: 'done', ...cite('mail_fact', 'mthing_lumen') }], '2026-11-04'))).result)
      .toMatchObject({ ticked_off: ['Service boiler · Boiler', 'Haircut', 'Reservation: Hotel Lumen'] });
    expect(f.work.readBooking(f.facts.read('mthing_lumen')!.record!.id)!.lifecycle_state).toBe('completed');
    await f.occurrences.reconcileAsset(boiler.asset.id);
    expect(f.rows.completion(boiler.row.id)).toMatchObject({ owner_action: true });
    expect(f.work.readAsset(boiler.asset.id)!.dates.last_serviced_on).toBe('2026-11-04');
    expect(f.work.readBooking(cut.id)!.lifecycle_state).toBe('completed');
    await f.record(f.call([{ title: 'Paid City Water', outcome: 'done', day: '2026-11-05', ...cite('mail_fact', 'mthing_water') }]));
    // The Thursday, at its noon in Paris.
    expect(f.work.readCommitment(f.facts.read('mthing_water')!.record!.id)!.lifecycle_changed_at).toBe(Date.parse('2026-11-05T11:00:00Z'));
  });

  it('an email’s bill whose record was made while the owner was asked is closed through that record', async () => {
    const f = harness(); f.water();
    const day = f.call([{ title: 'Paid City Water', outcome: 'done', ...cite('mail_fact', 'mthing_water') }]);
    expect((await episodeRecordAsk(f.deps, day, inChat))!.closes).toEqual([{ id: 'mthing_water', name: 'Bill: City Water' }]);
    const made = (await f.dispatchers.commitmentCreate({ direction: 'outbound', statement: 'Pay City Water invoice 4471 (82.40 EUR)', derivation: 'mail_extracted',
      idempotency_key: 'track-bill:mthing_water', source_extension_blob: { kind: 'mail_fact', fact_type: 'bill', thing_id: 'mthing_water', authored_by_recipe_id: 'track-bill-from-mail' } } as never)).commitment;
    expect(f.facts.read('mthing_water')!.record).toMatchObject({ kind: 'commitment', id: made.id });
    expect((await f.record(day)).result.ticked_off).toEqual(['Pay City Water invoice 4471 (82.40 EUR)']);
    expect(f.work.readCommitment(made.id)!.lifecycle_state).toBe('fulfilled');
    expect(await f.agenda()).toEqual([]);
  });
});

describe('D-343 §10.61 — one that cannot close never costs the owner their day', () => {
  it('a renewal waits for its new date: recorded, still open, with what closes it', async () => {
    const f = harness();
    const passport = await f.dueItem('Passport', 'passport', { expires_on: '2027-02-01' }); const power = await f.promise('Pay the Acme Power bill');
    const day = f.call([{ title: 'Renewed my passport', outcome: 'done', ...cite('commitment', passport.commitment.id) },
      { title: 'Paid the Acme Power bill', outcome: 'done', ...cite('commitment', power.id) }]);
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    // The card says only what its yes closes.
    expect((await episodeRecordAsk(f.deps, day, inChat))!.closes).toEqual([{ id: power.id, name: 'Pay the Acme Power bill' }]);
    const said = await f.record(day);
    expect(said.result).toMatchObject({ recorded: 2, ticked_off: ['Pay the Acme Power bill'], not_ticked_off: [{ title: 'Renewed my passport',
      why: `“${passport.commitment.statement}” closes once its new date is entered: change \`expires_on\` on Passport (kind \`asset\`, id \`${passport.asset.id}\`) with work.update` }] });
    expect(said.result.next).toBe(`${CLOSED} ` + 'What is in not_ticked_off is recorded but still open. Say so, with why in plain words, never that it is done; '
      + 'if its `why` names a call that closes it, make that call with what the user told you, or ask them for what it needs.');
    expect(f.work.readCommitment(passport.commitment.id)!.lifecycle_state).toBe('pending');
    expect(f.kept()).toEqual(['Paid the Acme Power bill: done', 'Renewed my passport: done']);
  });

  it('a booking or a reservation still to come stays on the agenda; one under way is completed', async () => {
    const f = harness();
    // The dinner was never confirmed, and they are at it.
    const tomorrow = await f.book('Haircut', NOW + 14 * HOUR); const now = await f.book('Dinner with Ana', NOW - HOUR / 2, { lifecycle_state: 'pending' });
    // A time with no zone is on the owner's clock: 21:30 in Paris is half an hour ahead, though 21:30 UTC would be too; 20:30 has passed there, and not in UTC.
    f.mailed('mthing_table', 'reservation', { kind: 'dining', provider: 'Trattoria', confirmation_code: 'T9', starts_at: '2026-11-06T21:30:00', state: 'confirmed' });
    f.mailed('mthing_play', 'reservation', { kind: 'event', provider: 'Gate Theatre', confirmation_code: 'G1', starts_at: '2026-11-06T20:30:00', state: 'confirmed' });
    const day = f.call([
      { title: 'Booked a haircut', outcome: 'done', ...cite('booking', tomorrow.id) },
      { title: 'Dinner with Ana', outcome: 'done', ...cite('booking', now.id) },
      { title: 'Booked the Trattoria', outcome: 'done', ...cite('mail_fact', 'mthing_table') },
      { title: 'Went to the Gate', outcome: 'done', ...cite('mail_fact', 'mthing_play') },
    ]);
    expect((await episodeRecordAsk(f.deps, day, inChat))!.closes.map((item) => item.id)).toEqual([now.id, 'mthing_play']);
    const said = await f.record(day);
    expect(said.result.ticked_off).toEqual(['Dinner with Ana', 'Reservation: Gate Theatre']);
    expect(said.result.not_ticked_off).toEqual([
      { title: 'Booked a haircut', why: '“Haircut” has not started yet, so it stays on their agenda' },
      { title: 'Booked the Trattoria', why: '“Reservation: Trattoria” has not started yet, so it stays on their agenda' }]);
    expect(f.work.readBooking(tomorrow.id)!.lifecycle_state).toBe('confirmed');
    expect(f.facts.read('mthing_table')!.record).toBeNull();
    expect(f.work.readBooking(now.id)!.lifecycle_state).toBe('completed');
  });

  it('with its switch off, the day is kept and the switch is named', async () => {
    const f = harness((op) => op !== COMMITMENT_FULFILL_OP_ID && op !== BOOKING_UPDATE_OP_ID); f.water();
    const power = await f.promise('Pay the Acme Power bill'); const cut = await f.book('Haircut', NOW - 5 * HOUR);
    const day = f.call([{ title: 'Paid the Acme Power bill', outcome: 'done', ...cite('commitment', power.id) },
      { title: 'Had my hair cut', outcome: 'done', ...cite('booking', cut.id) }, { title: 'Paid City Water', outcome: 'done', ...cite('mail_fact', 'mthing_water') }]);
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    expect((await episodeRecordAsk(f.deps, day, inChat))!.closes).toEqual([]);
    const said = await f.record(day);
    expect(said.result.recorded).toBe(3); expect(said.result).not.toHaveProperty('ticked_off');
    expect(said.result.not_ticked_off!.map((left) => left.title)).toEqual(['Paid the Acme Power bill', 'Had my hair cut', 'Paid City Water']);
    expect(said.result.not_ticked_off![0]!.why).toContain('"Mark a commitment kept"');
    expect(said.result.not_ticked_off![1]!.why).toContain('"Change a booking"');
    for (const left of said.result.not_ticked_off!) expect(left.why).not.toMatch(/^work\.update/u);
    // Nothing closed, so nothing is said to be.
    expect(said.result.next).toMatch(/^What is in not_ticked_off is recorded but still open\./u);
    expect(f.work.readCommitment(power.id)!.lifecycle_state).toBe('pending');
    expect(f.work.readBooking(cut.id)!.lifecycle_state).toBe('confirmed');
    expect(f.facts.read('mthing_water')!.record).toBeNull();
  });
});

describe('D-343 §10.61 — the approval’s “Ticks off” names what it closes', () => {
  /** The card's "Ticks off", with the labels the owner's ask is given. */
  const ticksOff = async (deps: ChatToolHandlerDeps, day: Record<string, unknown>): Promise<unknown> => {
    const labels = await buildChatToolRegistryInputs(deps).tier1AskLabels!['episode.record']!(day, inChat);
    return tier1CallDetails('episode.record', day, labels)?.args['Ticks off'];
  };

  it('each by its own name, a private one as the evening names it, in the order they were said', async () => {
    const hidden = new Set<string>(); const f = harness(undefined, hidden); f.water();
    const clinic = await f.promise('Pay the clinic'); hidden.add(clinic.id);
    const task = (await f.dispatchers.taskCreate({ title: 'Book the dentist' } as never)).task;
    const passport = await f.dueItem('Passport', 'passport', { expires_on: '2027-02-01' });
    expect(await ticksOff(f.deps, f.call([
      { title: 'Paid City Water', outcome: 'done', ...cite('mail_fact', 'mthing_water') },
      { title: 'Booked it', outcome: 'done', ...cite('task', task.id) },
      { title: 'Renewed my passport', outcome: 'done', ...cite('commitment', passport.commitment.id) },
      { title: 'Paid them', outcome: 'done', ...cite('commitment', clinic.id) },
    ]))).toEqual(['Bill: City Water', 'Book the dentist', 'Reminder in Yours']);
  });

  it('one cited by the id work.search gives, which it closes too', async () => {
    const f = harness(); const power = await f.promise('Pay the Acme Power bill');
    const id = qualifyWorkEntityId({ kind: 'commitment', source_id: power.source_id, local_id: power.id });
    const day = f.call([{ title: 'Paid the power bill', outcome: 'done', ...cite('commitment', id) }]);
    expect(await ticksOff(f.deps, day)).toEqual(['Pay the Acme Power bill']);
    expect((await f.record(day)).result.ticked_off).toEqual(['Pay the Acme Power bill']);
    expect(f.work.readCommitment(power.id)!.lifecycle_state).toBe('fulfilled');
  });
});

describe('D-343 §10.62 — a record whose words name another thing it could close is sent back before the owner is asked', () => {
  type Refused = { ok: false; reason: string; detail: string };
  const ref = (collection: string, id: string) => JSON.stringify({ collection, id });
  const AFTER = 'Give each record the `item` its words are about, and each thing they did a record of its own. '
    + 'If one is about the item it cites after all, name that item in its title.';

  it('the boiler filed under the passport’s private reminder, and the two the wrong way round', async () => {
    const f = harness();
    const boiler = await f.dueItem('Boiler', [service], { last_serviced_on: '2025-11-20' });
    const passport = await f.dueItem('Passport', 'passport', { expires_on: '2027-02-01' });
    const wrong = await checkEpisodeRecord(f.deps, f.call([{ title: 'Had the boiler serviced', outcome: 'done', ...cite('commitment', passport.commitment.id) }]), inChat) as Refused;
    expect(wrong).toEqual({ ok: false, reason: 'invalid_args', detail: 'episode.record: records[0] ("Had the boiler serviced") would close Reminder in Yours, '
      + `but its words name “Service boiler · Boiler” ${ref('commitment', boiler.commitment.id)}. ${AFTER}` });
    // Both the wrong way round: both said at once, the private one still by the name the evening gave it.
    const swapped = f.call([{ title: 'Ran', outcome: 'done' }, { title: 'Had the boiler serviced', outcome: 'done', ...cite('commitment', passport.commitment.id) },
      { title: 'Renewed my passport', outcome: 'done', ...cite('commitment', boiler.commitment.id) }]);
    expect((await checkEpisodeRecord(f.deps, swapped, inChat) as Refused).detail).toBe('episode.record: '
      + `records[1] ("Had the boiler serviced") would close Reminder in Yours, but its words name “Service boiler · Boiler” ${ref('commitment', boiler.commitment.id)}; `
      + `records[2] ("Renewed my passport") would close “Service boiler · Boiler”, but its words name Reminder in Yours ${ref('commitment', passport.commitment.id)}. ${AFTER}`);
    // Put right, it is asked about; so is one that names the item it cites, as the refusal says.
    expect(await checkEpisodeRecord(f.deps, f.call([{ title: 'Had the boiler serviced', outcome: 'done', ...cite('commitment', boiler.commitment.id) },
      { title: 'Renewed my passport', outcome: 'done', ...cite('commitment', passport.commitment.id) }]), inChat)).toBeNull();
    expect(await checkEpisodeRecord(f.deps, f.call([{ title: 'Passport and boiler', outcome: 'done', ...cite('commitment', passport.commitment.id) }]), inChat)).toBeNull();
  });

  it('one of two bills, an open task with no date or due that day, and a bill due in the days after', async () => {
    const f = harness(); f.water();
    const power = await f.promise('Pay the Acme Power bill'); const phone = await f.promise('Pay the phone bill', { promised_for_at: NOW + 5 * DAY });
    const task = (await f.dispatchers.taskCreate({ title: 'Book the dentist' } as never)).task;
    const named = async (title: string, collection: string, id: string) =>
      (await checkEpisodeRecord(f.deps, f.call([{ title, outcome: 'done', ...cite(collection, id) }]), inChat) as Refused | null)?.detail;
    expect(await named('Paid the water bill', 'commitment', power.id)).toContain(`would close “Pay the Acme Power bill”, but its words name “Bill: City Water” ${ref('mail_fact', 'mthing_water')}.`);
    expect(await named('Paid the power bill', 'mail_fact', 'mthing_water')).toContain(`would close “Bill: City Water”, but its words name “Pay the Acme Power bill” ${ref('commitment', power.id)}.`);
    expect(await named('Paid the phone bill', 'commitment', power.id)).toContain(`but its words name “Pay the phone bill” ${ref('commitment', phone.id)}.`);
    expect(await named('Booked the dentist', 'commitment', power.id)).toContain(`but its words name “Book the dentist” ${ref('task', task.id)}.`);
    const books = (await f.dispatchers.taskCreate({ title: 'Return the library books', due_at: NOW - HOUR } as never)).task;
    expect(await named('Returned the library books', 'commitment', power.id)).toContain(`but its words name “Return the library books” ${ref('task', books.id)}.`);
    expect(await named('Paid the phone bill', 'task', task.id)).toContain('would close “Book the dentist”, but its words name “Pay the phone bill”');
  });

  it('nothing for words that name the item, no item, or two, nor for a skip, nor where nothing would be closed', async () => {
    const f = harness(); f.water();
    const power = await f.promise('Pay the Acme Power bill'); const cut = await f.book('Haircut', NOW - 5 * HOUR); await f.promise('Pay the gas'); await f.promise('Pay the rent');
    // One to come next week: not one they had, so not one a record is sent to.
    await f.book('Massage', NOW + 5 * DAY);
    const project = (await f.dispatchers.projectCreate({ title: 'Kitchen' } as never)).project;
    const well = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Feel well again', class_id: 'pursuit',
      settings: { sensitive: true } } as never, NOW);
    await f.dispatchers.taskCreate({ title: 'Call the clinic', pursuit_ids: [well.id] } as never);
    for (const [title, collection, id] of [['Paid the Acme bill', 'commitment', power.id], ['Paid them at last', 'commitment', power.id], ['Paid the gas and the rent', 'commitment', power.id],
      ['Had a massage', 'booking', cut.id], ['Paid the water bill', 'project', project.id],
      // A private pursuit's task is on no list the chat was given, so it is not named to it.
      ['Called the clinic', 'commitment', power.id]] as const) {
      expect(await checkEpisodeRecord(f.deps, f.call([{ title, outcome: 'done', ...cite(collection, id) }]), inChat), title).toBeNull();
    }
    expect(await checkEpisodeRecord(f.deps, f.call([{ title: 'Water bill not paid', outcome: 'skipped', ...cite('commitment', power.id) }]), inChat)).toBeNull();
  });

  it('a record of another day is compared with that day’s things, and a read that fails costs the day nothing', async () => {
    const f = harness();
    const power = await f.promise('Pay the Acme Power bill'); const cut = await f.book('Haircut', Date.parse('2026-11-04T10:00:00Z'));
    const day = (own: Record<string, unknown>) => f.call([{ title: 'Had my haircut', outcome: 'done', ...own, ...cite('commitment', power.id) }]);
    expect(await checkEpisodeRecord(f.deps, day({}), inChat)).toBeNull();
    expect((await checkEpisodeRecord(f.deps, day({ day: '2026-11-04' }), inChat) as Refused).detail).toContain(`but its words name “Haircut” ${ref('booking', cut.id)}.`);
    f.reads.access = { ...f.reads.access, read: async () => { throw new Error('locked'); } };
    expect(await checkEpisodeRecord(f.deps, day({ day: '2026-11-04' }), inChat)).toBeNull();
  });

  it('for an outside app too, by what it reads: a task due that day, and none of the open ones it is not shown', async () => {
    const f = harness();
    const app = { channel: 'mcp_wire', mcp_token_id: 'tok-1', time_zone: 'Europe/Paris',
      execution_source: { channel: 'mcp', actor: 'contracted_user', agent_id: 'agent', tool_call_id: 'call-1', mcp_token_id: 'tok-1', contract_id: 'tok-1' } } as never;
    const power = await f.promise('Pay the Acme Power bill'); const due = (await f.dispatchers.taskCreate({ title: 'Book the dentist', due_at: NOW - HOUR } as never)).task;
    await f.dispatchers.taskCreate({ title: 'Return the library books' } as never);
    const said = async (title: string) => await checkEpisodeRecord(f.deps, f.call([{ title, outcome: 'done', ...cite('commitment', power.id) }]), app) as Refused | null;
    expect((await said('Booked the dentist'))?.detail).toContain(`but its words name “Book the dentist” ${ref('task', due.id)}.`);
    expect(await said('Returned the library books')).toBeNull();
  });

  // §10.63 — and the answer names the bill it closed, not the words it was filed under.
  it('and the owner’s yes is never held up by it', async () => {
    const f = harness(); f.water(); const power = await f.promise('Pay the Acme Power bill');
    expect((await f.record(f.call([{ title: 'Paid the water bill', outcome: 'done', ...cite('commitment', power.id) }]))).result.ticked_off).toEqual(['Pay the Acme Power bill']);
  });
});
