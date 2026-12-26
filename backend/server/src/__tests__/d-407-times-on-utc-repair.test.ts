/** D-407 slice 2 (2026-12-24) — the appointments a chat or an AI app kept on UTC go to the owner's own clock, once, and
 *  the owner is told. Over the real occasion store, the repairs ledger and the real calendar sync, with a recording
 *  calendar in place of the owner's. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { occasionTimeOn, type Occasion, type OccasionInput } from '@recued/contracts';

import { createOccasionCalendarSync, holdAdoptedEvent, occasionEventFields, type OccasionEventFields, type StoredEvent } from '../situations/occasion-calendar-sync.js';
import { OCCASION_TIMES_ON_UTC_REPAIR_ID, occasionTimesOnUtcNotice, repairOccasionTimesOnUtc, runOccasionTimesOnUtcRepairAtBoot,
  type OccasionTimesOnUtcSummary } from '../situations/occasion-times-on-utc.js';
import { createDataRepairLedger } from '../storage/data-repair-ledger.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });
const MADE = Date.parse('2026-12-20T09:00:00Z');
const NOW = Date.parse('2026-12-24T09:00:00Z');
/** An appointment as an approved run kept it: "at eight", on UTC. */
const kept = (patch: Partial<OccasionInput> = {}): OccasionInput => ({ title: 'Counselling', month_day: '06-15', source_next_on: '2027-06-15', people: [],
  muted: false, rules: [], time: '08:00', time_zone: 'UTC', ...patch });

const world = (zone = 'Europe/Dublin') => {
  const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
  const history = createProactiveHistoryStore(db, createProactiveProposalStore(db));
  const ledger = createDataRepairLedger(db); let clock = NOW;
  const deps = { db, ledger, history, timeZone: () => zone, now: () => clock };
  return { db, history, ledger, deps, later: (ms: number) => { clock += ms; },
    zones: () => Object.fromEntries(history.occasions().map(row => [row.title, [row.time, row.time_zone]])) };
};
const instant = (occasion: Occasion | null): string => new Date(occasionTimeOn(occasion!, occasion!.source_next_on!)!).toISOString();

