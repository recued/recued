import {
  isNoteProcedureApprovalId, isProcedureNoteId,
  type NoteProcedureApproveRequest, type NoteProcedureReadRequest, type NoteProcedureReview,
  type NoteProcedureSummary, type NoteProceduresListRequest, type NoteProceduresPage,
} from '@recued/contracts';
import { stampZone } from '@recued/ui-shared';
import { e } from '@recued/ui-shared/template';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { compareProcedureText } from './note-procedure-comparison.js';
import { openProcedureAcknowledgments, type ProcedureAcknowledgmentCallers } from './procedure-acknowledgments-dialog.js';
import { serializeShellRoute, type ShellRoute } from '../shell/route.js';

export interface NoteProcedureCallers {
  read(input: NoteProcedureReadRequest): Promise<NoteProcedureReview>;
  list(input: NoteProceduresListRequest): Promise<NoteProceduresPage>;
  approve(input: NoteProcedureApproveRequest): Promise<NoteProcedureSummary>;
  acknowledgments?: ProcedureAcknowledgmentCallers;
}

export const noteProcedureHref = (noteId: string, approvalId?: string): string =>
  serializeShellRoute('data', 'note', noteId, 'procedure', approvalId);

export const parseNoteProcedureAddress = (route: ShellRoute): NoteProcedureReadRequest | null => {
  const [kind, note_id, detail, approval_id] = route.segments;
  return route.surface === 'data' && kind === 'note' && detail === 'procedure' && route.segments.length <= 4
    && isProcedureNoteId(note_id) && (approval_id === undefined || isNoteProcedureApprovalId(approval_id))
    ? { note_id, ...(approval_id !== undefined ? { approval_id } : {}) } : null;
};

