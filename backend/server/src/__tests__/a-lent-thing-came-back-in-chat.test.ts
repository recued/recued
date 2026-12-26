/** 2026-12-25 — "Ben brought the drill back", said in Chat. Only the thing's own page could record a return, so Today went on
 *  saying "Due back from Ben". Through the Yours service that keeps the loans, the real store and the chat's own tool. */
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { tier1CallDetails, tier1CallTitle, type Asset, type ExecutionSource, type YoursCommand } from '@recued/contracts';

import { ASSET_UPDATE_OP_ID, buildChatTier1Handlers, checkWorkUpdate, workAskLabels, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { createYoursService } from '../situations/yours-service.js';
import { createContactStore } from '../storage/contact-store.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';

const NOW = Date.parse('2026-12-25T18:00:00Z');
const PAGE: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' };
const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'owner' };
const member = { channel: 'chat', actor: 'contracted_user', chat_session_id: 'chat-2', user_id: 'member-1', contract_id: 'household-1' };
/** The owner's chat before they are asked (the check), and once they approved the call. */
const inChat = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner } as never;
const approved = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner, owner_approved: true } as never;
const memberChat = { channel: 'internal_function_call', session_id: 'sess-2', execution_source: member, owner_approved: true } as never;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });

const fixture = () => {
  const now = () => NOW; const timeZone = () => 'America/Los_Angeles';
  const db = new Database(':memory:'); ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(store);
  const contacts = createContactStore(db);
  const ben = contacts.upsertManual({ email: 'ben@example.test', name: 'Ben Ito' }, NOW);
  const resolver = createWorkEntityResolver(store);
  const dispatchers = createWorkEntityDispatchers({ store, resolver, now });
  const occurrences = createAssetOccurrenceService({ db, work: store, dispatchers, timeZone, now });
  const yours = createYoursService({ db, work: store, dispatchers, occurrences, situations: createSituationStore(db), contacts, now, timeZone, isVaultUnlocked: () => true });
  cleanups.push(async () => { await yours.stop(); db.close(); });
  const deps = {
    getWorkEntityCrudDeps: () => ({ store, resolver, dispatchers, lentThings: yours.lentThings }),
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: (_source: ExecutionSource, op?: string) => op === ASSET_UPDATE_OP_ID }),
    getContactStore: () => contacts, now,
  } as unknown as ChatToolHandlerDeps;
  const thing = (name: string, belongs_to?: string) => store.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name,
    ...(belongs_to ? { belongs_to, retirement: 'part' as const } : {}) }, NOW);
  const change = (command: YoursCommand) => yours.command(command, PAGE);
  return { db, store, deps, thing, change, yours, update: buildChatTier1Handlers(deps)['work.update']!,
    lend: async (id: string) => { const loan = `loan:${randomUUID()}`;
      await change({ action: 'asset.lend', id, request_id: loan, borrower_id: ben.contact_id!, due_on: '2026-12-24' }); return loan; },
    lendBooked: async (kit: Asset) => {
      const dates = { pickup_on: '2026-12-25', due_on: '2026-12-30' }; const booking = `booking:${randomUUID()}`;
      await change({ action: 'asset.reserve', id: kit.id, request_id: booking, borrower_id: ben.contact_id!, ...dates,
        kit_review_revision: yours.kitReservationReview({ asset_id: kit.id, asset_created_at: kit.created_at, ...dates }).revision });
      await change({ action: 'asset.reservation.checkout', id: kit.id, reservation_id: booking, expected_revision: 1 });
    },
    loan: (id: string) => db.prepare('SELECT closed_at, outcome FROM asset_loan WHERE asset_id=?').get(id) as { closed_at: number | null; outcome: string | null } };
};
const back = (id: string, returned: unknown = true) => ({ kind: 'asset', id, returned });
const refused = async (f: ReturnType<typeof fixture>, args: Record<string, unknown>, ctx = inChat) =>
  ((await checkWorkUpdate(f.deps, args, ctx)) as { detail?: string } | null)?.detail;

