import {
  AUTOMATION_SELECTION_LIMIT, RpcError, readWorkingDayClosedDates, canonicalizeIanaZone, zoneOffsetMsAt, zonedWallClockToEpochMs,
  type AutomationCapabilityRequest, type AutomationTimeChoice, type AutomationEarlierDraft, type AutomationPreviewInput, type AutomationRef,
  type AutomationRefusal, type AutomationRequest, type AutomationTaskScope, type AutomationTiming,
} from '@recued/contracts';
import { choice, localDay, shiftDay } from './check-capability.js';

const bad = (message: string): never => { throw new RpcError('bad_request', message, 400); };
export const fields = (raw: unknown, names: string[]): Record<string, unknown> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)
    || Object.keys(raw).some(key => !names.includes(key))) return bad('This check includes an unsupported setting.');
  return raw as Record<string, unknown>;
};
export const reference = (value: unknown): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\u0000-\u001f]/.test(value))
    return bad('Choose an item again.');
  return value;
};
export const readRef = (raw: unknown): AutomationRef => {
  const { id, revision } = fields(raw, ['id', 'revision']);
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1)
    return bad('Review the current version.');
  return { id: reference(id), revision };
};

export const readScope = (raw: unknown): AutomationTaskScope => {
  const { kind } = fields(raw, ['kind', 'ids', 'source_id']);
  if (kind === 'selected') {
    const { ids } = fields(raw, ['kind', 'ids']);
    if (!Array.isArray(ids) || !ids.length || ids.length > AUTOMATION_SELECTION_LIMIT || new Set(ids).size !== ids.length)
      return bad('Choose between 1 and 50 different tasks.');
    return { kind, ids: ids.map(reference) };
  }
  if (kind !== 'open' && kind !== 'due_week') return bad('Choose which tasks to check.');
  return { kind, source_id: reference(fields(raw, ['kind', 'source_id']).source_id) };
};

export const readCheck = (raw: unknown): AutomationCapabilityRequest => {
  const { action, destination } = fields(raw, ['action', 'scope', 'recipe_id', 'destination']);
  if (destination !== 'today') return bad('Only private results in Today are available here.');
  if (action === 'private_recipe')
    return { action, destination, recipe_id: reference(fields(raw, ['action', 'recipe_id', 'destination']).recipe_id) };
  if (action !== 'check_tasks') return bad('This type of check is unavailable.');
  return { action, destination, scope: readScope(fields(raw, ['action', 'scope', 'destination']).scope) };
};

