/** D-325, amended 2026-12-25 — the day a lent thing is due back: on Today, in the day's messages and in what an AI reads,
 *  until its return is recorded. Its page said "Due back 25 December", and nothing said so on the day.
 *
 *  Through the Yours service that records a loan, the real asset source, its gated query and the real scheduler. Only the
 *  send is a stand-in. The owner is west of Greenwich, where a day read as midnight UTC is the day before. */
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExecutionSource, SituationQuery, YoursCommand } from '@recued/contracts';
import type { NotificationSendArgs } from '../notification-handler.js';
import { createSituationAccess } from '../situations/access.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { createSituationQuery, type SituationReadContext } from '../situations/query.js';
import { createScheduledSituations } from '../situations/scheduled-situations.js';
import { buildSituationSources, situationSourceAccess } from '../situations/sources.js';
import { createYoursService } from '../situations/yours-service.js';
import { createContactStore } from '../storage/contact-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';

const ZONE = 'America/Los_Angeles';
/** 8:30 am there. */
const morning = (day: string): number => Date.parse(`${day}T16:30:00Z`);
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });

const SELF: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' };
const GRANTS: SituationReadContext['grants'] = { isVerbOpGranted: () => true, isCollectionReadGranted: () => true, isTopicReadGranted: () => true };
const OWNER: SituationReadContext = { owner: true, grants: GRANTS };
const without = (collection: string): SituationReadContext =>
  ({ ...OWNER, owner: false, all_spheres: true, grants: { ...GRANTS, isCollectionReadGranted: name => name !== collection } });

const fixture = () => {
  let clock = morning('2026-12-21');
  const now = () => clock; const timeZone = () => ZONE;
  const db = new Database(':memory:'); ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  const contacts = createContactStore(db); const store = createSituationStore(db);
  const sam = contacts.upsertManual({ email: 'sam@example.test', name: 'Sam Carter' }, clock);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone, now });
  const yours = createYoursService({ db, work, dispatchers, occurrences, situations: store, contacts, now, timeZone, isVaultUnlocked: () => true });
  const query = createSituationQuery({ now, sourceForCollection: situationSourceAccess,
    sources: buildSituationSources({ db, work, contacts, reminders: createReminderStore(db), calendars: () => [], timeZone, now, sphere: () => 'personal' }) });
  const sent: NotificationSendArgs[] = [];
  const scheduled = createScheduledSituations({ db, work, store, query, timeZone, isVaultUnlocked: () => true, isQuiet: () => false, now,
    send: vi.fn(async (message: NotificationSendArgs) => { sent.push(message); return { delivered_to: ['telegram'] }; }),
    overview: () => yours.overview(), personName: id => contacts.getByContactIdResolved(id)?.name });
  scheduled.bindAccess(createSituationAccess({ contracts: createContractStore(db), query, now, isVaultUnlocked: () => true }));
  yours.bindScheduled(scheduled);
  cleanups.push(async () => { await yours.stop(); await scheduled.stop(); db.close(); });
  const thing = (name: string, belongs_to?: string) => work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name,
    ...(belongs_to ? { belongs_to, retirement: 'part' as const } : {}) }, clock);
  const change = (command: YoursCommand) => yours.command(command, SELF);
  return { db, work, contacts, sam, yours, scheduled, sent, thing, change, query,
    at: (day: string) => { clock = morning(day); },
    lend: async (id: string, due_on?: string) => {
      const request_id = `loan:${randomUUID()}`;
      await change({ action: 'asset.lend', id, request_id, borrower_id: sam.contact_id!, ...(due_on ? { due_on } : {}) });
      return { back: () => change({ action: 'asset.return', id, loan_id: request_id }) };
    },
    /** The lines about lent things a read of these days gives, as this reader gets them. */
    lines: async (first_day: string, last_day: string, context = OWNER, more: Partial<SituationQuery> = {}) => {
      const from = Date.parse(`${first_day}T08:00:00Z`), to = Date.parse(`${last_day}T08:00:00Z`) + 86_400_000 - 1;
      const { clusters } = await query({ time: { from, to }, surface: 'today', ...more } as SituationQuery, context);
      return clusters.flatMap(cluster => cluster.items).filter(item => item.kind === 'asset_loan');
    } };
};

