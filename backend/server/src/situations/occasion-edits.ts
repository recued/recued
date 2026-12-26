import { assetDateAt, OCCASION_TIME, isAssetDate, occasionWaitingForNext, RpcError, type AssetRule, type Occasion, type OccasionInput,
  type YoursCommand, type YoursCommandResult, type YoursSnapshot } from '@recued/contracts';
import type { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { learningDigest } from './learning.js';
import { occasionEventLink, releaseHeldEvent } from './occasion-calendar-sync.js';
import type { YoursServiceDeps } from './yours-service.js';

type Write = Extract<YoursCommand, { action: 'occasion.save' | 'occasion.rule' | 'occasion.mute' | 'occasion.delete' | 'occasion.next' }>;
type History = ReturnType<typeof createProactiveHistoryStore>;
const changed = (message = 'This occasion changed. Review the latest visit before saving.') => new RpcError('resource_changed', message, 409);
const ruleRevision = (occasion: Occasion, rule: AssetRule) => learningDigest([occasion.id, occasion.created_at, rule]);
const timing = (row: OccasionInput) => [row.month_day, row.source_next_on, row.after_each, row.time, row.time_zone, row.in_calendar];

/** A page edits the version it displayed. A reminder edits just its own rule, even if
 * the appointment has since moved. Read, compare and persist before the async clock tick. */
export const createOccasionEdits = (deps: YoursServiceDeps, history: History, now: () => number, zone: () => string,
  silencesClock: (rule: AssetRule | undefined) => boolean) => {
  const link = deps.occasionEvents || deps.occasionEventAdoption ? occasionEventLink(deps.db) : undefined;
  const calendar = () => deps.occasionEvents ? deps.situations.readSetting('occasion_calendar', null) : null;
  const reviewed = (occasion: Occasion, choice = calendar()) => {
    const event = link?.(occasion.id);
    return { revision: learningDigest([occasion, event, choice]), ...(event ? { event } : {}) };
  };
  const context = (rows: Occasion[]): NonNullable<YoursSnapshot['occasion_context']> => {
    const choice = calendar();
    return Object.fromEntries(rows.map(row => [row.id, { ...reviewed(row, choice),
      rules: Object.fromEntries(row.rules.map(rule => [rule.id, ruleRevision(row, rule)])) }]));
  };
  const current = (id: string): Occasion => {
    const row = history.occasion(id);
    if (!row) throw changed('This occasion was removed. Return to Occasions to review the list.');
    return row;
  };
  const persist = (previous: Occasion | undefined, input: OccasionInput, confirm?: boolean) => {
    if (previous && !confirm && previous.rules.some(rule => rule.enabled && !rule.muted && rule.consequence === 'floor'
      && (input.muted || silencesClock(input.rules.find(value => value.id === rule.id))))) {
      throw new Error('Confirm stopping this safety, legal or travel clock');
    }
    return history.saveOccasion({ ...input,
      ...(input.time && input.time_zone === undefined ? { time_zone: zone() } : {}),
      ...(previous?.source ? { source_pinned: true, ...(previous.month_day !== input.month_day ? { source_next_on: undefined } : {}) } : {}) }, now());
  };
  const write = deps.db.transaction((input: Write): YoursCommandResult => {
    if (input.action === 'occasion.save') {
      const draft = input.occasion;
      const previous = draft.id === undefined ? undefined : current(draft.id);
      const state = previous && reviewed(previous);
      if (input.expected_revision !== undefined && (!state || input.expected_revision !== state.revision
        || learningDigest(draft.rules) !== learningDigest(previous?.rules))) throw changed();
      if (input.detach_event === true) {
        if (!state?.event?.adopted || !previous || !input.expected_revision) throw changed();
        // Detaching never changes or deletes the original calendar event.
        releaseHeldEvent(deps.db, previous.id, state.event.source_id);
      } else if (previous && state?.event?.adopted && learningDigest(timing(draft)) !== learningDigest(timing(previous))) {
        throw changed('This occasion follows a calendar appointment. Open the event or choose a separate schedule first.');
      }
      const saved = persist(previous, draft, input.confirm_floor_mute);
      return { id: saved.id, message: input.detach_event ? 'Separate schedule saved. The original calendar event is unchanged.'
        : saved.after_each ? 'Occasion saved. Recued will ask for the next date after each visit.'
        : saved.source_next_on !== undefined && !saved.source ? 'One-time occasion saved.' : 'Annual occasion saved.' };
    }
    const occasion = current(input.id);
    if (input.action === 'occasion.rule' || input.action === 'occasion.mute') {
      const id = input.action === 'occasion.mute' ? input.rule_id : input.rule.id;
      const old = occasion.rules.find(rule => rule.id === id);
      if (old ? ruleRevision(occasion, old) !== input.expected_rule : input.action === 'occasion.mute' || input.expected_rule !== null) {
        throw changed('This reminder changed or was removed. Review the latest reminders before trying again.');
      }
      if (input.action === 'occasion.mute' && typeof input.muted !== 'boolean') throw new Error('Choose whether to mute the reminder');
      const next = input.action === 'occasion.rule' ? input.rule : { ...old!, muted: input.muted, pinned: true };
      const rules = old ? occasion.rules.map(rule => rule.id === id ? next : rule) : [...occasion.rules, next];
      persist(occasion, { ...occasion, rules }, input.confirm_floor_mute);
      return { id: occasion.id, message: input.action === 'occasion.rule' ? 'Reminder saved.' : input.muted ? 'Reminder muted.' : 'Reminder resumed.' };
    }
    if (input.action === 'occasion.delete') {
      if (input.expected_revision !== reviewed(occasion).revision) throw changed();
      if (!input.confirm_floor_delete && occasion.rules.some(rule => rule.enabled && rule.consequence === 'floor')) {
        throw new Error('Confirm removing this safety, legal or travel clock');
      }
      history.deleteOccasion(occasion.id);
      return { message: 'Occasion removed. Its open reminders will be withdrawn.' };
    }
    const today = assetDateAt(now(), zone());
    if ((input.expected_last_on !== undefined && (input.expected_last_on !== occasionWaitingForNext(occasion, today) || occasion.muted))
      || (input.expected_revision !== undefined && input.expected_revision !== reviewed(occasion).revision)) {
      throw changed('This visit has changed. Review its current date before answering.');
    }
    if (occasion.after_each !== true) throw new Error('This occasion does not ask for its next date');
    if (input.on === null) {
      const { after_each: _after, ...rest } = occasion;
      history.saveOccasion(rest, now());
      return { id: occasion.id, message: 'No next one: it keeps its last date.' };
    }
    if (typeof input.on !== 'string' || !isAssetDate(input.on) || input.on < today) throw new Error(`Choose ${today} or a later date`);
    // Making the next visit all-day clears its timed alert.
    const { time: _time, time_zone: _zone, alert_minutes: _alert, ...untimed } = occasion;
    if (input.time !== undefined && input.time !== null && (typeof input.time !== 'string' || !OCCASION_TIME.test(input.time))) throw new Error('Choose a time as HH:mm');
    const timed = input.time === undefined ? occasion : input.time === null ? untimed : { ...occasion, time: input.time, time_zone: occasion.time_zone ?? zone() };
    history.saveOccasion({ ...timed, source_next_on: input.on, month_day: input.on.slice(5) }, now());
    return { id: occasion.id, message: `Next one saved: ${input.on}${typeof input.time === 'string' ? ` at ${input.time}` : ''}.` };
  });
  return { context, change: async (input: Write) => {
    const saved = write.immediate(input);
    await deps.reminders?.tick();
    return saved;
  } };
};
