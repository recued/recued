import {
  resolveSellerCustomerUsagePolicy,
  usageCapWindowStart,
  type SellerCustomer,
  type SellerCustomerUsageRollup,
  type SellerOverview,
  type SellerTier,
  type SellerUsageKind,
} from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';

export const usageKindLabel = (kind: SellerUsageKind): string => kind === 'tool_call' ? 'Tool calls' : 'Chat turns';

const usageRollupId = (row: SellerCustomerUsageRollup): string =>
  `${row.contract_id}:${row.usage_kind}:${row.period_granularity}:${row.period_start}`;

export interface UsageRecord {
  readonly id: string;
  readonly row: SellerCustomerUsageRollup;
  readonly customer?: SellerCustomer;
  readonly tier?: SellerTier;
  readonly name: string;
  readonly period: string;
  readonly search: string;
}

const daily = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthly = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const numbers = new Intl.NumberFormat();
export const usageCount = (value: number | undefined): string =>
  value !== undefined && Number.isSafeInteger(value) && value >= 0 ? numbers.format(value) : 'Not measured';

// The customer access check rejects ambiguous contracts. Never pick the
// first customer (or link to their package) when the same ID occurs twice.
function uniqueBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T | undefined> {
  const index = new Map<string, T | undefined>();
  for (const item of items) {
    const id = key(item);
    if (id) index.set(id, index.has(id) ? undefined : item);
  }
  return index;
}

export function sellerUsageRecords(overview: SellerOverview): UsageRecord[] {
  const customers = uniqueBy(overview.customers, c => c.contract_id);
  const tiers = uniqueBy(overview.tiers, t => t.tier_id);
  const periods = new Map<string, string>();
  return overview.usage_rollups.map(row => {
    const customer = customers.get(row.contract_id);
    const candidate = customer && tiers.get(customer.tier_id);
    const tier = candidate && customer && candidate.door_id === customer.door_id
      && candidate.lifecycle_source === customer.lifecycle_source ? candidate : undefined;
    const name = customer?.email || customer?.source_customer_id || row.contract_id;
    const id = usageRollupId(row);
    const start = row.period_start;
    const kind = row.period_granularity;
    const periodKey = `${kind}:${start}`;
    let period = periods.get(periodKey);
    if (!period) {
      period = start === usageCapWindowStart(kind, start)
        ? `${(kind === 'day' ? daily : monthly).format(start)} UTC`
        : `${kind === 'day' ? 'Day' : 'Month'} starting ${formatClientDateTime(start, { timeZone: 'UTC' })}`;
      periods.set(periodKey, period);
    }
    const date = new Date(start);
    const iso = Number.isFinite(date.getTime()) ? date.toISOString().slice(0, kind === 'day' ? 10 : 7) : '';
    const search = [name, customer?.source_customer_id, customer?.customer_id, tier?.display_name,
      tier?.tier_id, tier?.entitlement_key, row.contract_id, row.usage_kind, usageKindLabel(row.usage_kind),
      kind === 'day' ? 'day daily' : 'month monthly', period, iso].join(' ').toLowerCase();
    return { id, row, customer, tier, name, period, search };
  }).sort((a, b) => b.row.updated_at - a.row.updated_at || b.row.period_start - a.row.period_start
    || a.id.localeCompare(b.id));
}

export interface UsageBalance {
  readonly state: 'current' | 'history' | 'unknown';
  readonly amount: string;
  readonly badge: string;
  readonly note: string;
  readonly spent?: boolean;
  readonly limit?: number;
  readonly rate?: number;
  readonly reset?: number;
}

/** A recorded period carries no historical policy. Only compare the precise
 *  bucket the server's usage gate would look up against today's package. */
export function usageBalance({ row, customer, tier }: UsageRecord, now: number): UsageBalance {
  const amount = usageCount(row.units);
  const unknown = (note: string): UsageBalance => ({ state: 'unknown', amount, badge: 'Recorded', note });
  const history: UsageBalance = {
    state: 'history', amount, badge: 'History', note: 'Past usage. The current allowance does not apply to this record.',
  };
  const start = usageCapWindowStart(row.period_granularity, now)!;
  if (row.period_start < start) return history;
  if (row.period_start !== start) return unknown('This record does not match the current UTC period.');
  if (!customer) return unknown('The contract could not be matched to one customer.');
  if (!tier) return unknown('The customer’s current package could not be identified.');
  if (!tier.usage_policy_json || typeof tier.usage_policy_json !== 'object' || Array.isArray(tier.usage_policy_json)) {
    return unknown('The current package has no readable usage rules.');
  }
  const parsed = resolveSellerCustomerUsagePolicy(tier, row.usage_kind);
  if (!parsed.ok) return unknown('Check the usage rules on the current package.');
  const { period_granularity, period_limit, rate_limit_per_minute } = parsed.policy;
  if (period_granularity !== row.period_granularity) return history;
  if (!Number.isSafeInteger(row.units) || row.units < 0
    || (period_limit !== null && !Number.isSafeInteger(period_limit))) {
    return unknown('The remaining allowance cannot be calculated from this record.');
  }
  const at = new Date(start);
  const reset = period_granularity === 'day'
    ? start + 86_400_000
    : Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1);
  const left = period_limit === null ? null : Math.max(0, period_limit - row.units);
  return {
    state: 'current',
    spent: left === 0,
    amount: period_limit === null ? amount : `${amount} of ${usageCount(period_limit)}`,
    badge: left !== null ? `${usageCount(left)} left`
      : rate_limit_per_minute === null ? 'Unlimited' : 'No period limit',
    note: `${left === null ? 'Next period' : 'Resets'} ${daily.format(reset)} at 00:00 UTC`,
    limit: period_limit ?? undefined,
    rate: rate_limit_per_minute ?? undefined,
    reset,
  };
}

export const usageMeasurements = (row: SellerCustomerUsageRollup) => [
  { label: 'Total tokens', value: usageCount(row.tokens_total) },
  { label: 'Input tokens', value: usageCount(row.tokens_input) },
  { label: 'Output tokens', value: usageCount(row.tokens_output) },
  { label: 'Provider calls', value: usageCount(row.provider_calls) },
];