const day = (value: unknown): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || !Number.isFinite(Date.parse(value)) || shiftDay(value, 0) !== value) return bad('Choose a valid date.');
  return value;
};
export const readTiming = (raw: unknown): AutomationTiming => {
  const { kind, time } = fields(raw, ['kind', 'date', 'time', 'weekday', 'through']);
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return bad('Choose a local check time.');
  if (kind === 'once') return { kind, time, date: day(fields(raw, ['kind', 'time', 'date']).date) };
  const { through, weekday } = fields(raw, ['kind', 'time', 'through', ...(kind === 'weekly' ? ['weekday'] : [])]);
  const end = through === undefined ? {} : { through: day(through) };
  if (kind === 'daily') return { kind, time, ...end };
  if (kind === 'weekly' && typeof weekday === 'number' && Number.isInteger(weekday) && weekday >= 1 && weekday <= 7)
    return { kind, weekday, time, ...end };
  return bad('Choose a day and how often to check.');
};
/** Incomplete timing is allowed only in a pending Chat task draft. */
export function readTimeChoice(raw:unknown): AutomationTimeChoice {
  const {kind, time, date, weekday, through, skip_dates, choose_dates} =
    fields(raw,['kind','time','date','weekday','through','skip_dates','choose_dates']);
  if (kind!==undefined && kind!=='once' && kind!=='daily' && kind!=='weekly')
    return bad('Choose a supported schedule.');
  if (time!==undefined && (typeof time!=='string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))
    return bad('Choose a local check time.');
  if (weekday!==undefined && (typeof weekday!=='number' || !Number.isInteger(weekday) || weekday<1 || weekday>7))
    return bad('Choose a weekday.');
  if ((date!==undefined && kind!=='once') || (weekday!==undefined && kind!=='weekly')
      || (kind==='once' && (through!==undefined || skip_dates!==undefined || choose_dates!==undefined))
      || (choose_dates!==undefined && choose_dates!==true))
    return bad('Check the repeat and its dates.');
  let skips:string[]=[];
  if (skip_dates!==undefined) {
    try { skips=readWorkingDayClosedDates(skip_dates); }
    catch { return bad('Choose up to 366 valid dates to skip.'); }
  }
  const end = through!==undefined ? day(through) : undefined;
  if (end && skips.some(d=>d>end)) return bad('Choose dates on or before the last check.');
  return { ...(kind && {kind}), ...(time && {time}), ...(date!==undefined && {date:day(date)}),
    ...(weekday!==undefined && {weekday}), ...(end && {through:end}),
    ...(skips.length && {skip_dates:skips}), ...(choose_dates && {choose_dates:true as const}) };
}

export function completeTaskTime(choice:AutomationTimeChoice): AutomationTiming | undefined {
  const {skip_dates,choose_dates,...clock}=choice;
  if (choose_dates || !clock.kind || !clock.time || (clock.kind==='weekly' && !clock.weekday)
      || (clock.kind==='once' && !clock.date)) return;
  const timing=readTiming(clock);
  if (timing.kind!=='once' && skip_dates?.length) timing.skip_dates=skip_dates;
  return timing;
}

export function readEarlier(raw: unknown): AutomationEarlierDraft {
  const {start_id,revision,review}=fields(raw,['start_id','revision','review']);
  if ((start_id===undefined)===(review===undefined) || (revision!==undefined && start_id===undefined))
    return bad('Choose one earlier draft.');
  return start_id===undefined ? {review:readRef(review)}
    : {start_id:reference(start_id),...(revision!==undefined && {revision:readRef({id:start_id,revision}).revision})};
}

export const readPreview = (raw: unknown): AutomationPreviewInput => {
  const { submission_id, replaces, request, start_id, start_revision, fresh_from_result, previous_chat, confirm_schedule } = fields(raw,
    ['submission_id', 'replaces', 'request', 'start_id', 'start_revision', 'fresh_from_result', 'previous_chat', 'confirm_schedule']);
  if (confirm_schedule !== undefined && (confirm_schedule !== true || (!replaces && !start_id)))
    return bad('Choose the draft whose schedule you checked.');
  let previous: AutomationPreviewInput['previous_chat'];
  if (previous_chat !== undefined) {
    if (!start_id || replaces !== undefined || fresh_from_result !== undefined)
      return bad('Choose a new Chat draft to replace the previous one.');
    previous = readEarlier(previous_chat);
  }
  if (fresh_from_result !== undefined && (fresh_from_result !== true || !start_id || replaces !== undefined))
    return bad('Choose the saved result to review a fresh list.');
  const { scope, timing, time_zone, destination } = fields(request, ['scope', 'timing', 'time_zone', 'destination']);
  if (destination !== 'today') return bad('Choose a private result in Today.');
  const zone = canonicalizeIanaZone(time_zone);
  if (!zone) return bad('Choose a time zone.');
  return {
    submission_id: reference(submission_id), ...(replaces !== undefined ? { replaces: readRef(replaces) } : {}),
    ...(start_id !== undefined ? { start_id: reference(start_id) } : {}),
    ...(start_revision!==undefined && {start_revision:readRef({id:start_id,revision:start_revision}).revision}),
    ...(fresh_from_result === true && { fresh_from_result }),
    ...(confirm_schedule === true && { confirm_schedule }),
    ...(previous && { previous_chat: previous }),
    request: { scope: readScope(scope), timing: completeTaskTime(readTimeChoice(timing)) ?? bad('Complete the schedule first.'), time_zone: zone, destination },
  };
};

/** A missed occurrence is not permission to read new data past the final local day. */
export const pastReportEnd = (timing: AutomationTiming, zone: string, now: number): boolean =>
  timing.kind !== 'once' && !!timing.through && localDay(now, zone) > timing.through;

/** Advance calendar days, never 24-hour intervals. A repeated wall minute runs
 * once, at its first occurrence. A missing recurring clock time skips that day.
 * A missing or ambiguous one-off requires the owner to choose a unique time. */
export const nextCheck = (timing: AutomationTiming, zone: string, after: number): number | null => {
  const start = localDay(after, zone);
  const skip = new Set(timing.kind==='once' ? [] : timing.skip_dates);
  for (let i = 0; i <= 14 + 7 * skip.size; i++) {
    const date = timing.kind === 'once' ? timing.date : shiftDay(start, i);
    if (timing.kind !== 'once' && timing.through && date > timing.through) return null;
    if (timing.kind === 'weekly' && (new Date(date).getUTCDay() || 7) !== timing.weekday) continue;
    if (skip.has(date)) continue;
    const wall = date + 'T' + timing.time;
    const guess = zonedWallClockToEpochMs(wall, zone);
    if (guess === null) return null;
    const utc = Date.parse(wall + ':00Z');
    const candidates = [...new Set([-1, 0, 1].map(delta => utc - zoneOffsetMsAt(guess + delta * 86_400_000, zone)))]
      .filter(at => at + zoneOffsetMsAt(at, zone) === utc).sort((a, b) => a - b);
    const first = candidates[0];
    if (timing.kind === 'once') return candidates.length === 1 && first! > after ? first! : null;
    if (first !== undefined && first > after) return first;
  }
  return null;
};

// A delay is elapsed time, even across midnight or a clock change. A
// one-time review stores whole minutes. Never round the check earlier.
export function delayedTaskTime(minutes:number, at:number, zone:string, reviewZone?:string) {
  const due=Math.ceil(at/60_000)*60_000+minutes*60_000;
  const inZone=(name:string)=>{
    const wall=new Date(due+zoneOffsetMsAt(due,name)).toISOString();
    const timing={kind:'once',date:wall.slice(0,10),time:wall.slice(11,16)} as const;
    return nextCheck(timing,name,at)===due ? timing : null;
  };
  const timing=inZone(zone);
  if (!timing) return null;
  // Only the Chat clock belongs in the prompt. The same instant must
  // also have an unambiguous representation on the review's clock.
  if (reviewZone===undefined || reviewZone===zone) return {timing,due};
  const name=canonicalizeIanaZone(reviewZone);
  if (!name) return null;
  const review=inZone(name);
  return review ? {timing,due,review:{zone:name,timing:review}} : null;
}

/** Resolve the owner's choices identically for a new request or a reused result. */
export const resolveRequest = (request: Partial<AutomationRequest>, zone: string, now: number):
  AutomationRefusal | { request: AutomationRequest; next_at: number } => {
  const { scope, timing, destination, time_zone } = request;
  if (!scope) return choice('selection', 'Which tasks should I check?');
  if (destination !== 'today') return choice('destination', 'Should the result go to your private Today page?');
  if (!timing) return choice('timing', 'When should I check and how often?');
  if (!time_zone || canonicalizeIanaZone(zone) !== time_zone)
    return choice('timing', 'Your time zone changed. Check the time again.');
  const next_at = nextCheck(timing, time_zone, now);
  if (next_at === null) return choice('timing', 'Choose a future time that occurs once on that day.');
  return { request: { scope, timing, destination, time_zone }, next_at };
};
