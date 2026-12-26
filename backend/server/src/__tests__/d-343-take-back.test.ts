/**
 * D-343 §10.63 (2026-12-24; the owner: "can the wrong be corrected if user tells model after the wrong, also what if the id of
 * that item is exposed to model?") — what a yes closed by mistake is open again with one more, a thing's date put back with its
 * reminder and the day's record corrected, as if the day had been told right; and the chat is told each closed item's own name,
 * so it can see a mix-up. Live, none of four evenings with a wrongly closed bill or boiler ended right.
 *
 * ⛔ THROUGH THE SERVER'S OWN STORAGE, APP AND COLLECTION CONTEXTS, as `d-343-owner-close-moves-the-date.test.ts`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approvalDayWords, shiftAssetDate, tier1CallDetails, tier1CallsDetails, tier1CallsTitle, tier1CallTitle, type AssetRule } from '@recued/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildChatToolRegistryInputs, checkWorkUpdate, COMMITMENT_FULFILL_OP_ID, createWorkUpdateHandler, TASK_MARK_DONE_OP_ID } from '../chat-tool-handlers.js';
import { checkEpisodeRecord, createEpisodeRecordHandler, EPISODE_RECORD_OP_ID } from '../episode-record-tool.js';
import { assetRuleTimings } from '../situations/asset-rule-timing.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { createSituationStore } from '../storage/situation-store.js';
import { makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';
import { approved, composedOwnerDay, inChat, yearly } from './helpers/composed-owner-day.js';

const DAY = 86_400_000; const HOUR = 3_600_000;
type Refused = { ok: false; reason: string; detail: string };
type Said = { ok: true; result: Record<string, unknown> & { ticked_off?: string[]; opened_again?: string[]; not_opened_again?: Array<{ title: string; why: string }>; next?: string } };
const hidden = new Set<string>(); const off = new Set<string>();
let s: Awaited<ReturnType<typeof composedOwnerDay>>; let dir: string;
beforeAll(async () => { dir = mkdtempSync(join(tmpdir(), 'recued-take-back-')); s = await composedOwnerDay(dir, hidden, off); }, 60_000);
afterEach(() => { vi.restoreAllMocks(); hidden.clear(); off.clear(); });
afterAll(() => { s?.storage.db.close(); rmSync(dir, { recursive: true, force: true }); });

const soon = { timeout: 2_000 };
/** Someone else's chat, under a contract: its calls are not the owner's to answer. */
const member = { channel: 'internal_function_call', session_id: 'sess-2', execution_source: { channel: 'chat', actor: 'contracted_user', chat_session_id: 'chat-2', contract_id: 'c-1' } } as never;
const boiler = (name = 'Boiler') => s.thing(name, [yearly('service', 'Service boiler', 'last_serviced_on')]);
const update = (args: Record<string, unknown>) => createWorkUpdateHandler(s.deps)(args, approved);
/** What the owner would be asked about, or why not. */
const asked = async (args: Record<string, unknown>) => (await checkWorkUpdate(s.deps, args, inChat) as Refused | null)?.detail ?? null;
const keep = (id: string, more: Record<string, unknown> = {}) => update({ kind: 'commitment', id, done: true, ...more });
const back = (id: string) => ({ kind: 'commitment', id, done: false });
const owners = (id: string, fields: Record<string, unknown>) => s.work.writeAsset({ id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, ...fields } as never, Date.now());
const pass = () => s.collection.assetOccurrences!.tick();
const record = async (records: ReadonlyArray<Record<string, unknown>>, day = s.today) => await createEpisodeRecordHandler(s.deps)({ day, records }, approved) as Said;
const cite = (collection: string, id: string) => ({ item: { collection, id } });