export const mountNoteProcedure = (opts: {
  root: HTMLElement;
  address: NoteProcedureReadRequest;
  callers: NoteProcedureCallers;
  /** The owner's zone, as the server keeps it (D-269): the server stores the end of the review day in the zone sent,
   *  as when the approval falls due, so it is the owner's day wherever they approve from. */
  serverTimeZone?: () => string | undefined;
}) => {
  const { root, address, callers } = opts;
  const noteHref = serializeShellRoute('data', 'note', address.note_id);
  const reviewHref = noteProcedureHref(address.note_id);
  const historical = address.approval_id !== undefined;
  const lifetime = new AbortController();
  let view: NoteProcedureReview | null = null;
  let notice = '';
  let error = '';
  let busy = false;
  let saving = false;
  let reloadRequired = false;
  let acknowledgmentsOpen = false;
  const timed = (value: number) => new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const label = { current: 'Current procedure', review_due: 'Review due', superseded: 'Previous approval' };
  root.innerHTML = `<style>${PROCEDURE_REVIEW_STYLES}</style>
    <section class="note-procedure" aria-label="Note procedure">
      <header class="note-procedure-heading">
        <a href="${e(noteHref)}">Back to note</a>
        <h1 tabindex="-1">${historical ? 'Approved procedure' : 'Review procedure'}</h1>
        ${historical ? `<a href="${e(reviewHref)}">Review current procedure</a>` : ''}
      </header>
      <div class="note-procedure-documents"></div>
      <div class="note-procedure-decision">
        <div class="note-procedure-feedback">
          <p role="status" tabindex="-1" hidden></p>
          <div class="note-procedure-recovery" hidden>
            <p id="note-procedure-recovery-message" role="alert"></p>
            <button type="button" data-procedure-reload aria-describedby="note-procedure-recovery-message">Reload for review</button>
          </div>
        </div>
        <form aria-label="Approve the working revision" hidden>
          <label>Review by <input type="date" required></label>
          <button type="submit" data-procedure-approve>Approve this revision</button>
        </form>
      </div>
    </section>`;
  const panel = root.querySelector<HTMLElement>('.note-procedure')!;
  const heading = panel.querySelector('h1')!;
  const documents = panel.querySelector<HTMLElement>('.note-procedure-documents')!;
  const decision = panel.querySelector<HTMLElement>('.note-procedure-decision')!;
  const feedback = decision.querySelector<HTMLElement>('.note-procedure-feedback')!;
  const status = feedback.querySelector<HTMLElement>('[role="status"]')!;
  const recovery = feedback.querySelector<HTMLElement>('.note-procedure-recovery')!;
  const alert = recovery.querySelector<HTMLElement>('[role="alert"]')!;
  const reload = recovery.querySelector('button')!;
  const form = decision.querySelector('form')!;
  const date = form.querySelector('input')!;
  const approve = form.querySelector('button')!;
  const current = () => !lifetime.signal.aborted;

  function syncControls() {
    panel.setAttribute('aria-busy', String(busy));
    status.textContent = notice;
    status.hidden = !notice;
    alert.textContent = error;
    recovery.hidden = !error;
    reload.disabled = busy;
    feedback.hidden = !notice && !error;
    form.hidden = !view || historical;
    date.disabled = busy;
    approve.disabled = busy || reloadRequired;
    approve.textContent = saving ? 'Saving…' : 'Approve this revision';
    decision.hidden = form.hidden && feedback.hidden;
    const manage = documents.querySelector<HTMLButtonElement>('[data-procedure-acknowledgments]');
    if (manage) manage.disabled = busy;
  }

  function renderRevision() {
    const approval = view?.approval;
    const draft = historical ? undefined : view?.draft;
    const titleChanged = !!approval && !!draft && approval.title !== draft.title;
    const compares = !!approval && !!draft && (titleChanged || approval.body !== draft.body);
    const passages = compares ? compareProcedureText(approval.body, draft.body) : [];
    const firstChange = passages.find(passage => passage.changed);
    const renderBody = (side: 'approved' | 'working', text: string) => compares
      ? passages.map(passage => {
        const body = e(passage[side]);
        const jumpTarget = !titleChanged && passage === firstChange && (side === 'working' || !passage.working);
        return passage.changed && body ? `<mark${jumpTarget ? ' data-procedure-change-start' : ''}>${body}</mark>` : `<span>${body}</span>`;
      }).join('') : e(text);
    const renderTitle = (title: string, start = false) => titleChanged
      ? `<mark${start ? ' data-procedure-change-start' : ''}>${e(title)}</mark>` : e(title);

    heading.textContent = historical ? approval?.title ?? 'Approved procedure' : 'Review procedure';
    panel.toggleAttribute('data-procedure-comparison', compares);
    documents.style.setProperty('--procedure-rows', String(Math.max(1, passages.length) + 2));
    documents.innerHTML = `${approval ? `<section class="note-procedure-version" aria-label="Approved text">
      <h2>${e(label[approval.state])}</h2>
      <header class="note-procedure-version-heading">
        ${historical ? '' : `<p class="note-procedure-name">${renderTitle(approval.title)}</p>`}
        <p class="note-procedure-meta">Approved ${e(timed(approval.approved_at))} · Review by ${e(approval.review_on)}</p>
        ${view?.acknowledgments_available && callers.acknowledgments
          ? '<button type="button" data-procedure-acknowledgments>Manage acknowledgments</button>' : ''}
      </header>
      <pre>${renderBody('approved', approval.body)}</pre>
    </section>` : ''}
    ${draft && (!approval || compares) ? `<section class="note-procedure-version" aria-label="Working copy">
      <h2>Working copy</h2>
      <header class="note-procedure-version-heading">
        <p class="note-procedure-name">${renderTitle(draft.title, true)}</p>
        ${compares ? '<button type="button" data-procedure-first-change>Jump to first change</button>' : ''}
      </header>
      <pre>${renderBody('working', draft.body)}</pre>
    </section>` : ''}`;
  }

  function showRecovery() {
    recovery.scrollIntoView({ block: 'nearest' });
    reload.focus({ preventScroll: true });
  }

  async function load(): Promise<void> {
    if (busy || !current()) return;
    busy = true;
    notice = 'Loading procedure…';
    error = '';
    syncControls();
    try {
      const result = await callers.read(address);
      if (!current()) return;
      view = result;
      reloadRequired = false;
      renderRevision();
    } catch (cause) {
      error = humanizeRpcError(cause);
      reloadRequired = true;
    } finally {
      busy = false;
      notice = '';
      if (current()) {
        syncControls();
        if (error) showRecovery();
        else heading.focus();
      }
    }
  }

  async function save(): Promise<void> {
    if (busy || reloadRequired || !view || historical || !current() || !date.value) return;
    const seen = view;
    const reviewOn = date.value;
    saving = true;
    busy = true;
    notice = error = '';
    syncControls();
    try {
      const approval = await callers.approve({ note_id: address.note_id, expected_revision: seen.draft.revision,
        expected_approval_id: seen.current_approval_id, review_on: reviewOn, time_zone: stampZone(opts.serverTimeZone) });
      if (!current()) return;
      view = { ...seen, current_approval_id: approval.approval_id, approval: { ...approval, body: seen.draft.body } };
      notice = 'Procedure approved.';
      renderRevision();
    } catch (cause) {
      const failure = classifyRpcError(cause);
      error = failure.copy;
      reloadRequired = failure.code === 'resource_changed';
    } finally {
      busy = saving = false;
      if (current()) {
        syncControls();
        if (error) showRecovery();
        else status.focus();
      }
    }
  }

  let pending = load();
  reload.addEventListener('click', () => { pending = load(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    pending = save();
  });
  documents.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    if (button?.hasAttribute('data-procedure-first-change')) {
      const change = documents.querySelector<HTMLElement>('[data-procedure-change-start]');
      if (change) {
        change.tabIndex = -1;
        change.focus();
      }
    }
    if (!button?.hasAttribute('data-procedure-acknowledgments') || !view?.approval
      || !callers.acknowledgments || busy || acknowledgmentsOpen) return;
    acknowledgmentsOpen = true;
    button.focus();
    void openProcedureAcknowledgments(root.ownerDocument, view.approval, callers.acknowledgments, lifetime.signal)
      .finally(() => { acknowledgmentsOpen = false; });
  });
  return { whenLoaded: () => pending, inFlightWorkPrompt: () => saving ? 'A procedure approval is saving. Leave anyway?' : null,
    dispose: () => { lifetime.abort(); root.replaceChildren(); } };
};

