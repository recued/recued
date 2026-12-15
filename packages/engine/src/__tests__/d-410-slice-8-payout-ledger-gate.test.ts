/** D-410 slice 8, part 2 — Recued's own ledger of payouts at the gate (§3.6; §3.4, 10-12).
 *
 *  A Pay out the owner approved goes out, is read back from the vendor, and is kept with what it paid; a read-back that
 *  differs is kept as such and named, and one that cannot be made never fails the call, since the money has moved. A
 *  second payout of a record its vendor cannot show, to the same payee, is refused before any ask; once the vendor shows
 *  the first one reversed, the same call asks again. Each paired with the case that goes through. */
import { describe, expect, it, vi } from 'vitest';
import { PreflightRequiredSignal, isPreflightRequiredSignal } from '@recued/contracts';
import type {
  GatewayCallAudit, IngredientManifest, NewPayoutLedgerEntry, OpTermDeclaration, PayoutLedgerEntry, PayoutLedgerHooks,
  PayoutSums,
} from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'pub/payouts';
const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'body.destination' }] },
  measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { arg: 'body.currency' }, unit: 'minor' },
  settles: { record: 'order', from: { arg: 'body.transfer_group' } },
  read_back: {
    op: 'transfer.get', args: { transfer: { result: 'result.id' } }, record_at: 'result',
    fields: { counterparty: 'destination', amount: 'amount', currency: 'currency', state: 'reversed' }, amount_unit: 'minor', failed: [true],
  },
};
const manifestWith = (terms: readonly OpTermDeclaration[]): IngredientManifest => ({
  slug: SLUG, name: 'Payouts', description: '', author: 'pub', kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
  operations: {
    'transfer.create': { operation_id: `${SLUG}.transfer.create`, risk_tier: 'destructive', approval: 'always', groups: ['t'], terms },
    'transfer.get': { operation_id: `${SLUG}.transfer.get`, risk_tier: 'read', approval: 'never', groups: ['t'] },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' }, executes: {
    'transfer.create': { kind: 'rest', method: 'POST', path_template: '/transfers' },
    'transfer.get': { kind: 'rest', method: 'GET', path_template: '/transfers/{{transfer}}' },
  } } },
} as unknown as IngredientManifest);
const MANIFEST = manifestWith([PAY_OUT]);

/** A ledger kept in memory, as the server's store keeps it: by record, to a payee or to one it does not know. */
const memoryLedger = () => {
  const entries: Array<PayoutLedgerEntry & { payee_key?: string }> = [];
  const hooks: PayoutLedgerHooks = {
    forRecord: (ref) => entries.filter((entry) => entry.catalog_slug === ref.catalog_slug && entry.connection === ref.connection
      && entry.settles_kind === ref.settles_kind && entry.settles_id === ref.settles_id
      && (ref.payee_key === undefined || entry.payee_key === undefined || entry.payee_key === ref.payee_key)).reverse(),
    record: (entry: NewPayoutLedgerEntry) => {
      const payout_id = `pay_${entries.length + 1}`;
      entries.push({ ...entry, payout_id, at: 1 });
      return payout_id;
    },
    markFailed: (payout_id) => {
      const index = entries.findIndex((entry) => entry.payout_id === payout_id);
      if (index >= 0) entries[index] = { ...entries[index]!, status: 'failed' };
    },
  };
  return { hooks, entries };
};

