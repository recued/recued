/** D-410 slice 8 — a payout pack the owner writes themselves, to the terms protocol, and a mock vendor behind it.
 *
 *  Stripe Connect, Wise, Adyen and Deel are the common ways to pay people, but none of them keeps the bill a payout
 *  pays, so none of them can show the checks that need a bill. A pack anyone writes can: it declares Pay out on its
 *  payout op, points at the pack's own read that returns the bill, and Recued writes and runs every check. This is
 *  such a pack (publisher `acme`, not Recued's), with a vendor in memory, so the whole protocol is proven without a
 *  sandbox account: refused before any ask when the call contradicts its bill, asked every time otherwise, read back
 *  and kept once it goes through, and the bill's own state refusing a second payout. */
import {
  BULK_PACK_INSTALL_PERMISSION, type BulkPackManifest, type OpTermDeclaration,
} from '@recued/contracts';

export const MOCK_PAYOUTS_SLUG = 'acme-payouts';
export const MOCK_PAYOUTS_BASE = 'https://payouts.acme.example';

/** The protocol, as the pack's author writes it: who is paid, how much and in what, the bill it pays and the pack's
 *  own read that returns that bill, and where its payout is read back. Recued compares; the author only points. */
export const PAY_OUT_BILL: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'body.payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { arg: 'body.currency' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'body.bill_id' },
    read: {
      op: 'bill.get', args: { bill_id: 'body.bill_id' }, record_at: 'result',
      fields: { counterparty: 'payee', due: 'amount_due', currency: 'currency', state: 'status' },
      due_unit: 'minor', done: ['paid'], under_way: ['processing'],
    },
  },
  read_back: {
    op: 'payout.get', args: { payout_id: { result: 'result.id' } }, record_at: 'result',
    fields: { counterparty: 'payee', amount: 'amount', currency: 'currency', state: 'status', settles: 'bill_id' },
    amount_unit: 'minor', failed: ['failed', 'returned'],
  },
};

/** Refund, to the customer the call names, of a charge the pack's own `charge.get` returns: the charge says whose it is
 *  by the customer's address, so inside a case it must be the case's sender's (§3.4, 11). */
export const REFUND_CHARGE: OpTermDeclaration = {
  term: 'refund',
  counterparty: { kind: 'person', from: [{ arg: 'body.customer' }] },
  measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { arg: 'body.currency' }, unit: 'minor' },
  settles: {
    record: 'charge', from: { arg: 'body.charge_id' },
    read: {
      op: 'charge.get', args: { charge_id: 'body.charge_id' }, record_at: 'result',
      fields: { counterparty: 'customer_email', due: 'refundable', currency: 'currency', state: 'status' },
      due_unit: 'minor', done: ['refunded'],
    },
  },
};

const json = { Accept: 'application/json' };
const ingredient = MOCK_PAYOUTS_SLUG;

/** The pack, as the owner would install it from their own JSON. `terms` override the default declaration. */
/** D-410 slice 9 — changing where a payee is paid: a Change payment settings action, for whom its argument names. */
export const CHANGE_PAYEE_BANK: OpTermDeclaration = {
  term: 'change_payment_settings',
  counterparty: { kind: 'account', from: [{ arg: 'payee_id' }] },
  changes_later_actions: { changes: 'payment_details' },
};

