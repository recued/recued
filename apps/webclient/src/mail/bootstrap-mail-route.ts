/** The #mail workspace owns the saved draft list, mailbox readiness and same-tab
 * recovery. The compose mount owns writing, saving and sending a message. */

import { MAIL_COMPOSE_STYLES, FORM_RENDERER_STYLES, formatClientDateTime } from '@recued/ui-shared';

import {
  mountMailCompose,
  type MailComposeDeps,
  type MailComposeMount,
} from './mail-compose-host.js';
import { serializeShellRoute } from '../shell/route.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { readStoredMailDraftContent, type MailDraft, type MailDraftSummary, type MailFollowUpAddress } from '@recued/contracts';
import { readMailDraftPage, mailDraftRecipients, mailDraftSentText } from './mail-draft-search.js';
import { createMailFollowUpSurface, type MailFollowUpCallers } from './mail-follow-up-surface.js';
import { mailRecoveryStatusText } from './compose-recovery.js';

export const MAIL_ROUTE_HOST_ATTR = 'data-recued-mail-route';
export const MAIL_ROUTE_COMPOSE_ATTR = 'data-recued-mail-compose';
export const MAIL_ROUTE_DIALOG_ATTR = 'data-recued-mail-dialog';
export const MAIL_ROUTE_MAILBOX_ATTR = 'data-recued-mail-mailbox';
export const MAIL_ROUTE_EMPTY_ATTR = 'data-recued-mail-empty';
export const MAIL_ROUTE_RETRY_ATTR = 'data-recued-mail-retry';
export const MAIL_ROUTE_STYLES_MARKER = 'data-recued-mail-styles';

export const MAIL_ROUTE_STYLES = `
${FORM_RENDERER_STYLES}
${MAIL_COMPOSE_STYLES}
[${MAIL_ROUTE_HOST_ATTR}] { display:flex; flex-direction:column; gap:16px; padding:16px; max-width:var(--wc-content-max,1080px); margin:0 auto; color:var(--fg); }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-header,
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-drafts-header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 12px; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px 12px; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-title { margin:0; font-size:20px; font-weight:600; }
[${MAIL_ROUTE_HOST_ATTR}] a { color:var(--accent); }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-workspace,
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-sidebar { display:grid; gap:16px; min-width:0; align-content:start; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-sidebar[hidden],
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-compose-recoveries][hidden] { display:none; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-sidebar h2,
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-saved-drafts] h2 { margin:0; font-size:18px; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-sidebar section { min-width:0; }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-compose-recoveries] { display:grid; gap:8px; }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-compose-recoveries] > p { margin:0; }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-compose-recoveries] button { min-block-size:44px; }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-saved-drafts] { min-width:0; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-toolbar { display:grid; gap:8px; padding-block:0 12px; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-filters { display:flex; flex-wrap:wrap; gap:8px 12px; align-items:end; margin:0; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-filters label { display:grid; gap:4px; flex:1 1 200px; min-width:0; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-filters input,
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-filters select { min-width:0; width:100%; box-sizing:border-box; min-block-size:40px; padding:6px 8px; color:var(--fg); background:var(--surface); border:1px solid var(--border); border-radius:6px; font:inherit; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:10px; border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface); min-width:0; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-summary { flex:1 1 240px; min-width:0; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-drafts-list { display:grid; gap:6px; list-style:none; margin:0; padding:0; min-width:0; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-drafts-list > li { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px 10px; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-drafts-list .mail-route-draft-summary { grid-column:1; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-drafts-list [data-mail-draft-action="delete"] { grid-column:2; grid-row:1; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-sender,
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-edited,
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-confirm,
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-check,
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-row-notice { grid-column:1 / -1; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-open { display:block; max-width:100%; padding:4px 0; border:0; background:none; color:var(--accent); text-align:left; font:inherit; font-weight:600; cursor:pointer; overflow-wrap:anywhere; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-context { min-width:0; margin:0; color:var(--fg-muted); font-size:13px; overflow-wrap:anywhere; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-sent { color:var(--fg); font-weight:600; }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-draft-action] { min-block-size:40px; }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-draft-action][aria-disabled="true"] { opacity:.6; cursor:default; }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-draft-action]:focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
[${MAIL_ROUTE_HOST_ATTR}] :is(.mail-route-draft-confirm,.mail-route-draft-check) { display:flex; flex-wrap:wrap; align-items:center; gap:8px; border-top:1px solid var(--border); padding-top:8px; }
[${MAIL_ROUTE_HOST_ATTR}] :is(.mail-route-draft-confirm,.mail-route-draft-check) p { flex:1 1 240px; margin:0; overflow-wrap:anywhere; }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-draft-action="confirm-delete"],
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-check [role=alert] { color:var(--danger); }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-draft-feedback] { margin:0; overflow-wrap:anywhere; }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-draft-results] { display:grid; gap:8px; justify-items:start; }
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-draft-results] > ul,
[${MAIL_ROUTE_HOST_ATTR}] [data-mail-draft-results] > .mail-route-draft-check { inline-size:100%; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-mailboxes { list-style:none; margin:4px 0 0; padding:0; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-mailbox { display:flex; align-items:baseline; gap:6px 10px; flex-wrap:wrap; padding:7px 0; border-bottom:1px solid var(--border); }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-mailbox-email { flex:1 1 110px; min-width:0; overflow-wrap:anywhere; }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-mailbox-cap { font-size:12px; color:var(--fg-muted); }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-empty { margin:4px 0 0; color:var(--fg-muted); }
[${MAIL_ROUTE_HOST_ATTR}] .mail-route-empty :is(a,button) { margin-inline-start:4px; }
@media (max-width:640px), (pointer:coarse) {
  [${MAIL_ROUTE_HOST_ATTR}] .mail-route-actions > a { display:inline-flex; align-items:center; }
  [${MAIL_ROUTE_HOST_ATTR}] :is(.mail-route-actions a,.mail-route-actions button,[data-mail-draft-action],.mail-route-draft-filters input,.mail-route-draft-filters select,[data-mail-draft-clear]) { min-block-size:44px; }
}
@media (min-width:1280px) and (min-height:520px) and (hover:hover) and (pointer:fine) {
  [${MAIL_ROUTE_HOST_ATTR}][data-mail-draft-workspace] .mail-route-workspace { grid-template-columns:minmax(0,15rem) minmax(0,1fr); align-items:start; gap:24px; }
  [${MAIL_ROUTE_HOST_ATTR}][data-mail-draft-workspace] .mail-route-sidebar { border-inline-end:1px solid var(--border); padding-inline-end:16px; }
  [${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-toolbar { position:sticky; inset-block-start:0; z-index:1; padding-block:8px 12px; background:var(--surface); border-bottom:1px solid var(--border); }
  [${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-filters { display:grid; grid-template-columns:minmax(0,1.45fr) minmax(0,1fr) auto; }
  [${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-filters:not(:has(select)) { grid-template-columns:minmax(0,1fr) auto; }
  [${MAIL_ROUTE_HOST_ATTR}] .mail-route-drafts-list { gap:0; }
  [${MAIL_ROUTE_HOST_ATTR}] .mail-route-drafts-list > li { grid-template-columns:minmax(0,1.6fr) minmax(8rem,1fr) minmax(8rem,1fr) 4.5rem; padding:6px 8px; gap:6px 12px; border:0; border-bottom:1px solid var(--border); border-radius:0; }
  [${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-sender,
  [${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-edited { grid-column:auto; }
  [${MAIL_ROUTE_HOST_ATTR}] .mail-route-drafts-list [data-mail-draft-action="delete"] { grid-column:4; justify-self:end; }
  [${MAIL_ROUTE_HOST_ATTR}] .mail-route-draft-edited { font-variant-numeric:tabular-nums; }
}
`;

