import type { CalendarFollowUpPage, CalendarFollowUpRef, CalendarFollowUpMeeting } from '@recued/contracts';
import { e, taskDeadlineLabel } from '@recued/ui-shared';
import { recordLink } from '../shell/record-link.js';
import { serializeShellRoute, serializeSourceRecordAddress } from '../shell/route.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { calendarDayLabel, calendarTimeLabel } from './calendar-event-actions.js';
import type { LinkedFromCaller } from './work-linked-from.js';

const PAGE_SIZE = 10;
const TITLE = 'Open follow-ups from earlier meetings';
const meetingWhen = (meeting: CalendarFollowUpMeeting): string => meeting.is_all_day
  ? calendarDayLabel(new Date(meeting.start_at).toISOString().slice(0, 10))
  : calendarTimeLabel(meeting.start_at, meeting.timezone);

interface State {
  binding: string;
  ref: CalendarFollowUpRef;
  page?: CalendarFollowUpPage;
  loading: boolean;
  refreshPending: boolean;
  error?: string;
}

export const createCalendarFollowUps = (opts: {
  root: HTMLElement;
  current: () => { ref: CalendarFollowUpRef; startAt: number; visit: number } | null;
  call?: LinkedFromCaller;
}) => {
  let state: State | undefined;
  let host: HTMLElement | null = null;
  const binding = (value: NonNullable<ReturnType<typeof opts.current>>) =>
    JSON.stringify([value.ref, value.startAt, value.visit]);

  const paint = (): void => {
    if (!host?.isConnected || !state) return;
    const items = state.page?.items ?? [];
    const focus = host.contains(host.ownerDocument.activeElement)
      ? host.ownerDocument.activeElement?.getAttribute('data-follow-up-focus') : null;
    host.hidden = items.length === 0 && !state.error && !state.loading;
    host.innerHTML = `<h3 tabindex="-1">${TITLE}</h3>
      ${state.error ? `<p role="alert">${e(state.error)}</p>` : ''}
      ${state.loading && !items.length ? '<p role="status">Loading follow-ups…</p>' : ''}
      ${items.length ? '<ul class="work-entity-note-related">' + items.map(task =>
        `<li><a href="${e(serializeShellRoute('data', 'task', task.id))}" data-follow-up-focus="${e(task.id)}">${e(task.title || 'Untitled task')}</a>
          <small>${e(task.due_at === undefined ? 'No due date' : 'Due ' + taskDeadlineLabel(task))}</small>
          <p class="calendar-event-hint">From ${e(task.meeting.title)} · ${e(meetingWhen(task.meeting))}</p></li>`).join('') + '</ul>' : ''}
      ${state.error || state.page?.more ? `<button type="button" class="data-button" data-follow-up-focus="next" data-follow-up-action
        ${state.loading ? 'aria-disabled="true"' : ''}>${state.error ? 'Retry follow-ups' : 'More follow-ups'}</button>` : ''}`;
    if (focus) {
      const control = Array.from(host.querySelectorAll<HTMLElement>('[data-follow-up-focus]'))
        .find(element => element.getAttribute('data-follow-up-focus') === focus);
      (control ?? (!host.hidden ? host.querySelector('h3') : opts.root.querySelector<HTMLElement>('[data-calendar-event-focus="heading"]')))
        ?.focus({ preventScroll: true });
    }
  };

  const load = async (selected: State, offset: number): Promise<void> => {
    if (!opts.call || selected.loading) return;
    const { ref } = selected;
    const url = recordLink(opts.root.ownerDocument.URL, serializeSourceRecordAddress({
      tab: 'calendar', collectionSlug: ref.slug, recordId: ref.record_id,
    }));
    if (!url) return;
    selected.loading = true;
    selected.error = undefined;
    paint();
    const isCurrent = () => {
      const current = opts.current();
      return state === selected && current && binding(current) === selected.binding;
    };
    try {
      const result = await opts.call({ url, meeting_follow_ups: ref, limit: PAGE_SIZE, offset });
      if (!isCurrent()) return;
      const page = result.meeting_follow_ups;
      if (!page || page.offset !== offset) throw new Error('Could not load this meeting’s follow-ups.');
      const previous = offset ? selected.page?.items ?? [] : [];
      const known = new Set(previous.map(task => task.id));
      selected.page = { ...page, items: [...previous, ...page.items.filter(task => !known.has(task.id))] };
    } catch (error) {
      if (isCurrent()) {
        const failure = classifyRpcError(error);
        if (failure.code === 'resource_changed' || failure.code === 'not_found') selected.page = undefined;
        selected.error = failure.copy;
      }
    } finally {
      selected.loading = false;
      if (isCurrent()) {
        paint();
        if (selected.refreshPending) { selected.refreshPending = false; void load(selected, 0); }
      }
    }
  };
  const next = () => {
    if (!state) return;
    const offset = state.error || !state.page ? 0 : state.page.offset + PAGE_SIZE;
    void load(state, offset);
  };

  return {
    mount() {
      const current = opts.call ? opts.current() : null;
      const section = current ? opts.root.querySelector<HTMLElement>('[data-calendar-follow-ups]') : null;
      if (!current || !section) { state = undefined; host = null; return; }
      if (host !== section) {
        host = section;
        section.addEventListener('click', event => {
          if ((event.target as Element).closest('[data-follow-up-action]')) next();
        });
      }
      const key = binding(current);
      if (state?.binding === key) { paint(); return; }
      const selected = { binding: key, ref: current.ref, loading: false, refreshPending: false };
      state = selected;
      void load(selected, 0);
    },
    refresh() {
      if (!state) return;
      if (state.loading) state.refreshPending = true;
      else void load(state, 0);
    },
    dispose() { host = null; state = undefined; },
  };
};