describe('D-343 §10.63 — a commitment closed by mistake is open again on the owner’s yes', () => {
  it('a bill, due as it was; one still open is nothing to ask about', async () => {
    const promised_for_at = Date.now() - 3 * DAY; const bill = await s.promise('Pay the Acme Power bill', { promised_for_at });
    expect(await asked(back(bill))).toBe('work.update: “Pay the Acme Power bill” is still open, so nothing would change');
    await keep(bill); expect(s.state(bill)).toBe('fulfilled');
    expect(await asked(back(bill))).toBeNull(); expect(s.state(bill)).toBe('fulfilled');
    const events = vi.spyOn(s.collection.assetOccurrences!, 'reconcileClosed');
    expect(await update(back(bill))).toEqual({ ok: true, result: { updated: true, kind: 'commitment', id: bill, done: false } });
    expect(s.work.readCommitment(bill)).toMatchObject({ lifecycle_state: 'pending', promised_for_at, due_status: 'overdue' });
    expect(events).toHaveBeenCalledWith(bill);
    // Approved twice, it is open all the same.
    expect(await update(back(bill))).toMatchObject({ ok: true });
    // And one cancelled, too.
    await update({ kind: 'commitment', id: bill, state: 'cancelled' }); expect(s.state(bill)).toBe('cancelled');
    expect(await asked(back(bill))).toBeNull(); await update(back(bill)); expect(s.state(bill)).toBe('pending');
  });

  it('a boiler’s reminder with the boiler’s date, at once and for good, and its next Done counts as its first', async () => {
    const b = await boiler(); const [reminder] = b.reminders;
    await keep(reminder!); await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon); expect(b.open()).toEqual([]);
    // Asked about first, nothing moves.
    expect(await asked(back(reminder!))).toBeNull(); expect(b.dates()).toEqual({ last_serviced_on: s.today }); expect(s.state(reminder!)).toBe('fulfilled');
    await update(back(reminder!));
    expect(b.dates()).toEqual({ last_serviced_on: s.ago(350) }); expect(b.open()).toEqual([reminder]);
    await pass(); await pass();
    expect(b.dates()).toEqual({ last_serviced_on: s.ago(350) }); expect(b.open()).toEqual([reminder]);
    await keep(reminder!, { done_on: s.ago(2) });
    await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.ago(2) }), soon); expect(b.open()).toEqual([]);
  });

  it('and all who were told that it closed are told again: the app, a recipe, a rule’s own situation', async () => {
    const seen: string[] = []; const heard = s.bus.subscribe('**', ({ slug, event_kind }) => { seen.push(`${slug} ${event_kind}`); });
    const rule = { ...yearly('service', 'Service boiler', 'last_serviced_on'), reaction: { notify: true, occurrence: 'action', emit: true } } as AssetRule;
    const b = await s.thing('Loud boiler', [rule]); const [reminder] = b.reminders; const round = s.rows.byCommitment(reminder!)!.id;
    const situation = () => createSituationStore(s.storage.db).get(round)?.snapshot.state;
    await pass(); expect(situation()).toBe('proposed');
    await keep(reminder!); await pass(); expect(situation()).toBe('resolved');
    seen.length = 0; await update(back(reminder!)); expect(seen).toEqual(expect.arrayContaining(['asset updated', 'commitment updated', 'commitment state_changed']));
    await pass(); expect(situation()).toBe('proposed');
    await keep(reminder!); await pass(); expect(situation()).toBe('resolved'); heard();
  });

  it('a mileage target, and a service date Yours had corrected, each as it stood', async () => {
    const oil: AssetRule = { ...yearly('oil', 'Change oil', 'x'), when: { kind: 'objective', field: 'odometer', unit: 'km', target: 50_000, direction: 'rising',
      mode: 'usage', lead_days: 14, every: 10_000 } } as AssetRule;
    const car = await s.thing('Car', [oil], { readings: { odometer: { value: 50_500, unit: 'km', as_of: Date.now() - DAY, evidence: [] } } });
    const target = () => (s.work.readAsset(car.id)!.rules[0]!.when as { target: number }).target;
    await keep(car.reminders[0]!); await vi.waitFor(() => expect(target()).toBe(60_500), soon);
    await update(back(car.reminders[0]!)); await pass();
    expect(target()).toBe(50_000); expect(car.open()).toEqual(car.reminders);
    // Set by the owner themselves since, it stays theirs.
    await keep(car.reminders[0]!); await vi.waitFor(() => expect(target()).toBe(60_500), soon); owners(car.id, { rules: [{ ...oil, when: { ...oil.when, target: 55_000 } }] });
    expect(await asked(back(car.reminders[0]!))).toBe('work.update: the `odometer` of Car has changed since “Change oil · Car” was closed, so it stays closed'); expect(target()).toBe(55_000);

    const b = await boiler('Holiday boiler');
    owners(b.id, { dates: { last_serviced_on: s.ago(349) }, source: { kind: 'owner', ref: 'service-visit-correction:request-1234567890|rev1' } });
    await pass(); const [corrected] = b.open();
    expect(s.rows.byCommitment(corrected!)!.cycle).toBe(`${s.ago(349)}:rev1:1`);
    await keep(corrected!); await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon);
    await update(back(corrected!)); await pass();
    expect(b.dates()).toEqual({ last_serviced_on: s.ago(349) }); expect(b.open()).toEqual([corrected]);
  });

  it('not one its thing has moved on from since: refused before they are asked, and what it names brings it back', async () => {
    const b = await boiler(); const [reminder] = b.reminders;
    await keep(reminder!); await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon);
    owners(b.id, { dates: { last_serviced_on: s.ago(10) } });
    expect(await asked(back(reminder!))).toBe('work.update: the `last_serviced_on` of Boiler has changed since “Service boiler · Boiler” was closed, so it stays closed. '
      + `If that change was wrong, take it back and its reminder returns: send work.update with kind \`asset\`, id \`${b.id}\` and dates {"last_serviced_on": "${s.ago(350)}"}`);
    expect(await update(back(reminder!))).toMatchObject({ ok: false, detail: expect.stringContaining('so it stays closed') });
    expect(s.state(reminder!)).toBe('fulfilled'); expect(b.dates()).toEqual({ last_serviced_on: s.ago(10) });
    const change = { kind: 'asset', id: b.id, dates: { last_serviced_on: s.ago(350) } };
    expect(await asked(change)).toBeNull(); await update(change); await pass();
    const [fresh, ...none] = b.open(); expect(none).toEqual([]); expect(fresh).not.toBe(reminder);
    expect(s.work.readCommitment(fresh!)).toMatchObject({ statement: 'Service boiler · Boiler', lifecycle_state: 'pending' });
  });

  it('a renewal once its old date is back', async () => {
    const until = shiftAssetDate(s.today, { amount: 20, unit: 'days' }); const renewed = shiftAssetDate(until, { amount: 10 * 12, unit: 'months' });
    const card: AssetRule = { ...yearly('renew', 'Renew', 'x'), when: { kind: 'expiry', field: 'expires_on' } } as AssetRule;
    const pass1 = await s.thing('Library card', [card], { dates: { expires_on: until } }); const [reminder] = pass1.reminders;
    owners(pass1.id, { dates: { expires_on: renewed } }); await pass(); expect(s.state(reminder!)).toBe('fulfilled');
    expect(await asked(back(reminder!))).toContain(`the \`expires_on\` of Library card has changed since`);
    expect(await asked(back(reminder!))).toContain(`dates {"expires_on": "${until}"}`);
    await update({ kind: 'asset', id: pass1.id, dates: { expires_on: until } }); await pass();
    expect(pass1.open()).toHaveLength(1); expect(s.state(reminder!)).toBe('fulfilled');
  });

  it('nor one of a thing no longer in use, one turned off, one that was only for its day, or one that lapsed', async () => {
    const [sold, quiet] = [await boiler('Old boiler'), await boiler('Quiet boiler')];
    for (const one of [sold, quiet]) { await keep(one.reminders[0]!); await vi.waitFor(() => expect(one.dates()).toEqual({ last_serviced_on: s.today }), soon); }
    owners(sold.id, { status: 'sold' }); owners(quiet.id, { rules: [{ ...yearly('service', 'Service boiler', 'last_serviced_on'), enabled: false }] });
    expect(await asked(back(sold.reminders[0]!))).toBe('work.update: “Service boiler · Old boiler” was a reminder of Old boiler, which is no longer in use, so it stays closed');
    expect(await asked(back(quiet.reminders[0]!))).toBe('work.update: “Service boiler · Quiet boiler” was a reminder of Quiet boiler that is now off, so it stays closed; the user turns it on in Yours');
    const once = await s.promise('Water the plants', { expiry_policy: 'strict_expire', promised_for_at: Date.now() - 3 * DAY });
    s.work.writeCommitment({ ...s.work.readCommitment(once)!, lifecycle_state: 'expired' } as never, Date.now());
    expect(await asked(back(once))).toBe('work.update: “Water the plants” lapsed on its date and stays closed');
    const day = await s.thing('Day boiler', [{ ...yearly('service', 'Service boiler', 'last_serviced_on'), expiry_policy: 'strict_expire' }]);
    await keep(day.reminders[0]!); await vi.waitFor(() => expect(day.dates()).toEqual({ last_serviced_on: s.today }), soon);
    expect(await asked(back(day.reminders[0]!))).toBeNull(); vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 40 * DAY);
    expect(await asked(back(day.reminders[0]!))).toBe('work.update: “Service boiler · Day boiler” was only for its day, which has passed, so it stays closed');
  });

  it('only on the owner’s own yes, and only one Recued keeps itself', async () => {
    const bill = await s.promise('Pay the gas'); await keep(bill);
    expect((await checkWorkUpdate(s.deps, back(bill), member) as Refused).detail).toContain('only the user opens a closed commitment again');
    expect(await createWorkUpdateHandler(s.deps)(back(bill), inChat)).toMatchObject({ ok: false, detail: expect.stringContaining('only the user opens a closed commitment again') });
    off.add(COMMITMENT_FULFILL_OP_ID); expect(await checkWorkUpdate(s.deps, back(bill), inChat)).toMatchObject({ ok: false, reason: 'classification_blocked' });
    expect(await update(back(bill))).toMatchObject({ ok: false, reason: 'classification_blocked' }); off.delete(COMMITMENT_FULFILL_OP_ID);
    expect(s.state(bill)).toBe('fulfilled');
    const other = s.work.readCommitment(bill)!; vi.spyOn(s.crud.dispatchers, 'commitmentById').mockReturnValue({ ...other, source_id: 'elsewhere' });
    expect(await asked(back(bill))).toContain('comes from a source that opens it again there, not here');
  });

  it('an occasion’s step, which stays open until its day', async () => {
    const on = shiftAssetDate(s.today, { amount: 10, unit: 'days' });
    const flowersRule = { ...yearly('flowers', 'Buy flowers', 'x'), when: { kind: 'expiry', field: 'next_on' }, expiry_policy: 'strict_expire',
      reaction: { notify: true, occurrence: 'action', emit: true }, schedule: { before: [{ amount: 2, unit: 'weeks' }], on_day: true } } as AssetRule;
    const history = createProactiveHistoryStore(s.storage.db, createProactiveProposalStore(s.storage.db));
    const occasion = history.saveOccasion({ title: 'Mum’s birthday', month_day: on.slice(5), people: [], muted: false, rules: [flowersRule] }, Date.now());
    await s.collection.assetReminders!.tick();
    const flowers = s.work.listCommitments().find((row) => row.statement.startsWith('Buy flowers'))!;
    const situation = () => createSituationStore(s.storage.db).get(s.rows.byCommitment(flowers.id)!.id)?.snapshot.state;
    const done = async () => { await keep(flowers.id); await s.collection.assetReminders!.tick(); expect([s.state(flowers.id), situation()]).toEqual(['fulfilled', 'resolved']); };
    await done(); expect(await asked(back(flowers.id))).toBeNull(); await update(back(flowers.id)); await s.collection.assetReminders!.tick();
    expect([s.state(flowers.id), situation()]).toEqual(['pending', 'proposed']);
    // Moved, turned off or deleted since, its clock would close it again.
    await done(); const { id: _id, created_at: _c, updated_at: _u, ...fields } = occasion;
    history.saveOccasion({ ...fields, id: occasion.id, month_day: shiftAssetDate(on, { amount: 5, unit: 'days' }).slice(5) }, Date.now());
    expect(await asked(back(flowers.id))).toBe('work.update: the date of Mum’s birthday has changed since “Buy flowers · Mum’s birthday” was closed, so it stays closed');
    for (const quiet of [{ rules: [{ ...flowersRule, enabled: false }] }, { rules: [{ ...flowersRule, muted: true }] }, { muted: true }]) {
      history.saveOccasion({ ...fields, id: occasion.id, ...quiet }, Date.now());
      expect(await asked(back(flowers.id))).toContain('was a reminder of Mum’s birthday that is now off, so it stays closed');
    }
    history.deleteOccasion(occasion.id);
    expect(await asked(back(flowers.id))).toBe('work.update: “Buy flowers · Mum’s birthday” was a reminder of something no longer in use, so it stays closed');
  });
});

