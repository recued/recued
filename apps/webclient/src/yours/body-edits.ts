import { readBodyRanges, workEntityIdFromIdempotencyKey, type YoursCommand, type YoursCommandResult, type YoursSnapshot } from '@recued/contracts';
import { rangeWords } from './body-goal-words.js';
import { readingValueWords } from './reading-words.js';

export type BodyEdit = Extract<YoursCommand, { action: 'goal.set' | 'range.set' }>;

/** Reconcile just the fields this owner submitted. Another tab may have changed the
 * deadline or the other end of the range. A new goal must also have our request's ID. */
export const checkBodyEdit = (edit: BodyEdit, state: YoursSnapshot): { current: string; saved?: YoursCommandResult } => {
  const body = state.assets.find(row => row.id === edit.asset_id);
  const reading = body?.readings[edit.reading];
  if (!body || !reading) return { current: 'This reading is no longer available.' };
  const sameUnit = reading.unit === edit.expected?.unit;
  const now = `Current reading ${readingValueWords(reading.value, reading.unit)}. `;
  if (edit.action === 'goal.set') {
    const id = edit.pursuit_id ?? (edit.idempotency_key && workEntityIdFromIdempotencyKey('asset', edit.idempotency_key));
    const candidates = state.goal_progress?.filter(row => row.goal.asset_id === body.id && row.goal.reading === edit.reading) ?? [];
    const match = candidates.find(row => row.pursuit_id === id);
    const shown = match ?? candidates[0];
    const current = now + (shown ? `Saved goal ${readingValueWords(shown.goal.target, shown.goal.unit)}${shown.target_on ? ' by ' + shown.target_on : ''}.`
      : 'No active goal found.');
    if (sameUnit && match && match.goal.unit === reading.unit
      && (edit.target === undefined || match.goal.target === edit.target)
      && (edit.target_on === undefined || edit.target_on === (match.target_on ?? null))) {
      return { current, saved: { id: match.pursuit_id, message: 'Goal verified.' } };
    }
    return { current };
  }
  const range = readBodyRanges(body.settings)[edit.reading];
  const current = now + (range ? `Saved range ${rangeWords(range)}, reviewed ${range.set_on}.` : 'No range saved.');
  const prior = edit.expected?.range;
  const matches = edit.intent === 'remove' ? !range
    : range && range.unit === reading.unit && (edit.intent === 'confirm'
      ? prior && range.set_on !== prior.set_on && range.low === prior.low && range.high === prior.high
      : (edit.low === undefined || range.low === (edit.low ?? undefined))
        && (edit.high === undefined || range.high === (edit.high ?? undefined)));
  return sameUnit && matches ? { current, saved: { id: body.id, message: 'Range verified.' } } : { current };
};
