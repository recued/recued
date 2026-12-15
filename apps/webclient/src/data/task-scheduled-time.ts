import { calendarTaskIdentityKey, type CalendarEventSnapshot, type CalendarTaskIdentity, type LinkedCalendarEvent, type LinkedCalendarPage } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { recordLink } from '../shell/record-link.js';
import { serializeShellRoute } from '../shell/route.js';
import { calendarTimeLabel } from './calendar-event-actions.js';
import type { LinkedFromCaller } from './work-linked-from.js';

const pageSize = 5;
const keyOf = (row: LinkedCalendarEvent) => JSON.stringify([row.slug, row.record_id]);

export const verifyTaskCalendarBlock = (row: LinkedCalendarEvent, snapshot: CalendarEventSnapshot): void => {
  const { event, record } = snapshot;
  if (record.record_id !== row.record_id || record.source_id !== row.source_id || record.received_at !== row.received_at
    || event.record_id !== row.record_id || event.source_id !== row.source_id || event.calendar_id !== row.calendar_id
    || snapshot.incarnation !== row.incarnation || event.is_all_day || event.is_recurring || event.status === 'cancelled') {
    throw new Error('This calendar block changed or was removed. Return to the task to check its scheduled time.');
  }
};

const timeRange = (row: LinkedCalendarEvent): string => {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: row.timezone, month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).formatRange(row.start_at, row.end_at);
  } catch { return `${calendarTimeLabel(row.start_at, row.timezone)} – ${calendarTimeLabel(row.end_at, row.timezone)}`; }
};

interface State {
  key: string;
  task: CalendarTaskIdentity;
  page?: LinkedCalendarPage;
  loading: boolean;
  opening?: string;
  error?: string;
}

export const createTaskScheduledTime = (deps: {
  root: HTMLElement;
  owner(): { task: CalendarTaskIdentity; visit: number } | null;
  call?: LinkedFromCaller;
  blocked(): boolean;
  open(trigger: HTMLElement, row: LinkedCalendarEvent): Promise<void>;
}) => {
  let state: State | null = null;
  let slot: HTMLElement | null = null;
  const binding = () => {
    const owner = deps.owner();
    return owner && { key: `${owner.visit}:${calendarTaskIdentityKey(owner.task)}`, task: owner.task };
  };
  const current = (selected: State) => state === selected && binding()?.key === selected.key;
  const paint = () => {
    if (!slot?.isConnected || !state) return;
    const { page, loading, opening, error } = state;
    const active = slot.ownerDocument.activeElement;
    const focus = slot.contains(active) ? active?.getAttribute('data-task-focus') : null;
    const busy = loading || Boolean(opening);
    const disabled = busy ? ' aria-disabled="true"' : '';
    slot.hidden = !error && !page?.items.length && !page?.unavailable_sources.length;
    const items = page?.items ?? [];
    slot.innerHTML = slot.hidden ? '' : `<section aria-labelledby="task-scheduled-time-title">
      <h3 id="task-scheduled-time-title" tabindex="-1">Scheduled time</h3>
      ${items.length ? `<ul class="work-entity-note-related">${items.map(row => {
        const key = e(keyOf(row));
        return `<li><button type="button" class="work-entity-dialog-cancel" data-task-block-action="open" data-task-block-key="${key}" data-task-focus="scheduled:${key}"${disabled}${opening === keyOf(row) ? ' aria-busy="true"' : ''}>${e(row.title)}</button>
          <p>${e(timeRange(row))}</p><small>${e(row.calendar_name)}${row.stale ? ' · May be out of date' : ''}</small></li>`;
      }).join('')}</ul>` : ''}
      ${error ? `<p role="alert">${e(error)}</p>` : ''}
      ${page?.unavailable_sources.length ? `<p role="status">Could not check ${e(page.unavailable_sources.join(', '))}.</p>` : ''}
      ${error || page?.unavailable_sources.length ? `<button type="button" class="work-entity-dialog-cancel" data-task-block-action="retry" data-task-focus="scheduled:retry"${disabled}>${loading ? 'Checking…' : 'Try again'}</button>` : ''}
      ${page?.more ? `<button type="button" class="work-entity-dialog-cancel" data-task-block-action="more" data-task-focus="scheduled:more"${disabled}>${loading ? 'Loading…' : 'More scheduled time'}</button>` : ''}
    </section>`;
    if (focus) {
      const control = [...slot.querySelectorAll<HTMLElement>('[data-task-focus]')].find(el => el.getAttribute('data-task-focus') === focus);
      (control ?? slot.querySelector<HTMLElement>('h3'))?.focus({ preventScroll: true });
    }
  };
  const load = async (selected: State, offset = 0): Promise<void> => {
    const url = recordLink(deps.root.ownerDocument.URL, serializeShellRoute('data', 'task', selected.task.id));
    if (!url || !deps.call || selected.loading) return;
    selected.loading = true; paint();
    try {
      const { calendar } = await deps.call({ url, scheduled_task: selected.task, limit: pageSize, calendar_offset: offset });
      if (!current(selected)) return;
      if (calendar && calendar.offset !== offset) throw new Error('Unexpected page');
      const previous = offset ? selected.page?.items ?? [] : [];
      selected.page = calendar && { ...calendar, items: [...previous, ...calendar.items.filter(row =>
        !previous.some(old => keyOf(old) === keyOf(row)))] };
      selected.error = undefined;
    } catch {
      if (current(selected)) selected.error = 'Could not check scheduled time. Try again.';
    } finally {
      selected.loading = false;
      if (current(selected)) paint();
    }
  };
  return {
    mount() {
      const owner = binding();
      slot = deps.root.querySelector('[data-task-scheduled-time]');
      if (!owner || !slot || !deps.call) { state = null; return; }
      if (state?.key === owner.key) { paint(); return; }
      state = { ...owner, loading: false };
      void load(state);
    },
    handleClick(event: Event): boolean {
      const trigger = (event.target as Element | null)?.closest?.<HTMLElement>('[data-task-block-action]');
      if (!trigger || !slot?.contains(trigger)) return false;
      event.preventDefault();
      const selected = state;
      if (!selected || selected.loading || selected.opening || deps.blocked()) return true;
      const action = trigger.getAttribute('data-task-block-action');
      if (action === 'retry' || action === 'more') {
        void load(selected, action === 'more' ? (selected.page?.offset ?? 0) + pageSize : 0);
      } else {
        const row = selected.page?.items.find(item => keyOf(item) === trigger.getAttribute('data-task-block-key'));
        if (row) {
          selected.opening = keyOf(row);
          selected.error = undefined;
          trigger.setAttribute('aria-busy', 'true');
          void deps.open(trigger, row).catch(cause => {
            if (current(selected)) selected.error = cause instanceof Error ? cause.message : 'Could not open this calendar block.';
          }).finally(() => { selected.opening = undefined; if (current(selected)) paint(); });
        }
      }
      return true;
    },
    dispose() { state = null; slot = null; },
  };
};