describe('D-343 §10.63 — a date that comes back brings its reminder back', () => {
  it('mistyped by hand and put right, once; its next one is a year on, not two', async () => {
    const b = await boiler('Typo boiler'); const [reminder] = b.reminders;
    owners(b.id, { dates: { last_serviced_on: s.ago(3) } }); await pass(); expect(s.state(reminder!)).toBe('cancelled'); expect(b.open()).toEqual([]);
    owners(b.id, { dates: { last_serviced_on: s.ago(350) } });
    // Yours' preview of that change says so too, before the reminder is made.
    const [timing] = assetRuleTimings(s.work.readAsset(b.id)!, { work: s.work, occurrences: s.rows.byAsset(b.id), commitments: true, now: Date.now(), timeZone: 'UTC' });
    expect(timing).toMatchObject({ settled: false, clock: { active: true } });
    await pass(); await pass();
    expect(b.open()).toHaveLength(1);
    expect(s.work.readCommitment(b.open()[0]!)!.promised_for_at).toBe(Date.parse(shiftAssetDate(s.ago(350), { amount: 12, unit: 'months' })));
    // Done for real, it closes and stays closed.
    await keep(b.open()[0]!); await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon); await pass();
    expect(b.open()).toEqual([]);
  });

  it('but one the owner skipped stays skipped', async () => {
    const b = await boiler('Skipped boiler');
    await update({ kind: 'commitment', id: b.reminders[0], state: 'cancelled' }); await pass(); expect(b.open()).toEqual([]);
    owners(b.id, { dates: { last_serviced_on: s.ago(3) } }); await pass();
    owners(b.id, { dates: { last_serviced_on: s.ago(350) } }); await pass(); expect(b.open()).toEqual([]);
    // And opened again on the owner's word, it is due as it was.
    await update(back(b.reminders[0]!)); await pass(); expect(b.open()).toEqual(b.reminders);
    // So does one done, opened again and then skipped.
    await keep(b.reminders[0]!); await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon); await update(back(b.reminders[0]!));
    await update({ kind: 'commitment', id: b.reminders[0], state: 'cancelled' }); await pass(); expect(b.open()).toEqual([]);
  });

  it('nor one whose date never moved, nor one its own clock does not call for yet', async () => {
    const until = shiftAssetDate(s.today, { amount: 5, unit: 'days' });
    const once = await s.thing('Gym trial', [{ ...yearly('cancel', 'Cancel', 'x'), when: { kind: 'expiry', field: 'ends_on' } } as AssetRule], { dates: { ends_on: until } });
    await keep(once.reminders[0]!); await pass(); await pass(); expect(once.open()).toEqual([]);
    const b = await boiler('Early boiler'); await keep(b.reminders[0]!); await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon);
    // Due in two weeks, and to be said on the day only.
    owners(b.id, { dates: { last_serviced_on: s.ago(350) }, rules: [{ ...yearly('service', 'Service boiler', 'last_serviced_on'), schedule: { before: [], on_day: true } }] });
    await pass(); expect(b.open()).toEqual([]);
  });

  it.each(['a visit logged', 'a last-done date given', 'a close by someone else, its day given after'])('%s by mistake, and the date put back', async (how) => {
    const b = await s.thing(`Boiler of ${how}`, [yearly('service', 'Service boiler', 'last_serviced_on')], { class_id: 'boiler' }); const [reminder] = b.reminders;
    const clocks = s.collection.assetOccurrences!; const on = s.ago(1);
    if (how === 'a visit logged') await clocks.logServiceVisit({ action: 'asset.service.log', asset_id: b.id, request_id: 'request-1234567890', serviced_on: on, work_performed: 'Yearly service' });
    else if (how === 'a last-done date given') await clocks.recordLastDone({ asset_id: b.id, rule_id: 'service', on, evidence_ref: 'mail:1', confirmed: true });
    else {
      await s.crud.dispatchers.commitmentFulfill({ id: reminder! } as never); await pass(); expect(b.dates()).toEqual({ last_serviced_on: s.ago(350) });
      await clocks.confirmCompletion({ occurrence_id: s.rows.byCommitment(reminder!)!.id, on });
    }
    expect([s.state(reminder!), b.dates(), b.open()]).toEqual(['fulfilled', { last_serviced_on: on }, []]);
    owners(b.id, { dates: { last_serviced_on: s.ago(350) } }); await pass(); expect(b.open()).toHaveLength(1);
  });

  it('a renewal accepted by mistake, and the old date put back', async () => {
    const until = shiftAssetDate(s.today, { amount: 20, unit: 'days' });
    const card = await s.thing('Bus pass', [{ ...yearly('renew', 'Renew', 'x'), when: { kind: 'expiry', field: 'expires_on' } } as AssetRule], { dates: { expires_on: until } });
    await s.collection.assetOccurrences!.recordRenewal({ asset_id: card.id, rule_id: 'renew', on: shiftAssetDate(until, { amount: 12, unit: 'months' }), evidence_ref: 'mail:2', confirmed: true });
    expect([s.state(card.reminders[0]!), card.open()]).toEqual(['fulfilled', []]);
    owners(card.id, { dates: { expires_on: until } }); await pass(); expect(card.open()).toHaveLength(1);
  });
});