describe('the times kept on UTC', () => {
  it('⛔ "at eight" is at eight on the owner\'s own clock again: it read 09:00 in a Dublin summer', () => {
    const { history, deps, ledger } = world(); const { id } = history.saveOccasion(kept(), MADE);
    expect(instant(history.occasion(id))).toBe('2027-06-15T08:00:00.000Z');
    expect(repairOccasionTimesOnUtc(deps)).toEqual({ zone: 'Europe/Dublin', moved: [{ id, title: 'Counselling', time: '08:00' }], left: [] });
    expect(history.occasion(id)).toMatchObject({ time: '08:00', time_zone: 'Europe/Dublin', source_next_on: '2027-06-15', created_at: MADE });
    expect(instant(history.occasion(id))).toBe('2027-06-15T07:00:00.000Z');
    expect(ledger.get(OCCASION_TIMES_ON_UTC_REPAIR_ID)).toMatchObject({ applied_at: NOW, noticed_at: null });
  });
  it('⛔ one changed since stays: an owner in New York had moved its event to where it belongs, and it followed as 13:00 UTC', () => {
    const { history, deps } = world('America/New_York'); const made = history.saveOccasion(kept(), MADE);
    history.saveOccasion({ ...made, time: '13:00' }, MADE + 60_000);
    expect(repairOccasionTimesOnUtc(deps)).toEqual({ zone: 'America/New_York', moved: [], left: [{ id: made.id, title: 'Counselling', time: '13:00' }] });
    expect(history.occasion(made.id)).toMatchObject({ time: '13:00', time_zone: 'UTC', updated_at: MADE + 60_000 });
  });
  it('leaves what is not the owner\'s own time on UTC, and what is over, and says nothing of them', () => {
    const { db, history, deps, zones } = world();
    history.saveOccasion(kept({ title: 'On its own zone', time_zone: 'America/Chicago' }), MADE);
    const { time: _time, time_zone: _zone, ...day } = kept({ title: 'A whole day' }); history.saveOccasion(day, MADE);
    history.saveOccasion(kept({ title: 'From a calendar', source: { collection: 'calendar_event', id: 'x' } as unknown as NonNullable<OccasionInput['source']> }), MADE);
    history.saveOccasion(kept({ title: 'Over', month_day: '12-01', source_next_on: '2026-12-01' }), MADE);
    const invite = history.saveOccasion(kept({ title: 'A clinic\'s invite' }), MADE);
    holdAdoptedEvent(db, { occasion_id: invite.id, cycle: '2027-06-15', slug: 'work', calendar_id: 'primary', name: 'Work', source_id: 'event-1',
      fields: occasionEventFields(invite, '2027-06-15', 'Europe/Dublin'), adopted: { made: true }, at: MADE });
    const before = zones();
    expect(repairOccasionTimesOnUtc(deps)).toEqual({ zone: 'Europe/Dublin', moved: [], left: [] });
    expect(zones()).toEqual(before);
  });
  it('takes the ones that come back: a yearly one, and one waiting for its owner to say when the next is', () => {
    const { history, deps, zones } = world();
    const { source_next_on: _on, ...yearly } = kept({ title: 'Yearly check' }); history.saveOccasion(yearly, MADE);
    history.saveOccasion(kept({ title: 'Physio', month_day: '12-22', source_next_on: '2026-12-22', after_each: true }), MADE);
    expect(repairOccasionTimesOnUtc(deps)?.moved.map(row => row.title).sort()).toEqual(['Physio', 'Yearly check']);
    expect(zones()).toEqual({ Physio: ['08:00', 'Europe/Dublin'], 'Yearly check': ['08:00', 'Europe/Dublin'] });
  });
  it('⛔ once: one the owner puts on UTC afterwards is theirs', () => {
    const { history, deps, zones } = world(); expect(repairOccasionTimesOnUtc(deps)).toMatchObject({ moved: [], left: [] });
    history.saveOccasion(kept({ title: 'A call, at 15:00 UTC', time: '15:00' }), NOW);
    expect(repairOccasionTimesOnUtc(deps)).toBeNull();
    expect(zones()).toEqual({ 'A call, at 15:00 UTC': ['15:00', 'UTC'] });
  });
  it.each(['UTC', 'Atlantic/Reykjavik'])('an owner whose clock reads as UTC all year (%s) has nothing to put right', (zone) => {
    const { history, deps, zones } = world(zone); history.saveOccasion(kept(), MADE);
    expect(repairOccasionTimesOnUtc(deps)).toEqual({ zone, moved: [], left: [] });
    expect(zones()).toEqual({ Counselling: ['08:00', 'UTC'] });
  });
  it('⛔ takes every one, past the first page, and one that cannot be saved holds up no other', () => {
    const { db, history, deps } = world();
    for (let i = 0; i < 230; i += 1) history.saveOccasion(kept({ title: `Session ${String(i)}` }), MADE);
    const odd = history.saveOccasion(kept({ title: 'Odd' }), MADE);
    db.prepare('UPDATE proactive_occasions SET value=? WHERE id=?').run(JSON.stringify({ ...odd, sphere: 'elsewhere' }), odd.id);
    const done = repairOccasionTimesOnUtc(deps)!;
    expect(done.moved).toHaveLength(230); expect(done.left).toEqual([{ id: odd.id, title: 'Odd', time: '08:00' }]);
    expect(history.occasions(500).filter(row => row.time_zone === 'UTC').map(row => row.title)).toEqual(['Odd']);
  });
  it('⛔ its event in the owner\'s calendar goes to the right hour with it', async () => {
    const { db, history, deps } = world(); const events = new Map<string, OccasionEventFields>(); let made = 0;
    const sync = createOccasionCalendarSync({ db, timeZone: deps.timeZone, now: deps.now, save: input => history.saveOccasion(input, NOW),
      choice: () => ({ slug: 'me', calendar_id: 'primary', name: 'Personal' }), dropsPrivate: () => undefined,
      writer: { async create(_choice, _id, fields) { made += 1; events.set(`event-${String(made)}`, fields); return { source_id: `event-${String(made)}`, marked_private: false }; },
        async update() { return { marked_private: false }; }, async remove(_slug, source_id) { events.delete(source_id); },
        stored: (_slug, source_id): StoredEvent | undefined => { const event = events.get(source_id); return event && { ...event, status: 'confirmed' }; },
        async gone(_slug, _calendar, source_id) { return !events.has(source_id); }, noAlert: () => null } });
    const starts = () => [...events.values()].map(event => [new Date(event.start_at).toISOString(), event.timezone]);
    history.saveOccasion(kept({ in_calendar: true }), MADE); await sync.sync(history.occasions(), '2026-12-24');
    expect(starts()).toEqual([['2027-06-15T08:00:00.000Z', 'UTC']]);
    repairOccasionTimesOnUtc(deps); await sync.sync(history.occasions(), '2026-12-24');
    expect(starts()).toEqual([['2027-06-15T07:00:00.000Z', 'Europe/Dublin']]);
  });
});