interface Vendor { transfers: Map<string, Record<string, unknown>>; paysAs?: Record<string, unknown>; getFails?: boolean }
const harness = (vendor: Vendor, ledger: PayoutLedgerHooks | undefined, manifest = MANIFEST) => {
  const posted: Array<Record<string, unknown>> = [];
  const executor = vi.fn<IngredientExecutor>(async (_slug, input) => {
    const sent = input as Record<string, unknown>;
    if (JSON.stringify(input).includes('/transfers/{{transfer}}')) {
      if (vendor.getFails) throw Object.assign(new Error('vendor down'), { status: 503 });
      const found = vendor.transfers.get(String(sent.transfer));
      if (found === undefined) throw Object.assign(new Error('not found'), { status: 404 });
      return { status: 200, headers: {}, result: found };
    }
    posted.push(sent);
    const id = `tr_${vendor.transfers.size + 1}`;
    const transfer = { id, amount: Number(sent['body.amount']), currency: sent['body.currency'], destination: sent['body.destination'],
      reversed: false, ...vendor.paysAs };
    vendor.transfers.set(id, transfer);
    return { status: 200, headers: {}, result: transfer };
  });
  const audits: GatewayCallAudit[] = [];
  const ctx = {
    recipe: { recipe_id: 'r1' }, stores: {}, ingredientExecutor: executor, run_id: 'run_1',
    execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 's1', user_id: 'u1' }, actor: 'user_self',
    connectionProfileResolver: () => ({ allowed_operations: ['transfer.create', 'transfer.get'] }),
    onGatewayCall: (row: GatewayCallAudit) => { audits.push(row); },
    ...(ledger !== undefined ? { payoutLedger: ledger } : {}),
  } as unknown as ExecutionContext;
  const pay = async (args: Record<string, unknown>, approved: boolean) => {
    const stepMeta = approved
      ? { step_id: 'pay', preflight_admitted: true,
        preflight_approved_target: { ingredient_slug: SLUG, operation_id: `${SLUG}.transfer.create`, connection_name: 'acct' } }
      : { step_id: 'pay' };
    try {
      return { kind: 'ran' as const, result: await runCatalogOperation(ctx, manifest, SLUG,
        { operation: 'transfer.create', args, connection: 'acct' }, 'acct', undefined, undefined, stepMeta as never) };
    } catch (error) {
      if (error instanceof PreflightRequiredSignal || isPreflightRequiredSignal(error)) return { kind: 'asked' as const };
      return { kind: 'refused' as const, code: (error as { code?: string }).code, refusal: (error as { op_term_refusal?: unknown }).op_term_refusal };
    }
  };
  return { pay, posted, audits };
};

const PAY = { 'body.destination': 'acct_ana', 'body.amount': '12500', 'body.currency': 'usd', 'body.transfer_group': 'ORDER_95' };
const successRow = (audits: readonly GatewayCallAudit[]) =>
  audits.find((row) => row.outcome === 'success' && row.operation_id === `${SLUG}.transfer.create`);

describe('D-410 slice 8, part 2 — an approved payout is read back and kept', () => {
  it('read back as checked: kept as paid, with what it paid, to whom, for which order, and how to read it again', async () => {
    const ledger = memoryLedger();
    const run = harness({ transfers: new Map() }, ledger.hooks);
    expect((await run.pay(PAY, true)).kind).toBe('ran');
    expect(ledger.entries).toEqual([expect.objectContaining({
      operation_id: `${SLUG}.transfer.create`, catalog_slug: SLUG, connection: 'acct', term: 'pay_out', status: 'paid',
      payee_key: 'id:acct_ana', payee_label: 'acct_ana', amount_minor: '12500', currency: 'USD', settles_kind: 'order',
      settles_id: 'ORDER_95', read_back_op: 'transfer.get', read_back_args: { transfer: 'tr_1' }, run_id: 'run_1',
      actor: 'user_self', channel: 'chat',
    })]);
    expect(successRow(run.audits)?.payout).toEqual({ status: 'paid' });
  });

  it('the vendor paid another amount or payee: kept as differs, each named, and the call still returns', async () => {
    const ledger = memoryLedger();
    const run = harness({ transfers: new Map(), paysAs: { amount: 99_999, destination: 'acct_bob' } }, ledger.hooks);
    expect((await run.pay(PAY, true)).kind).toBe('ran');
    expect(ledger.entries[0]).toMatchObject({ status: 'differs', differs: ['amount', 'payee'], amount_minor: '99999' });
    expect(successRow(run.audits)?.payout).toEqual({ status: 'differs', differs: ['amount', 'payee'] });
  });

  it('reversed in full at once: kept as failed', async () => {
    const ledger = memoryLedger();
    const run = harness({ transfers: new Map(), paysAs: { reversed: true } }, ledger.hooks);
    await run.pay(PAY, true);
    expect(ledger.entries[0]).toMatchObject({ status: 'failed' });
  });

  it('a read-back that cannot be made never fails the call: kept as unread', async () => {
    const ledger = memoryLedger();
    const run = harness({ transfers: new Map(), getFails: true }, ledger.hooks);
    expect((await run.pay(PAY, true)).kind).toBe('ran');
    expect(ledger.entries[0]).toMatchObject({ status: 'unread' });
    expect(successRow(run.audits)?.payout).toEqual({ status: 'unread' });
  });

  it('a ledger that throws as it keeps a payout never fails the call', async () => {
    const run = harness({ transfers: new Map() }, { forRecord: () => [], record: () => { throw new Error('disk full'); }, markFailed: () => {} });
    expect((await run.pay(PAY, true)).kind).toBe('ran');
    expect(run.posted).toHaveLength(1);
  });

  it('without a ledger nothing is kept or read back; a write that moves no money is not kept', async () => {
    const bare = harness({ transfers: new Map() }, undefined);
    expect((await bare.pay(PAY, true)).kind).toBe('ran');
    expect(successRow(bare.audits)).not.toHaveProperty('payout');
    const ledger = memoryLedger();
    const plain = harness({ transfers: new Map() }, ledger.hooks, manifestWith([{ term: 'change_record', record: { from: [{ arg: 'body.transfer_group' }] } }]));
    expect((await plain.pay(PAY, true)).kind).toBe('ran');
    expect(ledger.entries).toEqual([]);
  });
});