describe('a lent thing that came back, said in Chat', () => {
  it('is recorded as its page records it, on the owner’s yes, and the question names whom it is back from', async () => {
    const f = fixture(); const drill = f.thing('Cordless drill');
    await f.lend(drill.id);
    const args = back(drill.id);
    expect(await checkWorkUpdate(f.deps, args, inChat)).toBeNull();
    const labels = await workAskLabels(f.deps, args);
    expect(tier1CallTitle('work.update', args, labels)).toBe('Record that a lent thing is back');
    const { args: rows, labels: said } = tier1CallDetails('work.update', args, labels);
    expect(rows).toEqual({ Thing: drill.id, 'Back from': true });
    expect(said).toMatchObject({ Thing: { [drill.id]: 'Cordless drill' }, 'Back from': { true: 'Ben Ito' } });

    expect(await f.update(args, approved)).toMatchObject({ ok: true, result: { updated: true, name: 'Cordless drill', fields: ['returned'], back_from: 'Ben Ito' } });
    expect(f.loan(drill.id)).toEqual({ closed_at: NOW, outcome: 'returned' });
    expect(f.store.readAsset(drill.id)!.status).toBe('active');
    expect(f.store.assetLoan!(drill)).toBeUndefined();
    // Said twice, it is told that nothing is out, before anybody is asked.
    expect(await refused(f, args)).toBe('work.update: `Cordless drill` is not lent out, so there is no return to record');
  });

  it('a borrower who is no longer on file leaves no row, and one only marked as lent is back too', async () => {
    const f = fixture(); const ladder = f.thing('Ladder');
    f.store.writeAsset({ id: ladder.id, source_id: ladder.source_id, source: { kind: 'owner', ref: 'owner' }, status: 'lent' }, NOW);
    const labels = await workAskLabels(f.deps, back(ladder.id));
    expect(tier1CallDetails('work.update', back(ladder.id), labels).args).toEqual({ Thing: ladder.id });
    expect(await f.update(back(ladder.id), approved)).toMatchObject({ ok: true });
    expect(f.store.readAsset(ladder.id)!.status).toBe('active');
  });

  it('⛔ a kit goes to its page, where its parts are checked, and a part of one to the kit', async () => {
    const f = fixture(); const kit = f.thing('Camera kit'); const lens = f.thing('Lens', kit.id);
    await f.lend(kit.id);
    expect(await refused(f, back(kit.id))).toContain('`Camera kit` has parts, and its return is recorded with a check that each is back');
    expect(f.loan(kit.id).closed_at).toBeNull();
    // Handed over as it was, the lens is not known to be out; booked as a kit, it went out with it.
    expect(await refused(f, back(lens.id))).toContain('`Lens` is not lent out');
    const g = fixture(); const booked = g.thing('Camera kit'); const part = g.thing('Lens', booked.id);
    await g.lendBooked(booked);
    expect(await refused(g, back(part.id))).toBe('work.update: `Lens` went out as part of `Camera kit`, which has the loan: its return is recorded there');
    expect(await refused(g, back(booked.id))).toContain('`Camera kit` has parts');
  });

  it('⛔ alone, only `true`, and only on the owner’s own yes', async () => {
    const f = fixture(); const drill = f.thing('Cordless drill');
    await f.lend(drill.id);
    expect(await refused(f, { ...back(drill.id), title: 'Old drill' })).toContain('send `returned` alone');
    expect(await refused(f, back(drill.id, false))).toContain('`returned` is `true`');
    expect(await refused(f, back(drill.id), memberChat)).toContain('only the user records a return, with their own yes');
    expect((await f.update(back(drill.id), inChat) as { detail?: string }).detail).toContain('only the user records a return');
    expect(f.loan(drill.id).closed_at).toBeNull();
  });
});