describe('the owner is told once, at boot', () => {
  const boot = (w: ReturnType<typeof world>, fail = false) => {
    const logActivity = vi.fn(async () => { if (fail) throw new Error('disk full'); }); const notify = vi.fn(async () => ({}) as never);
    return { logActivity, notify, run: () => runOccasionTimesOnUtcRepairAtBoot({ ...w.deps, auditLog: { logActivity } as never, notifier: { notify } as never }) };
  };
  it('names what moved and what it left, keeps it in the history under one id, and says it once', async () => {
    const w = world(); w.history.saveOccasion(kept(), MADE); const physio = w.history.saveOccasion(kept({ title: 'Physio' }), MADE);
    w.history.saveOccasion({ ...physio, time: '07:00' }, MADE + 1); const { run, logActivity, notify } = boot(w);
    await expect(run()).resolves.toEqual({ applied: true, moved: 1, left: 1, noticed: true });
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ activity_id: `data-repair:${OCCASION_TIMES_ON_UTC_REPAIR_ID}`, action: 'notification_fired', timestamp: NOW }));
    expect(notify).toHaveBeenCalledWith({ title: '1 appointment is back on your own clock', text: 'An appointment added in Chat or by an AI app had its time kept on UTC, '
      + 'not on your own clock (Europe/Dublin), so it could show, and alert you, at the wrong hour.\n\nThis one now says the time you gave:\n• “Counselling” at 08:00\n\n'
      + 'This one was changed since, so Recued left it on UTC. If a time is wrong, open the occasion in Yours, clear its time and save, then set the time again:\n• “Physio” at 07:00 UTC' },
    undefined, { persisted_activity_id: `data-repair:${OCCASION_TIMES_ON_UTC_REPAIR_ID}` });
    await expect(run()).resolves.toEqual({ applied: false, moved: 1, left: 1, noticed: false }); expect(notify).toHaveBeenCalledTimes(1);
  });
  it('⛔ a boot that dies before the history row keeps the times moved, and tells the owner at the next', async () => {
    const w = world(); const { id } = w.history.saveOccasion(kept(), MADE);
    await expect(boot(w, true).run()).rejects.toThrow('disk full'); expect(w.history.occasion(id)?.time_zone).toBe('Europe/Dublin');
    const next = boot(w); await expect(next.run()).resolves.toEqual({ applied: false, moved: 1, left: 0, noticed: true }); expect(next.notify).toHaveBeenCalledTimes(1);
  });
  it('says nothing when there was nothing to put right, and does not ask again', async () => {
    const w = world(); const { run, logActivity, notify } = boot(w);
    await expect(run()).resolves.toEqual({ applied: true, moved: 0, left: 0, noticed: false }); expect(logActivity).not.toHaveBeenCalled(); expect(notify).not.toHaveBeenCalled();
    expect(w.ledger.get(OCCASION_TIMES_ON_UTC_REPAIR_ID)?.noticed_at).toBe(NOW);
  });
  it('lists 25 at most and counts the rest; with none moved it asks for a look', () => {
    const rows = Array.from({ length: 27 }, (_, i) => ({ id: String(i), title: `T${String(i)}`, time: '08:00' }));
    const summary: OccasionTimesOnUtcSummary = { zone: 'Europe/Dublin', moved: rows, left: [] };
    expect(occasionTimesOnUtcNotice(summary)).toMatchObject({ title: '27 appointments are back on your own clock', text: expect.stringMatching(/“T24” at 08:00\n• …and 2 more$/u) });
    expect(occasionTimesOnUtcNotice({ ...summary, moved: [], left: rows.slice(0, 2) })?.title).toBe('Check the time of 2 appointments');
  });
});
