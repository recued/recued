/** D-410 slice 2 — the tripwires: Recued's only guess at an op that may move money (§3.5; §3.4, 6; §11 Q11).
 *
 *  Neither a name nor a shape finds the ops that move money, so an op declares its terms and these two signals are
 *  tripwires: a money-like name, or an amount beside a currency in what the op takes. A tripwire only ever raises.
 *  A flagged op whose terms declare no Measure ranks 5 and, in a run nobody watches, asks every time with no standing
 *  permission of any kind standing in, until its pack declares what it moves, a catalog review clears a false alarm
 *  for everyone, or the owner moves its rank on their own server (past a warning, §3.4, 9). A recipe never can.
 *
 *  Read from what the installed op carries, its name and its `request_schema`, at the call: a pack installed before
 *  this slice is flagged as one installed after it, and nothing new is lowered onto an op, whose hash D-211's
 *  owner rows are stamped with. */
import type { ActionRank } from './ai-automation-grid.js';
import type { ExecutionSource } from './commits.js';
import type { OpTermDeclaration } from './op-terms.js';

export const OP_TRIPWIRES = ['money_name', 'amount_with_currency'] as const;
export type OpTripwire = typeof OP_TRIPWIRES[number];

/** Words that name moving money or an instruction to. Not a state ("paid"), not what money is for ("salary",
 *  "donation", "subscription"): §3.5's money without a money name is what the second tripwire is for. */
export const MONEY_NAME_WORDS: ReadonlySet<string> = new Set([
  'pay', 'pays', 'payment', 'payments', 'payout', 'payouts', 'payroll', 'payrolls', 'payee', 'payees', 'payer', 'payers',
  'transfer', 'transfers', 'refund', 'refunds', 'charge', 'charges', 'chargeback', 'chargebacks',
  'withdraw', 'withdrawal', 'withdrawals', 'deposit', 'deposits', 'disburse', 'disbursement', 'disbursements',
  'remit', 'remittance', 'remittances', 'purchase', 'purchases', 'buy', 'checkout', 'checkouts', 'money',
]);

/** An op's name as words: `on_demand_payroll.submit_on_demand_payroll`, `postCashouts`, `quote.quote_create`. */
export const opNameWords = (name: string): readonly string[] =>
  String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 0);

export const moneyLikeName = (name: string): boolean => opNameWords(name).some((word) => MONEY_NAME_WORDS.has(word));

const AMOUNT_KEYS: ReadonlySet<string> = new Set(['value', 'total', 'price', 'sum']);
const amountKey = (key: string): boolean => {
  const words = opNameWords(key);
  return words.includes('amount') || words.includes('amounts') || AMOUNT_KEYS.has(key.toLowerCase());
};
const currencyKey = (key: string): boolean => /currency/i.test(key);

/** Whether a request schema carries an amount beside a currency: two properties of one object, at any depth
 *  (`amount` and `currency`; Mollie's `amount: { value, currency }`; Wise's `sourceAmount` and `sourceCurrency`). */
export const amountBesideCurrency = (schema: unknown, depth = 0): boolean => {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema) || depth > 12) return false;
  const node = schema as Record<string, unknown>;
  const properties = node.properties !== null && typeof node.properties === 'object' && !Array.isArray(node.properties)
    ? node.properties as Record<string, unknown> : {};
  const keys = Object.keys(properties);
  if (keys.some(amountKey) && keys.some(currencyKey)) return true;
  if (Object.values(properties).some((child) => amountBesideCurrency(child, depth + 1))) return true;
  if (amountBesideCurrency(node.items, depth + 1) || amountBesideCurrency(node.additionalProperties, depth + 1)) return true;
  return ['oneOf', 'anyOf', 'allOf'].some((key) =>
    Array.isArray(node[key]) && (node[key] as unknown[]).some((branch) => amountBesideCurrency(branch, depth + 1)));
};

/** What the tripwires see on one op. */
export const opTripwires = (operation: string, spec: { readonly request_schema?: unknown } | undefined): readonly OpTripwire[] => [
  ...(moneyLikeName(operation) ? ['money_name' as const] : []),
  ...(amountBesideCurrency(spec?.request_schema) ? ['amount_with_currency' as const] : []),
];