describe('D-410 slice 8, part 2 — one record, paid once', () => {
  it('a second payout of the order to the same payee is refused before any ask, and nothing is sent', async () => {
    const ledger = memoryLedger();
    const vendor: Vendor = { transfers: new Map() };
    await harness(vendor, ledger.hooks).pay(PAY, true);
    const again = harness(vendor, ledger.hooks);
    const refused = await again.pay(PAY, false);
    expect(refused).toMatchObject({ kind: 'refused', code: 'REFUSED_BY_RECORD', refusal: {
      cause: 'already_done', term: 'pay_out', record: { kind: 'order', id: 'ORDER_95', read_op: 'transfer.get' },
      words: 'Recued has paid this order to this payee already.' } });
    expect(again.posted).toEqual([]);
    expect(again.audits.at(-1)).toMatchObject({ outcome: 'failed', failure_mode: 'term_refused' });
    // An approval given before the first went out does not let the second through either.
    expect((await again.pay(PAY, true)).kind).toBe('refused');
  });

  it('to another payee, or for another order, it asks as any payout does', async () => {
    const ledger = memoryLedger();
    const vendor: Vendor = { transfers: new Map() };
    await harness(vendor, ledger.hooks).pay(PAY, true);
    expect((await harness(vendor, ledger.hooks).pay({ ...PAY, 'body.destination': 'acct_bob' }, false)).kind).toBe('asked');
    expect((await harness(vendor, ledger.hooks).pay({ ...PAY, 'body.transfer_group': 'ORDER_96' }, false)).kind).toBe('asked');
    expect((await harness(vendor, ledger.hooks).pay({ ...PAY, 'body.transfer_group': undefined }, false)).kind).toBe('asked');
  });

  it('once the vendor shows the first one reversed, it is read so before refusing, and the same call asks again', async () => {
    const ledger = memoryLedger();
    const vendor: Vendor = { transfers: new Map() };
    await harness(vendor, ledger.hooks).pay(PAY, true);
    vendor.transfers.get('tr_1')!.reversed = true;
    expect((await harness(vendor, ledger.hooks).pay(PAY, false)).kind).toBe('asked');
    expect(ledger.entries[0]).toMatchObject({ status: 'failed' });
  });

  it('a first payout that cannot be read again still pays the order: refused', async () => {
    const ledger = memoryLedger();
    const vendor: Vendor = { transfers: new Map() };
    await harness(vendor, ledger.hooks).pay(PAY, true);
    vendor.getFails = true;
    expect((await harness(vendor, ledger.hooks).pay(PAY, false)).kind).toBe('refused');
  });

  it('a ledger that cannot be read vouches for nothing: refused as unreadable', async () => {
    const broken: PayoutLedgerHooks = { forRecord: () => { throw new Error('database is locked'); }, record: () => 'x', markFailed: () => {} };
    expect(await harness({ transfers: new Map() }, broken).pay(PAY, false))
      .toMatchObject({ kind: 'refused', refusal: { cause: 'record_unreadable', record: { kind: 'order', id: 'ORDER_95' } } });
  });
});