describe('D-343 §10.63 — a day’s record taken back opens its item again, in one yes', () => {
  const inputs = () => buildChatToolRegistryInputs(s.deps);
  /** The approval's rows, with the names the owner's ask is given. */
  const card = async (call: Record<string, unknown>) => tier1CallDetails('episode.record', call, await inputs().tier1AskLabels!['episode.record']!(call, inChat))!.args;
  const kept = (day = s.today) => s.closing.recorded(day).map((done) => `${done.title}: ${done.outcome}`);
  const wipe = () => s.storage.db.prepare('DELETE FROM proactive_episodes').run();

  it('a bill, a boiler, a haircut, a task and an email’s bill, each by its own way, the day corrected and the answer naming them', async () => {
    wipe(); const b = await boiler('Hall boiler'); const bill = await s.promise('Pay the Acme Power bill');
    const cut = (await s.crud.dispatchers.bookingCreate({ title: 'Haircut', slot_start_at: Date.now() - 2 * HOUR, slot_end_at: Date.now() - HOUR } as never)).booking.id;
    const task = (await s.crud.dispatchers.taskCreate({ title: 'Book the dentist' } as never)).task.id;
    s.mailed('mthing_water', 'bill', { issuer: 'City Water', amount_due: { amount: '82.40', currency: 'EUR' }, due_at: s.today, invoice_number: '4471', state: 'issued' });
    const items = [['Paid the bill', 'commitment', bill], ['Had it serviced', 'commitment', b.reminders[0]!], ['Hair', 'booking', cut], ['Dentist', 'task', task], ['Water', 'mail_fact', 'mthing_water']] as const;
    const day = (outcome: string) => items.map(([title, collection, id]) => ({ title, outcome, ...cite(collection, id) }));
    const first = await record(day('done'));
    // By their own names, not the words they were filed under.
    expect(first.result.ticked_off).toEqual(['Book the dentist', 'Pay the Acme Power bill', 'Service boiler · Hall boiler', 'Haircut', 'Bill: City Water']);
    await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon);

    const call = { day: s.today, records: day('skipped') };
    expect(await checkEpisodeRecord(s.deps, call, inChat)).toBeNull();
    expect(await card(call)).toEqual({ Skipped: ['Paid the bill', 'Had it serviced', 'Hair', 'Dentist', 'Water'],
      'Opens again': ['Pay the Acme Power bill', 'Service boiler · Hall boiler', 'Haircut', 'Book the dentist', 'Pay City Water invoice 4471 (82.40 EUR)'] });
    expect(kept().filter((line) => line.endsWith('done'))).toHaveLength(5); expect(s.state(bill)).toBe('fulfilled');
    const said = await record(call.records);
    expect(said.result.opened_again).toEqual(['Pay the Acme Power bill', 'Service boiler · Hall boiler', 'Haircut', 'Book the dentist', 'Pay City Water invoice 4471 (82.40 EUR)']);
    for (const none of ['ticked_off', 'not_opened_again', 'still_done']) expect(said.result).not.toHaveProperty(none);
    expect(said.result.next).toContain('What is in opened_again is open again as it was, with any date that had moved with it');
    expect(kept()).toHaveLength(5); expect(kept().every((line) => line.endsWith('skipped'))).toBe(true);
    expect([s.state(bill), s.state(b.reminders[0]!), s.state(s.facts.read('mthing_water')!.record!.id)]).toEqual(['pending', 'pending', 'pending']);
    expect(b.dates()).toEqual({ last_serviced_on: s.ago(350) });
    expect(s.work.readBooking(cut)!.lifecycle_state).toBe('confirmed'); expect(s.work.readTask(task)).toMatchObject({ done: false });
    await pass(); expect(b.open()).toEqual(b.reminders);
  });

  it('the right one closed in the same call, and a private one named as the chat may name it', async () => {
    wipe(); const [acme, water] = [await s.promise('Pay Acme Power'), await s.promise('Pay City Water')]; hidden.add(acme);
    expect((await record([{ title: 'Paid the bill', outcome: 'done', ...cite('commitment', acme) }])).result.ticked_off).toEqual(['Reminder in Yours']);
    const call = { day: s.today, records: [{ title: 'Paid City Water', outcome: 'done', ...cite('commitment', water) }, { title: 'Acme Power', outcome: 'skipped', ...cite('commitment', acme) }] };
    expect(await card(call)).toMatchObject({ 'Ticks off': ['Pay City Water'], 'Opens again': ['Reminder in Yours'] });
    expect((await record(call.records)).result).toMatchObject({ ticked_off: ['Pay City Water'], opened_again: ['Reminder in Yours'] });
    expect([s.state(acme), s.state(water)]).toEqual(['pending', 'fulfilled']);
  });

  it('one recorded as its email’s and taken back by the bill it became is one record of one bill', async () => {
    wipe(); s.mailed('mthing_gas', 'bill', { issuer: 'City Gas', due_at: s.today, state: 'issued' });
    await record([{ title: 'Paid the gas', outcome: 'done', ...cite('mail_fact', 'mthing_gas') }]); const became = s.facts.read('mthing_gas')!.record!.id;
    expect((await record([{ title: 'Gas not paid', outcome: 'skipped', ...cite('commitment', became) }])).result.opened_again).toEqual(['Pay City Gas']);
    expect(kept()).toEqual(['Gas not paid: skipped']); expect(s.state(became)).toBe('pending');
  });

  it('one that stays closed never costs the owner their correction, and says what brings it back', async () => {
    wipe(); const b = await boiler('Shed boiler'); await record([{ title: 'Had it serviced', outcome: 'done', ...cite('commitment', b.reminders[0]!) }]);
    await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon); owners(b.id, { dates: { last_serviced_on: s.ago(30) } });
    const call = { day: s.today, records: [{ title: 'Boiler not done', outcome: 'skipped', ...cite('commitment', b.reminders[0]!) }] };
    expect(await card(call)).toEqual({ Skipped: ['Boiler not done'] });
    const said = await record(call.records);
    expect(said.result.not_opened_again).toEqual([{ title: 'Service boiler · Shed boiler', why: expect.stringMatching(/^the `last_serviced_on` of Shed boiler has changed since .* dates \{"last_serviced_on": "/u) }]);
    expect(said.result).not.toHaveProperty('still_done');
    expect(said.result.next).toContain('What is in not_opened_again is recorded as skipped but still closed.'); expect(kept()).toEqual(['Boiler not done: skipped']);
  });

  it('one skipped on another day than its record’s stays closed, and the answer says where it is recorded', async () => {
    wipe(); const [monday, never] = [await s.promise('Pay the rent'), await s.promise('Call the bank')];
    await record([{ title: 'Paid the rent', outcome: 'done', ...cite('commitment', monday) }], s.ago(2)); await keep(never);
    await record([{ title: 'Ran 5 km', outcome: 'done' }]);
    const said = await record([{ title: 'Rent', outcome: 'skipped', ...cite('commitment', monday) }, { title: 'Bank', outcome: 'skipped', ...cite('commitment', never) }]);
    expect(said.result.still_done).toEqual([{ title: 'Pay the rent', recorded_done_on: s.ago(2) }, { title: 'Call the bank', open_again_with: { kind: 'commitment', id: never, done: false } }]);
    expect(said.result.next).toContain('What is in still_done was skipped on this day but is still closed as done.');
    expect([s.state(monday), s.state(never)]).toEqual(['fulfilled', 'fulfilled']);
    // As it says to, in a call for today that names the day.
    expect((await record([{ title: 'Rent', outcome: 'skipped', day: s.ago(2), ...cite('commitment', monday) }])).result.opened_again).toEqual(['Pay the rent']);
    expect(kept(s.ago(2))).toEqual(['Rent: skipped']);
  });

  it('nothing for one skipped that was never closed, and its switch is asked for first', async () => {
    wipe(); const open = await s.promise('Pay the phone'); const task = (await s.crud.dispatchers.taskCreate({ title: 'Return the books' } as never)).task.id;
    const said = await record([{ title: 'Phone not paid', outcome: 'skipped', ...cite('commitment', open) }, { title: 'Books', outcome: 'done', ...cite('task', task) }]);
    for (const none of ['opened_again', 'not_opened_again', 'still_done']) expect(said.result).not.toHaveProperty(none);
    off.add(TASK_MARK_DONE_OP_ID);
    expect(await checkEpisodeRecord(s.deps, { day: s.today, records: [{ title: 'Books', outcome: 'skipped', ...cite('task', task) }] }, inChat)).toMatchObject({ ok: false, reason: 'classification_blocked' });
    off.delete(TASK_MARK_DONE_OP_ID); expect(s.work.readTask(task)!.done).toBe(true);
  });

  // Kept under the evening it began, its record was not on the day it was made for: taken back, it stayed done.
  it('what ran past midnight too, kept on the day it ended', async () => {
    wipe(); const [day, before] = [s.ago(1), s.ago(2)]; const midnight = new Date(`${day}T00:00`).getTime();
    const concert = (await s.crud.dispatchers.bookingCreate({ title: 'Concert', slot_start_at: midnight - 2 * HOUR, slot_end_at: midnight + HOUR } as never)).booking.id;
    const said = (outcome: string) => record([{ title: 'Concert', outcome, ...cite('booking', concert) }], day);
    expect((await said('done')).result.ticked_off).toEqual(['Concert']);
    expect([kept(day), kept(before)]).toEqual([['Concert: done'], []]);
    expect((await said('skipped')).result.opened_again).toEqual(['Concert']);
    expect([kept(day), s.work.readBooking(concert)!.lifecycle_state]).toEqual([['Concert: skipped'], 'confirmed']);
  });

  // Live, both models took a mistake back with `work.update` alone: Agnes never made the second call it was sent to.
  describe('and by a call for that item alone', () => {
    const handler = (args: Record<string, unknown>, ctx: never = approved) => inputs().tier1Handlers['work.update']!(args, ctx) as Promise<Said>;
    const labels = async (args: Record<string, unknown>) => (await inputs().tier1AskLabels!['work.update']!(args, inChat)) as Record<string, Record<string, string>> | undefined;
    const massage = async (title = 'Massage') => (await s.crud.dispatchers.bookingCreate({ title, slot_start_at: Date.now() - 2 * HOUR, slot_end_at: Date.now() - HOUR } as never)).booking.id;
    const confirm = (id: string) => ({ kind: 'booking', id, state: 'confirmed' });

    it('a bill or a booking, the day saying so by the item’s own name, and the card naming the day first', async () => {
      wipe(); const [acme, cut] = [await s.promise('Pay Acme Power'), await massage()];
      // Its words were another bill's.
      await record([{ title: 'Paid the City Water bill', outcome: 'done', reason: 'It was due', ...cite('commitment', acme) }, { title: 'Had my massage', outcome: 'done', ...cite('booking', cut) }, { title: 'Ran 5 km', outcome: 'done' }]);
      const day = approvalDayWords(s.today);
      for (const call of [back(acme), confirm(cut)]) {
        expect(await asked(call)).toBeNull(); expect(await labels(call)).toMatchObject({ corrects: { [s.today]: day } });
        expect(tier1CallDetails('work.update', call, await labels(call))!.args).toMatchObject({ 'Also corrects': `Your record of ${day}` });
      }
      expect(kept().sort()).toEqual(['Had my massage: done', 'Paid the City Water bill: done', 'Ran 5 km: done']);
      const told = vi.spyOn(s.storage.eventBus, 'emit');
      expect((await handler(back(acme))).result).toEqual({ updated: true, kind: 'commitment', id: acme, done: false, days_corrected: [s.today],
        next: 'It is open again as it was, and the record of each day in days_corrected says skipped now, not done: make no other call for it.' });
      // An open Today reads its day again.
      expect(told.mock.calls.filter(([event]) => (event as { collection?: string }).collection === 'episode')).toHaveLength(1);
      expect((await handler(confirm(cut))).result).toMatchObject({ updated: true, kind: 'booking', fields: ['state'], days_corrected: [s.today] });
      expect(s.state(acme)).toBe('pending'); expect(s.work.readBooking(cut)!.lifecycle_state).toBe('confirmed');
      expect(kept().sort()).toEqual(['Massage: skipped', 'Pay Acme Power: skipped', 'Ran 5 km: done']);
      expect(s.closing.doneOn({ collection: 'commitment', id: acme })).toEqual([]);
      // Why it was done is no reason it was not.
      const days = (s.storage.db.prepare('SELECT value FROM proactive_episodes').all() as { value: string }[]).map(({ value }) => JSON.parse(value) as { title: string });
      expect(days.find(({ title }) => title === 'Pay Acme Power')).not.toHaveProperty('reason');
    });

    it('every day that says so, on the day it was kept whatever clock reads it, and by the bill its email became', async () => {
      wipe(); const bill = await s.promise('Pay the council tax'); const far = s.closing.today('Pacific/Kiritimati');
      await createEpisodeRecordHandler(s.deps)({ day: far, time_zone: 'Pacific/Kiritimati', records: [{ title: 'Paid it', outcome: 'done', ...cite('commitment', bill) }] }, approved);
      await record([{ title: 'Paid it', outcome: 'done', ...cite('commitment', bill) }], s.ago(3));
      expect(Object.keys((await labels(back(bill)))!.corrects!)).toEqual([s.ago(3), far]);
      expect((await handler(back(bill))).result).toMatchObject({ days_corrected: [s.ago(3), far] }); expect(s.closing.doneOn({ collection: 'commitment', id: bill })).toEqual([]);
      s.mailed('mthing_heat', 'bill', { issuer: 'City Heat', due_at: s.today, state: 'issued' }); await record([{ title: 'Paid the heating', outcome: 'done', ...cite('mail_fact', 'mthing_heat') }]);
      expect((await handler(back(s.facts.read('mthing_heat')!.record!.id))).result).toMatchObject({ days_corrected: [s.today] }); expect(kept()).toContain('Pay City Heat: skipped');
    });

    it('a private one in the words its day had, so its name stays out of them', async () => {
      wipe(); const bill = await s.promise('Pay the fertility clinic'); hidden.add(bill); await record([{ title: 'Paid the bill', outcome: 'done', ...cite('commitment', bill) }]);
      await handler(back(bill)); expect(kept()).toEqual(['Paid the bill: skipped']);
    });

    it('not a task’s day, one booked again for another time, one no day keeps, or in a chat that may not record a day', async () => {
      wipe(); const [bill, cut, gone] = [await s.promise('Pay the broadband'), await massage('Physio'), await massage('Optician')];
      const task = (await s.crud.dispatchers.taskCreate({ title: 'Finish the report' } as never)).task.id;
      await record([{ title: 'Broadband', outcome: 'done', ...cite('commitment', bill) }, { title: 'Physio', outcome: 'done', ...cite('booking', cut) }, { title: 'Report', outcome: 'done', ...cite('task', task) }]);
      off.add(EPISODE_RECORD_OP_ID); expect(await labels(back(bill))).not.toHaveProperty('corrects');
      expect((await handler(back(bill))).result).not.toHaveProperty('days_corrected'); off.delete(EPISODE_RECORD_OP_ID);
      await update({ kind: 'booking', id: gone, state: 'completed' });
      for (const call of [{ kind: 'task', id: task, done: false }, { ...confirm(cut), starts_at: new Date(Date.now() + DAY).toISOString() }, confirm(gone)]) {
        expect(await labels(call)).not.toHaveProperty('corrects'); expect((await handler(call)).result).not.toHaveProperty('days_corrected');
      }
      expect(kept().every((one) => one.endsWith(': done'))).toBe(true); expect(kept()).toHaveLength(3);
    });

    it('nor for one that stays closed, whose day stands with it', async () => {
      wipe(); const b = await boiler('Attic boiler'); await record([{ title: 'Had it serviced', outcome: 'done', ...cite('commitment', b.reminders[0]!) }]);
      await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon); owners(b.id, { dates: { last_serviced_on: s.ago(30) } });
      expect(await handler(back(b.reminders[0]!))).toMatchObject({ ok: false, detail: expect.stringContaining('so it stays closed') }); expect(kept()).toEqual(['Had it serviced: done']);
    });

    it('nor without the owner’s own yes; and a day that cannot be written leaves the item open again', async () => {
      wipe(); const [cut, bill] = [await massage('Sauna'), await s.promise('Pay the gym')];
      await record([{ title: 'Sauna', outcome: 'done', ...cite('booking', cut) }, { title: 'Gym', outcome: 'done', ...cite('commitment', bill) }]);
      expect(await inputs().tier1AskLabels!['work.update']!(confirm(cut), member)).not.toHaveProperty('corrects');
      expect((await handler(confirm(cut), inChat)).result).not.toHaveProperty('days_corrected'); expect(kept()).toContain('Sauna: done');
      vi.spyOn(s.closing, 'takeBack').mockImplementation(() => { throw new Error('locked'); });
      expect((await handler(back(bill))).result).toEqual({ updated: true, kind: 'commitment', id: bill, done: false }); expect(s.state(bill)).toBe('pending');
    });
  });
});

describe('D-343 §10.64 — and by the app’s own Reopen, as by the chat’s call', () => {
  const app = { instance_id: 'phone', client_kind: 'webclient' };
  const methods = () => makeWorkEntityCrudHandlers(s.crud)!.handlers;
  const reopen = (id: string, client: Record<string, unknown> = app) => methods()['work_entity.commitment.reopen']({ id }, client as never);
  const close = (id: string, how: 'fulfill' | 'cancel' = 'fulfill') => methods()[`work_entity.commitment.${how}`]({ id }, app as never);
  const refused = async (id: string, client?: Record<string, unknown>) => { try { await reopen(id, client); } catch (error) { return (error as Error).message; } throw new Error('it opened'); };
  const kept = (day = s.today) => s.closing.recorded(day).map((one) => `${one.title}: ${one.outcome}`);

  it('a bill kept or cancelled, due as it was; pressed twice, it changes nothing more', async () => {
    const bill = await s.promise('Pay the window cleaner', { promised_for_at: Date.now() + 3 * DAY }); const before = s.work.readCommitment(bill)!;
    for (const how of ['fulfill', 'cancel'] as const) {
      await close(bill, how); const told = vi.spyOn(s.bus, 'emit'); const opened = await reopen(bill);
      expect(opened).toEqual({ entity: { _kind: 'commitment', ...s.work.readCommitment(bill)! } });
      expect(opened.entity).toMatchObject({ lifecycle_state: 'pending', due_status: before.due_status, promised_for_at: before.promised_for_at });
      expect(told).toHaveBeenCalled(); told.mockClear();
      expect(await reopen(bill)).toEqual(opened); expect(told).not.toHaveBeenCalled(); vi.restoreAllMocks();
    }
  });

  it('a boiler’s reminder with the boiler’s date, and the day that said it was done', async () => {
    const b = await boiler('Cottage boiler'); const [service] = b.reminders; const { last_serviced_on: was } = b.dates();
    await close(service!); await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon);
    await record([{ title: 'Had the cottage boiler serviced', outcome: 'done', ...cite('commitment', service!) }]);
    expect(await reopen(service!)).toMatchObject({ entity: { lifecycle_state: 'pending' }, days_corrected: [s.today] });
    expect(b.dates()).toEqual({ last_serviced_on: was }); expect(b.open()).toEqual([service]);
    expect(kept()).toContain(`${s.work.readCommitment(service!)!.statement}: skipped`); expect(kept()).not.toContain('Had the cottage boiler serviced: done');
    await pass(); expect(b.open()).toEqual([service]);
  });

  it('a private one’s name stays out of the day; a cancelled one never said it was done; a day that cannot be written stops nothing', async () => {
    const [clinic, club, rent] = [await s.promise('Pay the clinic'), await s.promise('Pay the club'), await s.promise('Pay the rent')]; hidden.add(clinic);
    await record([{ title: 'Paid a bill', outcome: 'done', ...cite('commitment', clinic) }, { title: 'Paid the rent', outcome: 'done', ...cite('commitment', rent) }]);
    expect(await reopen(clinic)).toMatchObject({ days_corrected: [s.today] }); expect(kept()).toContain('Paid a bill: skipped');
    await close(club, 'cancel'); const days = vi.spyOn(s.crud, 'takeBackDays'); expect(await reopen(club)).not.toHaveProperty('days_corrected'); expect(days).not.toHaveBeenCalled();
    days.mockImplementation(() => { throw new Error('locked'); });
    expect(await reopen(rent)).not.toHaveProperty('days_corrected'); expect(s.state(rent)).toBe('pending');
  });

  it('says why one stays closed, and what brings it back, in words for the owner', async () => {
    const b = await boiler('Loft boiler'); const [service] = b.reminders; const { last_serviced_on: was } = b.dates(); await close(service!);
    await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon); owners(b.id, { dates: { last_serviced_on: s.ago(30) } });
    expect(await refused(service!)).toBe(`“Last serviced on” of Loft boiler has changed since this was closed, so it stays closed. If that change was wrong, set it back to ${approvalDayWords(was!)} in Yours, and its reminder returns.`);
    expect(s.state(service!)).toBe('fulfilled');
    const quiet = await boiler('Shed boiler'); await close(quiet.reminders[0]!); owners(quiet.id, { rules: [{ ...yearly('service', 'Service boiler', 'last_serviced_on'), enabled: false }] });
    expect(await refused(quiet.reminders[0]!)).toBe('This reminder is turned off for Shed boiler, so it stays closed. Turn it on in Yours, then open it again.');
    const sold = await boiler('Old boiler'); await close(sold.reminders[0]!); owners(sold.id, { status: 'sold' });
    expect(await refused(sold.reminders[0]!)).toBe('Old boiler is no longer in use, so this stays closed.');
  });

  it('only from the owner’s own app, and only one Recued keeps itself', async () => {
    const bill = await s.promise('Pay the vet'); await close(bill);
    expect(await refused(bill, { instance_id: 'browser', client_kind: 'bridge' })).toBe('A paired webclient is required.');
    await expect(methods()['work_entity.commitment.reopen']({ id: bill, force: true } as never, app as never)).rejects.toThrow('provide only id');
    expect(await refused('nothing')).toContain('nothing'); expect(s.state(bill)).toBe('fulfilled');
    const read = s.work.readCommitment.bind(s.work);
    vi.spyOn(s.work, 'readCommitment').mockImplementation((id) => { const row = read(id); return row && id === bill ? { ...row, source_id: 'salesforce.task' } : row; });
    expect(await refused(bill)).toBe('This is kept by another app, so it is opened again there.');
  });
});

