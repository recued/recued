/** D-410 ruling 16, part 5c — a colleague's yes, at the catalog gate (§3.8).
 *
 *  A check whose evidence is a person asks one of the colleagues the owner names, and the call waits for their answer
 *  as for a peer's: the gate raises the hold with what the host must record (`person_approval`), never the owner's ask.
 *  Their yes vouches for this action alone, once, and the call then meets the op's own settings, so an op that asks
 *  every time still asks the owner; their no refuses it, as no answer in time does. It is asked last, so a call another
 *  check refuses is never put to them; outside a run, or with nobody to ask, it is refused. The gate keeps its own word on
 *  who answered: one of the people named, never the one the action is for. */
import { describe, expect, it, vi } from 'vitest';
import {
  OWNER_CHECK_SCOPE, isPreflightRequiredSignal, opLiftTermsHash,
  type ExecutionSource, type GatewayCallAudit, type IngredientManifest, type OpTermDeclaration,
  type OwnerCheckEvidenceHooks, type OwnerCheckInput, type OwnerCheckPersonAnswer, type OwnerCheckPersonHooks,
  type PayoutLedgerHooks, type PayoutLiftFacts,
} from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'acme/payouts';
const OP_ID = `${SLUG}.pay`;
const ERP = 'acme/erp';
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
const PAYOUTS = {
  slug: SLUG, name: 'Payouts', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
  operations: {
    pay: { operation_id: OP_ID, risk_tier: 'write', approval: 'ask', groups: ['pay'], terms: [PAY_OUT] },
    'bill.get': { operation_id: `${SLUG}.bill.get`, risk_tier: 'read', approval: 'never', groups: ['bills'] },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' }, executes: {
    pay: { kind: 'rest', method: 'POST', path_template: '/payouts' },
    'bill.get': { kind: 'rest', method: 'GET', path_template: '/bills/{{id}}' },
  } } },
} as unknown as IngredientManifest;
const ERP_PACK = {
  slug: ERP, name: 'ERP', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
  operations: { 'approval.get': { operation_id: `${ERP}.approval.get`, risk_tier: 'read', approval: 'never', groups: ['approvals'] } },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://erp.example.test', auth: { kind: 'none' }, executes: {
    'approval.get': { kind: 'rest', method: 'GET', path_template: '/approvals/{{reference}}' },
  } } },
} as unknown as IngredientManifest;

// The payee is a person with an address, so "nobody vouches for an action toward themselves" can be tried.
const PAYEE = 'ana@payee.test';
const GOOD = { bill_id: 'b1', payee: PAYEE, amount: 12_500 };
const BILL = { payee: PAYEE, due: 12_500, status: 'open' };
const BOSS: OwnerCheckInput = { check_id: 'boss', name: 'The boss\'s yes', source: { kind: 'person', from: ['boss@acme.test', 'cfo@acme.test'] } };
/** A check of another kind, which the colleague is asked after. */
const FINANCE: OwnerCheckInput = {
  check_id: 'finance', name: 'Finance\'s approval',
  source: { kind: 'op', ingredient_id: ERP, operation: 'approval.get', args: { reference: 'bill_id' }, connection: 'erp' },
  matches: [{ kind: 'same', call: 'payee', source: 'payee' }], evidence_id: 'id',
};
const KNOWN: PayoutLiftFacts = {
  approved_at: 1_000, differs_since: false, settings_changed_since: false, settings_changed_by_owner_only: false,
  payee: { day: 0n, month: 0n, approved_day: 20_000n, approved_month: 50_000n },
};
const schedule = { channel: 'schedule', actor: 'system', schedule_id: 'sch_1' } as unknown as ExecutionSource;

const evidenceLedger = () => {
  const held = new Map<string, string>();
  const hooks: OwnerCheckEvidenceHooks = {
    usedByAnother: ({ source, evidence_id, action }) => {
      const by = held.get(`${source}\u0000${evidence_id}`);
      return by !== undefined && by !== action;
    },
    claim: ({ source, evidence_id, action }) => {
      const key = `${source}\u0000${evidence_id}`;
      const by = held.get(key);
      if (by !== undefined && by !== action) return false;
      held.set(key, action);
      return true;
    },
  };
  return { held, hooks };
};