describe('D-410 slice 8, part 3 — the sums on a payout\'s ask inside an AI automation', () => {
  const turn = { channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'recued-core/desk',
    ai_automation: { automation_id: 'dsh_desk', case_id: 'case_1', incident_rank: 'routine', grid: { preset: 'balanced' } } };
  const sumsCalls: unknown[] = [];
  const ledgerWithSums = (): PayoutLedgerHooks => ({
    forRecord: () => [], record: () => 'x', markFailed: () => {},
    sums: (scope): PayoutSums => {
      sumsCalls.push(scope);
      return 'payee_key' in scope ? { day: { USD: '12500' }, month: { USD: '125000', EUR: '3000' } }
        : 'automation_id' in scope ? { day: {}, month: { USD: '50000' } } : { day: {}, month: {} };
    },
  });
  const ask = async (source: Record<string, unknown>, ledger: PayoutLedgerHooks) => {
    const executor = vi.fn<IngredientExecutor>(async () => ({ ok: true }));
    const ctx = {
      recipe: { recipe_id: 'r1' }, stores: {}, ingredientExecutor: executor,
      execution_source: source, actor: source.actor,
      connectionProfileResolver: () => ({ allowed_operations: ['transfer.create', 'transfer.get'] }),
      payoutLedger: ledger,
    } as unknown as ExecutionContext;
    try {
      await runCatalogOperation(ctx, MANIFEST, SLUG, { operation: 'transfer.create', args: PAY, connection: 'acct' }, 'acct',
        undefined, undefined, { step_id: 'pay' } as never);
      return undefined;
    } catch (error) {
      return error as PreflightRequiredSignal;
    }
  };

  it('its ask carries the automation\'s rows, with what was paid to the payee, by the automation and in the case', async () => {
    sumsCalls.length = 0;
    const signal = await ask(turn, ledgerWithSums());
    expect(isPreflightRequiredSignal(signal)).toBe(true);
    const rows = signal!.ai_automation_rows!;
    expect(rows.map((row) => row.label)).toEqual(expect.arrayContaining(['Case', 'Action', 'Its grid']));
    expect(rows).toEqual(expect.arrayContaining([
      { label: 'Paid to this payee', value: '125.00 USD in the last 24 hours, 30.00 EUR and 1250.00 USD in the last 30 days' },
      { label: 'Paid by this automation', value: 'nothing in the last 24 hours, 500.00 USD in the last 30 days' },
      { label: 'Paid in this case', value: 'nothing in the last 30 days' },
    ]));
    // Its own pay-out sums, never a refund's: the payee by its key, the automation and the case by their ids.
    expect(sumsCalls).toEqual([
      { term: 'pay_out', payee_key: 'id:acct_ana' },
      { term: 'pay_out', automation_id: 'dsh_desk' },
      { term: 'pay_out', case_id: 'case_1' },
    ]);
  });

  it('outside an automation the ask carries no rows; sums that cannot be read leave the rest of the rows', async () => {
    const owner = { channel: 'chat', actor: 'user_self', chat_session_id: 's1', user_id: 'u1' };
    expect((await ask(owner, ledgerWithSums()))!.ai_automation_rows).toBeUndefined();
    const broken: PayoutLedgerHooks = { forRecord: () => [], record: () => 'x', markFailed: () => {},
      sums: () => { throw new Error('database is locked'); } };
    const rows = (await ask(turn, broken))!.ai_automation_rows!;
    expect(rows.map((row) => row.label)).toEqual(expect.arrayContaining(['Case', 'Action', 'Its grid']));
    expect(rows.some((row) => row.label.startsWith('Paid'))).toBe(false);
  });
});

