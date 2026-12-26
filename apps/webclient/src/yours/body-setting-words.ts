/** D-339 §3.1 — a Body's settings in words, on its page and in the window that changes one. A name says its unit, so both
 *  show the same number. The guide (`recued-docs/content/guides/body-signals.md` §14) lists them under these names. */
import { factName } from './fact-words.js';
import { assetFieldName, sourceWords } from './reading-words.js';

const NAMES: Readonly<Record<string, string>> = {
  values_on_request: 'AI reads the numbers only when you allow it',
  sensitive: 'Messages keep it private',
  sources: 'Where a reading comes from first',
  baseline_days: 'Days your usual comes from',
  min_days: 'Fewest of those days that make a usual',
  trend_days: 'Days the line and its trend cover',
  hrv_drop_percent: 'HRV counts as low this many % under your usual',
  resting_hr_rise_bpm: 'Resting heart rate counts as high this many beats a minute over your usual',
  short_sleep_minutes: 'A night counts as short under this many minutes',
  stale_weight_change_kg: 'A body fat is out of date once your weight has moved this many kg',
  stale_after_days: 'Days a body fat, lean body mass, muscle mass or waist stays fresh',
  stale_weight_days: 'Days a weight stays fresh',
  stale_height_days: 'Days a height stays fresh, under 18',
};

/** A setting's name; one the owner added is its key with spaces. */
export const bodySettingName = (key: string): string => Object.hasOwn(NAMES, key) ? NAMES[key]! : factName(key);

/** A setting's value as a person reads it. Undefined for what is no choice of theirs: the version and rules the type wrote,
 *  and sources while none is chosen. */
export const bodySettingValue = (key: string, value: unknown): string | undefined => {
  if (key === 'class_version' || key === 'class_rule_ids') return undefined;
  if (key === 'sources') {
    const chosen = Object.entries(value !== null && typeof value === 'object' ? value : {})
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !!entry[1]);
    return chosen.map(([reading, source]) => `${assetFieldName(reading)}: ${sourceWords(source)}`).join(', ') || undefined;
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return value === null ? 'Unknown' : typeof value === 'object' ? JSON.stringify(value) : String(value);
};
