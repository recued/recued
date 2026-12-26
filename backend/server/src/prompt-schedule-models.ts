import {
  aiAccountProviderFor, AI_ACCOUNT_NAMES, isFreePoolSource, type AiAccount,
  type PromptModelIssue, type PromptModelOption, type PromptModelOptions,
} from '@recued/contracts';
import { describeLLMAvailability, LLMError, type FreePoolApiEntry, type LLMConfig, type LLMSlot, type QuotaTracker } from '@recued/llm';

/** A local read of the same account and quota state the matcher uses. Never
 * resolve a winner here: that would advance routing or promise a future choice. */
export function promptModelOptions(
  config: LLMConfig, quota: QuotaTracker, defaultSource: PromptModelOptions['default_source'],
  labelFor?: (id: string) => string | undefined,
): PromptModelOptions {
  const availability = describeLLMAvailability({ config, quota, tabProbe: async () => new Set() });
  const labels = new Map<string, string | undefined>();
  const describe = (source: LLMSlot | FreePoolApiEntry, daily: boolean, available: boolean): PromptModelOption => {
    const id = source.ai_connection_id;
    const provider = id && aiAccountProviderFor(source);
    if (id && labelFor && !labels.has(id)) labels.set(id, labelFor(id));
    const account = id && labels.get(id);
    const status = source.ai_connection_status;
    return {
      provider: provider ? AI_ACCOUNT_NAMES[provider] : ('provider_name' in source && source.provider_name) || source.provider,
      model: source.model,
      ...(account ? { account } : {}),
      status: status === 'limited' ? 'account_limit' : status === 'reconnect' ? 'reconnect'
        : status || !source.model || (!id && !source.api_key) ? 'unavailable'
        : daily ? 'daily_limit' : available ? 'ready' : 'cooldown',
    };
  };
  const result: PromptModelOptions = { default_source: defaultSource, free_pool: [], account_pool: [] };
  for (const key of ['slot_1', 'slot_2'] as const) {
    const slot = config[key];
    if (slot) result[key] = describe(slot, availability.slot_budget[key].over_cutoff, availability[key].available);
  }
  for (const [i, entry] of (config.free_pool ?? []).entries()) {
    if (!entry.enabled) continue;
    const daily = entry.daily_cap_tokens != null && quota.tokensToday(entry.id) >= entry.daily_cap_tokens;
    const option = describe(entry, daily, availability.free_pool[i]!.status.available);
    // A connected OpenRouter free model can legitimately belong to both pools.
    if (isFreePoolSource(entry)) result.free_pool.push(option);
    if (entry.ai_connection_id) result.account_pool.push(option);
  }
  return result;
}

/** Only classify the source that actually failed. For a refusal before a
 * provider call, require every eligible source in that route to be blocked.
 * Throttling, missing config and an unrelated paused account are not evidence. */
export function scheduledModelIssue(
  error: unknown, config: LLMConfig, quota: QuotaTracker, connectedPool: boolean,
  winner: LLMSlot | undefined, statusFor?: (id: string) => AiAccount['status'] | undefined,
): PromptModelIssue | undefined {
  if (!(error instanceof LLMError) || error.code !== 'AI_LLM_UNAVAILABLE') return;
  if (winner) {
    const status = winner.ai_connection_id && statusFor?.(winner.ai_connection_id);
    return status === 'limited' ? 'account_limit' : status === 'reconnect' ? 'reconnect' : undefined;
  }
  // A real matcher refusal names the layer and pin it actually evaluated.
  // A transport failure without that evidence stays a generic failure.
  const layer = error.details?.forceLayer, pin = error.details?.pinSlot;
  if (layer !== 'free' && layer !== 'byok' && !(layer === 'any' && connectedPool)) return;
  const options = promptModelOptions(config, quota, 'automatic');
  const candidates = connectedPool ? options.account_pool
    : layer === 'free' ? options.free_pool
    : pin === 'slot_1' || pin === 'slot_2' ? [options[pin]]
    : [options.slot_1, options.slot_2];
  const reasons = new Set<PromptModelIssue>();
  for (const option of candidates) {
    if (!option) continue;
    if (option.status === 'ready' || option.status === 'cooldown' || option.status === 'unavailable') return;
    reasons.add(option.status);
  }
  return reasons.size > 1 ? 'mixed' : reasons.values().next().value;
}
