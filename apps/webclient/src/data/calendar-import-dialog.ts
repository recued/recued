import {
  CALENDAR_IMPORT_MAX_BYTES, type CalendarImportApplyRequest, type CalendarImportDetailChange, type CalendarImportResult,
  type CalendarImportReview, type CalendarImportReviewRequest, type CalendarImportRow,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { calendarImportDateChange, calendarImportGoesOn, calendarImportWhen } from './calendar-import-copy.js';

export interface CalendarImportCallers {
  review(args: CalendarImportReviewRequest): Promise<CalendarImportReview>;
  apply(args: CalendarImportApplyRequest): Promise<CalendarImportResult>;
}

const DETAIL_LABELS: Record<CalendarImportDetailChange['field'], string> = {
  location: 'Location', description: 'Notes', status: 'Status', availability: 'Availability', marked_private: 'Privacy',
};
type ImportAction = 'add' | 'update';
type ReviewChoice = {
  event: CalendarImportRow;
  action: ImportAction;
  item: HTMLLIElement;
  box: HTMLInputElement;
  inspect: HTMLButtonElement;
};
const IMPORT_SPLIT_QUERY = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
const eventCount = (count: number): string => `${count} event${count === 1 ? '' : 's'}`;

export const createCalendarImportDialog = (doc: Document, callers?: CalendarImportCallers) => {
  let active: { current(): boolean; close(): void } | undefined;
  return {
    sync() { if (active && !active.current()) active.close(); },
    dispose() { active?.close(); },
    open(time_zone: string, current: () => boolean, saved: (result: CalendarImportResult) => void) {
      if (!callers || active || !current()) return;
      const ui = createFilePickerDialog<CalendarImportResult>(doc, 'Import calendar events');
      const dialog = ui.body.closest('dialog')!;
      dialog.dataset.calendarImport = '';
      const split = doc.defaultView!.matchMedia(IMPORT_SPLIT_QUERY);
      const visit = { current, close: () => ui.close() };
      active = visit;
      const alive = () => ui.alive() && current();
      const text = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, value: string) => {
        const el = doc.createElement(tag);
        el.textContent = value;
        return el;
      };
      ui.body.append(text('style', CALENDAR_IMPORT_STYLES));
      const label = text('label', 'Calendar file (.ics)');
      label.className = 'calendar-import-file';
      const file = doc.createElement('input');
      file.type = 'file'; file.accept = '.ics,text/calendar';
      label.append(file);
      const destination = text('p', 'Review events to add or update on your Recued calendar.');
      const status = text('p', ''); status.setAttribute('role', 'status'); status.tabIndex = -1; status.hidden = true;
      const error = text('p', ''); error.setAttribute('role', 'alert'); error.tabIndex = -1; error.hidden = true;
      const counts = text('p', '');
      counts.setAttribute('aria-live', 'polite');
      counts.setAttribute('aria-atomic', 'true');
      const feedback = doc.createElement('div');
      feedback.className = 'calendar-import-feedback';
      feedback.append(counts, error);

      const workspace = doc.createElement('div');
      workspace.className = 'calendar-import-workspace';
      workspace.hidden = true;
      const choices = doc.createElement('div');
      choices.className = 'calendar-import-choices';
      choices.setAttribute('role', 'group');
      choices.setAttribute('aria-label', 'Events in this file');
      const dock = doc.createElement('div');
      dock.className = 'calendar-import-dock';
      dock.hidden = true;
      const comparison = doc.createElement('section');
      comparison.id = 'calendar-import-event-detail';
      comparison.className = 'calendar-import-detail';
      comparison.tabIndex = -1;
      workspace.append(choices, dock);
      const all = doc.createElement('input'); all.type = 'checkbox';
      const allLabel = text('label', 'Select all events ready to add'); allLabel.prepend(all);
      allLabel.className = 'calendar-import-select-all';
      const submit = doc.createElement('button'); submit.type = 'button';
      submit.dataset.calendarImportSubmit = '';
      ui.body.append(label, destination, status, workspace);
      ui.actions.append(feedback, submit);

      let busy: 'review' | 'save' | undefined;
      let preview: CalendarImportReview | undefined;
      let source: CalendarImportReviewRequest | undefined;
      const selected = new Set<number>();
      const rows = new Map<number, ReviewChoice>();
      let inspected: ReviewChoice | undefined;
      const optionsFor = (action: ImportAction) => [...rows.values()].filter(choice => choice.action === action).map(choice => choice.event.index);
      const selectedFor = (action: ImportAction) => [...selected].filter(index => rows.get(index)?.action === action);
      const controls = () => {
        const additions = selectedFor('add').length;
        const updates = selectedFor('update').length;
        const addOptions = optionsFor('add').length;
        file.disabled = busy !== undefined;
        ui.cancel.disabled = busy === 'save';
        submit.disabled = busy !== undefined || (preview ? !selected.size : !file.files?.length);
        submit.textContent = busy === 'save' ? 'Saving events…' : busy === 'review' ? 'Reviewing events…' : !preview ? 'Review events'
          : additions && updates ? `Add ${additions} and update ${updates}`
          : updates ? `Update ${eventCount(updates)}` : additions ? `Add ${eventCount(additions)}`
          : optionsFor('update').length ? 'Apply selected changes' : 'Add selected events';
        all.disabled = busy !== undefined;
        all.checked = addOptions > 0 && addOptions === additions;
        all.indeterminate = additions > 0 && !all.checked;
        counts.hidden = !rows.size;
        const picked = [
          updates && `${updates} update${updates === 1 ? '' : 's'}`,
          additions && `${additions} new event${additions === 1 ? '' : 's'}`,
        ].filter(Boolean).join(' and ');
        const countCopy = picked ? `Selected ${picked}` : 'No events selected';
        if (counts.textContent !== countCopy) counts.textContent = countCopy;
        for (const [index, { box, inspect }] of rows) {
          box.checked = selected.has(index);
          box.disabled = inspect.disabled = busy !== undefined;
        }
      };
      const showError = (copy: string) => {
        error.textContent = copy; error.hidden = false; error.focus();
      };
      const fieldComparison = (name: string, before: string, after: string, notes = false) => {
        const field = doc.createElement(notes ? 'details' : 'div');
        field.className = 'calendar-import-field';
        const values = doc.createElement('div');
        values.className = 'calendar-import-values';
        const previous = doc.createElement('div');
        const incoming = doc.createElement('div');
        previous.append(text('span', 'On your calendar'), text('span', before || 'None'));
        incoming.append(text('span', 'From file'), text('span', after || 'None'));
        incoming.toggleAttribute('data-calendar-value-changed', before !== after);
        values.append(previous, incoming);
        field.append(text(notes ? 'summary' : 'h4', name), values);
        return field;
      };
      const renderComparison = (row: CalendarImportRow) => {
        const heading = text('h3', row.summary);
        const time = row.timing ? calendarImportWhen({ ...row, timing: row.timing }) : 'Time unavailable';
        if (row.update && row.existing) {
          comparison.setAttribute('aria-label', 'Event comparison');
          const headings = doc.createElement('div');
          headings.className = 'calendar-import-value-headings';
          headings.setAttribute('aria-hidden', 'true');
          headings.append(text('span', 'On your calendar'), text('span', 'From file'));
          comparison.replaceChildren(heading, headings, fieldComparison('When', calendarImportWhen(row.existing), time));
          if (row.existing.summary !== row.summary) {
            comparison.append(fieldComparison('Title', row.existing.summary, row.summary));
          }
          const { dates, details, more_dates = 0 } = row.update;
          if (dates) {
            const list = doc.createElement('ul');
            list.className = 'calendar-import-dates';
            list.append(...dates.map(date => text('li', calendarImportDateChange(date))));
            if (more_dates) list.append(text('li', `${more_dates} more`));
            comparison.append(text('h4', `Dates that change (${dates.length + more_dates})`), list);
            if (details.length) comparison.append(text('p', 'Also, on one or more of these dates:'));
          }
          for (const { field, before, after } of details) {
            comparison.append(fieldComparison(DETAIL_LABELS[field], before, after, field === 'description'));
          }
        } else {
          comparison.setAttribute('aria-label', 'New event details');
          comparison.replaceChildren(heading, text('h4', 'When'), text('p', time));
          if (row.location) comparison.append(text('h4', 'Location'), text('p', row.location));
        }
        if (row.repeat?.continues) comparison.append(text('p', calendarImportGoesOn(row.repeat)));
        if (row.source_zone) comparison.append(text('p', `File zone · ${row.source_zone}`));
      };
      const placeComparison = () => {
        dock.hidden = !split.matches || !inspected;
        if (!inspected) { comparison.remove(); return; }
        const parent = split.matches ? dock : inspected.item;
        if (comparison.parentElement === parent) return;
        const focused = doc.activeElement as HTMLElement | null;
        parent.append(comparison);
        if (focused && comparison.contains(focused)) {
          focused.focus({ preventScroll: true });
          focused.scrollIntoView({ block: 'nearest' });
        }
      };
      const inspect = (choice?: ReviewChoice) => {
        inspected?.inspect.setAttribute('aria-expanded', 'false');
        inspected?.inspect.removeAttribute('aria-controls');
        inspected = choice;
        if (choice) {
          choice.inspect.setAttribute('aria-expanded', 'true');
          choice.inspect.setAttribute('aria-controls', comparison.id);
          renderComparison(choice.event);
        }
        placeComparison();
        dock.scrollTop = 0;
      };
      const syncLayout = () => {
        const first = rows.values().next().value;
        if (split.matches && !inspected && first) inspect(first);
        else placeComparison();
      };
      split.addEventListener('change', syncLayout, { signal: ui.signal });

      const eventLabel = (row: CalendarImportRow) => {
        const content = doc.createElement('span');
        content.className = 'calendar-import-event-label';
        content.append(text('strong', row.summary));
        const description = [row.timing && calendarImportWhen({ ...row, timing: row.timing }), !row.update && row.location].filter(Boolean).join(' · ');
        if (description) content.append(text('span', description));
        if (row.repeat?.continues && row.status !== 'duplicate') content.append(text('span', calendarImportGoesOn(row.repeat)));
        return content;
      };
      const eventList = () => {
        const list = doc.createElement('ul');
        list.setAttribute('role', 'list');
        return list;
      };
      const appendChoices = (name: string, events: CalendarImportRow[], action: ImportAction, kept?: Set<number>) => {
        if (!events.length) return;
        const group = doc.createElement('section');
        const heading = text('h3', `${name} (${events.length})`);
        heading.id = `calendar-import-${action}-heading`;
        group.setAttribute('aria-labelledby', heading.id);
        group.append(heading);
        if (action === 'add' && events.length > 1) group.append(allLabel);
        const list = eventList();
        for (const event of events) {
          const item = doc.createElement('li');
          const row = doc.createElement('div');
          row.className = 'calendar-import-event-row';
          const box = doc.createElement('input');
          box.type = 'checkbox';
          if (action === 'update') box.setAttribute('aria-label', `Update ${event.summary}`);
          box.onchange = () => {
            if (box.checked) selected.add(event.index);
            else selected.delete(event.index);
            controls();
          };
          const checkbox = doc.createElement('label');
          checkbox.append(box, eventLabel(event));
          const button = text('button', action === 'update' ? 'Compare' : 'Details');
          button.type = 'button';
          button.setAttribute('aria-label', action === 'update' ? `Compare update for ${event.summary}` : `Details for ${event.summary}`);
          button.setAttribute('aria-expanded', 'false');
          const choice = { event, action, item, box, inspect: button };
          button.onclick = () => {
            if (busy || !alive()) return;
            if (inspected === choice && !split.matches) { inspect(); return; }
            if (inspected !== choice) inspect(choice);
            if (split.matches) comparison.focus({ preventScroll: true });
            else comparison.querySelector('h3')?.scrollIntoView({ block: 'nearest' });
          };
          rows.set(event.index, choice);
          if (action === 'add' && kept?.has(event.index)) selected.add(event.index);
          row.append(checkbox, button);
          item.append(row);
          list.append(item);
        }
        group.append(list);
        choices.append(group);
      };
      const appendSkipped = (name: string, events: CalendarImportRow[]) => {
        if (!events.length) return;
        const group = doc.createElement('details');
        group.className = 'calendar-import-skipped';
        const list = eventList();
        for (const row of events) {
          const item = doc.createElement('li');
          item.append(eventLabel(row));
          if (row.reason) item.append(text('span', row.reason));
          else if (row.status === 'changed') item.append(text('span', 'Different details on your calendar'));
          list.append(item);
        }
        group.append(text('summary', `${name} (${events.length})`), list);
        choices.append(group);
      };
      const clearReview = () => {
        preview = undefined;
        selected.clear(); rows.clear();
        inspect();
        choices.replaceChildren();
        choices.scrollTop = 0;
        ui.body.scrollTop = 0;
        workspace.hidden = true;
        destination.hidden = false;
        dialog.removeAttribute('data-review-ready');
      };
      const showReview = (result: CalendarImportReview, kept?: Set<number>, notice = '', previousIndex?: number) => {
        preview = result;
        const updates = result.rows.filter(row => row.update);
        const additions = result.rows.filter(row => !row.update && row.status === 'ready');
        appendChoices('Updates', updates, 'update');
        appendChoices('New events', additions, 'add', kept);
        appendSkipped('Already on your calendar', result.rows.filter(row => !row.update && row.status === 'duplicate'));
        appendSkipped('Skipped', result.rows.filter(row => !row.update && row.status !== 'ready' && row.status !== 'duplicate'));
        destination.hidden = true;
        workspace.hidden = !result.rows.length;
        dialog.toggleAttribute('data-review-ready', rows.size > 0);
        const previous = previousIndex === undefined ? undefined : rows.get(previousIndex);
        if (previous) inspect(previous);
        else syncLayout();
        const addCount = additions.length ? `${eventCount(additions.length)} ready to add.` : '';
        const updateCount = updates.length ? `${eventCount(updates.length)} ready to update.` : '';
        status.hidden = false;
        status.textContent = [notice, addCount, updateCount, rows.size ? '' : 'No events are ready to import.', result.omitted
          ? `${result.omitted} ${result.omitted === 1 ? 'entry is' : 'entries are'} outside the readable preview.` : ''].filter(Boolean).join(' ');
        status.focus();
      };
      const review = async (notice?: string) => {
        const chosen = file.files?.[0];
        if (!alive() || busy || !chosen) return;
        const kept = notice ? new Set(selectedFor('add')) : undefined;
        const previousIndex = inspected?.event.index;
        clearReview();
        busy = 'review'; error.hidden = true; status.hidden = false; status.textContent = 'Checking the calendar file…'; controls();
        try {
          if (chosen.size > CALENDAR_IMPORT_MAX_BYTES) throw new Error('Choose a calendar file that is 512 KiB or smaller.');
          source ??= { text: await chosen.text(), time_zone };
          if (!alive()) return;
          const result = await callers.review(source);
          if (alive()) showReview(result, kept, notice, previousIndex);
        } catch (cause) {
          if (!alive()) return;
          const failure = classifyRpcError(cause);
          status.hidden = true;
          showError(failure.code === 'unknown_method' ? 'Calendar import is unavailable on this server.' : failure.copy);
        } finally { busy = undefined; if (alive()) controls(); }
      };
      const apply = async () => {
        if (!alive() || busy || !source || !preview || !selected.size) return;
        const selectedUpdates = selectedFor('update');
        busy = 'save'; error.hidden = true; controls();
        try {
          const result = await callers.apply({ ...source, revision: preview.revision, selected: selectedFor('add'),
            ...(selectedUpdates.length ? { selected_updates: selectedUpdates } : {}) });
          if (alive()) ui.close(result);
        } catch (cause) {
          if (!alive()) return;
          const failure = classifyRpcError(cause);
          if (failure.code === 'resource_changed') {
            busy = undefined;
            await review(selectedUpdates.length
              ? 'The calendar changed. Review the new comparison and select updates again.' : 'The calendar changed since the last review.');
          } else showError(failure.copy);
        } finally { busy = undefined; if (alive()) controls(); }
      };
      file.onchange = () => {
        source = undefined;
        clearReview();
        error.hidden = status.hidden = true;
        controls();
      };
      all.onchange = () => {
        for (const index of optionsFor('add')) {
          if (all.checked) selected.add(index); else selected.delete(index);
        }
        controls();
      };
      submit.onclick = () => { void (preview ? apply() : review()); };
      controls(); ui.show(); file.focus();
      void ui.result.then(result => {
        if (active === visit) active = undefined;
        if (result && current()) saved(result);
      });
    },
  };
};

