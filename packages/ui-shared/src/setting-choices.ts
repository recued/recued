/** The captions of choices on a workflow form. Values and saved settings pass through unchanged. */
const captions: Readonly<Record<string, string>> = {
  '-_record.created_at': 'Newest first', '_record.created_at': 'Oldest first',
  review_in_days: 'Shortest review period first', '-review_in_days': 'Longest review period first',
  'CITED desc': 'Most cited first', 'P_PDATE_D desc': 'Most recently published first',
  'is-referenced-by-count': 'Number of citations', 'claude-code': 'Claude Code',
  'REPLY_MESSAGE_OR_FAIL': 'Reply only if the thread exists',
  'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD': 'Reply or start a new thread',
  CREATOR_APP_ONLY: 'Only the app that created the meeting',
  DO_NOT_GENERATE: 'No report', GENERATE_REPORT: 'Create a report',
  free_then_byok: 'Free first, then my own key', free_only: 'Free only', byok_only: 'My own key only',
  recued_and_mcp: 'Recued and MCP', mcp_only: 'MCP only',
  create_linear_issue: 'Create a Linear issue', dismiss_no_linear_work_needed: 'Dismiss without a Linear issue',
  dismiss_no_customer_impact: 'Dismiss because customers are unaffected',
  github_notification_insufficient: 'The GitHub notification is insufficient',
  custom_linear_routing: 'Send to a different team in Linear',
  needs_recued_closure_state: 'Track completion in Recued',
  recurring_ci_failure: 'Repeated build failure',
  fixed_cart: 'Fixed amount off the cart', fixed_product: 'Fixed amount off each product',
  mp3_44100_128: 'MP3, 44.1 kHz, 128 kbps', mp3_44100_64: 'MP3, 44.1 kHz, 64 kbps',
  mp3_22050_32: 'MP3, 22.05 kHz, 32 kbps', pcm_16000: 'PCM, 16 kHz', pcm_44100: 'PCM, 44.1 kHz',
  ulaw_8000: 'µ-law, 8 kHz',
};

const caption = (option: string): string => {
  if (Object.hasOwn(captions, option)) return captions[option]!;
  if (!/^[a-z]+(?:_[a-z0-9]+)+$/iu.test(option)) return option;
  return option.charAt(0).toUpperCase() + option.slice(1).toLowerCase().replaceAll('_', ' ');
};

/** Two different values must never get the same label, even on an owner-authored form. */
export const settingChoices = (options: readonly string[]): Array<{ value: string; label: string }> => {
  const choices = options.map(value => ({ value, label: caption(value) }));
  return new Set(choices.map(choice => choice.label)).size === options.length
    ? choices : options.map(value => ({ value, label: value }));
};