export const mockPayoutsPack = (terms: readonly OpTermDeclaration[] = [PAY_OUT_BILL]): BulkPackManifest => ({
  manifest_version: 2, artifact_type: 'pack', slug: MOCK_PAYOUTS_SLUG, publisher: 'acme', name: 'Acme payouts (mock)',
  description: 'Pays the bills of Acme\'s suppliers through a mock vendor, for D-410 slice 8.',
  version: 1, recipes: [], requires: [BULK_PACK_INSTALL_PERMISSION], tags: ['test'], pack_kind: 'app_pack',
  contents: [{ type: 'composition', composition: {
    schema_version: 1, slug: MOCK_PAYOUTS_SLUG,
    ingredients: [{ slug: ingredient, kind: 'http', http: { base: MOCK_PAYOUTS_BASE, connection: MOCK_PAYOUTS_SLUG } }],
    operations: [
      {
        op: 'bill.get', ingredient, risk: 'read', approval: 'never', idempotency: 'safe',
        args: [{ key: 'bill_id', type: 'string', required: true, affects_target: true }],
        description: 'Get a bill by its id: its payee, what is still due on it and in what, and its status.',
        request_schema: { type: 'object', properties: { bill_id: { type: 'string', maxLength: 200 } }, required: ['bill_id'], additionalProperties: false },
        bind: { kind: 'rest', method: 'GET', path_template: '/v1/bills/{{bill_id}}', static_headers: json },
      },
      {
        op: 'payout.create', ingredient, risk: 'write', approval: 'ask', idempotency: 'non_idempotent',
        args: [
          { key: 'body.bill_id', type: 'string', required: true, affects_target: true },
          { key: 'body.payee', type: 'string', required: true },
          { key: 'body.amount', type: 'number', required: true },
          { key: 'body.currency', type: 'string', required: true },
        ],
        description: 'Pay a bill: send its payee an amount, in the smallest unit of its currency.',
        request_schema: { type: 'object', properties: {
          'body.bill_id': { type: 'string', maxLength: 200 }, 'body.payee': { type: 'string', maxLength: 200 }, 'body.amount': { type: 'number' },
          'body.currency': { type: 'string', maxLength: 200 },
        }, required: ['body.bill_id', 'body.payee', 'body.amount', 'body.currency'], additionalProperties: false },
        bind: { kind: 'rest', method: 'POST', path_template: '/v1/payouts', static_headers: { ...json, 'Content-Type': 'application/json' } },
        terms: [...terms],
      },
      {
        op: 'charge.get', ingredient, risk: 'read', approval: 'never', idempotency: 'safe',
        args: [{ key: 'charge_id', type: 'string', required: true, affects_target: true }],
        description: 'Get a charge by its id: the customer\'s address, what can still be refunded and in what, and its status.',
        request_schema: { type: 'object', properties: { charge_id: { type: 'string', maxLength: 200 } }, required: ['charge_id'], additionalProperties: false },
        bind: { kind: 'rest', method: 'GET', path_template: '/v1/charges/{{charge_id}}', static_headers: json },
      },
      {
        op: 'refund.create', ingredient, risk: 'write', approval: 'ask', idempotency: 'non_idempotent',
        args: [
          { key: 'body.charge_id', type: 'string', required: true, affects_target: true },
          { key: 'body.customer', type: 'string', required: true },
          { key: 'body.amount', type: 'number', required: true },
          { key: 'body.currency', type: 'string', required: true },
        ],
        description: 'Refund a charge: send its customer an amount back, in the smallest unit of its currency.',
        request_schema: { type: 'object', properties: {
          'body.charge_id': { type: 'string', maxLength: 200 }, 'body.customer': { type: 'string', maxLength: 200 },
          'body.amount': { type: 'number' }, 'body.currency': { type: 'string', maxLength: 200 },
        }, required: ['body.charge_id', 'body.customer', 'body.amount', 'body.currency'], additionalProperties: false },
        bind: { kind: 'rest', method: 'POST', path_template: '/v1/refunds', static_headers: { ...json, 'Content-Type': 'application/json' } },
        terms: [REFUND_CHARGE],
      },
      {
        op: 'payee.bank.update', ingredient, risk: 'write', approval: 'ask', idempotency: 'idempotent',
        args: [
          { key: 'payee_id', type: 'string', required: true, affects_target: true },
          { key: 'body.account', type: 'string', required: true },
        ],
        description: 'Change the bank account a payee is paid into.',
        request_schema: { type: 'object', properties: {
          payee_id: { type: 'string', maxLength: 200 }, 'body.account': { type: 'string', maxLength: 200 },
        }, required: ['payee_id', 'body.account'], additionalProperties: false },
        bind: { kind: 'rest', method: 'PATCH', path_template: '/v1/payees/{{payee_id}}/bank',
          static_headers: { ...json, 'Content-Type': 'application/json' } },
        terms: [CHANGE_PAYEE_BANK],
      },
      {
        // D-410 ruling 16 — Acme's own approvals, which a check of the owner's own reads (§3.8).
        op: 'approval.get', ingredient, risk: 'read', approval: 'never', idempotency: 'safe',
        args: [{ key: 'bill_id', type: 'string', required: true, affects_target: true }],
        description: 'Get Finance\'s approval of a bill: whom it approved paying, how much, and its state.',
        request_schema: { type: 'object', properties: { bill_id: { type: 'string', maxLength: 200 } }, required: ['bill_id'], additionalProperties: false },
        bind: { kind: 'rest', method: 'GET', path_template: '/v1/bills/{{bill_id}}/approval', static_headers: json },
      },
      {
        op: 'payout.get', ingredient, risk: 'read', approval: 'never', idempotency: 'safe',
        args: [{ key: 'payout_id', type: 'string', required: true, affects_target: true }],
        description: 'Get a payout by its id: what it paid, to whom, for which bill, and its status.',
        request_schema: { type: 'object', properties: { payout_id: { type: 'string', maxLength: 200 } }, required: ['payout_id'], additionalProperties: false },
        bind: { kind: 'rest', method: 'GET', path_template: '/v1/payouts/{{payout_id}}', static_headers: json },
      },
    ],
  } }],
} as unknown as BulkPackManifest);

