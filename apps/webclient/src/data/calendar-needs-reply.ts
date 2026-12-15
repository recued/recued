import { DAY_MS, localDayAsDateOnly, type CalendarNeedsReplyCursor, type CalendarNeedsReplyItem,
  type CalendarNeedsReplyRequest, type CalendarNeedsReplyResult } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { AGENDA_FOCUS } from './calendar-agenda.js';

export const NEEDS_REPLY_ACTION = 'calendar-needs-reply-';
export const NEEDS_REPLY_OPEN = `${NEEDS_REPLY_ACTION}open`;
export const NEEDS_REPLY_HEADING = 'needs-reply-title';
const MORE = 'needs-reply-more';
const rowFocus = (id: string) => `needs-reply:${id}`;

export type CalendarNeedsReplyCaller = (request: CalendarNeedsReplyRequest) => Promise<CalendarNeedsReplyResult>;
export interface CalendarNeedsReplyPosition {
  item: CalendarNeedsReplyCursor;
  loaded: number;
}

function after(a: CalendarNeedsReplyCursor, b: CalendarNeedsReplyCursor): boolean {
  return a.start_at > b.start_at || a.start_at === b.start_at && a.record_id > b.record_id;
}

export function createCalendarNeedsReply(deps: {
  list?: CalendarNeedsReplyCaller;
  actionAttr: string;
  zone(): string;
  render(): void;
  current(): boolean;
  focused(): string | null;
}) {
  let open = false;
  let generation = 0;
  let pending: Promise<void> | undefined;
  let data: CalendarNeedsReplyResult | undefined;
  let error = '';
  let pendingFocus: string | null = null;

  const pause = () => { generation += 1; pending = undefined; pendingFocus = null; };
  const close = () => { pause(); open = false; data = undefined; error = ''; };

  const refresh = (position?: CalendarNeedsReplyPosition, append = false): Promise<void> => {
    if (!open || !deps.current() || !deps.list) return Promise.resolve();
    if (pending) return pending;
    const cursor = append ? data?.next : undefined;
    if (append && !cursor) return Promise.resolve();
    const list = deps.list;
    const seq = ++generation;
    const current = () => seq === generation && open && deps.current();
    if (position) pendingFocus = NEEDS_REPLY_HEADING;
    error = '';
    const request = Promise.resolve().then(async () => {
      if (!current()) return;
      try {
        const time_zone = deps.zone();
        let page = await list({ time_zone, ...(cursor ? { after: cursor } : {}) });
        if (!current()) return;
        const items = new Map((append ? data?.items ?? [] : []).map(item => [item.record_id, item]));
        const firstNew = page.items.find(item => !items.has(item.record_id));
        for (const item of page.items) items.set(item.record_id, item);
        // Restore the loaded part of the list and reach the first row past the
        // reviewed event, even if the surrounding page changed as it synced.
        while (position && page.next && (items.size < position.loaded || !after(page.next, position.item))) {
          const previous = page.next;
          page = await list({ time_zone, after: previous });
          if (!current()) return;
          if (page.next && !after(page.next, previous)) throw new Error('The next invitation page could not be loaded.');
          for (const item of page.items) items.set(item.record_id, item);
        }
        data = { ...page, items: [...items.values()] };
        if (position && deps.focused() === NEEDS_REPLY_HEADING) {
          const target = items.get(position.item.record_id) ?? data.items.find(item => after(item, position.item)) ?? data.items.at(-1);
          pendingFocus = target ? rowFocus(target.record_id) : NEEDS_REPLY_HEADING;
        } else if (append && firstNew && deps.focused() === MORE) {
          pendingFocus = rowFocus(firstNew.record_id);
        }
      } catch (cause) {
        if (current()) error = humanizeRpcError(cause);
      } finally {
        if (seq === generation) {
          pending = undefined;
          if (current()) deps.render();
        }
      }
    });
    pending = request;
    deps.render();
    return request;
  };

  const button = (action: string, label: string, focus: string, busy = false) =>
    `<button type="button" class="data-button" ${deps.actionAttr}="${NEEDS_REPLY_ACTION + action}" ${AGENDA_FOCUS}="${focus}"${busy ? ' aria-disabled="true" aria-busy="true"' : ''}>${e(label)}</button>`;

  const render = () => {
    const zone = deps.zone();
    const days = new Intl.DateTimeFormat(undefined, {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    });
    const times = new Intl.DateTimeFormat(undefined, { timeStyle: 'short', timeZone: zone });
    const datedTimes = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone });
    const dayOf = (value: number, allDay: boolean): number | null => Number.isFinite(new Date(value).getTime())
      ? localDayAsDateOnly(value, allDay ? 'UTC' : zone) : null;

    const row = (item: CalendarNeedsReplyItem, day: number | null, headingId: string) => {
      const start = new Date(item.start_at);
      const end = new Date(item.is_all_day ? item.end_at - DAY_MS : item.end_at);
      let timing = 'Time unavailable';
      if (day !== null && end >= start) {
        const sameDay = dayOf(end.getTime(), item.is_all_day) === day;
        timing = item.is_all_day
          ? sameDay ? 'All day' : `${days.formatRange(start, end)} · All day`
          : (sameDay ? times : datedTimes).formatRange(start, end);
      }
      const organizer = item.organizer.display_name ? `${item.organizer.display_name} <${item.organizer.email}>` : item.organizer.email;
      const calendar = item.calendar_name === item.slug ? item.calendar_name : `${item.calendar_name} · ${item.slug}`;
      return `<li><button class="calendar-agenda-event calendar-needs-reply-event" type="button" ${deps.actionAttr}="${NEEDS_REPLY_ACTION}review"
        aria-describedby="${headingId}" data-calendar-invitation-id="${e(item.record_id)}" ${AGENDA_FOCUS}="${e(rowFocus(item.record_id))}">
        <span class="calendar-agenda-time">${e(timing)}</span>
        <span class="calendar-agenda-event-copy">
          <span class="calendar-needs-reply-event-detail"><strong>${e(item.title || 'Untitled event')}</strong>
            <span class="calendar-agenda-muted">${e(organizer)}</span></span>
          <span class="calendar-agenda-muted calendar-needs-reply-calendar">${e(calendar)}</span>
        </span></button></li>`;
    };
    const grouped = new Map<number | null, CalendarNeedsReplyItem[]>();
    for (const item of data?.items ?? []) {
      const day = dayOf(item.start_at, item.is_all_day);
      const items = grouped.get(day) ?? [];
      items.push(item);
      grouped.set(day, items);
    }
    const dateGroups = [...grouped].sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity)).map(([day, items]) => {
      const headingId = `calendar-needs-reply-day-${day ?? 'unknown'}`;
      return `<li class="calendar-needs-reply-day">
        <h3 id="${headingId}">${day === null ? 'Date unavailable' : e(days.format(day))}</h3>
        <ul>${items.map(item => row(item, day, headingId)).join('')}</ul>
      </li>`;
    }).join('');
    const warnings = data?.sources.filter(source => source.state !== 'current') ?? [];

    return `<section class="calendar-agenda" data-calendar-agenda data-calendar-needs-reply aria-labelledby="calendar-needs-reply-title">
      <style>${NEEDS_REPLY_STYLES}</style>
      <div class="calendar-agenda-heading calendar-needs-reply-heading">
        <h2 id="calendar-needs-reply-title" tabindex="-1" ${AGENDA_FOCUS}="${NEEDS_REPLY_HEADING}">Needs reply</h2>
        <div class="calendar-agenda-controls">${button('back', 'Back to calendar', 'needs-reply-back')}
          ${button('refresh', pending ? 'Loading…' : 'Refresh', 'needs-reply-refresh', Boolean(pending))}</div>
      </div>
      <div class="calendar-needs-reply-workspace${warnings.length ? ' calendar-needs-reply-workspace--with-sync' : ''}">
        ${warnings.length ? `<aside class="calendar-needs-reply-sync" aria-label="Calendar sync">
          <h3>Calendar sync</h3>
          <ul aria-label="Calendar sync warnings">${warnings.map(source => `<li><strong>${e(source.slug)}</strong>
            <span class="calendar-agenda-muted">${source.state === 'stale' ? 'Calendar sync may be out of date' : 'Invitation status is unavailable'}</span></li>`).join('')}</ul>
        </aside>` : ''}
        <div class="calendar-needs-reply-queue">
          ${dateGroups ? `<p class="calendar-agenda-muted">Open an invitation to check its current response.</p>` : ''}
          ${error ? `<p role="alert">${e(error)}</p>` : ''}
          ${dateGroups ? `<ul class="calendar-needs-reply-days" aria-label="Invitations awaiting reply">${dateGroups}</ul>`
            : `<p role="status">${pending ? 'Checking synced invitations…' : error ? '' : !data?.sources.length ? 'Connect a Google or Outlook calendar to see its invitations here.' : 'No unanswered invitations in the synced calendars.'}</p>`}
          ${data?.next ? button('more', 'Load more invitations', MORE, Boolean(pending)) : ''}
        </div>
      </div>
    </section>`;
  };

  return {
    isOpen: () => open,
    show(position?: CalendarNeedsReplyPosition) {
      open = true; pendingFocus = NEEDS_REPLY_HEADING;
      return refresh(position);
    },
    pause, close, refresh, render,
    more: () => refresh(undefined, true),
    select(id: string) {
      const item = data?.items.find(row => row.record_id === id);
      return item && data ? { item, position: { item: { record_id: item.record_id, start_at: item.start_at }, loaded: data.items.length } } : null;
    },
    takeFocus() { const key = pendingFocus; pendingFocus = null; return key; },
  };
}

