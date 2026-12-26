/**
 * D-343 §10.62 (2026-12-24; the owner: "look into those two still go wrong now and then") — "Had the boiler serviced" closes
 * its reminder, and the boiler's own date moves with it at once, not at the next minute's pass. Until then the chat read the
 * old service date and asked for a second yes to set the one the first had just kept (1 of 8 evenings live).
 *
 * ⛔ THROUGH THE SERVER'S OWN STORAGE, APP AND COLLECTION CONTEXTS: a harness that wires the hook itself shows nothing of them.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorkUpdateHandler } from '../chat-tool-handlers.js';
import { handleWorkEntityCommitmentClose } from '../work-entity-crud-handler.js';
import { approved, composedOwnerDay, inChat, yearly } from './helpers/composed-owner-day.js';

describe('D-343 §10.62 — the owner’s close of a thing’s reminder moves its date at once', () => {
  let s: Awaited<ReturnType<typeof composedOwnerDay>>; let dir: string;
  beforeAll(async () => { dir = mkdtempSync(join(tmpdir(), 'recued-owner-close-')); s = await composedOwnerDay(dir); }, 60_000);
  afterAll(() => { s?.storage.db.close(); rmSync(dir, { recursive: true, force: true }); });
  afterEach(() => { vi.restoreAllMocks(); });
  const boiler = () => s.thing('Boiler', [yearly('service', 'Service boiler', 'last_serviced_on')]);
  const soon = { timeout: 2_000 };

  it('from an approved chat, so its date sent after it is nothing to ask about', async () => {
    const b = await boiler(); const [reminder] = b.reminders;
    expect(s.state(reminder!)).toBe('pending'); expect(b.dates()).toEqual({ last_serviced_on: s.ago(350) });
    expect(await createWorkUpdateHandler(s.deps)({ kind: 'commitment', id: reminder, done: true }, approved)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(b.dates()).toEqual({ last_serviced_on: s.today }), soon);
    // The call the chat made next, before the minute's pass: refused before the owner is asked.
    expect(await createWorkUpdateHandler(s.deps, true)({ kind: 'asset', id: b.id, dates: { last_serviced_on: s.today } }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('already says that, so nothing would change') });
  });

  it('to the day they say it was done, and from Today’s Done', async () => {
    const [monday, today] = [await boiler(), await boiler()];
    expect(await createWorkUpdateHandler(s.deps)({ kind: 'commitment', id: monday.reminders[0], done: true, done_on: s.ago(3) }, approved)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(monday.dates()).toEqual({ last_serviced_on: s.ago(3) }), soon);
    await handleWorkEntityCommitmentClose(s.crud, { id: today.reminders[0]! }, 'fulfilled', true);
    await vi.waitFor(() => expect(today.dates()).toEqual({ last_serviced_on: s.today }), soon);
  });

  it('two of one thing closed at once each move their own', async () => {
    const both = await s.thing('Water softener', [yearly('salt', 'Refill salt', 'last_refilled_on'), yearly('filter', 'Replace filter', 'last_replaced_on')]);
    await Promise.all(both.reminders.map((id) => handleWorkEntityCommitmentClose(s.crud, { id }, 'fulfilled', true)));
    await vi.waitFor(() => expect(both.dates()).toEqual({ last_refilled_on: s.today, last_replaced_on: s.today }), soon);
  });

  it('not for one the owner did not close, nor for a promise or an occasion’s reminder, whose others stay open', async () => {
    const b = await boiler(); const bill = await s.promise('Pay the Acme Power bill'); const [present, flowers] = [await s.promise('Buy a present'), await s.promise('Buy flowers')];
    for (const id of [present, flowers]) s.rows.ensure({ id: `occasion-${id}`, asset_id: 'mum-birthday', subject_kind: 'occasion', rule_id: id, cycle: '2026', commitment_id: id,
      question: false, trigger_kind: 'rule', created_at: Date.now() });
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {}); const moved = vi.spyOn(s.collection.assetOccurrences!, 'reconcileClosed');
    await handleWorkEntityCommitmentClose(s.crud, { id: b.reminders[0]! }, 'fulfilled');
    expect(moved).not.toHaveBeenCalled();
    for (const id of [bill, present]) await handleWorkEntityCommitmentClose(s.crud, { id }, 'fulfilled', true);
    await new Promise((done) => setTimeout(done, 100));
    expect(b.dates()).toEqual({ last_serviced_on: s.ago(350) });
    expect([bill, present, flowers].map(s.state)).toEqual(['fulfilled', 'fulfilled', 'pending']);
    expect(warned).not.toHaveBeenCalled();
  });

  it('a failure costs the close nothing, and the minute’s pass moves the date', async () => {
    const b = await boiler(); const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const write = vi.spyOn(s.work, 'writeAsset').mockImplementationOnce(() => { throw new Error('busy'); });
    expect(await createWorkUpdateHandler(s.deps)({ kind: 'commitment', id: b.reminders[0], done: true }, approved)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(warned).toHaveBeenCalledWith(expect.stringContaining('the minute service will retry'), expect.any(Error)), soon);
    expect(s.state(b.reminders[0]!)).toBe('fulfilled'); expect(b.dates()).toEqual({ last_serviced_on: s.ago(350) });
    write.mockRestore();
    await s.collection.assetOccurrences!.tick();
    expect(b.dates()).toEqual({ last_serviced_on: s.today });
  });
});
