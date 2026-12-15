import {
  calendarMeetingEntryHref, calendarMeetingEntryOffset, savedTextUrls,
  type CalendarFollowUpRef, type CalendarMeetingNoteChangeRequest, type CalendarMeetingNoteGetRequest, type CalendarMeetingNoteView,
} from '@recued/contracts';
import { e } from '@recued/ui-shared/template';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface CalendarMeetingNoteCallers {
  get: (args: CalendarMeetingNoteGetRequest) => Promise<CalendarMeetingNoteView>;
  change: (args: CalendarMeetingNoteChangeRequest) => Promise<CalendarMeetingNoteView>;
}

type CurrentMeeting = { ref: CalendarFollowUpRef; visit: number; startAt: number };
type OpenedNote = NonNullable<CalendarMeetingNoteView['opened']>;
type OpenIntent = 'note' | 'entry' | 'add';

export const appendCalendarMeetingEntry = (body: string, ref: CalendarFollowUpRef, meeting: OpenedNote['meeting']): string => {
  let date: string;
  try {
    date = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeZone: meeting.is_all_day ? 'UTC' : meeting.timezone }).format(meeting.start_at);
  } catch {
    date = new Date(meeting.start_at).toISOString().slice(0, 10);
  }
  const separator = !body || /\n\n$/u.test(body) ? '' : /\n$/u.test(body) ? '\n' : '\n\n';
  return body + separator + '## [' + date + '](<' + calendarMeetingEntryHref(ref) + '>)\n\n';
};

export const focusCalendarMeetingEntry = (root: HTMLElement, body: string, href: string): boolean => {
  const offset = calendarMeetingEntryOffset(body, href);
  if (offset < 0) return false;
  const matching = Array.from(root.querySelectorAll<HTMLAnchorElement>('[data-note-body] a')).filter(link => link.getAttribute('href') === href);
  const formatted = matching.find(link => link.parentElement?.tagName === 'H2');
  // Plain rendering preserves the same ordering as the saved note text.
  const before = savedTextUrls(body.slice(0, offset)).filter(link => link.href === href).length;
  const target = formatted?.parentElement ?? matching[before];
  if (!target) return false;
  target.scrollIntoView({ block: 'center' });
  target.focus({ preventScroll: true });
  return true;
};