const NEEDS_REPLY_STYLES = `
[data-recued-data-route]:has([data-calendar-needs-reply]) .data-sphere-picker { display:none; }
[data-calendar-needs-reply] .calendar-needs-reply-workspace,
[data-calendar-needs-reply] .calendar-needs-reply-queue { display:grid; min-width:0; align-items:start; gap:12px; }
[data-calendar-needs-reply] .calendar-needs-reply-queue > button { justify-self:start; }
[data-calendar-needs-reply] .calendar-needs-reply-sync { min-width:0; overflow-wrap:anywhere; }
[data-calendar-needs-reply] .calendar-needs-reply-sync h3 { display:none; }
[data-calendar-needs-reply] .calendar-needs-reply-sync h3,
[data-calendar-needs-reply] .calendar-needs-reply-day h3 { font-size:14px; }
[data-calendar-needs-reply] ul { list-style:none; padding:0; margin:0; display:grid; gap:8px; }
[data-calendar-needs-reply] .calendar-needs-reply-sync ul { gap:2px; }
[data-calendar-needs-reply] .calendar-needs-reply-sync li .calendar-agenda-muted::before,
[data-calendar-needs-reply] .calendar-needs-reply-calendar::before { content:" · "; }
[data-calendar-needs-reply] .calendar-needs-reply-days { gap:14px; }
[data-calendar-needs-reply] .calendar-needs-reply-day h3 { margin-bottom:8px; }
[data-calendar-needs-reply] .calendar-needs-reply-event .calendar-agenda-event-copy { display:block; }
[data-calendar-needs-reply] .calendar-needs-reply-event-detail { display:contents; }
[data-calendar-needs-reply] .calendar-needs-reply-event-detail strong { display:block; margin-bottom:4px; }
[data-calendar-needs-reply] .calendar-needs-reply-calendar { overflow-wrap:anywhere; }

@media (min-width:1280px) and (hover:hover) and (pointer:fine) {
  [data-calendar-needs-reply] {
    --needs-reply-header-height:calc(var(--wc-control-h,40px) + 17px);
    --needs-reply-day-height:28px;
  }
  [data-calendar-needs-reply] .calendar-needs-reply-heading {
    position:sticky; inset-block-start:0; z-index:2; padding-block:8px;
    box-sizing:border-box; min-block-size:var(--needs-reply-header-height);
    background:var(--surface); border-bottom:1px solid var(--border);
  }
  [data-calendar-needs-reply] .calendar-needs-reply-heading .data-button { min-block-size:var(--wc-control-h,40px); }
  [data-calendar-needs-reply] .calendar-needs-reply-workspace--with-sync {
    grid-template-columns:minmax(0,1fr) minmax(12rem,15rem); gap:16px;
  }
  [data-calendar-needs-reply] .calendar-needs-reply-sync {
    grid-column:2; grid-row:1; padding:12px; border:1px solid var(--border);
    border-radius:var(--wc-radius,9px); background:var(--surface-sunk);
  }
  [data-calendar-needs-reply] .calendar-needs-reply-sync h3 { display:block; }
  [data-calendar-needs-reply] .calendar-needs-reply-sync ul { margin-top:8px; gap:8px; }
  [data-calendar-needs-reply] .calendar-needs-reply-sync li,
  [data-calendar-needs-reply] .calendar-needs-reply-event-detail { display:grid; gap:2px; min-width:0; }
  [data-calendar-needs-reply] .calendar-needs-reply-sync li .calendar-agenda-muted::before,
  [data-calendar-needs-reply] .calendar-needs-reply-calendar::before { content:none; }
  [data-calendar-needs-reply] .calendar-needs-reply-queue { grid-column:1; grid-row:1; }
  [data-calendar-needs-reply] .calendar-needs-reply-day h3 {
    position:sticky; inset-block-start:var(--needs-reply-header-height); z-index:1;
    display:flex; align-items:center; min-block-size:var(--needs-reply-day-height);
    margin-bottom:4px; background:var(--surface);
  }
  [data-calendar-needs-reply] .calendar-needs-reply-day ul { gap:4px; }
  [data-calendar-needs-reply] .calendar-needs-reply-event {
    grid-template-columns:minmax(0,8rem) minmax(0,1fr) minmax(0,9rem);
    align-items:center; gap:4px 12px; padding:7px 10px;
    scroll-margin-block-start:calc(var(--needs-reply-header-height) + var(--needs-reply-day-height) + 8px);
  }
  [data-calendar-needs-reply] .calendar-needs-reply-event .calendar-agenda-event-copy { display:contents; }
  [data-calendar-needs-reply] .calendar-needs-reply-event-detail strong { margin-bottom:0; }
}
`;
