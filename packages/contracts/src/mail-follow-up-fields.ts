/** The reply preference is the one group in a draft. Its parsers and the check before
 *  omitting a blank recipe setting must agree on the names, even inside a task link. */
export const preferenceFields: readonly string[] = ['after_ms', 'notify_on_reply', 'continue_task', 'waiting_for'];
export const responderFields: readonly string[] = ['address', 'recipients'];
export const continuationFields: readonly string[] = ['watch_id', 'draft_id', 'task_ref', 'link_version', 'task_hash', 'replacement_hash'];
export const taskRefFields: readonly string[] = ['id', 'source_id', 'source_record_id', 'created_at'];

const group = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const hasUnknown = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).some(key => !keys.includes(key));

export const hasUnknownFollowUpFields = (value: unknown): boolean => {
  const preference = group(value), task = group(preference.continue_task);
  return hasUnknown(preference, preferenceFields) || hasUnknown(group(preference.waiting_for), responderFields)
    || hasUnknown(task, continuationFields) || hasUnknown(group(task.task_ref), taskRefFields);
};
