import { MESSENGER_VENDOR_SLUGS } from './messenger-vendors.js';
import type { ChatSessionSummary } from './chat.js';
import type { ChatMessengerSessionStatus } from './chat-delivery.js';

export const CHAT_HISTORY_SOURCES = ['all', 'webclient', 'messenger'] as const;
export const CHAT_HISTORY_VENDORS = ['all', ...MESSENGER_VENDOR_SLUGS] as const;
/** D-410 slice 4b — the automation filter's value for the cases of every AI automation, whichever it is. */
export const CHAT_HISTORY_ANY_AUTOMATION = 'any';
/** D-410 slice 4b — what the automation filter takes: `'any'`, or an automation's dish id (D-319's `dsh_` ids). */
export const CHAT_HISTORY_AUTOMATION_PATTERN = /^(?:any|dsh_[A-Za-z0-9_-]{1,120})$/;
export interface ChatHistoryFilters {
  source: typeof CHAT_HISTORY_SOURCES[number];
  vendor: typeof CHAT_HISTORY_VENDORS[number];
  needs_attention: boolean;
  /** D-410 slice 4b — only AI automation cases: every automation's (`'any'`), or one automation's, by its dish id.
   *  Absent: every chat.
   *  ⛔ Sent only to a server whose chat list answers `ai_case_filters_available`: an older one ignores it, and its
   *  list would read as filtered while holding every chat. */
  automation?: string;
  /** D-410 slice 4b — only the cases handed over to the owner. Absent: handed over or not. Sent as `automation` is. */
  handed_over?: true;
}
export const DEFAULT_CHAT_HISTORY_FILTERS: Readonly<ChatHistoryFilters> = {
  source: 'all', vendor: 'all', needs_attention: false,
};
export const parseChatHistoryFilters = (value: unknown): ChatHistoryFilters | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const {
    source = 'all', vendor = 'all', needs_attention = false, automation = 'all', handed_over = false,
  } = value as Record<string, unknown>;
  const parsedSource = CHAT_HISTORY_SOURCES.find(candidate => candidate === source);
  const parsedVendor = CHAT_HISTORY_VENDORS.find(candidate => candidate === vendor);
  if (!parsedSource || !parsedVendor || typeof needs_attention !== 'boolean' || typeof handed_over !== 'boolean') return null;
  if (typeof automation !== 'string' || automation !== 'all' && !CHAT_HISTORY_AUTOMATION_PATTERN.test(automation)) return null;
  return {
    source: parsedSource, vendor: parsedVendor, needs_attention,
    ...(automation !== 'all' ? { automation } : {}), ...(handed_over ? { handed_over: true as const } : {}),
  };
};
/** D-410 slice 4b — the filters a session's Messenger status decides, apart from the ones its case decides. */
export const chatHistoryMessengerFilters = (filters: ChatHistoryFilters): ChatHistoryFilters =>
  ({ source: filters.source, vendor: filters.vendor, needs_attention: filters.needs_attention });
/** D-410 slice 4b — whether a case decides what the list holds. */
export const hasChatHistoryCaseFilters = (filters: ChatHistoryFilters): boolean =>
  filters.automation !== undefined || filters.handed_over === true;
export const hasChatHistoryFilters = (filters: ChatHistoryFilters): boolean =>
  filters.source !== 'all' || filters.vendor !== 'all' || filters.needs_attention || hasChatHistoryCaseFilters(filters);

/** Legacy identities are useful even when the server predates bindings. A
 * renamed title is never evidence of a vendor or destination. */
export const chatSessionMessengerIdentity = (session: Pick<ChatSessionSummary, 'id' | 'messenger'>):
  { vendor: string; recipient: string } | null => {
  if (session.messenger) return { vendor: session.messenger.vendor, recipient: session.messenger.recipient };
  const legacy = /^messenger:([^:]+):(.+)$/.exec(session.id);
  return legacy ? { vendor: legacy[1]!, recipient: legacy[2]! } : null;
};
export const chatMessengerNeedsAttention = (status: ChatMessengerSessionStatus | undefined, stale = false): boolean => {
  if (stale || !status) return true;
  return !['active', 'webhook', 'connecting', 'checking'].includes(status.receive)
    || status.delivery === null || status.delivery.failed_count > 0
    || status.delivery.unknown_count > 0 || status.delivery.skipped_count > 0;
};
/** D-410 slice 4b — a Chat against the case filters: an AI automation's case, that automation's, handed over. */
export const chatSessionMatchesCaseFilters = (
  session: Pick<ChatSessionSummary, 'ai_case'>,
  filters: ChatHistoryFilters,
): boolean => {
  const aiCase = session.ai_case;
  if (filters.automation !== undefined && (aiCase === undefined
    || filters.automation !== CHAT_HISTORY_ANY_AUTOMATION && aiCase.automation_id !== filters.automation)) return false;
  return filters.handed_over !== true || aiCase?.handed_over === true;
};
export const chatSessionMatchesFilters = (
  session: Pick<ChatSessionSummary, 'id' | 'messenger' | 'ai_case'>,
  filters: ChatHistoryFilters,
  stale = false,
): boolean => {
  if (!chatSessionMatchesCaseFilters(session, filters)) return false;
  const messenger = chatSessionMessengerIdentity(session);
  if ((filters.source === 'webclient' && messenger) || (filters.source === 'messenger' && !messenger)) return false;
  if (filters.vendor !== 'all' && messenger?.vendor !== filters.vendor) return false;
  return !filters.needs_attention || messenger !== null && chatMessengerNeedsAttention(session.messenger, stale);
};