export interface MailRouteOptions extends MailComposeDeps {
  draftMailbox?: string;
  followUps?: MailFollowUpCallers;
  followUpTarget?: MailFollowUpAddress;
  invalidFollowUpTarget?: boolean;
  openReceivedReply?(ref: import('@recued/contracts').ReminderMailReference): void;
  root: HTMLElement;
  document?: Document;
}

export interface MailRoute {
  refresh(): Promise<void>;
  /** The live compose mount — the route's own handle, and the seam Chat will
   *  reuse when it becomes the second host. */
  compose(): MailComposeMount;
  /** The shell's route contract. Named `dispose`, not `destroy`. */
  dispose(): void;
  /** ⛔ A HALF-WRITTEN EMAIL IS UNSAVED WORK AND THE SHELL ALREADY KNOWS HOW TO
   *  PROTECT IT. Compose keeps no draft across opens (PA7 —
   *  `openCreateComposeTransition` returns a fresh state every time), so a
   *  navigation that silently unmounts the dialog DESTROYS what the person
   *  typed with no way back. Implementing these two hooks is what turns that
   *  into a prompt. */
  hasUnsavedChanges(): boolean;
  unsavedChangesPrompt(): string | null;
  /** Keep the route mounted while a mail action or file choice is pending. */
  hasInFlightWork(): boolean;
  inFlightWorkPrompt(): string | null;
  /** Part of `RecoveryContextProbe` — resolves once the first roster read has
   *  settled, so the shell does not treat an in-flight mount as empty. */
  whenLoaded(): Promise<void>;
}