describe('D-343 §10.63 — what a call closes, by name', () => {
  it('for the chat’s later turns, a private one masked, and nothing for a call that closes nothing', async () => {
    const labels = (args: Record<string, unknown>) => buildChatToolRegistryInputs(s.deps).tier1AskLabels!['work.update']!(args, inChat) as Promise<Record<string, Record<string, string>> | undefined>;
    const bill = await s.promise('Pay the clinic'); const task = (await s.crud.dispatchers.taskCreate({ title: 'Book the dentist' } as never)).task.id;
    expect(await labels({ kind: 'commitment', id: bill, done: true })).toMatchObject({ closes: { [bill]: 'Pay the clinic' } });
    expect(await labels(back(bill))).toMatchObject({ reopens: { [bill]: 'Pay the clinic' } });
    expect(await labels({ kind: 'commitment', id: bill, state: 'cancelled' })).toMatchObject({ closes: { [bill]: 'Pay the clinic' } });
    expect(await labels({ kind: 'task', id: task, done: true })).toMatchObject({ closes: { [task]: 'Book the dentist' } });
    // A day's record too, its tasks with the rest.
    const day = { day: s.today, records: [{ title: 'Phoned them', outcome: 'done', ...cite('task', task) }, { title: 'Clinic', outcome: 'done', ...cite('commitment', bill) }] };
    expect(await buildChatToolRegistryInputs(s.deps).tier1AskLabels!['episode.record']!(day, inChat)).toMatchObject({ closes: { [task]: 'Book the dentist', [bill]: 'Pay the clinic' } });
    hidden.add(bill); expect((await labels({ kind: 'commitment', id: bill, done: true }))!.closes).toEqual({ [bill]: 'Reminder in Yours' }); hidden.delete(bill);
    for (const change of [{ kind: 'task', id: task, title: 'Book it' }, { kind: 'task', id: task, state: 'blocked' }]) {
      const given = await labels(change); expect(given).not.toHaveProperty('closes'); expect(given).not.toHaveProperty('reopens');
    }
  });

  it('titled for what it is, one or several', () => {
    expect(tier1CallTitle('work.update', back('c1'))).toBe('Reopen a commitment');
    expect(tier1CallTitle('work.update', { kind: 'task', id: 't1', done: false })).toBe('Reopen a task');
    expect(tier1CallsTitle('Reopen a task', 2)).toBe('Reopen 2 tasks');
    expect(tier1CallDetails('work.update', back('c1'), { id: { c1: 'Pay Acme Power' } })!.args).toEqual({ Commitment: 'c1' });
    // The wrong one opened and the right one closed under one approval: each says which it is.
    const both = tier1CallsDetails([{ tool: 'work.update', args: back('c1'), labels: { corrects: { '2027-01-12': 'Tue 12 Jan 2027' } } }, { tool: 'work.update', args: { kind: 'commitment', id: 'c2', done: true } }]);
    expect(both.each.map((one) => one.args)).toEqual([{ Commitment: 'c1', Done: 'No', 'Also corrects': 'Your record of Tue 12 Jan 2027' }, { Commitment: 'c2', Done: 'Yes' }]);
  });
});
