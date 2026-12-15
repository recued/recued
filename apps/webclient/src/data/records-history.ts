import { recordFieldLabel, type RecordsChange, type RecordsHistoryPage, type RecordsHistoryRequest } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { mountRecordsChangeReview, type RecordsChangeReviewCallers } from './records-change-review.js';
import { changeVerb, renderTriggeredRun } from './records-explorer.js';
import { RECORDS_HISTORY_STYLES } from './records-history-styles.js';

export type RecordsHistoryListCaller = (input: RecordsHistoryRequest) => Promise<RecordsHistoryPage>;

const WIDE_HISTORY = '(min-width: 1100px) and (min-height: 480px) and (hover: hover) and (pointer: fine)';

export const openRecordsHistoryDialog = (
  doc: Document,
  target: Omit<RecordsHistoryRequest, 'before_revision' | 'limit'>,
  list: RecordsHistoryListCaller,
  review: RecordsChangeReviewCallers | undefined,
  signal: AbortSignal,
) => {
  const ui = createFilePickerDialog<void>(doc, 'Change history', signal);
  ui.dialog.classList.add('records-history-dialog');
  ui.cancel.textContent = 'Close';
  const style = doc.createElement('style');
  style.textContent = RECORDS_HISTORY_STYLES;
  const header = doc.createElement('header');
  header.className = 'records-history-header';
  const identity = doc.createElement('div');
  const record = doc.createElement('p');
  record.textContent = `${recordFieldLabel(target.entity)} ${target.id}`;
  identity.append(ui.heading, record);
  header.append(identity, ui.cancel);
  ui.actions.remove();
  ui.dialog.prepend(style, header);
  ui.body.classList.add('records-history-workspace');

  const timeline = doc.createElement('section');
  timeline.className = 'records-history-timeline';
  timeline.setAttribute('aria-label', 'Change timeline');
  const entries = doc.createElement('div');
  entries.className = 'records-history-entries';
  const events = doc.createElement('ol');
  events.setAttribute('role', 'list');
  events.setAttribute('aria-label', 'Recorded changes');
  entries.append(events);
  const pager = doc.createElement('footer');
  pager.className = 'records-history-pager';
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const more = doc.createElement('button');
  more.type = 'button';
  more.hidden = true;
  more.textContent = 'Load older changes';
  pager.append(status, more);
  timeline.append(entries, pager);

  const detail = doc.createElement('section');
  detail.className = 'records-history-detail';
  detail.setAttribute('aria-label', 'Selected change');
  const back = doc.createElement('button');
  back.type = 'button';
  back.className = 'records-history-back';
  back.textContent = 'Back to history';
  const detailScroll = doc.createElement('div');
  detailScroll.className = 'records-history-detail-scroll';
  const heading = doc.createElement('h3');
  heading.tabIndex = -1;
  const date = doc.createElement('time');
  const summary = doc.createElement('p');
  const content = doc.createElement('div');
  const runs = doc.createElement('details');
  runs.className = 'records-history-runs';
  detailScroll.append(heading, date, summary, runs, content);
  detail.append(back, detailScroll);
  ui.body.append(timeline, detail);

  const media = doc.defaultView?.matchMedia(WIDE_HISTORY);
  const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  let selection: { button: HTMLButtonElement; lifetime: AbortController } | undefined;
  let timelineScroll = 0;
  let beforeRevision: number | undefined;
  let loading = false;
  let undoPending = false;
  let undone = false;

  const syncLayout = (): void => {
    const wide = media?.matches === true;
    const wasHidden = timeline.hidden;
    const active = doc.activeElement;
    const hideTimeline = !wide && selection !== undefined;
    if (hideTimeline && !wasHidden) timelineScroll = entries.scrollTop;
    timeline.hidden = hideTimeline;
    detail.hidden = selection === undefined;
    back.hidden = wide;
    ui.dialog.classList.toggle('records-history-wide', wide);
    if (wasHidden && !timeline.hidden) entries.scrollTop = timelineScroll;
    if ((timeline.hidden && timeline.contains(active)) || (wide && active === back)) {
      heading.focus();
    }
  };

  const select = (change: RecordsChange, button: HTMLButtonElement, focus: boolean): void => {
    if (!ui.alive() || undoPending) return;
    if (selection?.button !== button) {
      selection?.lifetime.abort();
      selection?.button.removeAttribute('aria-current');
      const lifetime = new AbortController();
      selection = { button, lifetime };
      button.setAttribute('aria-current', 'true');
      heading.textContent = changeVerb(change.type);
      date.dateTime = new Date(change.created_at).toISOString();
      date.textContent = timeFormat.format(change.created_at);
      const canReview = review !== undefined && change.review_available === true;
      summary.hidden = canReview || !change.changed_fields.length;
      summary.textContent = change.changed_fields.map(recordFieldLabel).join(', ');
      const triggeredRuns = change.triggered_runs ?? [];
      runs.hidden = triggeredRuns.length === 0;
      runs.open = false;
      runs.innerHTML = runs.hidden ? '' : `<summary>Triggered runs</summary><ul>${triggeredRuns.map(run =>
        `<li>${renderTriggeredRun(run)}</li>`).join('')}</ul>`;
      content.replaceChildren();
      syncLayout();
      detailScroll.scrollTop = 0;
      if (canReview) mountRecordsChangeReview(content, change, review, {
        signal: lifetime.signal, heading,
        onUndoPending: pending => {
          undoPending = ui.cancel.disabled = back.disabled = pending;
          timeline.inert = runs.inert = pending;
        },
        onUndone: () => { undone = true; },
      });
    }
    if (focus) heading.focus();
  };

  const showTimeline = (): void => {
    if (!selection || undoPending) return;
    const { button, lifetime } = selection;
    lifetime.abort();
    button.removeAttribute('aria-current');
    selection = undefined;
    content.replaceChildren();
    syncLayout();
    button.focus({ preventScroll: true });
  };

  const entry = (change: RecordsChange) => {
    const row = doc.createElement('li');
    const button = doc.createElement('button');
    button.type = 'button';
    const fields = change.changed_fields.map(recordFieldLabel).join(', ');
    button.innerHTML = `<span class="records-history-row-heading">
      <strong>${e(changeVerb(change.type))}</strong>
      <time datetime="${new Date(change.created_at).toISOString()}">${e(timeFormat.format(change.created_at))}</time>
    </span>${fields ? `<span class="records-history-row-fields">${e(fields)}</span>` : ''}`;
    button.addEventListener('click', () => select(change, button, true));
    row.append(button);
    return { row, button };
  };

  const load = async (): Promise<void> => {
    if (loading || undoPending || !ui.alive()) return;
    loading = true;
    more.setAttribute('aria-disabled', 'true');
    status.hidden = false;
    status.setAttribute('role', 'status');
    status.textContent = beforeRevision === undefined ? 'Loading changes…' : 'Loading older changes…';
    try {
      const page = await list({ ...target, limit: 20,
        ...(beforeRevision === undefined ? {} : { before_revision: beforeRevision }) });
      if (!ui.alive()) return;
      let bound = beforeRevision ?? Infinity;
      for (const change of page.changes) {
        if (change.owner.publisher !== target.owner.publisher || change.owner.pack_slug !== target.owner.pack_slug
          || change.entity !== target.entity || change.id !== target.id
          || !Number.isSafeInteger(change.revision) || change.revision < 0 || change.revision >= bound) {
          throw new Error('The server returned unexpected record history. Try again.');
        }
        bound = change.revision;
      }
      if (page.next_before_revision !== undefined && (!page.changes.length || page.next_before_revision !== bound)) {
        throw new Error('The server returned an invalid history page. Try again.');
      }
      const initial = events.childElementCount === 0;
      const rows = page.changes.map(entry);
      events.append(...rows.map(({ row }) => row));
      beforeRevision = page.next_before_revision;
      if (beforeRevision === undefined && doc.activeElement === more) (rows[0]?.button ?? ui.cancel).focus();
      more.hidden = beforeRevision === undefined;
      more.textContent = 'Load older changes';
      status.textContent = events.childElementCount === 0 ? 'No recorded changes could be linked to this record.' : '';
      status.hidden = !status.textContent;
      if (initial && media?.matches && page.changes[0] && rows[0]) {
        select(page.changes[0], rows[0].button, false);
      }
    } catch (error) {
      if (!ui.alive()) return;
      status.setAttribute('role', 'alert');
      status.textContent = humanizeRpcError(error);
      more.hidden = false;
      more.textContent = 'Try again';
    } finally {
      loading = false;
      more.removeAttribute('aria-disabled');
    }
  };

  const backOnEscape = (event: Event): void => {
    if (media?.matches || !selection) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    showTimeline();
  };
  ui.dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') backOnEscape(event);
  }, { capture: true });
  ui.dialog.addEventListener('cancel', backOnEscape, { capture: true });
  ui.signal.addEventListener('abort', () => selection?.lifetime.abort(), { once: true });
  media?.addEventListener('change', syncLayout, { signal: ui.signal });
  back.addEventListener('click', showTimeline);
  more.addEventListener('click', () => { if (!more.hidden) void load(); });
  syncLayout();
  ui.show();
  void load();
  return { pending: () => undoPending, result: ui.result.then(() => undone) };
};