const CALENDAR_IMPORT_STYLES = `
dialog[data-calendar-import] .calendar-import-file { display:grid; gap:4px; }
.calendar-import-file input { max-width:100%; }
dialog[data-calendar-import] [role=status] { color:var(--muted); }
dialog[data-calendar-import] .file-picker-actions { align-items:center; padding-top:12px; border-top:1px solid var(--border); }
dialog[data-calendar-import] .file-picker-actions button { min-height:44px; }
dialog[data-calendar-import] [data-calendar-import-submit]:not(:disabled) {
  background:var(--accent); color:var(--accent-fg, white); border-color:transparent;
}
.calendar-import-feedback { flex:1 1 9rem; min-width:0; overflow-wrap:anywhere; }
.calendar-import-feedback:not(:has(p:not([hidden]))) { flex-basis:0; }
.calendar-import-feedback p { margin:0; color:var(--muted); }
.calendar-import-feedback [role=alert] { color:var(--danger); }

.calendar-import-choices, .calendar-import-dock { min-width:0; }
.calendar-import-choices { display:grid; align-content:start; gap:14px; padding-block:4px 10px; }
.calendar-import-choices h3 { margin:0 0 4px; font-size:.9rem; }
.calendar-import-choices ul { list-style:none; margin:0; padding:0; }
.calendar-import-choices li { border-bottom:1px solid var(--border); }
.calendar-import-event-row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; align-items:center; }
dialog[data-calendar-import] .calendar-import-event-row label { align-items:flex-start; min-width:0; padding:8px 0; }
dialog[data-calendar-import] .calendar-import-event-row input[type=checkbox] {
  flex:none; width:16px; height:16px; margin:2px 0 0;
}
.calendar-import-event-label { display:grid; gap:2px; min-width:0; }
.calendar-import-event-label > span, .calendar-import-skipped li > span + span { color:var(--muted); font-size:.8125rem; }
dialog[data-calendar-import] .calendar-import-event-row button { margin:0; min-height:44px; }
dialog[data-calendar-import] .calendar-import-event-row button[aria-expanded=true] {
  border-color:color-mix(in srgb, var(--accent) 48%, var(--border));
  background:color-mix(in srgb, var(--accent) 9%, var(--surface));
}
dialog[data-calendar-import] .calendar-import-select-all { min-height:36px; font-size:.875rem; }
.calendar-import-select-all input { margin:0; }
.calendar-import-skipped { border:1px solid var(--border); border-radius:8px; padding:0 10px; }
.calendar-import-skipped summary { cursor:pointer; padding:10px 0; font-weight:600; }
.calendar-import-skipped li { padding:8px 0; }
.calendar-import-skipped li:last-child { border-bottom:0; }

.calendar-import-detail { display:grid; gap:10px; min-width:0; }
.calendar-import-choices .calendar-import-detail {
  margin:4px 0 10px; padding:12px; border:1px solid var(--border); border-radius:8px;
}
.calendar-import-detail h3 { margin:0; font-size:1rem; }
.calendar-import-detail h4, .calendar-import-detail p { margin:0; }
.calendar-import-detail h4, .calendar-import-field summary { font-size:.875rem; font-weight:600; }
.calendar-import-field summary { cursor:pointer; }
.calendar-import-dates { font-size:.875rem; }
.calendar-import-detail .calendar-import-dates { display:grid; gap:4px; list-style:none; margin:0; padding:0; }
.calendar-import-detail .calendar-import-dates li { border:0; }
.calendar-import-value-headings { display:none; }
.calendar-import-values { display:grid; gap:6px; margin-top:4px; }
.calendar-import-values > div {
  position:relative; min-width:0; padding:7px 9px; border:1px solid var(--border); border-radius:6px;
}
.calendar-import-values > div > span:first-child { display:block; color:var(--muted); font-size:.75rem; }
.calendar-import-values > div > span:last-child { white-space:pre-wrap; }
.calendar-import-values [data-calendar-value-changed] {
  background:color-mix(in srgb, var(--accent) 8%, var(--surface));
}

@media ${IMPORT_SPLIT_QUERY} {
  dialog[data-calendar-import][data-review-ready] {
    width:min(70rem, calc(100vw - 32px)); height:min(44rem,calc(100dvh - 24px)); max-height:calc(100dvh - 24px);
  }
  dialog[data-calendar-import][data-review-ready] > .file-picker-body {
    display:flex; flex-direction:column; flex:1; overflow:hidden;
  }
  dialog[data-calendar-import][data-review-ready] .calendar-import-file { display:flex; gap:12px; }
  dialog[data-calendar-import][data-review-ready] .calendar-import-workspace {
    display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.65fr);
    flex:1; min-height:0; border-top:1px solid var(--border);
  }
  .calendar-import-choices, .calendar-import-dock { overflow:auto; overscroll-behavior:contain; }
  .calendar-import-choices { padding:12px 12px 12px 4px; }
  .calendar-import-dock {
    border-inline-start:1px solid var(--border); padding:12px 4px 12px 16px;
  }
  .calendar-import-detail h3 { font-size:1.12rem; }
  .calendar-import-value-headings, .calendar-import-values { grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
  .calendar-import-value-headings { display:grid; color:var(--muted); font-size:.8125rem; font-weight:600; }
  .calendar-import-value-headings > span { padding-inline:10px; }
  .calendar-import-values > div > span:first-child {
    position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%);
  }
}
`;