describe('the day a lent thing is due back', () => {
  it('is on Today from that day until the return is recorded, and in a read of the days ahead', async () => {
    const f = fixture(); const drill = f.thing('Cordless drill');
    const loan = await f.lend(drill.id, '2026-12-25');
    expect(await f.lines('2026-12-21', '2026-12-24')).toEqual([]);
    const [line] = await f.lines('2026-12-21', '2026-12-27');
    expect(line).toMatchObject({ ref: { collection: 'asset', id: drill.id }, when_day: '2026-12-25', reasons: ['due'],
      what: { value: 'Due back from Sam Carter · Cordless drill' }, who: { value: [f.sam.contact_id] } });
    // The whole of that day on the owner's clock.
    expect(line!.when.value).toEqual({ from: Date.parse('2026-12-25T08:00:00Z'), to: Date.parse('2026-12-26T08:00:00Z') });
    f.at('2026-12-28');
    expect(await f.lines('2026-12-28', '2026-12-28')).toHaveLength(1);
    // A question with no end to it, as a goal's or an AI's "from now on" is.
    expect(await f.lines('2026-12-28', '2026-12-28', OWNER, { time: { from: morning('2026-12-28'), to: 8.64e15 } })).toHaveLength(1);
    await loan.back();
    expect(await f.lines('2026-12-28', '2026-12-28')).toEqual([]);
  });

  it('is said in that morning’s message, and once', async () => {
    const f = fixture();
    await f.lend(f.thing('Cordless drill').id, '2026-12-25'); await f.lend(f.thing('Ladder').id);
    const said = async (day: string) => {
      f.sent.length = 0; f.at(day); await f.scheduled.tick(); await f.scheduled.tick();
      return f.sent.map(({ title, text }) => [title, ...(text ?? '').split('\n')]);
    };
    expect(await said('2026-12-21')).toEqual([['Coming up', 'Due back from Sam Carter · Cordless drill · Fri 25 Dec']]);
    expect(await said('2026-12-24')).toEqual([]);
    expect(await said('2026-12-25')).toEqual([['Due today', 'Due back from Sam Carter · Cordless drill · Fri 25 Dec']]);
    expect(await said('2026-12-26')).toEqual([]);
  });

  // As after an update, or when the server was off that day.
  it('says "was due" in the first message that comes after its day', async () => {
    const f = fixture();
    await f.lend(f.thing('Cordless drill').id, '2026-12-25');
    f.at('2026-12-28'); await f.scheduled.tick();
    expect(f.sent.map(({ title, text }) => [title, ...(text ?? '').split('\n')])).toEqual([['Coming up', 'Due back from Sam Carter · Cordless drill · was due Fri 25 Dec']]);
  });

  it('stays off Today once the owner says so, and the next time that thing is lent it is there again', async () => {
    const f = fixture(); const drill = f.thing('Cordless drill');
    const first = await f.lend(drill.id, '2026-12-25'); f.at('2026-12-25');
    const today = async () => (await f.scheduled.today({ now: morning('2026-12-25'), before: morning('2027-01-01') })).situations.clusters.flatMap(cluster => cluster.items).map(item => item.what.value);
    const [line] = await f.lines('2026-12-25', '2026-12-25');
    await f.change({ action: 'situation.dismiss', ref: line!.ref, kind: line!.kind, label: line!.what.value!, code: 'not_this_one' });
    expect(await today()).toEqual([]);
    await first.back(); await f.lend(drill.id, '2026-12-26');
    expect(await today()).toEqual(['Due back from Sam Carter · Cordless drill']);
  });

  it('is in the day’s agenda without a clock time, and not in the evening’s message, whose answer cannot record a return', async () => {
    const f = fixture();
    await f.lend(f.thing('Cordless drill').id, '2026-12-25');
    f.at('2026-12-25');
    await f.scheduled.sendAgendaNow(); await f.scheduled.sendCloseDayNow();
    const [agenda, evening] = f.sent.map(({ title, text }) => [title, text] as const);
    expect(agenda).toEqual([expect.stringMatching(/^Agenda · /u), 'Due back from Sam Carter · Cordless drill']);
    expect(evening![0]).toMatch(/^Close the day · /u);
    expect(evening![1]).not.toContain('drill');
  });

  it('names who has it only to a reader who may see the owner’s contacts', async () => {
    const f = fixture(); const drill = f.thing('Cordless drill');
    await f.lend(drill.id, '2026-12-25');
    const read = async (context: SituationReadContext) => (await f.lines('2026-12-25', '2026-12-25', context))
      .map(item => [item.what.value, item.who.value]);
    expect(await read(OWNER)).toEqual([['Due back from Sam Carter · Cordless drill', [f.sam.contact_id]]]);
    expect(await read(without('nothing'))).toEqual([['Due back from Sam Carter · Cordless drill', [f.sam.contact_id]]]);
    expect(await read(without('contact'))).toEqual([['Due back · Cordless drill', null]]);
    // An AI that reaches one part of the owner's life is told of the people in it.
    const work = (sphere: 'personal' | 'professional'): SituationReadContext => ({ owner: false, spheres: ['personal'],
      grants: GRANTS, referenceSphere: ref => ref.collection === 'contact' ? sphere : 'personal' });
    expect(await read(work('personal'))).toEqual([['Due back from Sam Carter · Cordless drill', [f.sam.contact_id]]]);
    expect(await read(work('professional'))).toEqual([['Due back · Cordless drill', null]]);
    // Someone the owner keeps out of what Recued brings up, to nobody.
    f.contacts.upsertManual({ email: 'sam@example.test', privacy_marks: ['former_partner'] }, morning('2026-12-21'), { origin_actor: 'user_self', origin_surface: 'client_rpc' });
    expect(await read(OWNER)).toEqual([['Due back · Cordless drill', null]]);
  });

  it('is found by the thing or by who has it, on any day', async () => {
    const f = fixture();
    await f.lend(f.thing('Cordless drill').id, '2027-03-01'); await f.lend(f.thing('Ladder').id);
    const about = async (more: Partial<SituationQuery>) => (await f.lines('2026-12-21', '2026-12-21', OWNER, more)).map(item => item.what.value);
    expect(await about({ text: 'drill' })).toEqual(['Due back from Sam Carter · Cordless drill']);
    expect(await about({ text: 'Sam Carter' })).toEqual(['Due back from Sam Carter · Cordless drill']);
    expect(await about({ people: [f.sam.contact_id!] })).toEqual(['Due back from Sam Carter · Cordless drill']);
    // Chat's own block takes in what shares a word with the message, and "back" is in half of them.
    expect(await about({ text: 'I am back home, what is due?', surface: 'prefetch' })).toEqual([]);
    expect(await about({ text: 'Does Sam still have it?', surface: 'prefetch' })).toEqual(['Lent to Sam Carter · Cordless drill']);
  });

  it('says a kit is due back once, on the kit, and not again for each part that went with it', async () => {
    const f = fixture(); const kit = f.thing('Camera kit'); const lens = f.thing('Spare lens', kit.id);
    const dates = { pickup_on: '2026-12-21', due_on: '2026-12-25' };
    const review = f.yours.kitReservationReview({ asset_id: kit.id, asset_created_at: kit.created_at, ...dates });
    await f.change({ action: 'asset.reserve', id: kit.id, borrower_id: f.sam.contact_id!, request_id: 'reserve:the-camera-kit', ...dates, kit_review_revision: review.revision });
    await f.change({ action: 'asset.reservation.checkout', id: kit.id, reservation_id: 'reserve:the-camera-kit', expected_revision: 1 });
    expect((await f.lines('2026-12-25', '2026-12-25')).map(item => item.what.value)).toEqual(['Due back from Sam Carter · Camera kit']);
    expect((await f.lines('2026-12-25', '2026-12-25', OWNER, { subjects: [{ collection: 'asset', id: lens.id }] })).map(item => item.ref.id))
      .toEqual([kit.id]);
  });
});
