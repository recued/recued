import {
  DOCUMENT_CHECKLIST_ITEM_MAX, type DocumentUploadTarget, type MonthlyDocumentChange, type MonthlyDocumentChangeResult,
  type MonthlyDocumentCycle, type MonthlyDocumentRead, type MonthlyDocumentSettings, type MonthlyDocumentTemplate, type MonthlyDocumentView,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import {
  SECRET_STATE_ATTR, paintSecretLink, secretLink, secretLinkText, secretState, secretToggleLabel,
} from '../shell/secret-on-screen.js';
import { MONTHLY_DOCUMENT_STYLES } from './document-monthly-styles.js';

export const DOCUMENT_MONTHLY_BOARD_ACTION = 'records-monthly-document-board';
export const DOCUMENT_MONTHLY_SETUP_ACTION = 'records-monthly-document-setup';

export interface MonthlyDocumentCallers {
  get: (input: MonthlyDocumentRead) => Promise<MonthlyDocumentView>;
  change: (input: MonthlyDocumentChange) => Promise<MonthlyDocumentChangeResult>;
}

const states: Record<MonthlyDocumentCycle['state'], string> = {
  before_start: 'Before first reporting month', scheduled: 'Scheduled', paused: 'Paused', review: 'Ready to review',
  waiting: 'Waiting on client', review_uploads: 'Review uploads', ready: 'Ready for work',
  unavailable: 'Needs attention', closed: 'Closed',
};
const itemStates = { needed: 'Missing', under_review: 'Under review', received: 'Received', unavailable: 'Unavailable' };
const monthName = (period: string) => new Date(period + '-01T00:00:00Z').toLocaleDateString(undefined, {
  year: 'numeric', month: 'long', timeZone: 'UTC',
});
const periodInput = (kind: 'period' | 'first-period', name: string, period: string, disabled: boolean) =>
  `<label>${name} <input type="month" data-monthly-${kind} min="1000-01" max="9998-12"
    pattern="[1-9][0-9]{3}-(0[1-9]|1[0-2])" required value="${e(period)}"${disabled ? ' disabled' : ''}></label>`;
const itemCount = (cycle: MonthlyDocumentCycle, state: MonthlyDocumentCycle['items'][number]['state']) =>
  cycle.items.filter(item => item.state === state).length;
const canRemind = (cycle: MonthlyDocumentCycle) =>
  (cycle.state === 'waiting' || cycle.state === 'review_uploads') && itemCount(cycle, 'needed') > 0;

const cycleStatus = (row: MonthlyDocumentCycle) => {
  const progress = row.request ? `${itemCount(row, 'received')} of ${row.items.length} received`
    : row.state === 'scheduled' ? `Review from ${e(row.prepare_on)}`
      : row.state === 'review' ? `${row.items.length} ${row.items.length === 1 ? 'document' : 'documents'}` : '';
  return `<span class="monthly-documents-status"><strong>${states[row.state]}</strong>${progress ? `<small>${progress}</small>` : ''}</span>`;
};

type MonthlyView = 'board' | 'setup' | 'cycle';

export const createMonthlyDocumentDialog = (opts: {
  document: Document;
  callers?: MonthlyDocumentCallers;
  current(): boolean;
  openRecord(kind: 'request' | 'required_doc', target: DocumentUploadTarget): void;
  restoreFocus(action: string): void;
}) => {
  let active: { close(): void } | undefined;
  const close = () => {
    const dialog = active;
    active = undefined;
    dialog?.close();
  };
  return {
    open(origin: string, target?: DocumentUploadTarget) {
      const callers = opts.callers;
      if (active || !callers || !opts.current()) return;
      const ui = createFilePickerDialog<void>(opts.document, 'Monthly document requests');
      ui.dialog.classList.add('monthly-documents-dialog');
      const style = opts.document.createElement('style');
      style.textContent = MONTHLY_DOCUMENT_STYLES;
      ui.dialog.prepend(style);
      ui.body.innerHTML = `
        <section class="monthly-documents-queue" aria-label="Monthly client queue">
          <div class="monthly-documents-toolbar"></div>
          <div class="monthly-documents-scroll" data-monthly-queue-scroll></div>
        </section>
        <section class="monthly-documents-detail" aria-label="Selected checklist">
          <header class="monthly-documents-context"></header>
          <div class="monthly-documents-scroll" data-monthly-detail-scroll></div>
        </section>
        <section class="monthly-documents-setup monthly-documents-scroll" aria-label="Monthly settings"></section>`;
      const queue = ui.body.querySelector<HTMLElement>('.monthly-documents-queue')!;
      const boardToolbar = queue.querySelector<HTMLElement>('.monthly-documents-toolbar')!;
      const queueScroll = queue.querySelector<HTMLElement>('[data-monthly-queue-scroll]')!;
      const detail = ui.body.querySelector<HTMLElement>('.monthly-documents-detail')!;
      const context = detail.querySelector<HTMLElement>('.monthly-documents-context')!;
      const detailScroll = detail.querySelector<HTMLElement>('[data-monthly-detail-scroll]')!;
      const setupPane = ui.body.querySelector<HTMLElement>('.monthly-documents-setup')!;
      const footer = opts.document.createElement('div');
      footer.style.display = 'contents';
      ui.actions.append(footer);
      ui.cancel.textContent = 'Close';
      const instance = { close: () => ui.close() };
      active = instance;
      const current = () => active === instance && ui.alive() && opts.current();
      let mode: MonthlyView = target ? 'setup' : 'board';
      let feedbackView: MonthlyView = mode;
      let busy = false;
      let error = '';
      let message = '';
      let period = '';
      let after: string | undefined;
      let queuePosition = 0;
      const cycles = new Map<string, MonthlyDocumentCycle>();
      // The generated text belongs to the selected client and reporting month.
      let shareUrl = '';
      // The link paints its server's address and a mask until Show (`../shell/secret-on-screen.ts`).
      let shareUrlShown = false;
      let reminder = '';
      let selected: string | undefined;
      let definition: MonthlyDocumentTemplate | undefined;
      let settings: MonthlyDocumentSettings | undefined;
      let setupTarget = target;
      const choices = new Set<string>();
      const cycle = () => selected === undefined ? undefined : cycles.get(selected);
      const button = (action: string, label: string, extra: { value?: string; name?: string; disabled?: boolean } = {}) =>
        `<button type="button" data-monthly-action="${action}"${extra.value === undefined ? '' : ` data-monthly-value="${e(extra.value)}"`}
          ${extra.name ? `aria-label="${e(extra.name)}"` : ''}${(extra.disabled ?? busy) ? ' disabled' : ''}>${label}</button>`;
      const feedback = (view: MonthlyView) => feedbackView === view && (error || busy || message) ? `
        <div class="monthly-documents-feedback">${error ? `<p role="alert" tabindex="-1">${e(error)}</p>` : ''}
          ${busy ? '<p role="status">Checking monthly requests…</p>' : ''}
          ${message ? `<p role="status">${e(message)}</p>` : ''}</div>` : '';
      const clearSelection = () => {
        mode = 'board';
        selected = undefined;
        shareUrl = reminder = '';
      };
      const resetQueuePosition = () => {
        queuePosition = 0;
        queueScroll.scrollTop = 0;
      };
      const discardStaleOutput = (previous: MonthlyDocumentCycle, next: MonthlyDocumentCycle) => {
        reminder = '';
        if (next.request?.id !== previous.request?.id || next.request?.incarnation !== previous.request?.incarnation
          || next.link_expires_at !== previous.link_expires_at) shareUrl = '';
      };
      const syncSelection = () => {
        if (!settings) return;
        const full = settings.labels.length >= DOCUMENT_CHECKLIST_ITEM_MAX;
        for (const input of setupPane.querySelectorAll<HTMLInputElement>('[data-monthly-label]')) {
          input.disabled = busy || full && !input.checked;
        }
        const save = footer.querySelector<HTMLButtonElement>('[data-monthly-action="save"]');
        if (save) save.disabled = busy || settings.labels.length === 0;
      };
      const paintSetup = () => {
        const scroll = setupPane.scrollTop;
        setupPane.innerHTML = `${feedback('setup')}${definition && settings ? `
            <h3>Repeat monthly for ${e(definition.client_name)}</h3>
            <p>Each reporting month gets a fresh checklist. Review it before creating a link.</p>
            <div class="monthly-documents-setup-fields">
              <label><input type="checkbox" data-monthly-enabled${settings.enabled ? ' checked' : ''}${busy ? ' disabled' : ''}> Monthly requests enabled</label>
              ${periodInput('first-period', 'First reporting month', settings.first_period, busy)}
              <label>Prepare on day of the following month <input type="number" data-monthly-prepare-day
                min="1" max="31" required value="${settings.prepare_day || ''}"${busy ? ' disabled' : ''}></label>
            </div>
            <p class="monthly-documents-muted">Review dates use the server’s time zone and the last day of shorter months.</p>
            <fieldset><legend>Required documents</legend>
              ${[...choices].map((label) => `<label><input type="checkbox" data-monthly-label value="${e(label)}"${settings!.labels.includes(label) ? ' checked' : ''}>${e(label)}</label>`).join('') || '<p>Add checklist items to the source request first.</p>'}
            </fieldset>
            ${definition.next_cursor ? button('more-labels', 'Load more items') : ''}` : ''}`;
        footer.innerHTML = (cycle() ? button('settings-back', 'Back to checklist') : button('board', 'Monthly requests'))
          + (settings ? button('save', 'Save monthly request') : setupTarget ? button('reload-setup', 'Retry') : '');
        syncSelection();
        setupPane.scrollTop = scroll;
      };
      const paintQueue = () => {
        boardToolbar.innerHTML = `<div class="monthly-documents-controls">
          ${period ? periodInput('period', 'Reporting month', period, busy) : ''}${button('board', 'Refresh requests')}
          </div>${feedback('board')}`;
        queueScroll.innerHTML = cycles.size ? `<ul role="list" aria-label="Monthly clients" class="monthly-documents-list">
          ${[...cycles.values()].map(row => `<li><button type="button" data-monthly-action="select"
            data-monthly-value="${e(row.series_id)}"${row.series_id === selected ? ' aria-current="true"' : ''}${busy ? ' disabled' : ''}>
            <span><strong>${e(row.client_name)}</strong>${row.client_email ? `<small>${e(row.client_email)}</small>` : ''}</span>
            ${cycleStatus(row)}</button></li>`).join('')}</ul>
          ${after ? `<div class="monthly-documents-tail">${button('more-cycles', 'Load more clients')}</div>` : ''}`
          : !busy && !error ? '<p class="monthly-documents-tail">Open a client document request and choose Repeat monthly to start.</p>' : '';
        queueScroll.scrollTop = queuePosition;
      };
      const paintCycle = (row: MonthlyDocumentCycle | undefined) => {
        if (!row) {
          context.innerHTML = '';
          detailScroll.innerHTML = '<p>Select a client to view their checklist.</p>';
          return;
        }
        const scroll = detailScroll.scrollTop;
        const expiry = row.link_expires_at ? `<p class="monthly-documents-muted">
          Link expires ${e(formatClientDateTime(row.link_expires_at))}.</p>` : '';
        context.innerHTML = `${button('back', 'Back to requests')}
          <h3 tabindex="-1" data-monthly-client-heading>${e(row.client_name)} · ${e(monthName(row.period))}</h3>
          ${row.client_email ? `<p class="monthly-documents-muted">${e(row.client_email)}</p>` : ''}
          <div class="monthly-documents-controls">
            ${cycleStatus(row)}${button('refresh-cycle', 'Refresh checklist')}
            ${row.state === 'review' ? button('publish', 'Create checklist link')
              : canRemind(row) ? button('remind', 'Prepare reminder') : ''}
          </div>${feedback('cycle')}`;
        detailScroll.innerHTML = `${shareUrl ? `<div class="monthly-documents-output">
            <div class="monthly-documents-output-row">
              <label>Share link <input type="text" data-monthly-copy-text readonly value="${e(secretLinkText(shareUrl, shareUrlShown))}" ${SECRET_STATE_ATTR}="${secretState(shareUrlShown)}"></label>
              ${button('copy-link', 'Copy link')}${button('show-link', secretToggleLabel(shareUrlShown, 'the link'))}
          </div>${expiry}<p role="status" data-monthly-copy-status hidden></p>
          </div>` : expiry}
          ${reminder ? `<div class="monthly-documents-output">
            <div class="monthly-documents-output-row">
              <label>Reminder text <textarea data-monthly-reminder-text rows="3" readonly>${e(reminder)}</textarea></label>
              ${button('copy-reminder', 'Copy reminder')}
            </div><p role="status" data-monthly-copy-status hidden></p>
          </div>` : ''}
          ${row.state === 'review' ? '<p>Review these documents before sharing the checklist.</p>' : ''}
          ${canRemind(row) && !row.link_expires_at ? '<p>Open the request to share a checklist link for the remaining items.</p>' : ''}
          <div class="monthly-documents-controls">
            ${row.request && row.state !== 'unavailable' ? button('request', 'Open request') : ''}
            ${button('settings', 'Edit monthly settings')}
          </div>
          ${row.items.length ? `<ul role="list" aria-label="Required documents" class="monthly-documents-items">
            ${row.items.map((item, index) => {
              const action = item.state === 'under_review' ? 'Review item' : 'Open item';
              return `<li><div>${e(item.label)}
                ${row.request ? `<span class="monthly-documents-muted">${itemStates[item.state]}</span>` : ''}</div>
                ${item.target ? button('item', action, { value: String(index), name: `${action}: ${item.label}` }) : ''}</li>`;
            }).join('')}</ul>` : ''}`;
        const linkField = detailScroll.querySelector<HTMLInputElement>('[data-monthly-copy-text]');
        if (linkField && shareUrl) paintSecretLink(linkField, shareUrl, shareUrlShown);
        detailScroll.scrollTop = scroll;
      };
      const paint = (focus?: string, fallback?: string) => {
        if (!current()) return;
        // A hidden queue reports zero scroll offset on touch, so retain the last visible position.
        if (queueScroll.clientHeight) queuePosition = queueScroll.scrollTop;
        ui.dialog.dataset.monthlyView = mode;
        ui.dialog.toggleAttribute('data-monthly-has-clients', cycles.size > 0);
        queue.hidden = detail.hidden = mode === 'setup';
        setupPane.hidden = mode !== 'setup';
        if (mode === 'setup') {
          paintSetup();
        } else {
          setupPane.replaceChildren();
          footer.innerHTML = '';
          paintQueue();
          paintCycle(cycle());
        }
        if (focus) {
          const control = [...ui.dialog.querySelectorAll<HTMLElement>(focus)]
            .find(el => el.getClientRects().length && !el.matches(':disabled'))
            ?? (fallback ? ui.dialog.querySelector<HTMLElement>(fallback) : null) ?? ui.cancel;
          control.focus({ preventScroll: true });
          control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      };
      const run = async (load: () => Promise<void>, options: {
        focus?: string; fallback?: string; scope?: MonthlyView; write?: boolean;
      } = {}) => {
        if (!current() || busy) return;
        busy = true;
        ui.cancel.disabled = options.write === true;
        feedbackView = options.scope ?? mode;
        error = '';
        message = '';
        paint();
        try { await load(); }
        catch (cause) { if (current()) error = humanizeRpcError(cause); }
        finally { busy = false; ui.cancel.disabled = false; paint(error ? '[role="alert"]' : options.focus, options.fallback); }
      };
      const board = async (month?: string, next?: string) => {
        const page = await callers.get({ kind: 'board', ...(month ? { period: month } : {}), ...(next ? { after: next } : {}) });
        if (!current() || page.kind !== 'board') return;
        const previous = cycle();
        if (page.period !== period) {
          cycles.clear();
          clearSelection();
          resetQueuePosition();
        }
        if (mode === 'setup') clearSelection();
        period = page.period;
        after = page.next;
        if (!next) cycles.clear();
        for (const row of page.cycles) cycles.set(row.series_id, row);
        const updated = cycle();
        if (previous && updated && updated !== previous) discardStaleOutput(previous, updated);
        if (selected && !updated) clearSelection();
      };
      const setup = async (request: DocumentUploadTarget, cursor?: string) => {
        const view = await callers.get({ kind: 'template', target: request, ...(cursor ? { cursor } : {}) });
        if (!current() || view.kind !== 'template') return;
        if (!cursor || view.revision !== definition?.revision) {
          choices.clear();
          settings = view.settings ?? { enabled: true, first_period: view.default_period, prepare_day: 1,
            labels: [...new Set(view.labels)].slice(0, DOCUMENT_CHECKLIST_ITEM_MAX) };
          for (const label of settings.labels) choices.add(label);
        }
        for (const label of view.labels) choices.add(label);
        setupTarget = view.target;
        definition = view;
        mode = 'setup';
      };
      const readCycle = async (row: MonthlyDocumentCycle) => {
        const view = await callers.get({ kind: 'cycle', series_id: row.series_id, period: row.period });
        if (!current() || view.kind !== 'cycle' || view.cycle.series_id !== row.series_id || view.cycle.period !== row.period) return;
        cycles.set(row.series_id, view.cycle);
        discardStaleOutput(row, view.cycle);
        return view.cycle;
      };
      const copy = async (input: HTMLInputElement | HTMLTextAreaElement, done: string) => {
        let statusText = done;
        try { await opts.document.defaultView!.navigator.clipboard.writeText(secretLink(input) || input.value); }
        catch {
          if (!current() || !input.isConnected) return;
          input.focus();
          input.select();
          statusText = 'Copy the selected text.';
        }
        if (!current() || !input.isConnected) return;
        const status = input.closest('.monthly-documents-output')?.querySelector<HTMLElement>('[data-monthly-copy-status]');
        if (status) { status.hidden = false; status.textContent = statusText; }
      };
      setupPane.addEventListener('input', event => {
        const input = event.target as HTMLInputElement;
        if (mode !== 'setup' || !settings || busy) return;
        if (input.hasAttribute('data-monthly-first-period')) settings.first_period = input.value;
        if (input.hasAttribute('data-monthly-prepare-day')) settings.prepare_day = Number(input.value);
        if (input.hasAttribute('data-monthly-enabled')) settings.enabled = input.checked;
        if (input.hasAttribute('data-monthly-label')) {
          settings.labels = [...setupPane.querySelectorAll<HTMLInputElement>('[data-monthly-label]:checked')].map(item => item.value);
          syncSelection();
        }
      });
      boardToolbar.addEventListener('change', event => {
        const input = event.target as HTMLInputElement;
        if (input.hasAttribute('data-monthly-period') && input.reportValidity()) {
          void run(() => board(input.value), { focus: '[data-monthly-period]', scope: 'board' });
        }
      });
      const actions = (event: MouseEvent) => {
        if (!current() || busy) return;
        const action = (event.target as Element).closest<HTMLButtonElement>('[data-monthly-action]')?.dataset;
        const row = cycle();
        switch (action?.monthlyAction) {
          case 'show-link':
            shareUrlShown = !shareUrlShown;
            paint('[data-monthly-action="show-link"]');
            break;
          case 'board':
            void run(() => board(period), {
              focus: '[data-monthly-period]', fallback: '[data-monthly-action="board"]',
              scope: mode === 'setup' ? 'setup' : 'board',
            });
            break;
          case 'more-cycles': {
            const next = after;
            if (next) void run(() => board(period, next), {
              focus: `.monthly-documents-list > li:nth-child(${cycles.size + 1}) button, [data-monthly-action="more-cycles"]`,
              scope: 'board',
            });
            break;
          }
          case 'reload-setup': {
            const request = setupTarget;
            if (request) void run(() => setup(request), { focus: '[data-monthly-first-period]' });
            break;
          }
          case 'more-labels': {
            const template = definition;
            if (template?.next_cursor) void run(() => setup(template.target, template.next_cursor), {
              focus: `fieldset label:nth-of-type(${choices.size + 1}) input, [data-monthly-action="more-labels"]`,
            });
            break;
          }
          case 'save': {
            if (!definition || !settings?.labels.length
              || [...setupPane.querySelectorAll<HTMLInputElement>('input[required]')].some(input => !input.reportValidity())) break;
            const input = { action: 'save' as const, target: definition.target, revision: definition.revision, settings };
            void run(async () => {
              const result = await callers.change(input);
              if (!current() || result.kind !== 'saved') return;
              // Saving and loading the queue are separate. A queue read error should retry the read.
              clearSelection();
              resetQueuePosition();
              cycles.clear();
              period = result.period;
              after = undefined;
              feedbackView = 'board';
              message = 'Monthly request saved.';
              await board(result.period);
            }, { focus: '[data-monthly-period]', write: true });
            break;
          }
          case 'select': {
            const id = action.monthlyValue;
            if (!id || !cycles.has(id)) break;
            if (selected !== id) {
              shareUrl = reminder = '';
              detailScroll.scrollTop = 0;
              if (feedbackView === 'cycle') error = message = '';
            }
            selected = id;
            mode = 'cycle';
            paint('[data-monthly-client-heading]');
            break;
          }
          case 'back': {
            const focus = `[data-monthly-action="select"][data-monthly-value="${CSS.escape(selected ?? '')}"]`;
            clearSelection();
            if (feedbackView === 'cycle') error = message = '';
            paint(focus);
            break;
          }
          case 'settings':
            if (row) void run(async () => {
              await setup(row.source);
              feedbackView = 'setup';
              setupPane.scrollTop = 0;
            }, { focus: '[data-monthly-first-period]' });
            break;
          case 'settings-back':
            if (row) {
              mode = 'cycle';
              error = message = '';
              paint('[data-monthly-action="settings"]');
            }
            break;
          case 'publish': {
            if (!row?.revision || row.state !== 'review') break;
            const revision = row.revision;
            void run(async () => {
              const result = await callers.change({ action: 'publish', series_id: row.series_id, period: row.period, revision });
              if (!current() || result.kind !== 'published'
                || result.cycle.series_id !== row.series_id || result.cycle.period !== row.period) return;
              cycles.set(row.series_id, result.cycle);
              shareUrl = result.share_url_once ?? '';
              shareUrlShown = false;
              detailScroll.scrollTop = 0;
            }, { focus: '[data-monthly-action="copy-link"]', fallback: '[data-monthly-client-heading]', write: true });
            break;
          }
          case 'refresh-cycle':
            if (row) void run(async () => { await readCycle(row); }, { focus: '[data-monthly-client-heading]' });
            break;
          case 'remind':
            if (row) void run(async () => {
              const fresh = await readCycle(row);
              if (fresh && canRemind(fresh)) {
                const needed = fresh.items.filter(item => item.state === 'needed').map(item => '• ' + item.label).join('\n');
                reminder = `Could you send these documents for ${monthName(fresh.period)}?\n\n${needed}\n\nThank you.`;
              } else message = 'No missing documents to follow up on.';
            }, { focus: '[data-monthly-action="copy-reminder"]', fallback: '[data-monthly-client-heading]' });
            break;
          case 'copy-link':
          case 'copy-reminder': {
            const isLink = action.monthlyAction === 'copy-link';
            const input = detailScroll.querySelector<HTMLInputElement | HTMLTextAreaElement>(isLink ? '[data-monthly-copy-text]' : '[data-monthly-reminder-text]');
            if (input) void copy(input, isLink ? 'Checklist link copied.' : 'Reminder copied.');
            break;
          }
          case 'request':
          case 'item': {
            const kind = action.monthlyAction === 'request' ? 'request' : 'required_doc';
            const destination = kind === 'request' ? row?.request : row?.items[Number(action.monthlyValue)]?.target;
            if (!destination) break;
            close();
            opts.openRecord(kind, destination);
            break;
          }
        }
      };
      ui.body.addEventListener('click', actions);
      footer.addEventListener('click', actions);
      void ui.result.then(() => {
        if (active !== instance) return;
        active = undefined;
        if (opts.current()) opts.restoreFocus(origin);
      });
      ui.show();
      void run(() => target ? setup(target) : board(), { focus: target ? '[data-monthly-first-period]' : '[data-monthly-period]' });
    },
    sync() { if (active && !opts.current()) close(); },
    dispose: close,
  };
};