interface Run {
  readonly checks?: readonly OwnerCheckInput[];
  /** The host's answer for each check, by check id; absent: none was ever asked. A function: it is asked the input. */
  readonly answers?: Readonly<Record<string, OwnerCheckPersonAnswer>> | ((input: Parameters<OwnerCheckPersonHooks['answer']>[0]) => OwnerCheckPersonAnswer);
  /** null: no record of answers is wired. */
  readonly persons?: null;
  readonly run_id?: string | null;
  /** Ruling 22 — a call outside a run, held under this id (the owner's own conversation's). */
  readonly hold_id?: string;
  readonly lift?: { readonly level: 'known' | 'vouched'; readonly on: 'evidence' | 'owner_word' };
  readonly approval?: unknown;
  readonly ledger?: ReturnType<typeof evidenceLedger>;
}

const run = async (r: Run) => {
  const sent: string[] = [];
  const executor = vi.fn<IngredientExecutor>(async (_slug, input) => {
    const text = JSON.stringify(input);
    if (text.includes('/approvals/')) {
      sent.push('read the approval');
      return r.approval === undefined ? { id: 'ap_1', payee: PAYEE } : r.approval;
    }
    if (text.includes('/bills/')) { sent.push('read the bill'); return BILL; }
    sent.push('paid');
    return { ok: true };
  });
  const asked: Array<Parameters<OwnerCheckPersonHooks['answer']>[0]> = [];
  const persons: OwnerCheckPersonHooks = {
    answer: (input) => {
      asked.push(input);
      if (typeof r.answers === 'function') return r.answers(input);
      return r.answers?.[input.check_id] ?? { state: 'none' };
    },
  };
  const audits: GatewayCallAudit[] = [];
  const terms = [PAY_OUT];
  const rows = (r.checks ?? [BOSS]).map((check) => {
    const { check_id, ...value } = check;
    return { segments: [SLUG, OP_ID, check_id], value: { ...value, terms_hash: opLiftTermsHash(terms) } };
  });
  const lift = r.lift === undefined ? undefined : { segments: [SLUG, OP_ID], value: { lift: r.lift.level, lift_on: r.lift.on,
    lift_terms_hash: opLiftTermsHash(terms), op_hash: 'h' } };
  const payoutLedger: PayoutLedgerHooks = {
    forRecord: () => [], record: () => 'pay_1', markFailed: () => undefined, liftFacts: () => KNOWN,
  };
  const ledger = r.ledger ?? evidenceLedger();
  const runId = r.run_id === undefined ? 'run_1' : r.run_id;
  const ctx = {
    recipe: { recipe_id: 'r1' }, stores: {}, ingredientExecutor: executor, execution_source: schedule, actor: 'system',
    ...(runId !== null ? { run_id: runId } : {}),
    ...(r.hold_id !== undefined ? { ownerCheckHoldId: r.hold_id } : {}),
    manifestGetter: (slug: string) => (slug === ERP ? ERP_PACK : null),
    connectionProfileResolver: (name: string) => ({ allowed_operations: name === 'erp' ? ['approval.get'] : ['pay', 'bill.get'] }),
    contractScan: (scope: string, prefix: readonly string[]) => {
      if (scope === OWNER_CHECK_SCOPE && prefix[0] === SLUG && prefix[1] === OP_ID) return rows;
      if (scope === 'owner_operation' && lift !== undefined && prefix[0] === SLUG) return [lift];
      return [];
    },
    payoutLedger,
    recordFromUnwatchedRun: () => false,
    ownerCheckEvidence: ledger.hooks,
    ...(r.persons === null ? {} : { ownerCheckPersons: persons }),
    triggerPreapprovals: { admit: () => 'pre_1' },
    onGatewayCall: (audit: GatewayCallAudit) => { audits.push(audit); },
  } as unknown as ExecutionContext;
  try {
    await runCatalogOperation(ctx, PAYOUTS, SLUG, { operation: 'pay', args: GOOD, connection: 'acct' }, 'acct',
      undefined, undefined, { step_id: 's' } as never);
    return { outcome: 'ran', sent, asked, audits, ledger, error: undefined as unknown,
      success: audits.find((a) => a.outcome === 'success' && a.operation_id === OP_ID) };
  } catch (error) {
    const code = (error as { code?: string }).code ?? (error as { name?: string }).name ?? 'error';
    return { outcome: code, sent, asked, audits, ledger, error, success: undefined,
      refusal: (error as { op_term_refusal?: { cause: string; words: string; record: Record<string, unknown> } }).op_term_refusal };
  }
};

