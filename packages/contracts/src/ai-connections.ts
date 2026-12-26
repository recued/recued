/** The owner can choose the same saved grant for several models. Tokens, client
 * registrations and refresh state never cross the pairing boundary. */
export const AI_ACCOUNT_PROVIDERS = ['chatgpt', 'openrouter', 'poe', 'huggingface', 'copilot', 'chutes', 'gemini', 'claude'] as const;
export type AiAccountProvider = typeof AI_ACCOUNT_PROVIDERS[number];
export type PlatformAiProvider = 'chutes' | 'gemini' | 'claude';
export const isPlatformAiProvider = (p: AiAccountProvider): p is PlatformAiProvider =>
  p === 'chutes' || p === 'gemini' || p === 'claude';
export type DeviceAiProvider = 'huggingface' | 'copilot';
export const isDeviceAiProvider = (provider: AiAccountProvider): provider is DeviceAiProvider =>
  provider === 'huggingface' || provider === 'copilot';

export const AI_ACCOUNT_NAMES: Record<AiAccountProvider, string> = {
  chutes: 'Chutes', gemini: 'Gemini API', claude: 'Claude Platform',
  chatgpt: 'ChatGPT', openrouter: 'OpenRouter', poe: 'Poe', huggingface: 'Hugging Face', copilot: 'GitHub Copilot',
};
export interface AiProviderSetup {
  provider: AiAccountProvider;
  needs_client_id?: boolean;
  /** Public billing identifiers offered by the configured server. */
  project_id?: string;
  profiles?: string[];
  unavailable?: string;
}
/** A read-only check of an existing route. No credentials or prompt bodies cross this boundary. */
export type AiScheduleTarget =
  | { kind: 'account'; id: string }
  | { kind: 'slot'; key: 'slot_1' | 'slot_2' }
  | { kind: 'pool'; id: string; next?: 'free' | 'connected' | 'both' };
export interface AiScheduleImpact {
  title: string;
  enabled: boolean;
  route: import('./prompt-schedule.js').PromptScheduleModel | 'automatic';
  inherited?: 'conversation' | 'default';
}
export interface AiSourceUsage {
  source: string;
  model: string;
  tokens_today: number;
  limit?: number;
}
export interface AiAccount {
  id: string;
  provider: AiAccountProvider;
  label: string;
  uses: string[];
  /** Local counters follow each model source, even when several share one grant. */
  usage?: { day: string; sources: AiSourceUsage[] };
  key_usage_available?: true;
  status: 'connected' | 'reconnect' | 'limited' | 'unavailable';
  retry_at?: number;
  /** Monthly operator cap shared by every linked customer of this Claude app. */
  operator_limited?: true;
}
export type AiAccountRequest =
  | { action: 'list' }
  | { action: 'schedule_impact'; target: AiScheduleTarget }
  | { action: 'start'; provider: AiAccountProvider; account_id?: string; client_id?: string;
      project_id?: string; profile_id?: string }
  | { action: 'poll' | 'cancel'; attempt: string }
  | { action: 'models' | 'balance'; id: string }
  | { action: 'resume'; id: string; operator_limited?: true }
  | { action: 'disconnect'; id: string; uses: string[] };
export interface AiAccountResult {
  accounts?: AiAccount[];
  schedule_impact_available?: true;
  schedule_impact?: AiScheduleImpact[];
  providers?: AiProviderSetup[];
  user_code?: string;
  poll_after_ms?: number;
  points?: number;
  /** Scoped to the connected OpenRouter key, independent of the account balance. */
  router_usage?: { daily: number; remaining?: number; reset?: 'daily' | 'weekly' | 'monthly'; reset_at?: number };
  attempt?: string;
  authorize_url?: string;
  pending?: boolean;
  id?: string;
  models?: Array<{ id: string; name: string }>;
  notice?: string;
}
export type AiAccountCaller = (request: AiAccountRequest) => Promise<AiAccountResult>;

export const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';
// A Copilot binding identifies the SDK transport. Its GitHub token must
// never be used as a Chat Completions key.
const ACCOUNT_BASES = {
  chutes: 'https://llm.chutes.ai/v1', openrouter: OPENROUTER_API_BASE, poe: 'https://api.poe.com/v1',
  huggingface: 'https://router.huggingface.co/v1', copilot: 'https://api.githubcopilot.com',
};
export function aiAccountEndpoint(provider: AiAccountProvider) {
  switch (provider) {
    case 'chatgpt': return { provider: 'openai' as const, base_url: undefined };
    case 'gemini': return { provider: 'google' as const, base_url: undefined };
    case 'claude': return { provider: 'anthropic' as const, base_url: undefined };
    default: return { provider: 'openai-compatible' as const, base_url: ACCOUNT_BASES[provider] };
  }
}
export function aiAccountProviderFor(source: { provider?: unknown; base_url?: unknown }): AiAccountProvider | undefined {
  return AI_ACCOUNT_PROVIDERS.find(provider => {
    const endpoint = aiAccountEndpoint(provider);
    return source.provider === endpoint.provider && source.base_url === endpoint.base_url;
  });
}
export const isFreeRouterModel = (model: string): boolean =>
  model === 'openrouter/free' || /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+:free$/.test(model);

/** Existing free entries keep their routing. For account grants, only the
 * provider's explicitly free model IDs may satisfy a free-only request. */
export const isFreePoolSource = (entry: { ai_connection_id?: unknown; provider?: unknown; model?: unknown; base_url?: unknown }) =>
  !entry.ai_connection_id || (entry.provider === 'openai-compatible' && entry.base_url === OPENROUTER_API_BASE
    && typeof entry.model === 'string' && isFreeRouterModel(entry.model));