const PROCEDURE_REVIEW_STYLES = `
  .note-procedure { max-width:58rem; margin:0 auto; padding:var(--wc-space-lg,24px); overflow-wrap:anywhere; }
  .note-procedure [hidden] { display:none !important; }
  .note-procedure-heading { display:grid; justify-items:start; gap:8px; margin-block-end:16px; }
  .note-procedure-heading h1 { margin:0; }
  .note-procedure-version { min-width:0; margin-block:16px; }
  .note-procedure-version h2 { margin:0 0 8px; }
  .note-procedure-version-heading { display:grid; justify-items:start; align-content:start; gap:8px; margin-block-end:12px; }
  .note-procedure-version-heading p { margin:0; }
  .note-procedure-name { font-weight:600; }
  .note-procedure-meta { color:var(--fg-muted); }
  .note-procedure pre {
    white-space:pre-wrap; overflow-wrap:anywhere; font:inherit; margin:0; padding:16px;
    background:var(--surface-subtle,var(--surface)); border:1px solid var(--border); border-radius:var(--wc-radius,9px);
  }
  .note-procedure mark {
    background:var(--accent-weak); color:inherit; box-shadow:inset 3px 0 var(--accent);
    scroll-margin-block:90px 130px;
  }
  .note-procedure-name mark { box-shadow:none; border-block-end:2px solid var(--accent); }
  .note-procedure-decision { margin-block-start:16px; }
  .note-procedure-feedback p { margin:0; }
  .note-procedure-recovery { display:grid; gap:8px; justify-items:start; }
  .note-procedure-feedback + form:not([hidden]) { margin-block-start:12px; }
  .note-procedure-feedback[hidden] + form { margin-block-start:0; }
  .note-procedure form { display:flex; flex-wrap:wrap; align-items:end; gap:12px; }
  .note-procedure form label { display:grid; gap:4px; font-weight:600; }
  .note-procedure :is(input,button) {
    box-sizing:border-box; min-height:40px; font:inherit; color:inherit;
    background:var(--surface); border:1px solid var(--border); border-radius:var(--wc-radius,9px);
  }
  .note-procedure input { padding:6px 10px; }
  .note-procedure button { padding:7px 12px; cursor:pointer; }
  .note-procedure button:disabled { opacity:.6; cursor:default; }
  .note-procedure [data-procedure-approve]:not(:disabled) {
    background:var(--accent); border-color:var(--accent); color:var(--on-accent); font-weight:600;
  }
  @media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
    .note-procedure[data-procedure-comparison] { max-width:76rem; }
    .note-procedure[data-procedure-comparison] .note-procedure-documents {
      display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:20px;
    }
    .note-procedure[data-procedure-comparison] .note-procedure-version { margin:0; }
    .note-procedure[data-procedure-comparison] .note-procedure-version h2 {
      position:sticky; inset-block-start:0; z-index:1; padding-block:4px;
      background:var(--surface);
    }
    .note-procedure-decision:has(form:not([hidden])) {
      position:sticky; inset-block-end:12px; z-index:1;
      display:flex; justify-content:space-between; align-items:end; gap:16px;
      padding:12px 16px; border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface);
    }
    .note-procedure-decision:has(form:not([hidden])) > form { flex:none; margin:0 0 0 auto; }
    @supports (grid-template-rows:subgrid) {
      .note-procedure[data-procedure-comparison] .note-procedure-documents {
        grid-template-rows:repeat(var(--procedure-rows),auto);
      }
      .note-procedure[data-procedure-comparison] .note-procedure-version {
        grid-row:1 / -1; display:grid; grid-template-rows:subgrid;
      }
      .note-procedure[data-procedure-comparison] .note-procedure-version pre {
        grid-row:3 / -1; display:grid; grid-template-rows:subgrid;
      }
      .note-procedure-version pre mark { padding-inline:8px; }
    }
  }
`;