export const createCalendarMeetingNotes = (opts: {
  root: HTMLElement;
  callers?: CalendarMeetingNoteCallers;
  current: () => CurrentMeeting | null;
  blocked: () => boolean;
  pickNote: (current: () => boolean) => Promise<CalendarMeetingNoteChangeRequest['note'] | undefined>;
  openNote: (opened: OpenedNote, intent: OpenIntent, ref: CalendarFollowUpRef, current: () => boolean) => Promise<void>;
}) => {
  type State = { binding: string; ref: CalendarFollowUpRef; link?: CalendarMeetingNoteView['link']; busy: boolean;
    error?: string; unavailable?: boolean; refresh?: boolean; restoreFocus?: boolean };
  let state: State | undefined;
  let host: HTMLElement | null = null;
  const primary = 'meeting-note';
  const focusAttr = 'data-calendar-event-focus';
  const binding = ({ ref, visit, startAt }: CurrentMeeting) => JSON.stringify([ref, visit, startAt]);
  const isCurrent = (selected: State): boolean => {
    const current = opts.current();
    return state === selected && !!current && binding(current) === selected.binding;
  };
  const button = (action: string, label: string, key: string, busy: boolean): string =>
    '<button type="button" class="data-button" data-meeting-note-action="' + action + '" ' + focusAttr + '="' + key + '"'
    + (busy ? ' aria-disabled="true"' : '') + '>' + e(label) + '</button>';

  const paint = (): void => {
    if (!host || !state) return;
    const { link, busy, error, unavailable } = state;
    const note = link?.note;
    const active = host.ownerDocument.activeElement;
    const focus = host.contains(active) ? active?.getAttribute(focusAttr) : null;
    const restoring = state.restoreFocus && (focus || active === host.ownerDocument.body);
    host.hidden = unavailable === true || (link === undefined && !error && !state.restoreFocus);
    if (host.hidden) { host.replaceChildren(); return; }
    const main = error ? button('retry', 'Retry meeting notes', primary, busy)
      : note ? button(note.has_entry ? 'entry' : 'add', note.has_entry ? 'Open meeting entry' : 'Add meeting entry', primary, busy)
      : link !== undefined ? button('link', link ? 'Link another series note' : 'Link a series note', primary, busy) : '';
    host.innerHTML = '<h3 tabindex="-1" ' + focusAttr + '="meeting-notes-heading">Meeting notes</h3>'
      + (error ? '<p role="alert">' + e(error) + '</p>' : '')
      + (link === undefined && !error ? '<p role="status">Loading meeting notes…</p>' : '')
      + (link && !note ? '<p role="status">The linked note is unavailable.</p>' : '')
      + '<div class="calendar-event-actions">'
      + main + (note && !error ? button('note', 'Open ' + note.title, 'meeting-note-open', busy) : '')
      + (link && !error ? button('unlink', 'Unlink series note', 'meeting-note-unlink', busy) : '') + '</div>';
    const find = (key: string) => host?.querySelector<HTMLElement>('[' + focusAttr + '="' + key + '"]');
    if (focus || restoring) {
      const target = (focus !== 'meeting-notes-heading' ? find(focus ?? primary) : null) ?? find(primary) ?? find('meeting-notes-heading');
      target?.focus({ preventScroll: true });
    }
    if (state.restoreFocus && (find(primary) || !restoring)) state.restoreFocus = false;
  };

  const run = async (selected: State, action: string): Promise<void> => {
    const callers = opts.callers;
    if (!callers || selected.busy) return;
    selected.busy = true;
    selected.error = undefined;
    paint();
    const current = () => isCurrent(selected);
    try {
      if (action === 'link' || action === 'unlink') {
        const note = action === 'link' ? await opts.pickNote(current) : null;
        if (note === undefined || !current() || opts.blocked()) return;
        const reply = await callers.change({ event: selected.ref, expected_link_id: selected.link?.id ?? null, note });
        if (current()) selected.link = reply.link;
      } else if (action === 'entry' || action === 'add' || action === 'note') {
        const reply = await callers.get({ event: selected.ref, open: true });
        if (!current()) return;
        const same = reply.link?.id === selected.link?.id;
        selected.link = reply.link;
        if (!same || !reply.opened || !reply.link?.note) throw new Error('The series note changed. Check the current link and try again.');
        if (action === 'entry' && !reply.link.note.has_entry) throw new Error('The meeting entry was removed. Open the note or add a new entry.');
        await opts.openNote(reply.opened, action === 'add' && reply.link.note.has_entry ? 'entry' : action, selected.ref, current);
      } else {
        const reply = await callers.get({ event: selected.ref });
        if (current()) { selected.link = reply.link; selected.unavailable = false; }
      }
    } catch (error) {
      if (current()) {
        const failure = classifyRpcError(error);
        selected.unavailable = failure.code === 'unknown_method' || failure.code === 'not_configured';
        selected.error = failure.copy;
      }
    } finally {
      selected.busy = false;
      if (current()) {
        paint();
        if (selected.refresh) { selected.refresh = false; void run(selected, 'retry'); }
      }
    }
  };

  return {
    mount() {
      const current = opts.callers ? opts.current() : null;
      const section = current ? opts.root.querySelector<HTMLElement>('[data-calendar-meeting-notes]') : null;
      if (!section || !current) { host = null; state = undefined; return; }
      if (host !== section) {
        host = section;
        section.addEventListener('click', event => {
          const control = (event.target as Element).closest<HTMLElement>('[data-meeting-note-action]');
          const action = control?.getAttribute('data-meeting-note-action');
          if (state && action && !state.busy && !opts.blocked()) {
            control?.focus({ preventScroll: true });
            void run(state, action);
          }
        });
      }
      const key = binding(current);
      if (state?.binding === key) { paint(); return; }
      const selected = { binding: key, ref: current.ref, busy: false };
      state = selected;
      void run(selected, 'retry');
    },
    focus() {
      if (!state || state.unavailable) {
        opts.root.querySelector<HTMLElement>('[' + focusAttr + '="heading"]')?.focus({ preventScroll: true });
        return;
      }
      state.restoreFocus = true;
      paint();
    },
    refresh() {
      if (!state || state.unavailable || !isCurrent(state)) return;
      if (state.busy) state.refresh = true;
      else void run(state, 'retry');
    },
    dispose() { host = null; state = undefined; },
  };
};
