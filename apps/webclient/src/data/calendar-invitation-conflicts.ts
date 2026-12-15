import type { CalendarOverlapRequest, CalendarOverlapResult } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import {
  calendarOverlapMatches, calendarOverlapSourcesIncomplete, renderCalendarOverlapResults, type CalendarOverlapCaller,
} from './calendar-overlap-preview.js';

type Availability =
  | { result: CalendarOverlapResult; overlaps: boolean; incomplete: boolean; invitationCalendarMissing: boolean }
  | { error: string; retry: boolean; reopen: boolean };

/** A complete, clear check can continue directly. Once a review opens, wait for confirmation. */
export const reviewCalendarInvitationConflicts = async (
  doc: Document | undefined, input: CalendarOverlapRequest, read: CalendarOverlapCaller | undefined, signal: AbortSignal,
): Promise<boolean> => {
  const request = { ...input, include_bookings: true };
  const check = async (): Promise<Availability> => {
    if (!read) return { error: 'Checking other saved events is unavailable.', retry: false, reopen: false };
    try {
      const result = await read(request);
      if (!calendarOverlapMatches(result, request)) {
        return { error: 'The schedule check did not return results for this time.', retry: true, reopen: false };
      }
      const bookings = result.bookings;
      const invitationCalendarMissing = !!request.exclude && !result.sources.some(source => source.slug === request.exclude?.slug);
      return {
        result, invitationCalendarMissing,
        overlaps: result.events.length > 0 || (bookings?.status === 'checked' && bookings.overlaps.length > 0),
        incomplete: invitationCalendarMissing || calendarOverlapSourcesIncomplete(result)
          || bookings?.status !== 'checked' || bookings.truncated,
      };
    } catch (cause) {
      const failure = classifyRpcError(cause);
      const reopen = failure.code === 'resource_changed';
      return { error: failure.copy, retry: !reopen && failure.code !== 'unknown_method', reopen };
    }
  };
  const clear = (view: Availability) => 'result' in view && !view.overlaps && !view.incomplete;
  let view = await check();
  if (signal.aborted) return false;
  if (clear(view)) return true;
  if (!doc) return false;

  const ui = createFilePickerDialog<boolean>(doc, 'Review before accepting', signal);
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const details = doc.createElement('div');
  const button = (label: string) => {
    const control = doc.createElement('button');
    control.type = 'button';
    control.textContent = label;
    return control;
  };
  const retry = button('Retry check');
  const accept = button('Accept anyway');
  let checking = false;
  const paint = () => {
    details.innerHTML = 'result' in view ? renderCalendarOverlapResults(view.result, { includeBookings: true }) : '';
    const title = 'result' in view
      ? view.overlaps ? 'This time overlaps other saved events or bookings.' : 'No overlaps found in the schedule checked.'
      : view.error;
    const warning = 'result' in view && view.incomplete
      ? view.invitationCalendarMissing ? ' The invitation’s calendar was unavailable in this check.' : ' Some schedule information could not be checked.'
      : '';
    status.textContent = checking ? 'Checking saved events and bookings…' : title + warning;
    retry.hidden = 'result' in view ? !view.incomplete : !view.retry;
    retry.disabled = accept.disabled = checking;
    accept.hidden = 'error' in view && view.reopen;
    accept.textContent = clear(view) ? 'Accept invitation' : 'Accept anyway';
  };
  retry.addEventListener('click', async () => {
    if (checking || !ui.alive()) return;
    checking = true;
    paint();
    status.focus();
    const next = await check();
    if (!ui.alive()) return;
    view = next;
    checking = false;
    paint();
  });
  accept.addEventListener('click', () => { if (!accept.disabled && !accept.hidden) ui.close(true); });
  ui.body.append(status, details, retry);
  ui.actions.append(accept);
  paint();
  ui.show();
  if (ui.alive()) status.focus();
  return (await ui.result) === true;
};
