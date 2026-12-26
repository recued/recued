import { LIST_VOCABULARIES } from '@recued/contracts';
import { isPlainRecord } from '@recued/renderer';

/** The app and settled chat rows have the step tallies. Chat's immediate reply carries the same channels
 *  beside the model's answer. Only an actual failure line on the card can take the place of the note. */
export const deliveryNote = (
  steps: unknown,
  sections: readonly { type: string; data: unknown }[],
  chatChannels?: unknown,
): string | undefined => {
  const { choices, normalize } = LIST_VOCABULARIES.notification_channels!;
  // As Settings names them. "Email" and "In-app" are no brands, so inside the sentence they are written small.
  const nameOf = (channel: unknown): string | undefined => {
    const name = choices.find(({ value }) => value === channel)?.label;
    return channel === 'email' || channel === 'in_app' ? name?.toLowerCase() : name;
  };
  const missing = new Set<string>();
  const add = (channels: unknown): void => {
    if (!Array.isArray(channels)) return;
    for (const channel of channels) {
      const name = nameOf(channel);
      if (name) missing.add(name);
    }
  };
  add(chatChannels);
  if (Array.isArray(steps)) for (const step of steps) {
    if (isPlainRecord(step) && step.skipped !== true) add(step.failed_channels);
  }
  if (!missing.size) return undefined;

  // A recipe can already say “Could not send to   Slack”. Count only the channels it actually names.
  for (const { type, data } of sections) {
    if (type !== 'summary' || !isPlainRecord(data) || !Array.isArray(data.fields)) continue;
    for (const field of data.fields) {
      if (!isPlainRecord(field) || typeof field.label !== 'string'
        || !/^(?:(?:could not|couldn['’]t|failed to) (?:send|deliver)(?: to)?|not delivered(?: to)?|failed(?: channels| deliveries)?)[:.]?$/iu.test(field.label.trim())) continue;
      const channels = typeof field.value === 'string' ? field.value.split(/,|\band\b|\bor\b/iu) : field.value;
      if (!Array.isArray(channels)) continue;
      for (const channel of channels) {
        const name = nameOf(normalize(channel));
        if (name) missing.delete(name);
      }
    }
  }
  return missing.size ? `Couldn’t send to ${new Intl.ListFormat('en', { type: 'disjunction' }).format(missing)}.` : undefined;
};
