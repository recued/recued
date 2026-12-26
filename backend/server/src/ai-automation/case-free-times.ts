/** D-410 part 5c, step 3a — the owner's free times, read by a booking case's turn (`case.free_times`, spec §7.5, §6).
 *
 *  The turn names a day. This writes the app's read from the automation's setting, which the turn's source carries,
 *  finds the connection the app reads through by D-320's rule for a run that names none (as the lookup does), and runs
 *  the read through the chat's own raw-op dispatch under the turn's own source. So the catalog gate decides it as it
 *  decides every read inside an AI automation, and that app's free-times read is the one read of it the gate lets
 *  through (`decideAiAutomationRead`). What the app returned is kept to the free start times of the owner's day,
 *  written in the owner's zone, before the turn sees it: no event and no person reaches it. */
import {
  AI_AUTOMATION_BOOKING_APPS,
  AI_AUTOMATION_FREE_TIMES_WORDS,
  BOOKING_APP_NAMES,
  aiAutomationFreeTimesDay,
  aiAutomationTurnBookingOf,
  aiAutomationOf, bookingDays, type AiAutomationBookingSetting, bookingDayAllowed, bookingDayFreeStarts,
  bookingDayFreeTimesArgs,
  type ChatDispatchContext,
  type ChatDispatchResult,
} from '@recued/contracts';

import { formatIsoWithOffset } from '../collections/calendar/iso-offset.js';
import { OP_TOOL_PREFIX } from '../raw-op-tool-catalog.js';
import { caseLookupConnection, type CaseLookupDeps } from './case-lookup.js';

export interface CaseFreeTimesDeps extends Pick<CaseLookupDeps, 'manifestOf' | 'contractScan' | 'enrolled' | 'rawOpDispatch'> {
  /** The owner's IANA zone, read per call. */
  readonly availableAt?: (desk:string,at:number)=>boolean;
  readonly currentBooking?: (id: string) => AiAutomationBookingSetting | undefined;
  readonly timeZone: () => string;
  readonly now?: () => number;
}

/** Whether the app's free-times read is installed: its catalog holds the op under Recued's own operation id. */
const freeTimesInstalled = (deps: CaseFreeTimesDeps, catalog_slug: string, operation_id: string): boolean => {
  const manifest = deps.manifestOf(catalog_slug);
  return manifest !== undefined && Object.values(manifest.operations ?? {})
    .some((operation) => operation?.operation_id === operation_id);
};

/** Read the owner's free times for the day the turn named. */
export const runCaseFreeTimes = async (
  deps: CaseFreeTimesDeps, args: unknown, ctx: ChatDispatchContext,
): Promise<ChatDispatchResult> => {
  const booking = aiAutomationTurnBookingOf(ctx.execution_source);
  if (booking === undefined) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_FREE_TIMES_WORDS.not_booking };
  const raw = args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  const now = (deps.now ?? Date.now)();
  const zone = deps.timeZone();
  const source = aiAutomationOf(ctx.execution_source);
  const current = () => {
    if (!source || source.hiring || !deps.currentBooking) return true;
    const live = deps.currentBooking(source.automation_id);
    return live && live.app === booking.app && live.event_type === booking.event_type
      && live.afternoons_only === booking.afternoons_only && bookingDays(live).join() === bookingDays(booking).join()
      && zone === deps.timeZone();
  };
  const changed = { ok: false as const, reason: 'invalid_args' as const, detail: 'The booking rules changed. Check again.' };
  if (!current()) return changed;
  const asked = aiAutomationFreeTimesDay(raw.day, { now, zone });
  if ('refusal' in asked) return { ok: false, reason: 'invalid_args', detail: asked.refusal };
  if (!bookingDayAllowed(booking, asked.day)) return { ok: false, reason: 'invalid_args',
    detail: booking.allowed_days ? 'Choose one of the selected booking days in the owner’s time zone.' : 'This automation offers appointments Monday through Friday only. Choose a weekday in the owner’s time zone.' };
  const app = AI_AUTOMATION_BOOKING_APPS[booking.app];
  if (!freeTimesInstalled(deps, app.catalog_slug, app.free_times.operation_id)) {
    return { ok: false, reason: 'connection_unavailable', detail: AI_AUTOMATION_FREE_TIMES_WORDS.no_app };
  }
  const connection = caseLookupConnection(deps, app.catalog_slug);
  if (connection === undefined) {
    return { ok: false, reason: 'connection_unavailable', detail: AI_AUTOMATION_FREE_TIMES_WORDS.no_account };
  }
  const read = await deps.rawOpDispatch(`${OP_TOOL_PREFIX}${app.free_times.raw_op_id}`, {
    connection, ...bookingDayFreeTimesArgs({ booking, day: asked.day, now }),
  }, ctx);
  // The gate's refusal, or the app's error, as it came; a read held for the owner is told as the raw op tells it.
  if (!read.ok || read.run_held !== undefined) return read;
  if (!current()) return changed;
  const starts = bookingDayFreeStarts({ booking, app: booking.app, day: asked.day, zone, now, returned: read.result });
  if (starts === undefined) return { ok: false, reason: 'execution_error', detail: AI_AUTOMATION_FREE_TIMES_WORDS.unreadable };
  return {
    ok: true,
    result: {
      // Step 3c — the day's weekday, so the turn never names it from its own count (measured: a "Saturday" read as the 13th).
      day: asked.day, weekday: new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(Date.parse(`${asked.day}T12:00:00Z`)),
      time_zone: zone, app: BOOKING_APP_NAMES[booking.app],
      free: starts.filter(t => source && deps.availableAt?.(source.automation_id,t) !== false).map((at) => formatIsoWithOffset(at, zone)),
    },
  };
};
