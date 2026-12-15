import {
  CALENDAR_TIME_BLOCK_MAX_MINUTES,
  type CalendarEventSnapshot, type CalendarTimeBlockReview, type CalendarTimeBlockReviewRequest,
  type CalendarTimeBlockSaveRequest, type CalendarTimeBlockSaveResult, type CalendarTimeBlockSide, type CalendarTimeBlockWindow,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { renderCalendarOverlapResults } from './calendar-overlap-preview.js';

export interface CalendarTimeBlockCallers {
  review(input: CalendarTimeBlockReviewRequest): Promise<CalendarTimeBlockReview>;
  save(input: CalendarTimeBlockSaveRequest): Promise<CalendarTimeBlockSaveResult>;
}

export const calendarTimeBlockLabel = ({ start_at, end_at, timezone }: CalendarTimeBlockWindow): string => {
  try {
    const clock = new Intl.DateTimeFormat(undefined, {
      timeZone: timezone, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    });
    return [start_at, end_at].map(at => clock.format(at)).join(' – ');
  } catch {
    return [start_at, end_at].map(at => new Date(at).toISOString()).join(' – ');
  }
};

export const openCalendarTimeBlockDialog = (
  doc: Document, state: NonNullable<CalendarEventSnapshot['time_blocks']>, initial: CalendarTimeBlockSide,
  callers: CalendarTimeBlockCallers, signal: AbortSignal,
) => {
  const ui = createFilePickerDialog<CalendarTimeBlockSaveResult>(doc, 'Block time around event', signal);
  const when = doc.createElement('select');
  when.add(new Option('Before the appointment', 'before'));
  when.add(new Option('After the appointment', 'after'));
  when.value = initial;
  const duration = doc.createElement('input');
  duration.type = 'number'; duration.min = '1'; duration.max = String(CALENDAR_TIME_BLOCK_MAX_MINUTES);
  duration.step = '1'; duration.required = true;
  const label = (text: string, input: HTMLElement) => {
    const label = doc.createElement('label');
    label.style.cssText = 'display:grid; gap:4px; margin:8px 0;';
    input.setAttribute('aria-label', text);
    label.append(text, input);
    return label;
  };
  const comparison = doc.createElement('div');
  comparison.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,8rem),1fr)); gap:12px;';
  const conflicts = doc.createElement('section');
  conflicts.setAttribute('aria-label', 'Calendar conflicts');
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.style.cssText = 'flex-basis:100%; margin:0;';
  const primary = doc.createElement('button'); primary.type = 'button';

  const card = (heading: string, window: CalendarTimeBlockWindow) => {
    const section = doc.createElement('section'); section.setAttribute('aria-label', heading);
    const name = doc.createElement('h3'); name.textContent = heading;
    const time = doc.createElement('p'); time.textContent = calendarTimeBlockLabel(window);
    section.append(name, time);
    return section;
  };
  ui.body.append(label('When', when), label('Duration in minutes', duration), comparison, conflicts);
  ui.actions.append(status, primary);
  const report = (message: string) => { status.textContent = message; status.hidden = !message; };
  const side = (): CalendarTimeBlockSide => when.value === 'after' ? 'after' : 'before';
  const resetMinutes = () => { duration.value = String(state.blocks.find(block => block.side === side())?.minutes ?? 30); };

  let checked: { input: CalendarTimeBlockReviewRequest; review: CalendarTimeBlockReview } | undefined;
  let pending: CalendarTimeBlockSaveRequest | undefined;
  let loading = false, saving = false, generation = 0;
  const controls = () => {
    when.disabled = duration.disabled = saving || pending !== undefined;
    ui.cancel.disabled = saving;
    ui.cancel.textContent = pending && !saving ? 'Close' : 'Cancel';
    comparison.hidden = conflicts.hidden = checked === undefined;
    primary.disabled = loading || saving || checked?.review.unchanged === true;
    primary.textContent = saving ? 'Saving…' : pending ? 'Retry save' : checked
      ? checked.review.saved ? 'Move time block' : 'Save time block'
      : 'Review time';
  };
  const resetReview = () => { generation++; checked = undefined; loading = false; controls(); report(''); };
  const reviewTime = async () => {
    if (saving || loading || pending || !ui.alive()) return;
    if (!duration.checkValidity()) {
      report('Choose a whole number of minutes from 1 to ' + CALENDAR_TIME_BLOCK_MAX_MINUTES + '.');
      duration.focus(); return;
    }
    const visit = ++generation;
    const input: CalendarTimeBlockReviewRequest = { appointment: state.appointment, side: side(), minutes: Number(duration.value) };
    loading = true; checked = undefined; report('Checking the proposed time…'); controls();
    try {
      const review = await callers.review(input);
      if (!ui.alive() || generation !== visit) return;
      if (!/^[0-9a-f]{64}$/u.test(review.review_id)
        || review.proposed.start_at !== review.conflicts.start_at || review.proposed.end_at !== review.conflicts.end_at
        || review.proposed.timezone !== review.conflicts.timezone || review.conflicts.is_all_day) {
        throw new Error('The server could not confirm the proposed time.');
      }
      comparison.replaceChildren(...(review.saved ? [card('Saved block', review.saved)] : []), card('Proposed block', review.proposed));
      conflicts.innerHTML = renderCalendarOverlapResults(review.conflicts, { includeBookings: review.conflicts.bookings !== undefined });
      checked = { input, review };
      report(review.unchanged ? 'This block already matches the proposed time.' : '');
    } catch (error) {
      if (ui.alive() && generation === visit) report(classifyRpcError(error).copy);
    } finally {
      if (ui.alive() && generation === visit) { loading = false; controls(); }
    }
  };
  const save = async () => {
    if (!ui.alive() || loading || saving || !checked || checked.review.unchanged) return;
    const request = pending ?? { ...checked.input, review_id: checked.review.review_id };
    pending = request; saving = true; report('Saving the time block…'); controls();
    try {
      const result = await callers.save(request);
      if (!ui.alive()) return;
      if (result.review_id !== request.review_id || result.block?.slug !== 'local') throw new Error('The save reply could not be confirmed.');
      ui.close(result);
    } catch (error) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(error);
      if (failure.code === 'resource_changed' || failure.code === 'resource_conflict'
        || failure.code === 'invalid_args' || failure.code === 'forbidden' || failure.code === 'not_configured') {
        pending = undefined;
        checked = undefined;
        report(failure.copy);
      } else report(failure.copy + ' Retry this save to check its outcome.');
    } finally {
      saving = false;
      if (ui.alive()) controls();
    }
  };

  when.addEventListener('change', () => { resetMinutes(); resetReview(); void reviewTime(); });
  duration.addEventListener('input', resetReview);
  duration.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void reviewTime(); }
  });
  primary.addEventListener('click', () => { if (checked) void save(); else void reviewTime(); });
  resetMinutes(); controls();
  ui.show(); ui.cancel.focus({ preventScroll: true }); void reviewTime();
  return { result: ui.result, pending: () => saving };
};
