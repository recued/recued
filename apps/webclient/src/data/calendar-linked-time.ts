import {
  RESERVED_LOCAL_CALENDAR_SLUG,
  type CalendarLinkedTimeCursor, type CalendarLinkedTimeEntry, type CalendarLinkedTimeListRequest,
  type CalendarLinkedTimeMoveRequest, type CalendarLinkedTimeMoveResult, type CalendarLinkedTimePage,
  type CalendarLinkedTimeReviewRequest, type CalendarLinkedTimeReview, type CalendarTimeBlockSide, type CalendarTimeBlockWindow,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { calendarOverlapMatches, renderCalendarOverlapResults } from './calendar-overlap-preview.js';
import { calendarTimeBlockLabel } from './calendar-time-block-dialog.js';

export const CALENDAR_LINKED_TIME_ACTION = 'calendar-linked-time';

export interface CalendarLinkedTimeCallers {
  list(input: CalendarLinkedTimeListRequest): Promise<CalendarLinkedTimePage>;
  review(input: CalendarLinkedTimeReviewRequest): Promise<CalendarLinkedTimeReview>;
  move(input: CalendarLinkedTimeMoveRequest): Promise<CalendarLinkedTimeMoveResult>;
}

const sameWindow = (a: CalendarTimeBlockWindow, b: CalendarTimeBlockWindow) =>
  a.start_at === b.start_at && a.end_at === b.end_at && a.timezone === b.timezone;
const refreshCodes = new Set(['resource_changed', 'resource_conflict', 'not_found']);
const definiteRejectionCodes = new Set([...refreshCodes, 'invalid_args', 'forbidden', 'unauthorized', 'not_configured', 'unknown_method']);

export const createCalendarLinkedTimeDialog = (doc: Document, callers: CalendarLinkedTimeCallers | undefined) => {
  let visit: { current(): boolean; close(): void; pending(): boolean } | null = null;

  const open = (current: () => boolean, onMove: () => void, returnFocus: () => void): void => {
    if (!callers || visit || !current()) return;
    const api = callers;
    const ui = createFilePickerDialog<void>(doc, 'Linked time to review');
    const status = doc.createElement('p'); status.setAttribute('role', 'status'); status.tabIndex = -1;
    const content = doc.createElement('div');
    const back = doc.createElement('button'); back.type = 'button'; back.textContent = 'Back to appointments';
    const primary = doc.createElement('button'); primary.type = 'button';
    ui.body.append(status, content);
    ui.actions.append(back, primary);

    let entries: CalendarLinkedTimeEntry[] = [], next: CalendarLinkedTimeCursor | undefined;
    let entry: CalendarLinkedTimeEntry | undefined, selected: CalendarTimeBlockSide[] = [];
    let checked: CalendarLinkedTimeMoveRequest | undefined, pending: CalendarLinkedTimeMoveRequest | undefined;
    let loading = false, checking = false, saving = false, stale = false, listError = false;
    let generation = 0;
    const alive = () => ui.alive() && current();
    const active = { current, close: () => ui.close(), pending: () => saving };
    visit = active;
    const report = (message: string) => { status.textContent = message; status.hidden = !message; };
    const controls = () => {
      back.hidden = entry === undefined;
      back.disabled = saving || pending !== undefined;
      ui.cancel.disabled = saving;
      ui.cancel.textContent = pending && !saving ? 'Close' : 'Cancel';
      primary.disabled = loading || checking || saving || !!entry && !stale && !selected.length;
      primary.textContent = !entry ? loading ? 'Loading…' : listError ? 'Retry list' : 'Refresh'
        : saving ? 'Moving…'
        : pending ? 'Retry move'
        : stale ? 'Refresh appointments'
        : checking ? 'Checking…'
        : checked ? selected.length === 1 ? 'Move time block' : 'Move selected blocks'
        : 'Check conflicts';
      for (const element of content.querySelectorAll<HTMLInputElement>('input[data-linked-side]')) element.disabled = saving || !!pending || stale;
      for (const element of content.querySelectorAll<HTMLButtonElement>('button')) element.disabled = loading;
    };
    const clearReview = () => {
      generation++;
      entry = checked = pending = undefined;
      selected = [];
      checking = stale = false;
    };
    const paintList = () => {
      content.innerHTML = (entries.length ? `<ul class="file-options">${entries.map((item, index) =>
        `<li><strong>${e(item.summary)}</strong><div>${e(calendarTimeBlockLabel(item.window))}</div>
          <button type="button" data-linked-entry="${index}" aria-label="Review linked time for ${e(item.summary)}">Review linked time</button></li>`).join('')}</ul>` : '')
        + (next ? '<button type="button" data-linked-more>Load more appointments</button>' : '');
    };
    const load = async (after?: CalendarLinkedTimeCursor, notice = ''): Promise<void> => {
      if (!alive() || loading || saving) return;
      const previousLength = after ? entries.length : 0;
      clearReview();
      if (!after) { entries = []; next = undefined; paintList(); }
      listError = false; loading = true; report(notice || 'Looking for moved appointments…'); controls();
      try {
        const result = await api.list(after ? { after } : {});
        if (!alive()) return;
        entries = after ? [...entries, ...result.appointments] : result.appointments;
        next = result.next;
        paintList();
        report([notice, entries.length ? '' : 'No linked time needs review.'].filter(Boolean).join(' '));
      } catch (error) {
        if (!alive()) return;
        listError = true;
        const failure = classifyRpcError(error);
        report(failure.code === 'unknown_method' ? 'Update your Recued server to review linked time here.' : failure.copy);
      } finally {
        loading = false;
        if (alive()) {
          controls();
          const focused = doc.activeElement;
          if (after || !focused || !ui.actions.contains(focused) && !ui.body.contains(focused)) {
            (content.querySelector<HTMLElement>(`[data-linked-entry="${previousLength}"]`) ?? primary).focus();
          }
        }
      }
    };
    const check = async (): Promise<void> => {
      if (!alive() || !entry || saving || pending || stale) return;
      const appointment = entry;
      const ticket = ++generation;
      const conflicts = content.querySelectorAll<HTMLElement>('[data-linked-conflicts]');
      conflicts.forEach(region => { region.innerHTML = ''; });
      checked = undefined;
      checking = selected.length > 0;
      report(checking ? 'Checking saved events and confirmed bookings…' : 'Select a time block to check its proposed time.');
      controls();
      if (!checking) return;
      const input = { appointment: appointment.appointment, sides: selected };
      try {
        const result = await api.review(input);
        if (!alive() || generation !== ticket) return;
        if (!/^[0-9a-f]{64}$/u.test(result.review_id) || result.blocks.length !== input.sides.length
          || new Set(result.blocks.map(block => block.side)).size !== input.sides.length) {
          throw new Error('The server could not confirm the proposed times.');
        }
        for (const block of result.blocks) {
          const shown = appointment.blocks.find(item => item.side === block.side);
          if (!shown || !input.sides.includes(block.side)
            || !calendarOverlapMatches(block.conflicts, { ...block.proposed, is_all_day: false, include_bookings: true })) {
            throw new Error('The server could not confirm the conflict check.');
          }
          if (shown.minutes !== block.minutes || !sameWindow(shown.saved, block.saved) || !sameWindow(shown.proposed, block.proposed)) {
            stale = true;
            report('The linked time changed. Refresh appointments to review the current times.');
            return;
          }
        }
        for (const block of result.blocks) {
          const region = content.querySelector<HTMLElement>(`[data-linked-conflicts="${block.side}"]`)!;
          region.innerHTML = '<h4>Conflicts at the proposed time</h4>'
            + renderCalendarOverlapResults(block.conflicts, { includeBookings: true });
        }
        checked = { ...input, review_id: result.review_id };
        report('');
      } catch (error) {
        if (!alive() || generation !== ticket) return;
        const failure = classifyRpcError(error);
        stale = failure.code !== null && refreshCodes.has(failure.code);
        report(stale ? 'The linked time changed. Refresh appointments to review the current times.' : failure.copy);
      } finally {
        if (alive() && generation === ticket) {
          checking = false; controls();
          if (doc.activeElement === doc.body) primary.focus();
        }
      }
    };
    const review = (item: CalendarLinkedTimeEntry) => {
      entry = item; selected = item.blocks.map(block => block.side);
      content.innerHTML = `<h3 tabindex="-1">${e(item.summary)}</h3><p>Current appointment · ${e(calendarTimeBlockLabel(item.window))}</p>
        ${item.blocks.map(block => {
          const side = block.side === 'before' ? 'Before the appointment' : 'After the appointment';
          return `<section aria-label="${side}">
            <label><input type="checkbox" data-linked-side="${block.side}" checked> ${side} · ${block.minutes} min</label>
            <dl><dt>Saved block</dt><dd>${e(calendarTimeBlockLabel(block.saved))}</dd>
              <dt>Proposed block</dt><dd>${e(calendarTimeBlockLabel(block.proposed))}</dd></dl>
            <div data-linked-conflicts="${block.side}"></div>
          </section>`;
        }).join('')}
        <p>Conflict checks use the calendars and bookings saved on this server.</p>`;
      content.querySelector<HTMLElement>('h3')?.focus();
      void check();
    };
    const move = async () => {
      const request = pending ?? checked;
      if (!request || saving || !alive()) return;
      pending = request; saving = true; report('Moving the selected time…'); controls();
      try {
        const result = await api.move(request);
        if (!alive()) return;
        if (result.review_id !== request.review_id || result.blocks.length !== request.sides.length
          || result.blocks.some(block => block.slug !== RESERVED_LOCAL_CALENDAR_SLUG)) throw new Error('The move reply could not be confirmed.');
      } catch (error) {
        if (!alive()) return;
        const failure = classifyRpcError(error);
        if (failure.code !== null && definiteRejectionCodes.has(failure.code)) {
          stale = refreshCodes.has(failure.code);
          pending = checked = undefined;
          report(stale ? 'The schedule changed. Refresh appointments to check the latest times and conflicts.' : failure.copy);
        } else report(failure.copy + ' Retry this move to check its outcome.');
        return;
      } finally {
        saving = false;
        if (alive()) {
          controls();
          if (doc.activeElement === doc.body) primary.focus();
        }
      }
      onMove();
      const count = request.sides.length;
      await load(undefined, count === 1 ? 'Moved 1 time block.' : `Moved ${count} time blocks.`);
    };

    content.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!button || loading || entry) return;
      if (button.hasAttribute('data-linked-more')) { void load(next); return; }
      const index = button.getAttribute('data-linked-entry');
      if (index !== null && entries[Number(index)]) review(entries[Number(index)]!);
    });
    content.addEventListener('change', event => {
      if (!(event.target as HTMLElement).hasAttribute('data-linked-side') || !entry || saving || pending || stale) return;
      selected = [...content.querySelectorAll<HTMLInputElement>('input[data-linked-side]:checked')].map(input =>
        input.dataset.linkedSide === 'before' ? 'before' : 'after');
      void check();
    });
    back.addEventListener('click', () => {
      if (saving || pending) return;
      const index = entry ? entries.indexOf(entry) : -1;
      clearReview(); report(''); paintList(); controls();
      (content.querySelector<HTMLElement>(`[data-linked-entry="${index}"]`) ?? primary).focus();
    });
    primary.addEventListener('click', () => {
      if (!entry || stale) void load();
      else if (checked || pending) void move();
      else void check();
    });
    void ui.result.then(() => {
      if (visit === active) visit = null;
      if (current()) returnFocus();
    });
    ui.show(); ui.cancel.focus(); void load();
  };

  return {
    open,
    pending: () => visit?.pending() === true,
    sync: () => { if (visit && !visit.current()) visit.close(); },
    dispose: () => { visit?.close(); },
  };
};