const esc = (s: string): string =>
  s.replace(/[&<>"']/gu, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const checkedDraftSummary = (draft: MailDraft, id: string): MailDraftSummary => {
  if (!draft || draft.draft_id !== id || typeof draft.incarnation !== 'string' || !draft.incarnation
    || !Number.isSafeInteger(draft.revision) || draft.revision < 1) {
    throw new Error('The saved draft could not be confirmed. Check it again.');
  }
  const { content, ...summary } = draft;
  const { subject, sender_mail_instance, to, cc, bcc } = readStoredMailDraftContent(content);
  return { ...summary, subject, sender_mail_instance, to,
    ...(Array.isArray(cc) ? { cc: cc as string[] } : {}), ...(Array.isArray(bcc) ? { bcc: bcc as string[] } : {}) };
};

export const bootstrapMailRoute = (options: MailRouteOptions): MailRoute => {
  const doc = options.document ?? options.root.ownerDocument;
  const root = options.root;
  const draftMailbox = options.draftMailbox;
  if (doc.head.querySelector(`style[${MAIL_ROUTE_STYLES_MARKER}]`) === null) {
    const style = doc.createElement('style');
    style.setAttribute(MAIL_ROUTE_STYLES_MARKER, '');
    style.textContent = MAIL_ROUTE_STYLES;
    doc.head.appendChild(style);
  }

  root.innerHTML = `
    <section ${MAIL_ROUTE_HOST_ATTR}${options.drafts && draftMailbox === undefined ? ' data-mail-draft-workspace' : ''}>
      <header class="mail-route-header">
        <h1 class="mail-route-title">${draftMailbox !== undefined ? 'Drafts' : 'Mail'}</h1>
        <div class="mail-route-actions">
          ${draftMailbox !== undefined ? `<a class="wc-button" href="${esc(serializeShellRoute('data', 'mail', 'source', draftMailbox))}">Back to mailbox</a>` : `
          <a href="${serializeShellRoute('mail', 'work')}">Work you’re following</a>
          ${options.followUps ? '<button type="button" class="wc-button" data-mail-reply-watches-open>Reply watches</button>' : ''}
          <button type="button" ${MAIL_ROUTE_COMPOSE_ATTR} class="wc-button data-button--primary mail-route-compose">New mail</button>`}
        </div>
      </header>
      ${options.invalidFollowUpTarget ? '<p role="alert">This reply watch link is incomplete. Open Reply watches to choose a watch.</p>' : ''}
      <div class="mail-route-workspace">
        <aside class="mail-route-sidebar"${draftMailbox !== undefined ? ' hidden' : ''}>
          <section><h2>Mailboxes</h2><div class="mail-route-roster"></div></section>
          <section data-mail-compose-recoveries hidden></section>
        </aside>
        <section data-mail-saved-drafts${options.drafts ? ' aria-label="Saved drafts"' : ' hidden'}></section>
      </div>
      <div ${MAIL_ROUTE_DIALOG_ATTR}></div>
    </section>
  `;

  const roster = root.querySelector<HTMLElement>('.mail-route-roster')!;
  const dialogHost = root.querySelector<HTMLElement>(`[${MAIL_ROUTE_DIALOG_ATTR}]`)!;
  const composeButton = root.querySelector<HTMLButtonElement>(`[${MAIL_ROUTE_COMPOSE_ATTR}]`);
  const draftsHost = root.querySelector<HTMLElement>('[data-mail-saved-drafts]')!;
  const recoveryHost = root.querySelector<HTMLElement>('[data-mail-compose-recoveries]')!;
  let restoringRecovery = false, recoveryError = '', discardRecovery: string | null = null;
  let disposed = false;
  let draftGeneration = 0;
  let draftQuery = '', draftSender = draftMailbox ?? '';
  let draftSearchTimer: ReturnType<typeof setTimeout> | null = null;
  if (options.drafts) draftsHost.innerHTML = `<div class="mail-route-draft-toolbar">
    <header class="mail-route-drafts-header">
      ${draftMailbox === undefined ? '<h2>Saved drafts</h2>' : '<p class="mail-route-draft-context" data-mail-draft-mailbox></p>'}
      <button type="button" class="wc-button" aria-label="Refresh drafts" data-mail-draft-action="refresh">Refresh drafts</button>
    </header>
    <form class="mail-route-draft-filters" data-mail-draft-filters>
      <label>Search saved drafts<input type="search" maxlength="200" autocomplete="off" placeholder="Subject or recipient" data-mail-draft-query></label>
      ${draftMailbox === undefined ? '<label>Sender mailbox<select data-mail-draft-sender><option value="">All mailboxes</option></select></label>' : ''}
      <button type="button" class="wc-button" data-mail-draft-clear>${draftMailbox === undefined ? 'Clear filters' : 'Clear search'}</button>
    </form></div><div data-mail-draft-results></div>`;
  const draftToolbar = draftsHost.querySelector<HTMLElement>('.mail-route-draft-toolbar');
  const draftRefresh = draftsHost.querySelector<HTMLButtonElement>('[data-mail-draft-action="refresh"]');
  const draftResults = draftsHost.querySelector<HTMLElement>('[data-mail-draft-results]');
  const draftQueryInput = draftsHost.querySelector<HTMLInputElement>('[data-mail-draft-query]');
  const draftSenderSelect = draftsHost.querySelector<HTMLSelectElement>('[data-mail-draft-sender]');
  let draftRows: MailDraftSummary[] = [];
  let draftCursor: string | null = null;
  let draftPages = 0;
  let draftLoading = false;
  let deletingDraftId: string | null = null;
  let deleteCandidate: MailDraftSummary | null = null;
  let draftListError: string | null = null;
  let retryDraftsMore = false;
  let draftActionError: string | null = null;
  let draftNotice: { text: string; id?: string } | null = null;
  type DraftDeletionCheck = { draft: MailDraftSummary; message: string };
  let deletionCheck: DraftDeletionCheck | null = null;
  let checkingDeletion = false;
  let refreshAfterCheck = false;
  let restoringDraftFocus = false;
  type DraftFocus = { action: string; id: string | null };
  const sameDraft = (a: MailDraftSummary, b: MailDraftSummary): boolean =>
    a.draft_id === b.draft_id && a.incarnation === b.incarnation && a.revision === b.revision;
  const draftBusy = (): boolean => draftLoading || deletingDraftId !== null || checkingDeletion;
  const draftRowId = (element: Element): string | null => element.closest('[data-mail-draft-id]')?.getAttribute('data-mail-draft-id') ?? null;
  const focusedDraft = (): DraftFocus | undefined => {
    const active = doc.activeElement;
    const action = active?.getAttribute('data-mail-draft-action');
    if (active && action && draftsHost.contains(active)) return { action, id: draftRowId(active) };
  };
  const revealDraftFocus = (control: HTMLElement) => {
    if (draftRowId(control) === null) return;
    const scroller = root.closest<HTMLElement>('[data-recued-webclient-content]');
    if (!scroller) { control.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); return; }
    const frame = scroller.getBoundingClientRect();
    const pinned = draftToolbar && doc.defaultView?.getComputedStyle(draftToolbar).position === 'sticky';
    const top = Math.max(frame.top, pinned ? draftToolbar.getBoundingClientRect().bottom : frame.top) + 6;
    const bottom = frame.bottom - 6;
    const group = control.closest('.mail-route-draft-check, .mail-route-draft-confirm') ?? control;
    const bounds = group.getBoundingClientRect();
    const target = bounds.height <= bottom - top ? bounds : control.getBoundingClientRect();
    if (target.top < top) scroller.scrollTop += target.top - top;
    else if (target.bottom > bottom) scroller.scrollTop += target.bottom - bottom;
  };
  const onDraftFocus = (event: FocusEvent) => {
    if (!restoringDraftFocus && event.target instanceof HTMLElement) revealDraftFocus(event.target);
  };

  let watchDraftClosed: (() => void) | undefined, watchDraftWasOpen = false;
  const compose = mountMailCompose(dialogHost, {
    ...options,
    onStateChanged: () => {
      options.onStateChanged?.(); paintRecoveries();
      if (watchDraftClosed) {
        const open = compose.state().dialog !== null;
        if (watchDraftWasOpen && !open) { const closed = watchDraftClosed; watchDraftClosed = undefined; closed(); }
        watchDraftWasOpen = open;
      }
    },
    ...(options.drafts ? { drafts: { ...options.drafts, changed: () => { options.drafts?.changed?.(); void refreshDrafts(); } } } : {}),
  });
  const followUps = options.followUps ? createMailFollowUpSurface({
    document: doc, callers: options.followUps, timeZone: options.serverTimeZone,
    openReceivedReply: options.openReceivedReply,
    focusReturn: () => root.querySelector<HTMLElement>('[data-mail-reply-watches-open]')?.focus(),
    openDraft: async request => {
      if (disposed || !request.isCurrent()) return { opened: false };
      if (compose.state().dialog) return { opened: false, error: 'Close your open email before opening another draft.' };
      await compose.refresh();
      if (disposed || !request.isCurrent()) return { opened: false };
      watchDraftClosed = request.onClosed; watchDraftWasOpen = false;
      try {
        const opened = await compose.openSaved(request.draftId, request.isCurrent);
        if (!opened) watchDraftClosed = undefined;
        return { opened };
      } catch (error) { watchDraftClosed = undefined; throw error; }
    },
  }) : null;
  function paintRecoveries(returnTo?: { id: string; action: string }): void {
    if (disposed || !options.recovery || !composeButton) return;
    recoveryHost.hidden = compose.state().dialog !== null;
    if (recoveryHost.hidden) return;
    const active = doc.activeElement as HTMLElement | null;
    const held = active && recoveryHost.contains(active) ? active : null;
    const focus = returnTo ?? (held?.getAttribute('data-mail-recovery-action') ? {
      id: held.closest('[data-mail-recovery-id]')!.getAttribute('data-mail-recovery-id')!,
      action: held.getAttribute('data-mail-recovery-action')!,
    } : null);
    recoveryHost.replaceChildren();
    const entries = options.recovery.list();
    if (!entries.length) { recoveryHost.hidden = true; if (focus) composeButton.focus(); return; }
    const heading = doc.createElement('h2'); heading.textContent = 'Unfinished messages in this tab'; recoveryHost.append(heading);
    const note = doc.createElement('p'); note.textContent = 'Recovery copies stay in this tab for up to 7 days. Sending, scheduling, and saving to a mailbox still require your action.'; recoveryHost.append(note);
    if (recoveryError) { const error = doc.createElement('p'); error.setAttribute('role', 'alert'); error.textContent = recoveryError; recoveryHost.append(error); }
    for (const entry of entries) {
      const row = doc.createElement('article'); row.className = 'mail-route-draft'; row.setAttribute('data-mail-recovery-id', entry.id);
      const description = doc.createElement('div'); description.className = 'mail-route-draft-summary';
      const title = doc.createElement('strong'); title.textContent = entry.dialog.values.subject || 'Untitled message';
      const context = doc.createElement('p'); context.className = 'mail-route-draft-context';
      context.textContent = `From ${entry.mailbox.email} · ${mailRecoveryStatusText(entry.status)}`; description.append(title, context); row.append(description);
      const button = (label: string, action: string, run: () => void) => {
        const value = doc.createElement('button'); value.type = 'button'; value.className = 'wc-button'; value.textContent = label;
        value.setAttribute('data-mail-recovery-action', action);
        value.disabled = restoringRecovery; value.addEventListener('click', run); row.append(value); return value;
      };
      button(entry.status === 'editing' ? 'Restore message' : 'View submitted message', 'restore', () => { void (async () => {
        if (restoringRecovery) return;
        restoringRecovery = true; recoveryError = ''; paintRecoveries();
        try { await compose.restoreRecovery(entry.id); } catch (error) { recoveryError = humanizeRpcError(error); }
        finally { restoringRecovery = false; if (!disposed) paintRecoveries({ id: entry.id, action: 'restore' }); }
      })(); });
      button('Discard recovery', 'discard', () => { discardRecovery = entry.id; paintRecoveries({ id: entry.id, action: 'keep' }); });
      if (discardRecovery === entry.id) {
        const confirmation = doc.createElement('p'); confirmation.textContent = 'Remove this recovery copy? This does not cancel any submitted mail run.'; row.append(confirmation);
        button('Keep recovery', 'keep', () => { discardRecovery = null; paintRecoveries({ id: entry.id, action: 'discard' }); });
        button('Remove recovery copy', 'remove', () => {
          if (!options.recovery!.remove(entry.id)) recoveryError = 'The recovery copy could not be removed. Try again.';
          discardRecovery = null; paintRecoveries({ id: entry.id, action: 'discard' });
        });
      }
      recoveryHost.append(row);
    }
    if (focus && !restoringRecovery) {
      const row = [...recoveryHost.querySelectorAll<HTMLElement>('[data-mail-recovery-id]')]
        .find(row => row.getAttribute('data-mail-recovery-id') === focus.id);
      const control = row && [...row.querySelectorAll<HTMLButtonElement>('[data-mail-recovery-action]')]
        .find(button => button.getAttribute('data-mail-recovery-action') === focus.action);
      (control ?? recoveryHost.querySelector<HTMLButtonElement>('[data-mail-recovery-action="restore"]'))?.focus();
    }
  }
  const paintDrafts = (returnTo?: DraftFocus): void => {
    if (disposed || !draftResults || !draftRefresh) return;
    const origin = returnTo ?? focusedDraft();
    const priorOrder = Array.from(draftsHost.querySelectorAll<HTMLElement>('[data-mail-draft-id]'))
      .map(row => row.dataset.mailDraftId!);
    const busy = draftBusy();
    draftsHost.setAttribute('aria-busy', String(busy));
    draftRefresh.textContent = draftLoading ? 'Refreshing…' : 'Refresh drafts';
    draftRefresh.setAttribute('aria-disabled', String(busy));
    draftResults.replaceChildren();
    const button = (label: string, key: string, run: () => void | Promise<unknown>, blocked = busy): HTMLButtonElement => {
      const el = doc.createElement('button'); el.type = 'button'; el.textContent = label; el.className = 'wc-button';
      el.setAttribute('data-mail-draft-action', key);
      if (blocked) el.setAttribute('aria-disabled', 'true');
      const failed = (error: unknown): void => {
        if (!disposed) { draftActionError = humanizeRpcError(error); paintDrafts(); }
      };
      el.onclick = () => {
        if (disposed || !el.isConnected || blocked) return;
        try { void Promise.resolve(run()).catch(failed); } catch (error) { failed(error); }
      };
      return el;
    };
    const feedback = (text: string, alert: boolean): HTMLParagraphElement => {
      const message = doc.createElement('p'); message.setAttribute('data-mail-draft-feedback', ''); message.textContent = text;
      message.setAttribute('role', alert ? 'alert' : 'status');
      return message;
    };
    const checkPanel = (check: DraftDeletionCheck, inRow: boolean): HTMLElement => {
      const panel = doc.createElement('div'); panel.className = 'mail-route-draft-check';
      const checkButton = button(checkingDeletion ? 'Checking…' : 'Check draft', 'check-delete', () => checkDeletion(check));
      checkButton.setAttribute('aria-label', 'Check draft');
      panel.append(feedback(inRow ? check.message : `“${check.draft.subject || 'Untitled draft'}” · ${check.message}`, true), checkButton);
      return panel;
    };
    if (draftNotice && !draftRows.some(row => row.draft_id === draftNotice?.id)) draftResults.append(feedback(draftNotice.text, false));
    if (draftActionError) draftResults.append(feedback(draftActionError, true));
    if (draftListError) {
      draftResults.append(feedback(draftListError, true), button('Retry', 'retry', () => refreshDrafts(retryDraftsMore)));
    }
    if (deletionCheck && !draftRows.some(row => row.draft_id === deletionCheck?.draft.draft_id)) {
      draftResults.append(checkPanel(deletionCheck, false));
    }
    const list = doc.createElement('ul');
    list.className = 'mail-route-drafts-list';
    list.setAttribute('role', 'list');
    draftResults.append(list);
    const readiness = compose.readiness();
    const mailboxes = 'mailboxes' in readiness ? readiness.mailboxes : [];
    const mailboxLabel = draftsHost.querySelector<HTMLElement>('[data-mail-draft-mailbox]');
    if (mailboxLabel) mailboxLabel.textContent = mailboxes.find(mailbox => mailbox.mail_instance_slug === draftMailbox)?.account_email || draftMailbox || '';
    if (draftSenderSelect) {
      const senders = new Map(mailboxes.map(mailbox => [mailbox.mail_instance_slug, mailbox.account_email || mailbox.mail_instance_slug]));
      for (const row of draftRows) if (!senders.has(row.sender_mail_instance)) senders.set(row.sender_mail_instance, row.sender_mail_instance);
      if (draftSender && !senders.has(draftSender)) senders.set(draftSender, draftSender);
      const choices = [['', 'All mailboxes'], ...senders];
      if (JSON.stringify(Array.from(draftSenderSelect.options, option => [option.value, option.textContent])) !== JSON.stringify(choices)) {
        draftSenderSelect.replaceChildren(...choices.map(([value, text]) => {
          const option = doc.createElement('option'); option.value = value!; option.textContent = text!; return option;
        }));
        draftSenderSelect.value = draftSender;
      }
    }
    for (const control of draftsHost.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('[data-mail-draft-filters] input, [data-mail-draft-filters] select, [data-mail-draft-clear]')) {
      control.disabled = deletingDraftId !== null || checkingDeletion;
    }
    for (const row of draftRows) {
      const subject = row.subject || 'Untitled draft';
      const item = doc.createElement('li'); item.dataset.mailDraftId = row.draft_id; item.className = 'mail-route-draft';
      const summary = doc.createElement('div'); summary.className = 'mail-route-draft-summary';
      const open = button(subject, 'open', async () => {
        const generation = draftGeneration;
        const current = (): boolean => !disposed && generation === draftGeneration;
        try {
          const opened = await compose.openSaved(row.draft_id, current, draftMailbox === undefined ? undefined
            : draft => draft.content.sender_mail_instance === draftMailbox);
          if (!opened && current()) throw new Error('Close the message you have open before you open another draft.');
        } catch (error) { if (current()) throw error; }
      });
      open.className = 'mail-route-draft-open'; open.id = `mail-draft-title-${row.draft_id}`;
      const contextIds: string[] = [];
      const context = (kind: string, text: string): HTMLParagraphElement => {
        const paragraph = doc.createElement('p'); paragraph.className = `mail-route-draft-context mail-route-draft-${kind}`;
        paragraph.id = `mail-draft-${kind}-${row.draft_id}`; paragraph.textContent = text;
        contextIds.push(paragraph.id);
        return paragraph;
      };
      const sender = mailboxes.find(mailbox => mailbox.mail_instance_slug === row.sender_mail_instance);
      const from = context('sender', `From ${sender?.account_email || row.sender_mail_instance}`);
      const edited = context('edited', 'Edited ');
      const time = doc.createElement('time'); const date = new Date(row.updated_at);
      if (!Number.isNaN(date.getTime())) time.dateTime = date.toISOString();
      time.textContent = formatClientDateTime(row.updated_at, { includeSeconds: false }); edited.append(time);
      const recipients = mailDraftRecipients(row);
      summary.append(open);
      if (row.sent) summary.append(context('sent', mailDraftSentText(row)));
      if (recipients) summary.append(context('recipients', recipients));
      item.append(summary, from, edited);
      open.setAttribute('aria-describedby', contextIds.join(' '));
      const describeAction = (control: HTMLButtonElement): HTMLButtonElement => {
        control.setAttribute('aria-describedby', [open.id, ...contextIds].join(' ')); return control;
      };
      if (deleteCandidate?.draft_id === row.draft_id) {
        const candidate = deleteCandidate;
        const confirm = doc.createElement('div'); confirm.className = 'mail-route-draft-confirm';
        confirm.setAttribute('role', 'group'); confirm.setAttribute('aria-label', 'Delete saved draft');
        const question = doc.createElement('p'); question.textContent = `Delete “${subject}”?`;
        confirm.append(question, describeAction(button(deletingDraftId === row.draft_id ? 'Deleting…' : 'Delete draft', 'confirm-delete', () => deleteDraft(candidate))),
          describeAction(button('Cancel', 'cancel-delete', () => {
            deleteCandidate = null; paintDrafts({ action: 'delete', id: row.draft_id });
          }, deletingDraftId !== null)));
        item.append(confirm);
      } else item.append(describeAction(button('Delete', 'delete', () => {
        draftActionError = null; draftNotice = null; deleteCandidate = { ...row };
        paintDrafts({ action: 'cancel-delete', id: row.draft_id });
      }, busy || deletionCheck !== null)));
      if (deletionCheck?.draft.draft_id === row.draft_id) item.append(checkPanel(deletionCheck, true));
      if (draftNotice?.id === row.draft_id) {
        const notice = feedback(draftNotice.text, false);
        notice.className = 'mail-route-draft-row-notice';
        item.append(notice);
      }
      list.append(item);
    }
    if (!draftRows.length && !draftListError && !draftActionError) {
      const empty = doc.createElement('p');
      empty.textContent = draftLoading ? 'Searching drafts…' : draftQuery || draftSender && draftMailbox === undefined
        ? 'No saved drafts match these filters.' : draftMailbox !== undefined ? 'No saved drafts for this mailbox.' : 'No saved drafts.';
      draftResults.append(empty);
    }
    if (draftCursor) draftResults.append(button('More drafts', 'more', () => refreshDrafts(true)));
    if (origin) {
      const controls = Array.from(draftsHost.querySelectorAll<HTMLElement>('[data-mail-draft-action]'));
      let target = controls.find(control => control.getAttribute('data-mail-draft-action') === origin.action && draftRowId(control) === origin.id);
      if (!target && origin.id !== null) {
        const index = priorOrder.indexOf(origin.id);
        const nearby = [origin.id, ...priorOrder.slice(index + 1), ...priorOrder.slice(0, Math.max(index, 0)).reverse()];
        for (const id of nearby) {
          target = controls.find(control => control.getAttribute('data-mail-draft-action') === 'open' && draftRowId(control) === id);
          if (target) break;
        }
      }
      const control = target ?? draftRefresh;
      restoringDraftFocus = true;
      try { control.focus({ preventScroll: true }); }
      finally { restoringDraftFocus = false; }
      if (returnTo) revealDraftFocus(control);
    }
  };
  const refreshDrafts = async (more = false): Promise<void> => {
    if (!options.drafts || disposed) return;
    if (checkingDeletion) { refreshAfterCheck = true; return; }
    const generation = ++draftGeneration;
    const current = () => !disposed && generation === draftGeneration;
    const targetPages = more ? 1 : Math.max(1, draftPages);
    const request = { limit: 25, ...(draftQuery.trim() ? { query: draftQuery.trim() } : {}),
      ...(draftSender ? { sender_mail_instance: draftSender } : {}) };
    draftLoading = true; draftListError = null; paintDrafts();
    try {
      const rows = new Map((more ? draftRows : []).map(row => [row.draft_id, row]));
      let cursor = more ? draftCursor : null;
      let pages = 0;
      do {
        const result = await readMailDraftPage(options.drafts.list, { ...request, ...(cursor ? { cursor } : {}) }, current);
        if (!result || !current()) return;
        if (draftMailbox !== undefined && result.drafts.some(row => row.sender_mail_instance !== draftMailbox)) {
          throw new Error('The saved drafts could not be confirmed for this mailbox.');
        }
        for (const row of result.drafts) rows.set(row.draft_id, row);
        cursor = result.next_cursor;
        pages++;
      } while (cursor !== null && pages < targetPages);
      draftRows = [...rows.values()]; draftCursor = cursor; draftPages = more ? draftPages + pages : pages;
      if (deleteCandidate && deletingDraftId === null && !draftRows.some(row => sameDraft(row, deleteCandidate!))) {
        deleteCandidate = null; draftActionError = 'The draft list changed. Choose the draft again before deleting.';
      } else draftActionError = null;
    } catch (error) {
      if (current()) { draftListError = humanizeRpcError(error); retryDraftsMore = more; }
    } finally {
      if (current()) { draftLoading = false; paintDrafts(); }
    }
  };
  draftRefresh?.addEventListener('click', () => { if (!draftBusy()) void refreshDrafts(); });
  const filterDrafts = (immediate = false): void => {
    if (disposed || deletingDraftId !== null || checkingDeletion) return;
    if (draftSearchTimer !== null) clearTimeout(draftSearchTimer);
    draftSearchTimer = null;
    draftQuery = draftQueryInput?.value ?? ''; draftSender = draftMailbox ?? draftSenderSelect?.value ?? '';
    draftGeneration++; draftRows = []; draftCursor = null; draftPages = 0; draftLoading = true;
    deleteCandidate = null; draftListError = null; draftNotice = null; draftActionError = null;
    paintDrafts();
    if (immediate) void refreshDrafts();
    else draftSearchTimer = setTimeout(() => { draftSearchTimer = null; void refreshDrafts(); }, 250);
  };
  draftQueryInput?.addEventListener('input', () => filterDrafts());
  draftSenderSelect?.addEventListener('change', () => filterDrafts(true));
  draftsHost.querySelector('form')?.addEventListener('submit', event => { event.preventDefault(); filterDrafts(true); });
  draftsHost.querySelector('[data-mail-draft-clear]')?.addEventListener('click', () => {
    if (draftQueryInput) draftQueryInput.value = '';
    if (draftSenderSelect) draftSenderSelect.value = '';
    filterDrafts(true); draftQueryInput?.focus();
  });
  const removeDraftRow = (id: string, text: string): void => {
    const index = draftRows.findIndex(row => row.draft_id === id);
    const neighbor = index < 0 ? undefined : draftRows[index + 1] ?? draftRows[index - 1];
    draftRows = draftRows.filter(row => row.draft_id !== id);
    draftNotice = { text, id: neighbor?.draft_id };
  };
  const checkDeletion = async (check: DraftDeletionCheck): Promise<void> => {
    if (!options.drafts || disposed || draftBusy() || deletionCheck !== check) return;
    const id = check.draft.draft_id;
    const key = draftRows.some(row => row.draft_id === id) ? id : null;
    const subject = check.draft.subject || 'Untitled draft';
    draftGeneration++;
    checkingDeletion = true;
    paintDrafts({ action: 'check-delete', id: key });
    try {
      const draft = await options.drafts.get({ draft_id: id });
      if (disposed) return;
      const latest = checkedDraftSummary(draft, id);
      const term = draftQuery.trim().normalize('NFKC').toLowerCase();
      const matches = (!draftSender || latest.sender_mail_instance === draftSender)
        && (!term || [latest.subject, ...(latest.to ?? []), ...(latest.cc ?? []), ...(latest.bcc ?? [])]
          .some(value => value.normalize('NFKC').toLowerCase().includes(term)));
      if (matches) {
        draftRows = draftRows.map(row => row.draft_id === id ? latest : row);
        draftNotice = { id, text: sameDraft(latest, check.draft)
          ? 'The draft is still saved. Review it before deleting.'
          : 'The draft changed. Review this version before deleting.' };
      } else removeDraftRow(id, `“${subject}” no longer matches this view.`);
      deletionCheck = null;
    } catch (error) {
      if (disposed) return;
      if (classifyRpcError(error).code === 'mail_draft_not_found') {
        removeDraftRow(id, `“${subject}” is no longer available.`);
        deletionCheck = null;
      } else deletionCheck = { draft: check.draft, message: `Couldn’t confirm deletion. ${humanizeRpcError(error)}` };
    } finally {
      checkingDeletion = false;
      if (!disposed) {
        const focused = focusedDraft();
        const ownsFocus = focused?.action === 'check-delete' && focused.id === key;
        const action = deletionCheck ? 'check-delete' : key === null ? 'refresh' : 'open';
        paintDrafts(ownsFocus ? { action, id: key } : undefined);
        if (refreshAfterCheck) { refreshAfterCheck = false; void refreshDrafts(); }
      }
    }
  };
  const deleteDraft = async (candidate: MailDraftSummary): Promise<void> => {
    if (!options.drafts || disposed || draftBusy() || deletionCheck || deleteCandidate !== candidate) return;
    if (!draftRows.some(row => sameDraft(row, candidate))) {
      deleteCandidate = null; draftActionError = 'The draft changed. Refresh drafts before deleting it.'; paintDrafts(); return;
    }
    const id = candidate.draft_id;
    let deleted = false;
    deletingDraftId = id; draftActionError = null; draftNotice = null;
    paintDrafts({ action: 'confirm-delete', id });
    try {
      const result = await options.drafts.delete({ draft_id: id, expected_revision: candidate.revision });
      if (disposed) return;
      if (result.deleted !== true) throw new Error('The server did not confirm deletion.');
      // A confirmed delete invalidates the older snapshot even if the list read fails.
      draftGeneration++; draftLoading = false;
      removeDraftRow(id, `Deleted “${candidate.subject || 'Untitled draft'}”.`);
      deleteCandidate = null; deleted = true;
    } catch (error) {
      if (!disposed) {
        draftGeneration++; draftLoading = false; deleteCandidate = null;
        deletionCheck = { draft: candidate, message: `Couldn’t confirm deletion. ${humanizeRpcError(error)}` };
      }
    } finally {
      if (!disposed) {
        const ownedFocus = focusedDraft()?.id === id;
        deletingDraftId = null;
        paintDrafts(ownedFocus ? { action: deleted ? 'open' : 'check-delete', id } : undefined);
      }
    }
    // End this mutation before awaiting a read that a later action can supersede.
    if (deleted && !disposed) await refreshDrafts();
  };
  const cancelDraftDelete = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !deleteCandidate || deletingDraftId !== null) return;
    event.preventDefault(); const id = deleteCandidate.draft_id; deleteCandidate = null; paintDrafts({ action: 'delete', id });
  };
  draftsHost.addEventListener('keydown', cancelDraftDelete);
  draftsHost.addEventListener('focusin', onDraftFocus);

  const renderRoster = (): void => {
    if (!composeButton) return;
    const readiness = compose.readiness();
    if (readiness.status === 'loading') {
      roster.innerHTML = '<p class="mail-route-empty" role="status">Checking mail sending…</p>';
      composeButton.disabled = true;
      return;
    }
    if (readiness.status === 'unavailable') {
      roster.innerHTML = `<p class="mail-route-empty" role="status" ${MAIL_ROUTE_EMPTY_ATTR}="unavailable">
        Recued couldn’t check whether your mail can send right now.
        <button type="button" class="wc-button" ${MAIL_ROUTE_RETRY_ATTR}>Try again</button>
      </p>`;
      composeButton.disabled = true;
      return;
    }
    if (readiness.status === 'none') {
      roster.innerHTML = `<p class="mail-route-empty" ${MAIL_ROUTE_EMPTY_ATTR}="none">
        Connect a mailbox to send mail with Recued.
        <a href="${esc(serializeShellRoute('connections', 'mail'))}">Connect mail →</a>
      </p>`;
      composeButton.disabled = true;
      return;
    }
    if (readiness.status === 'read_only') {
      const mailboxes = readiness.mailboxes;
      // D-264 — say why composing is refused too, not only sending. A draft
      // needs an EXIT: send it from here, or hand it to a mail app through the
      // Drafts folder. This mailbox has neither, so a draft would have nowhere
      // to go — and an owner told only "cannot send" would reasonably expect
      // Save draft to work.
      roster.innerHTML = `<p class="mail-route-empty" ${MAIL_ROUTE_EMPTY_ATTR}="read-only">
        Your connected ${mailboxes.length === 1 ? 'mailbox can' : 'mailboxes can'} read mail, but
        ${mailboxes.length === 1 ? 'it cannot' : 'they cannot'} send or save drafts — so there is
        nowhere for a new message to go yet.
        <a href="${esc(serializeShellRoute('connections', 'mail'))}">Fix mail connection →</a>
      </p>`;
      composeButton.disabled = true;
      return;
    }
    // D-264 — `ready` and `draft_only` both reach here, and both open compose.
    // The difference is stated rather than enforced: the roster names what each
    // mailbox can do, and the dialog disables Send for a draft-only sender.
    composeButton.disabled = false;
    const mailboxes = readiness.mailboxes;
    const draftOnlyNote = readiness.status === 'draft_only'
      ? `<p class="mail-route-empty" role="status" ${MAIL_ROUTE_EMPTY_ATTR}="draft-only">
        Your mail can hold drafts but cannot send yet. Compose and save; sending
        needs outbound set up.
        <a href="${esc(serializeShellRoute('connections', 'mail'))}">Fix mail connection →</a>
      </p>`
      : '';
    roster.innerHTML = `${draftOnlyNote}<ul class="mail-route-mailboxes">${mailboxes
      .map((m) => `<li class="mail-route-mailbox" ${MAIL_ROUTE_MAILBOX_ATTR}="${esc(m.mail_instance_slug)}">
        <span class="mail-route-mailbox-email">${esc(m.account_email.length > 0 ? m.account_email : m.mail_instance_slug)}</span>
        <span class="mail-route-mailbox-cap">${
          m.send_capable ? 'can send' : m.draft_capable ? 'drafts only' : 'read only'
        }</span>
      </li>`)
      .join('')}</ul>`;
  };

  const onClick = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest(`[${MAIL_ROUTE_RETRY_ATTR}]`) !== null) {
      void refresh();
      return;
    }
    if (target.closest('[data-mail-reply-watches-open]') !== null && !compose.state().dialog) followUps?.open(null);
    if (target.closest(`[${MAIL_ROUTE_COMPOSE_ATTR}]`) !== null) compose.openCreate();
  };
  root.addEventListener('click', onClick);

  const refresh = async (): Promise<void> => {
    const pending = compose.refresh();
    const drafts = refreshDrafts();
    renderRoster();
    await pending;
    await drafts;
    renderRoster();
    paintDrafts();
    paintRecoveries();
  };

  // Render an explicit loading state immediately. An empty roster is a server
  // answer, never the placeholder for a read that has not settled yet.
  renderRoster();
  const loaded = refresh().then(() => {
    if (!disposed && options.followUpTarget) followUps?.openTarget(options.followUpTarget);
  });
  // The mount must not reject; `whenLoaded` is the shell's freshness probe, not
  // an error channel (`refresh` translates a failed read into the distinct
  // unavailable state rendered above).
  void loaded.catch(() => {});

  // The compose mount performs the check after folding the live DOM into state;
  // reading `compose.state()` here used to miss text typed since the last click.
  const hasUnsavedChanges = (): boolean => compose.hasUnsavedChanges() || followUps?.hasUnsavedChanges() === true;

  return {
    refresh,
    compose: () => compose,
    hasUnsavedChanges,
    unsavedChangesPrompt: () =>
      hasUnsavedChanges()
        ? options.recovery ? 'This message has unsaved changes. Any copy kept in this tab can be restored from Mail.'
          : 'This message has changes you have not saved. Leaving Mail throws them away.'
        : null,
    hasInFlightWork: () => compose.hasInFlightWork() || followUps?.hasInFlightWork() === true,
    inFlightWorkPrompt: () =>
      compose.hasInFlightWork()
        ? 'Mail is still doing something. Leave anyway?'
        : null,
    whenLoaded: () => loaded,
    dispose() {
      disposed = true; draftGeneration++;
      if (draftSearchTimer !== null) clearTimeout(draftSearchTimer);
      root.removeEventListener('click', onClick);
      draftsHost.removeEventListener('keydown', cancelDraftDelete);
      draftsHost.removeEventListener('focusin', onDraftFocus);
      followUps?.dispose(); watchDraftClosed = undefined; compose.destroy();
      root.innerHTML = '';
    },
  };
};
