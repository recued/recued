import {
  isSellerUsagePeriodGranularity,
  type SellerTier,
  type SellerUsageKind,
  type SellerUsagePeriodGranularity,
} from './seller.js';

export interface SellerCustomerUsagePolicy {
  readonly period_granularity: SellerUsagePeriodGranularity;
  readonly period_limit: number | null;
  readonly rate_limit_per_minute: number | null;
}

const objectRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

const optionalWholeNumber = (
  value: unknown,
  field: string,
): { ok: true; value: number | null } | { ok: false; message: string } => {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (!Number.isInteger(value) || (value as number) < 0) {
    return { ok: false, message: `${field} must be a non-negative integer` };
  }
  return { ok: true, value: value as number };
};

const policyValue = (
  obj: Record<string, unknown>,
  keys: readonly string[],
): unknown => {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
  }
  return undefined;
};

// Some stored policies use the original short spellings. The first present
// key wins, including an explicit null. Both the meter and the editor use this order.
const periodKeys = ['period_granularity', 'granularity', 'period'];
const limitKeys = (period_granularity: SellerUsagePeriodGranularity) => [
  'period_limit',
  'period_allowance',
  'allowance',
  period_granularity === 'day' ? 'daily_limit' : 'monthly_limit',
];
const rateKeys = [
  'rate_limit_per_min',
  'rate_limit_per_minute',
  'per_minute_rate_limit',
  'rate_per_minute',
  'per_minute',
];

export const resolveSellerCustomerUsagePolicy = (
  tier: Pick<SellerTier, 'usage_policy_json'>,
  usage_kind: SellerUsageKind,
): { ok: true; policy: SellerCustomerUsagePolicy } | { ok: false; message: string } => {
  const raw = tier.usage_policy_json[usage_kind];
  if (raw === undefined || raw === null) {
    return {
      ok: true,
      policy: {
        period_granularity: 'month',
        period_limit: null,
        rate_limit_per_minute: null,
      },
    };
  }
  const obj = objectRecord(raw);
  if (!obj) {
    return { ok: false, message: `${usage_kind} usage policy must be an object` };
  }

  const granularityRaw = policyValue(obj, periodKeys);
  const period_granularity =
    granularityRaw === undefined || granularityRaw === null
      ? 'month'
      : isSellerUsagePeriodGranularity(granularityRaw)
        ? granularityRaw
        : null;
  if (period_granularity === null) {
    return {
      ok: false,
      message: `${usage_kind} period_granularity must be 'day' or 'month'`,
    };
  }

  const limitRaw = policyValue(obj, limitKeys(period_granularity));
  const periodLimit = optionalWholeNumber(limitRaw, `${usage_kind}.period_limit`);
  if (!periodLimit.ok) return { ok: false, message: periodLimit.message };

  const rateRaw = policyValue(obj, rateKeys);
  const rateLimit = optionalWholeNumber(
    rateRaw,
    `${usage_kind}.rate_limit_per_minute`,
  );
  if (!rateLimit.ok) return { ok: false, message: rateLimit.message };

  return {
    ok: true,
    policy: {
      period_granularity,
      period_limit: periodLimit.value,
      rate_limit_per_minute: rateLimit.value,
    },
  };
};

/**
 * Replace only the selected kind's recognized fields. Drop shadowed aliases
 * when editing so that an older spelling cannot override the seller's change.
 * Keep extension data and leave other usage kinds untouched.
 */
export const setSellerUsageLimits = (
  policy: Record<string, unknown>,
  kind: SellerUsageKind,
  next: SellerCustomerUsagePolicy,
): void => {
  const entry = { ...objectRecord(policy[kind]) };
  for (const key of [...periodKeys, ...limitKeys('day'), ...limitKeys('month'), ...rateKeys]) {
    delete entry[key];
  }
  if (next.period_limit !== null) entry.period_limit = next.period_limit;
  if (next.rate_limit_per_minute !== null) entry.rate_limit_per_minute = next.rate_limit_per_minute;
  if (next.period_limit !== null || next.rate_limit_per_minute !== null) {
    entry.period_granularity = next.period_granularity;
  }
  if (Object.keys(entry).length) policy[kind] = entry;
  else delete policy[kind];
};