export const TRIPWIRE_WORDS: Readonly<Record<OpTripwire, string>> = {
  money_name: 'its name is about money',
  amount_with_currency: 'it takes an amount with a currency',
};

/** A declaration covers what a tripwire saw when one of its terms declares a Measure. D-410 slice 12e, its fourth part
 *  — one that holds for every call: a flag stands on an op, and a term that holds only for some of its calls
 *  (`when_any`) says nothing of what the others move. */
export const tripwireAnswered = (terms: readonly OpTermDeclaration[] | undefined): boolean =>
  (terms ?? []).some((declaration) => declaration.measure !== undefined && declaration.when_any === undefined);

/** False alarms a catalog review cleared for everyone (§3.5), each by its op's id and why it moves no money. Only
 *  ever an op whose own description says it moves none: a wrong entry lets money move unwatched, a missing one only
 *  asks. */
export const TRIPWIRE_CLEARED: Readonly<Record<string, string>> = {
  'recued-core/n8n.workflow.transfer': 'moves a workflow to another n8n project',
  'recued-core/n8n.credential.transfer': 'moves a credential to another n8n project',
};

export interface TripwireStanding {
  /** What the tripwires saw; empty when neither fired. */
  readonly saw: readonly OpTripwire[];
  /** Whether the flag stands: something fired, and no declaration, review or owner's rank answered it. */
  readonly stands: boolean;
  /** What answered it, when something fired and nothing stands. */
  readonly answeredBy?: 'declaration' | 'catalog_review' | 'owner_rank';
}

/** Whether a tripwire flag stands on an op. `terms` are the op's own (`operationTermsOf`: its pack's, or Recued's for
 *  its own Records ops); `ownerRank` is the owner's rank on D-211's row, which below 5 is the owner's word (§3.4, 9). */
export const tripwireStanding = (input: {
  readonly operation: string;
  readonly spec?: { readonly operation_id?: string; readonly request_schema?: unknown; readonly risk_tier?: unknown };
  readonly terms?: readonly OpTermDeclaration[];
  readonly ownerRank?: ActionRank;
  /** The op's risk as the gate ranks it, the stricter of its declared and its effective tier; absent, its declared
   *  one. A read moves nothing, so it is never flagged: §3.5 counts the ops that change something, and a schedule
   *  that lists payments must not ask every time. */
  readonly risk?: string;
}): TripwireStanding => {
  if ((input.risk ?? input.spec?.risk_tier) === 'read') return { saw: [], stands: false };
  const saw = opTripwires(input.operation, input.spec);
  if (saw.length === 0) return { saw, stands: false };
  if (tripwireAnswered(input.terms)) return { saw, stands: false, answeredBy: 'declaration' };
  if (input.spec?.operation_id !== undefined && TRIPWIRE_CLEARED[input.spec.operation_id] !== undefined) {
    return { saw, stands: false, answeredBy: 'catalog_review' };
  }
  if (input.ownerRank !== undefined && input.ownerRank < 5) return { saw, stands: false, answeredBy: 'owner_rank' };
  return { saw, stands: true };
};

/** A run nobody watches (§3.4, 6): a schedule's, a rule's, an auto-run's, a webhook's or a form's run, or an AI
 *  automation's turn. Not the owner's own runs, chats or messenger turns, and not an app's call (an outsider's,
 *  governed by its contract). */
export const runNobodyWatches = (source: ExecutionSource | undefined): boolean =>
  source !== undefined && (source.channel === 'schedule' || source.channel === 'reactive' || source.channel === 'webhook'
    || source.channel === 'reception');

/** The lift reason a standing tripwire carries in a run nobody watches. No standing permission stands in for it
 *  (`isEveryTimeLiftReason`, `op-terms.ts`). */
export const TRIPWIRE_LIFT_REASON = 'money_tripwire' as const;
export type TripwireLiftReason = typeof TRIPWIRE_LIFT_REASON;
