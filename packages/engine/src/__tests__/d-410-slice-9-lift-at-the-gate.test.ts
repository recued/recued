/** D-410 slice 9 — the owner's lift, at the catalog gate (§3.4, 9; §3.6; ruling 11).
 *
 *  Unlifted, a Pay out asks every time with nothing standing in: a trigger's pre-approval does not. Lifted, a payout the
 *  lift opens no longer asks every time, so the op's own rules decide it, and here the pre-approval stands in. What the
 *  lift does not open still asks every time; a call its record contradicts is refused before the lift is read; and
 *  inside an AI automation the cell decides what it opened. The ledger and the record ledger are the host's; here they
 *  answer what each case needs, and the pure decision has its own tests (`d-410-slice-9-lifts.test.ts`). */
import { describe, expect, it, vi } from 'vitest';
import {
  opLiftTermsHash,
  type ExecutionSource, type GatewayCallAudit, type IngredientManifest, type LedgerRecordRef, type NewPayoutLedgerEntry,
  type OpTermDeclaration, type PayoutLedgerHooks, type PayoutLiftFacts, type PayoutLiftQuery,
} from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'acme/payouts';
const OP_ID = `${SLUG}.pay`;
const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'bill_id' },
    read: { op: 'bill.get', args: { id: 'bill_id' }, fields: { counterparty: 'payee', due: 'due', state: 'status' },
      due_unit: 'minor', currency_code: 'USD', done: ['paid'] },
  },
};
const manifestWith = (terms: readonly OpTermDeclaration[]) => ({
  slug: SLUG, name: 'Payouts', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
  operations: {
    pay: { operation_id: OP_ID, risk_tier: 'write', approval: 'ask', groups: ['pay'], terms },
    'bill.get': { operation_id: `${SLUG}.bill.get`, risk_tier: 'read', approval: 'never', groups: ['bills'] },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' }, executes: {
    pay: { kind: 'rest', method: 'POST', path_template: '/payouts' },
    'bill.get': { kind: 'rest', method: 'GET', path_template: '/bills/{{id}}' },
  } } },
} as unknown as IngredientManifest);
/** A payout that names what it pays but reads no record of it (as Stripe's and Adyen's do): nothing can vouch. */
const PAY_UNREAD: OpTermDeclaration = { ...PAY_OUT, settles: { record: 'order', from: { arg: 'bill_id' } } };

const KNOWN: PayoutLiftFacts = {
  approved_at: 1_000, differs_since: false, settings_changed_since: false, settings_changed_by_owner_only: false,
  payee: { day: 0n, month: 0n, approved_day: 20_000n, approved_month: 50_000n },
  automation: { day: 0n, month: 0n, approved_day: 20_000n, approved_month: 50_000n },
};
const GOOD = { bill_id: 'b1', payee: 'acct_ana', amount: 12_500 };
const schedule = { channel: 'schedule', actor: 'system', schedule_id: 'sch_1' } as unknown as ExecutionSource;
const ALL_AUTO = ['auto', 'auto', 'auto', 'auto', 'auto'];
const automation = (grid: Record<string, unknown>, auto_on = true): ExecutionSource => ({
  channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'acme/desk',
  ai_automation: { automation_id: 'dsh_desk', case_id: 'case_1', incident_rank: 'routine', grid, ...(auto_on ? { auto_on: true } : {}) },
} as ExecutionSource);

interface Run {
  readonly lift?: { readonly level: 'known' | 'vouched'; readonly on: 'evidence' | 'owner_word'; readonly terms_hash?: string };
  readonly facts?: PayoutLiftFacts;
  readonly unwatchedRecord?: boolean;
  readonly source?: ExecutionSource;
  readonly args?: Record<string, unknown>;
  readonly approvedResume?: boolean;
  readonly terms?: readonly OpTermDeclaration[];
  /** D-410 slice 9, part 2 — the op's proof stands (`opProven`), for the terms the gate reads. */
  readonly proven?: boolean;
}