export interface MockBill {
  id: string; payee: string; amount_due: number; currency: string; status: 'open' | 'processing' | 'paid';
}
export interface MockCharge {
  id: string; customer_email: string; refundable: number; currency: string; status: 'paid' | 'refunded';
}
/** D-410 ruling 16 — an approval Finance gave in Acme's own system. */
export interface MockApproval {
  id: string; bill_id: string; payee: string; approved: string; state: 'approved' | 'pending';
}
export interface MockPayout {
  id: string; bill_id: string; payee: string; amount: number; currency: string; status: 'paid' | 'failed' | 'returned';
}

/** The vendor, in memory, behind `fetch`: its bills, the payouts it made, every request it received. A payout pays its
 *  bill down, and a bill paid in full is `paid`. `paysAs` makes the next payouts differ from what was asked. */
export const createMockPayoutVendor = () => {
  const bills = new Map<string, MockBill>();
  const payouts = new Map<string, MockPayout>();
  const charges = new Map<string, MockCharge>();
  const approvals = new Map<string, MockApproval>();
  const received: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
  let paysAs: Partial<MockPayout> = {};
  const respond = (status: number, value: unknown) =>
    new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
    const url = new URL(String(input));
    const method = String(init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' && init.body !== '' ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    received.push({ method, path: url.pathname, ...(body !== undefined ? { body } : {}) });
    const bill = /^\/v1\/bills\/([^/]+)$/.exec(url.pathname);
    if (method === 'GET' && bill !== null) {
      const found = bills.get(decodeURIComponent(bill[1]!));
      return found !== undefined ? respond(200, found) : respond(404, { error: 'No such bill.' });
    }
    const charge = /^\/v1\/charges\/([^/]+)$/.exec(url.pathname);
    if (method === 'GET' && charge !== null) {
      const found = charges.get(decodeURIComponent(charge[1]!));
      return found !== undefined ? respond(200, found) : respond(404, { error: 'No such charge.' });
    }
    if (method === 'POST' && url.pathname === '/v1/refunds' && body !== undefined) {
      const refunded = charges.get(String(body.charge_id));
      if (refunded === undefined) return respond(404, { error: 'No such charge.' });
      const left = Math.max(0, refunded.refundable - Number(body.amount));
      charges.set(refunded.id, { ...refunded, refundable: left, status: left === 0 ? 'refunded' : refunded.status });
      return respond(200, { id: `re_${charges.size}`, charge_id: refunded.id, amount: Number(body.amount), currency: body.currency });
    }
    const approval = /^\/v1\/bills\/([^/]+)\/approval$/.exec(url.pathname);
    if (method === 'GET' && approval !== null) {
      const found = [...approvals.values()].find((value) => value.bill_id === decodeURIComponent(approval[1]!));
      return found !== undefined ? respond(200, found) : respond(404, { error: 'No approval of this bill.' });
    }
    const bank = /^\/v1\/payees\/([^/]+)\/bank$/.exec(url.pathname);
    if (method === 'PATCH' && bank !== null) return respond(200, { id: decodeURIComponent(bank[1]!), bank: 'changed' });
    const payout = /^\/v1\/payouts\/([^/]+)$/.exec(url.pathname);
    if (method === 'GET' && payout !== null) {
      const found = payouts.get(decodeURIComponent(payout[1]!));
      return found !== undefined ? respond(200, found) : respond(404, { error: 'No such payout.' });
    }
    if (method === 'POST' && url.pathname === '/v1/payouts' && body !== undefined) {
      const paid = bills.get(String(body.bill_id));
      if (paid === undefined) return respond(404, { error: 'No such bill.' });
      const made: MockPayout = { id: `po_${payouts.size + 1}`, bill_id: paid.id, payee: String(body.payee),
        amount: Number(body.amount), currency: String(body.currency), status: 'paid', ...paysAs };
      payouts.set(made.id, made);
      const due = Math.max(0, paid.amount_due - made.amount);
      bills.set(paid.id, { ...paid, amount_due: due, status: due === 0 ? 'paid' : paid.status });
      return respond(200, made);
    }
    return respond(404, { error: 'No such route.' });
  }) as unknown as typeof fetch;
  return {
    bills, payouts, charges, approvals, received, fetchImpl,
    bill: (value: MockBill) => { bills.set(value.id, value); },
    approve: (value: MockApproval) => { approvals.set(value.id, value); },
    charge: (value: MockCharge) => { charges.set(value.id, value); },
    payAs: (value: Partial<MockPayout>) => { paysAs = value; },
  };
};