const holdOf = (error: unknown) => (isPreflightRequiredSignal(error) ? error.person_approval : undefined);

describe('D-410 ruling 16, part 5c — a colleague\'s yes at the gate', () => {
  it('with no answer yet, the call is held for the colleague, never put to the owner, and nothing is paid', async () => {
    const held = await run({});
    expect(held.outcome).toBe('PreflightRequiredSignal');
    // Recued's own check of the bill ran first, and nothing was paid.
    expect(held.sent).toEqual(['read the bill']);
    expect(holdOf(held.error)).toEqual({
      ingredient_id: SLUG, operation_id: OP_ID, connection_name: 'acct', check_id: 'boss', name: 'The boss\'s yes',
      from: ['boss@acme.test', 'cfo@acme.test'], within_hours: 24,
      action: expect.stringMatching(new RegExp(`^run_1\\|s\\|${SLUG}\\|pay\\|.+`)), counterparty: [PAYEE],
      // Part 5c-2 — the action in words for the colleague's email, from the op's terms alone.
      details: [
        { label: 'What', value: `Pay out: ${OP_ID}, in Payouts` },
        { label: 'To', value: PAYEE },
        { label: 'Amount', value: '125.00 USD' },
        { label: 'For', value: 'bill b1' },
        { label: 'Account', value: 'acct' },
      ],
    });
    // Its answer was looked for under the very action it holds.
    expect(held.asked).toEqual([{ ingredient_id: SLUG, operation_id: OP_ID, connection_name: 'acct', check_id: 'boss',
      action: holdOf(held.error)!.action }]);
    // An ask already open holds it the same way, and a check's own time is carried.
    const pending = await run({ checks: [{ ...BOSS, source: { kind: 'person', from: ['boss@acme.test'], within_hours: 48 } }],
      answers: { boss: { state: 'pending', ask_id: 'ask_1' } } });
    expect(holdOf(pending.error)).toMatchObject({ within_hours: 48, from: ['boss@acme.test'] });
    expect(pending.sent).toEqual(['read the bill']);
  });

  it('held before the lift: a lift the owner chose does not run the call past a colleague who has not answered', async () => {
    const lifted = await run({ lift: { level: 'known', on: 'owner_word' } });
    expect(holdOf(lifted.error)).toBeDefined();
    expect(lifted.sent).not.toContain('paid');
  });

  it('their yes vouches for this action, once; the op still asks the owner where it asks every time', async () => {
    const ledger = evidenceLedger();
    const yes = { boss: { state: 'yes', ask_id: 'ask_1', by: 'cfo@acme.test' } as const };
    // Unlifted, Pay out asks every time: the colleague's yes leads to the owner's own ask, not past it.
    const asks = await run({ answers: yes, ledger });
    expect(asks.outcome).toBe('PreflightRequiredSignal');
    expect(holdOf(asks.error)).toBeUndefined();
    expect(asks.sent).toEqual(['read the bill']);
    // Held for the owner: the yes is bound to nothing yet.
    expect(ledger.held.size).toBe(0);
    // Lifted, it runs, vouched for by the yes, which is now this action's.
    const ran = await run({ answers: yes, ledger, lift: { level: 'known', on: 'owner_word' } });
    expect(ran.outcome).toBe('ran');
    expect(ran.sent).toEqual(['read the bill', 'paid']);
    expect(ran.success?.owner_checks).toEqual({ ran: [{ check_id: 'boss', name: BOSS.name, kind: 'person', passed: true, evidence_id: 'ask_1' }], on_owner_word: true });
    expect([...ledger.held.entries()]).toEqual([[`person\u0000ask_1`, expect.stringMatching(/^run_1\|s\|/)]]);
    // Another action cannot use it, and is refused before the owner is asked (unlifted, it would ask next).
    const other = await run({ answers: yes, ledger, run_id: 'run_2' });
    expect(other.outcome).toBe('REFUSED_BY_RECORD');
    expect(other.refusal?.words).toBe('"The boss\'s yes" has vouched for another action already: each piece of it vouches once.');
    expect(other.sent).toEqual(['read the bill']);
    // Lifted, it is refused all the same, before anything is paid.
    const lifted = await run({ answers: yes, ledger, run_id: 'run_3', lift: { level: 'known', on: 'owner_word' } });
    expect(lifted.outcome).toBe('REFUSED_BY_RECORD');
    expect(lifted.sent).not.toContain('paid');
  });

  it('their no refuses the call before anything asks, as no answer in time does, saying which', async () => {
    const no = await run({ answers: { boss: { state: 'no', ask_id: 'ask_1', by: 'boss@acme.test' } } });
    expect(no.outcome).toBe('REFUSED_BY_RECORD');
    expect(no.refusal).toMatchObject({ cause: 'owner_check', record: { kind: 'bill', id: 'b1', read_op: 'person' },
      words: '"The boss\'s yes" was not given: the colleague asked said no to this action.' });
    expect(no.sent).toEqual(['read the bill']);
    // The words name the check, never the colleague (the caller may be a model).
    expect(no.refusal?.words).not.toContain('boss@acme.test');
    expect(no.audits.find((audit) => audit.failure_mode === 'term_refused')).toMatchObject({
      owner_checks: { ran: [{ check_id: 'boss', name: BOSS.name, kind: 'person', passed: false }] } });
    const late = await run({ checks: [{ ...BOSS, source: { kind: 'person', from: ['boss@acme.test'], within_hours: 48 } }],
      answers: { boss: { state: 'expired', ask_id: 'ask_1' } } });
    expect(late.refusal?.words).toBe('"The boss\'s yes" got no answer within 48 hours, so this action did not run.');
    expect(late.sent).toEqual(['read the bill']);
  });

  it('5c-3: a wait the owner stopped refuses the call, never answered in the colleague\'s place, saying so', async () => {
    const stopped = await run({ answers: { boss: { state: 'withdrawn', ask_id: 'ask_1' } } });
    expect(stopped.outcome).toBe('REFUSED_BY_RECORD');
    expect(stopped.refusal).toMatchObject({ cause: 'owner_check',
      words: '"The boss\'s yes" was not given: you stopped waiting for it, so this action did not run.' });
    expect(stopped.sent).toEqual(['read the bill']);
    expect(stopped.audits.find((audit) => audit.failure_mode === 'term_refused')).toMatchObject({
      owner_checks: { ran: [{ check_id: 'boss', name: BOSS.name, kind: 'person', passed: false }] } });
  });

  it('the gate keeps its own word on who answered: one of the people named, never the one the action is for', async () => {
    const stranger = await run({ answers: { boss: { state: 'yes', ask_id: 'ask_1', by: 'someone@else.test' } },
      lift: { level: 'known', on: 'owner_word' } });
    expect(stranger.outcome).toBe('REFUSED_BY_RECORD');
    expect(stranger.refusal?.words).toBe('"The boss\'s yes" found one, but it was answered by someone it does not name, so it vouches for nothing.');
    expect(stranger.sent).not.toContain('paid');
    // The payee named as one who may approve still cannot approve their own payout.
    const self = await run({ checks: [{ ...BOSS, source: { kind: 'person', from: ['boss@acme.test', PAYEE] } }],
      answers: { boss: { state: 'yes', ask_id: 'ask_1', by: ' Ana@Payee.test ' } }, lift: { level: 'known', on: 'owner_word' } });
    expect(self.outcome).toBe('REFUSED_BY_RECORD');
    expect(self.refusal?.words).toBe('"The boss\'s yes" found one, but the one who answered is the one this action is for, so it vouches for nothing.');
    expect(self.sent).not.toContain('paid');
  });

  it('asked last: a call another check refuses is never put to the colleague', async () => {
    const refused = await run({ checks: [BOSS, FINANCE], approval: null });
    expect(refused.outcome).toBe('REFUSED_BY_RECORD');
    expect(refused.refusal?.words).toBe('Nothing vouches for this call: "Finance\'s approval" found none for it.');
    expect(refused.asked).toEqual([]);
    // With Finance's approval, the colleague is asked next.
    const next = await run({ checks: [BOSS, FINANCE] });
    expect(holdOf(next.error)?.check_id).toBe('boss');
    expect(next.sent).toEqual(['read the bill', 'read the approval']);
  });

  it('ruling 22: outside a run, a call held under its hold\'s id waits; the same id is the same action at every try', async () => {
    const first = await run({ run_id: null, hold_id: 'hold_1' });
    expect(holdOf(first.error)?.check_id).toBe('boss');
    const action = first.asked[0]!.action;
    expect(action).toMatch(/^hold_1\|s\|/);
    expect(holdOf(first.error)?.action).toBe(action);
    // Tried again under the same id, the boss is asked about the same action, so their answer is found.
    const again = await run({ run_id: null, hold_id: 'hold_1' });
    expect(again.asked[0]!.action).toBe(action);
    // Their yes for this action lets it on to the owner's own ask (a payout asks every time), bound to nothing yet.
    const ledger = evidenceLedger();
    const yes = (input: Parameters<OwnerCheckPersonHooks['answer']>[0]): OwnerCheckPersonAnswer => (input.action === action
      ? { state: 'yes', ask_id: 'ask_1', by: 'cfo@acme.test' } : { state: 'none' });
    const owners = await run({ run_id: null, hold_id: 'hold_1', answers: yes, ledger });
    expect(owners.outcome).toBe('PreflightRequiredSignal');
    expect(holdOf(owners.error)).toBeUndefined();
    // Lifted, it runs on their yes, which is this action's now; under another hold it is another action, asked anew.
    const ran = await run({ run_id: null, hold_id: 'hold_1', answers: yes, ledger, lift: { level: 'known', on: 'owner_word' } });
    expect(ran.outcome).toBe('ran');
    // Ruling 22, step 3a — its row names its chain, the hold's id, and the check by its name and kind.
    expect(ran.success).toMatchObject({ chain_id: 'hold_1', owner_checks: { ran: [{ check_id: 'boss', name: BOSS.name,
      kind: 'person', passed: true }] } });
    expect([...ledger.held.entries()]).toEqual([[`person\u0000ask_1`, action]]);
    const other = await run({ run_id: null, hold_id: 'hold_2', answers: yes, ledger });
    expect(holdOf(other.error)?.check_id).toBe('boss');
    // A run's id wins over a hold's: a run's step is the action, and its run the chain its rows name.
    const inRun = await run({ hold_id: 'hold_1' });
    expect(inRun.asked[0]!.action).toMatch(/^run_1\|s\|/);
    const ranInRun = await run({ answers: { boss: { state: 'yes', ask_id: 'ask_2', by: 'cfo@acme.test' } }, ledger: evidenceLedger(),
      lift: { level: 'known', on: 'owner_word' } });
    expect(ranInRun.success?.chain_id).toBe('run_1');
    // A call with neither names no chain.
    const loose = await run({ run_id: null, persons: null, checks: [] });
    expect(loose.audits.every((audit) => audit.chain_id === undefined)).toBe(true);
  });

  it('outside a run, with nobody to ask, or when answers cannot be read, it is refused, never held', async () => {
    const chat = await run({ run_id: null });
    expect(chat.outcome).toBe('REFUSED_BY_RECORD');
    expect(chat.refusal?.words).toBe('"The boss\'s yes" waits for a colleague\'s yes, which Recued can wait for only in a run '
      + 'of a recipe or a call from your own conversations.');
    expect(chat.asked).toEqual([]);
    const unwired = await run({ persons: null });
    expect(unwired.refusal?.words).toBe(chat.refusal?.words);
    const broken = await run({ answers: () => { throw new Error('the answers store is closed'); } });
    expect(broken.outcome).toBe('REFUSED_BY_RECORD');
    expect(broken.refusal?.words).toBe('Recued could not read what "The boss\'s yes" checks: the answers store is closed.');
    for (const out of [chat, unwired, broken]) expect(out.sent).not.toContain('paid');
  });
});