const run = async (r: Run) => {
  const source = r.source ?? schedule;
  const sent: string[] = [];
  const executor = vi.fn<IngredientExecutor>(async (_slug, input) => {
    const text = JSON.stringify(input);
    sent.push(text.includes('/bills/') ? 'read the bill' : 'paid');
    return text.includes('/bills/') ? { payee: 'acct_ana', due: 12_500, status: 'open' } : { ok: true };
  });
  const kept: NewPayoutLedgerEntry[] = [];
  const asked: PayoutLiftQuery[] = [];
  const records: LedgerRecordRef[] = [];
  const audits: GatewayCallAudit[] = [];
  const ledger: PayoutLedgerHooks = {
    forRecord: () => [], record: (entry) => { kept.push(entry); return `pay_${kept.length}`; }, markFailed: () => undefined,
    liftFacts: (query) => { asked.push(query); return r.facts ?? KNOWN; },
  };
  const row = r.lift === undefined ? undefined : {
    segments: [SLUG, OP_ID],
    value: { lift: r.lift.level, lift_on: r.lift.on, lift_terms_hash: r.lift.terms_hash ?? opLiftTermsHash(r.terms ?? [PAY_OUT]),
      op_hash: 'h' },
  };
  const ctx = {
    recipe: { recipe_id: 'r1' }, stores: {}, ingredientExecutor: executor, execution_source: source, actor: source.actor,
    connectionProfileResolver: () => ({ allowed_operations: ['pay', 'bill.get'] }),
    contractScan: (scope: string, prefix: readonly string[]) =>
      scope === 'owner_operation' && row !== undefined && prefix[0] === SLUG && (prefix[1] === undefined || prefix[1] === OP_ID) ? [row] : [],
    payoutLedger: ledger,
    recordFromUnwatchedRun: (record: LedgerRecordRef) => { records.push(record); return r.unwatchedRecord === true; },
    ...(r.proven !== undefined ? { opProven: (ingredient: string, operation: string, terms_hash: string) => r.proven === true
      && ingredient === SLUG && operation === OP_ID && terms_hash === opLiftTermsHash(r.terms ?? [PAY_OUT]) } : {}),
    // A trigger's pre-approval, which stands in only for what does not ask every time.
    triggerPreapprovals: { admit: () => 'pre_1' },
    onGatewayCall: (audit: GatewayCallAudit) => { audits.push(audit); },
  } as unknown as ExecutionContext;
  const stepMeta = r.approvedResume === true
    ? { step_id: 's', preflight_admitted: true,
        preflight_approved_target: { ingredient_slug: SLUG, operation_id: OP_ID, connection_name: 'acct' } }
    : { step_id: 's' };
  try {
    await runCatalogOperation(ctx, manifestWith(r.terms ?? [PAY_OUT]), SLUG, { operation: 'pay', args: r.args ?? GOOD, connection: 'acct' }, 'acct', undefined,
      undefined, stepMeta as never);
    return { outcome: 'ran', sent, kept, asked, records, audits,
      success: audits.find((a) => a.outcome === 'success' && a.operation_id === OP_ID) };
  } catch (error) {
    const code = (error as { code?: string; name?: string }).code ?? (error as { name?: string }).name ?? 'error';
    return { outcome: code, message: (error as Error).message, sent, kept, asked, records, audits, success: undefined };
  }
};

const ASKED = /PreflightRequired|PREFLIGHT/;

