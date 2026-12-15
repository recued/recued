import {
  CALENDAR_TIME_PROPOSAL_NOTE_MAX,
  type CalendarEventSnapshot,
  type CalendarEventTimeProposal,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { calendarTimeLabel } from './calendar-event-actions.js';
import type { CalendarOverlapCaller } from './calendar-overlap-preview.js';
import { createCalendarTimeFinder, type CalendarAvailabilityCaller } from './calendar-time-finder.js';
import { calendarWallClockCandidates, calendarWallClockValue } from './calendar-wall-clock.js';

export const openCalendarTimeProposalDialog = (
  doc: Document,
  event: CalendarEventSnapshot['event'],
  invitation: NonNullable<CalendarEventSnapshot['invitation']>,
  opts: { availability?: CalendarAvailabilityCaller; overlaps?: CalendarOverlapCaller; now?: () => number; signal: AbortSignal },
): Promise<CalendarEventTimeProposal | null> => {
  const ui = createFilePickerDialog<CalendarEventTimeProposal>(doc, 'Propose a new time', opts.signal);
  const zone = event.timezone;
  const now = opts.now ?? Date.now;
  const duration = event.end_at - event.start_at;
  const organizer = invitation.organizer.display_name
    ? `${invitation.organizer.display_name} <${invitation.organizer.email}>` : invitation.organizer.email;
  const recipient = doc.createElement('p');
  recipient.textContent = `Send a Maybe response from ${invitation.attendee_email} to ${organizer} for ${event.summary || 'this meeting'}.`;
  const original = doc.createElement('p');
  original.textContent = `Current start ${calendarTimeLabel(event.start_at, zone)}. Times use ${zone}.`;
  const startLabel = doc.createElement('label');
  startLabel.textContent = 'Proposed start';
  startLabel.className = 'calendar-proposal-field';
  const start = doc.createElement('input');
  start.className = 'data-input';
  start.type = 'datetime-local';
  start.step = '0.001';
  startLabel.append(start);
  const review = doc.createElement('p');
  review.setAttribute('role', 'status');
  const noteLabel = doc.createElement('label');
  noteLabel.textContent = 'Note to organizer (optional)';
  noteLabel.className = 'calendar-proposal-field';
  const note = doc.createElement('textarea');
  note.className = 'data-input';
  note.rows = 3;
  note.maxLength = CALENDAR_TIME_PROPOSAL_NOTE_MAX;
  noteLabel.append(note);
  const finderHost = doc.createElement('div');
  finderHost.className = 'calendar-proposal-finder';
  const find = doc.createElement('button');
  find.type = 'button';
  find.textContent = 'Find a time';
  find.hidden = !opts.availability && !opts.overlaps;
  const send = doc.createElement('button');
  send.type = 'button';
  send.textContent = 'Send proposal';
  send.disabled = true;
  let selected: number | undefined;

  const read = (): CalendarEventTimeProposal | null => {
    const candidates = calendarWallClockCandidates(start.value, zone);
    const at = selected ?? (candidates.length === 1 ? candidates[0] : undefined);
    send.disabled = true;
    if (!start.value) { review.textContent = 'Choose a new start to review its end time.'; return null; }
    if (at === undefined) {
      review.textContent = candidates.length > 1
        ? 'This hour repeats when the clock changes. Choose one of the suggested times or another start.'
        : 'Choose a time that exists in the meeting’s time zone.';
      return null;
    }
    if (at <= now() || at === event.start_at) {
      review.textContent = 'Choose a different start in the future.';
      return null;
    }
    const end = at + duration;
    review.textContent = `${calendarTimeLabel(at, zone)} to ${calendarTimeLabel(end, zone)}`;
    send.disabled = false;
    return { start_at: at, end_at: end, ...(note.value.trim() ? { note: note.value.trim() } : {}) };
  };

  const closeFinder = () => {
    finder.reset();
    finderHost.replaceChildren();
    find.hidden = false;
  };
  const finder = createCalendarTimeFinder({
    availability: opts.availability, call: opts.overlaps, actionAttr: 'data-calendar-proposal-find-action', focusAttr: 'data-calendar-proposal-find-focus',
    actionPrefix: 'calendar-event', now, usable: ui.alive,
    availabilityNote: 'These openings are based on the calendars available to you.',
    choose(slot) {
      selected = slot.start_at;
      start.value = calendarWallClockValue(slot.start_at, zone, 'millisecond');
      closeFinder();
      read();
      start.focus();
    },
  });
  find.addEventListener('click', () => {
    finder.open(calendarWallClockValue(event.start_at, zone).slice(0, 10), zone, 60, { durationMs: duration });
    finderHost.innerHTML = finder.render();
    finder.mount(finderHost);
    find.hidden = true;
    finderHost.querySelector<HTMLElement>('[data-calendar-proposal-find-focus="find-from"]')?.focus();
  });
  finderHost.addEventListener('input', event => finder.input(event.target as HTMLElement));
  finderHost.addEventListener('change', event => finder.input(event.target as HTMLElement));
  finderHost.addEventListener('click', event => {
    const action = (event.target as Element).closest('[data-calendar-proposal-find-action]')
      ?.getAttribute('data-calendar-proposal-find-action')?.replace(/^calendar-event-/, '');
    if (action === 'find-close') { closeFinder(); find.focus(); }
    else if (action) finder.action(action);
  });
  ui.signal.addEventListener('abort', () => finder.reset(), { once: true });
  start.addEventListener('input', () => { selected = undefined; read(); });
  start.addEventListener('change', () => { selected = undefined; read(); });
  send.addEventListener('click', () => {
    const proposal = read();
    if (proposal) ui.close(proposal);
    else start.focus();
  });
  const style = doc.createElement('style');
  style.textContent = `
    [data-chat-file-picker] label.calendar-proposal-field { display:grid; gap:4px; margin:12px 0; }
    .calendar-proposal-field input,.calendar-proposal-field textarea { box-sizing:border-box; width:100%; min-width:0; }
    .calendar-proposal-finder .calendar-time-results { block-size:auto; overflow:visible; scrollbar-gutter:auto; }
    [data-calendar-proposal-find-action] { max-width:100%; }
  `;
  ui.body.append(style, recipient, original, startLabel, review, find, finderHost, noteLabel);
  ui.actions.append(send);
  read();
  ui.show();
  start.focus();
  return ui.result;
};
