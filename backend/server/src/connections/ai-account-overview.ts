import {
  isFreePoolSource, RpcError, type AiAccount, type AiScheduleImpact, type AiScheduleTarget,
  type AiSourceUsage, type ChatModelSourceId, type PromptSchedule,
} from '@recued/contracts';
import type { LLMConfig, QuotaTracker } from '@recued/llm';

/** The same counters used by the matcher and server.getLLMUsage. Usage belongs
 * to a source, never to the account's lifetime or a provider's invoice. */
export function withAiAccountUsage(accounts: AiAccount[], config: LLMConfig, quota: QuotaTracker): AiAccount[] {
  const now = Date.now(), day = quota.currentDay(now);
  const usage = new Map<string, AiSourceUsage[]>();
  const add = (id: string | undefined, source: string, counter: string, model: string, limit?: number) => {
    if (!id) return;
    const rows = usage.get(id) ?? [];
    rows.push({ source, model, tokens_today: quota.tokensToday(counter, now),
      ...(limit !== undefined && limit > 0 ? { limit } : {}) });
    usage.set(id, rows);
  };
  for (const key of ['slot_1', 'slot_2'] as const) {
    const slot = config[key];
    if (slot) add(slot.ai_connection_id, key, key, slot.model, slot.daily_budget_tokens);
  }
  for (const row of config.free_pool ?? []) add(row.ai_connection_id, 'pool:' + row.id, row.id, row.model, row.daily_cap_tokens);
  return accounts.map(account => ({ ...account, usage: { day, sources: usage.get(account.id) ?? [] } }));
}

type RouteRow = Pick<PromptSchedule, 'title' | 'enabled' | 'model_source_id' | 'chat_model_override'>;
export interface AiScheduleReader {
  list(): Promise<RouteRow[]>;
  defaultSource(): ChatModelSourceId | null;
}

/** A slot pin is exact. A pool membership or automatic choice is only a
 * possibility. Never try the matcher or move a round-robin cursor for a preview. */
export async function aiScheduleImpact(
  target: AiScheduleTarget, config: LLMConfig, schedules: AiScheduleReader,
): Promise<AiScheduleImpact[]> {
  const routes = new Set<AiScheduleImpact['route']>();
  const invalid = () => new RpcError('bad_request', 'Choose an AI account, slot or pool entry.', 400);
  if (target?.kind === 'slot') {
    if (target.key !== 'slot_1' && target.key !== 'slot_2') throw invalid();
    routes.add(target.key);
  } else if (target?.kind === 'account' || target?.kind === 'pool') {
    if (typeof target.id !== 'string' || !target.id) throw invalid();
    if (target.kind === 'account') {
      for (const key of ['slot_1', 'slot_2'] as const) {
        if (config[key]?.ai_connection_id === target.id) routes.add(key);
      }
    }
    for (const entry of config.free_pool ?? []) {
      if (!entry.enabled || (target.kind === 'pool' ? entry.id : entry.ai_connection_id) !== target.id) continue;
      if (entry.ai_connection_id) routes.add('account_pool');
      if (isFreePoolSource(entry)) routes.add('free_pool');
    }
    // Switching from a key to a plan (or back) can change pool membership.
    if (target.kind === 'pool' && target.next !== undefined) {
      if (!['free', 'connected', 'both'].includes(target.next)) throw invalid();
      if (target.next !== 'free') routes.add('account_pool');
      if (target.next !== 'connected') routes.add('free_pool');
    }
  } else throw invalid();
  if (!routes.size) return [];
  if (routes.has('slot_1') || routes.has('slot_2')) routes.add('automatic');
  const selected = schedules.defaultSource();
  const fallback = selected && (selected === 'free_pool' || config[selected]) ? selected : 'automatic';
  const impact: AiScheduleImpact[] = [];
  for (const row of await schedules.list()) {
    const route = row.model_source_id ?? row.chat_model_override ?? fallback;
    if (!routes.has(route)) continue;
    impact.push({ title: row.title, enabled: row.enabled, route,
      ...(!row.model_source_id ? { inherited: row.chat_model_override ? 'conversation' as const : 'default' as const } : {}) });
  }
  return impact.sort((a, b) => Number(b.enabled) - Number(a.enabled));
}