describe('D-410 slice 9 — the owner\'s lift at the gate', () => {
  it('unlifted, a payout asks every time: a pre-approval does not stand in', async () => {
    const out = await run({});
    expect(out.outcome).toMatch(ASKED);
    expect(out.sent).toEqual(['read the bill']);
  });

  it('lifted for what is known, a payout to a payee the owner approved before goes, on the owner\'s word', async () => {
    const out = await run({ lift: { level: 'known', on: 'owner_word' } });
    expect(out.outcome).toBe('ran');
    expect(out.sent).toEqual(['read the bill', 'paid']);
    expect(out.success?.lift).toEqual({ opened: true, as: 'known', on: 'owner_word',
      because: 'a payee you approved before, within the most you approved' });
    // What it read: the payee at this connection, in the call's currency; the bill, as the record ledger keys it.
    expect(out.asked).toEqual([expect.objectContaining({ term: 'pay_out', catalog_slug: SLUG, connection: 'acct',
      payee_key: 'id:acct_ana', currency: 'USD' })]);
    expect(out.records).toEqual([{ kind: 'op', catalog_slug: SLUG, resource: 'bill', connection: 'acct', id: 'b1' }]);
    // It ran without the owner's approval, so it teaches the first lift nothing.
    expect(out.kept).toEqual([expect.not.objectContaining({ approved_by_owner: true })]);
  });

  it('what the first lift does not open still asks every time', async () => {
    const fresh = await run({ lift: { level: 'known', on: 'owner_word' }, facts: { ...KNOWN, approved_at: undefined } });
    expect(fresh.outcome).toMatch(ASKED);
    const past = await run({ lift: { level: 'known', on: 'owner_word' }, facts: { ...KNOWN, payee: { ...KNOWN.payee, day: 10_000n } } });
    expect(past.outcome).toMatch(ASKED);
    const unwatched = await run({ lift: { level: 'known', on: 'owner_word' }, unwatchedRecord: true });
    expect(unwatched.outcome).toMatch(ASKED);
    for (const out of [fresh, past, unwatched]) expect(out.sent).toEqual(['read the bill']);
  });

  it('the second lift opens a new payee the bill names', async () => {
    const out = await run({ lift: { level: 'vouched', on: 'owner_word' }, facts: { ...KNOWN, approved_at: undefined } });
    expect(out.outcome).toBe('ran');
    expect(out.success?.lift).toMatchObject({ opened: true, as: 'vouched', on: 'owner_word' });
  });

  it('a lift for another declaration, or chosen on evidence with nothing proven, opens nothing', async () => {
    const stale = await run({ lift: { level: 'known', on: 'owner_word', terms_hash: opLiftTermsHash([]) } });
    expect(stale.outcome).toMatch(ASKED);
    const unproven = await run({ lift: { level: 'known', on: 'evidence' } });
    expect(unproven.outcome).toMatch(ASKED);
  });

  it('a call its bill contradicts is refused before the lift is read', async () => {
    const out = await run({ lift: { level: 'vouched', on: 'owner_word' }, args: { ...GOOD, payee: 'acct_mallory' } });
    expect(out.outcome).toBe('REFUSED_BY_RECORD');
    expect(out.asked).toEqual([]);
  });

  it('an approved payout is kept as the owner\'s: what the first lift knows a payee by', async () => {
    const out = await run({ approvedResume: true });
    expect(out.outcome).toBe('ran');
    expect(out.kept).toEqual([expect.objectContaining({ payee_key: 'id:acct_ana', approved_by_owner: true })]);
  });

  it('inside an AI automation the cell decides what the lift opened: Custom Auto runs it, a preset still asks', async () => {
    const custom = automation({ preset: 'custom', cells: { routine: ALL_AUTO, normal: ALL_AUTO, important: ALL_AUTO, critical: ALL_AUTO } });
    const unlifted = await run({ source: custom });
    expect(unlifted.outcome).toMatch(ASKED);
    const lifted = await run({ source: custom, lift: { level: 'known', on: 'owner_word' } });
    expect(lifted.outcome).toBe('ran');
    // The automation's sums were read too.
    expect(lifted.asked).toEqual([expect.objectContaining({ automation_id: 'dsh_desk' })]);
    const balanced = await run({ source: automation({ preset: 'balanced' }), lift: { level: 'known', on: 'owner_word' } });
    expect(balanced.outcome).toMatch(ASKED);
  });

  it('a payout that reads no record: the first lift opens a known payee; nothing vouches for a new one', async () => {
    const known = await run({ terms: [PAY_UNREAD], lift: { level: 'known', on: 'owner_word' } });
    expect(known.outcome).toBe('ran');
    expect(known.sent).toEqual(['paid']);
    // A row that holds the second lift for it (the owner's page never offers one) still opens no new payee.
    const fresh = await run({ terms: [PAY_UNREAD], lift: { level: 'vouched', on: 'owner_word' }, facts: { ...KNOWN, approved_at: undefined } });
    expect(fresh.outcome).toMatch(ASKED);
  });

  it('part 2: a lift chosen on evidence opens only while the op is proven; any lift then runs on evidence', async () => {
    const proven = await run({ lift: { level: 'known', on: 'evidence' }, proven: true });
    expect(proven.outcome).toBe('ran');
    expect(proven.success?.lift).toMatchObject({ opened: true, as: 'known', on: 'evidence' });
    expect((await run({ lift: { level: 'known', on: 'evidence' }, proven: false })).outcome).toMatch(ASKED);
    // Lifted on the owner's word, a proven op's action runs on evidence: the log says which.
    const word = await run({ lift: { level: 'known', on: 'owner_word' }, proven: true });
    expect(word.success?.lift).toMatchObject({ opened: true, on: 'evidence' });
    expect((await run({ lift: { level: 'known', on: 'owner_word' }, proven: false })).success?.lift)
      .toMatchObject({ opened: true, on: 'owner_word' });
  });
});


describe('D-410 slice 12e, its fourth part — an op whose term holds for only some calls, at the owner\'s lift', () => {
  // Rental Book's contract update is the one op Recued declares so (`when_any`), and nothing of it can be lifted; the same
  // shape on a payout here. The lift is read with every term the op declares, as it was stamped and as the owner's page
  // reads the op: a call the condition does not hold for is decided by its payout alone, and still opens nothing.
  const SIGNED: OpTermDeclaration = { term: 'accept_or_sign', record: { from: [{ arg: 'bill_id' }] }, when_any: [{ arg: 'signature' }] };

  it('a lift stamped before the op declared it opens nothing, and nor does one stamped since: Accept or sign is not lifted', async () => {
    const before = await run({ terms: [PAY_OUT, SIGNED], lift: { level: 'known', on: 'owner_word', terms_hash: opLiftTermsHash([PAY_OUT]) } });
    expect(before.outcome).toMatch(ASKED);
    const since = await run({ terms: [PAY_OUT, SIGNED], lift: { level: 'known', on: 'owner_word' } });
    expect(since.outcome).toMatch(ASKED);
    // The payout alone, lifted, runs: what keeps these asking is the term declared beside it.
    expect((await run({ lift: { level: 'known', on: 'owner_word' } })).outcome).toBe('ran');
  });
});
