import {
  NOTE_PROCEDURE_RECIPIENT_LIMIT, canonicalizeEmail, isMailboxAddress,
  type NoteProcedureAcknowledgment, type NoteProcedureAcknowledgments, type NoteProcedureAcknowledgmentSend,
  type NoteProcedureRef, type NoteProcedureSummary,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface ProcedureAcknowledgmentCallers {
  list(input: NoteProcedureRef): Promise<NoteProcedureAcknowledgments>;
  send(input: NoteProcedureAcknowledgmentSend): Promise<NoteProcedureAcknowledgments>;
}

type Work = 'refresh' | 'invite' | 'resend';
const splitQuery = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
const date = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const deliveryLabels: Record<NoteProcedureAcknowledgment['delivery'], string> = {
  queued: 'Email queued', sending: 'Sending email', sent: 'Email sent', failed: 'Email could not be sent',
  unconfirmed: 'Email delivery unconfirmed',
};
const eligible = (row: NoteProcedureAcknowledgment) => row.acknowledged_at === null && row.email !== null
  && (row.expires_at <= Date.now() || (row.delivery !== 'queued' && row.delivery !== 'sending'));

export function openProcedureAcknowledgments(doc: Document, approval: NoteProcedureSummary,
  callers: ProcedureAcknowledgmentCallers, signal: AbortSignal): Promise<null | void> {
  const ui = createFilePickerDialog<void>(doc, 'Procedure acknowledgments', signal);
  const dialog = ui.body.closest('dialog')!;
  dialog.dataset.procedureAcknowledgments = '';
  ui.cancel.textContent = 'Close';
  const split = doc.defaultView!.matchMedia(splitQuery);
  const prefix = 'procedure-acknowledgments-' + doc.defaultView!.crypto.randomUUID();

  const add = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, host: HTMLElement, copy = '') => {
    const element = doc.createElement(tag);
    element.textContent = copy;
    host.append(element);
    return element;
  };
  const button = (host: HTMLElement, copy: string) => {
    const element = add('button', host, copy);
    element.type = 'button';
    return element;
  };
  const label = (host: HTMLElement, copy: string, input: HTMLElement, suffix: string) => {
    input.id = `${prefix}-${suffix}`;
    const element = add('label', host, copy);
    element.htmlFor = input.id;
    host.append(input);
    return element;
  };
  const feedback = (host: HTMLElement) => {
    const root = add('div', host);
    root.className = 'procedure-ack-feedback';
    const status = add('p', root);
    status.setAttribute('role', 'status');
    const alert = add('p', root);
    alert.setAttribute('role', 'alert');
    status.hidden = alert.hidden = true;
    return { status, alert };
  };
  add('style', ui.body, ACKNOWLEDGMENT_STYLES);
  const header = add('header', ui.body);
  header.className = 'procedure-ack-header';
  const headingGroup = add('div', header);
  const heading = add('h3', headingGroup, approval.title);
  heading.tabIndex = -1;
  const progress = add('p', headingGroup);
  progress.setAttribute('aria-live', 'polite');
  progress.hidden = true;
  const revisions = add('div', header);
  revisions.className = 'procedure-ack-revisions';
  const approved = add('p', revisions, `Approved ${date(approval.approved_at)}`);
  const revision = doc.createElement('select');
  const revisionLabel = label(revisions, 'Approved revision', revision, 'revision');
  revision.hidden = revisionLabel.hidden = true;

  const workspace = add('div', ui.body);
  workspace.className = 'procedure-ack-workspace';
  const roster = add('section', workspace);
  roster.className = 'procedure-ack-roster';
  roster.hidden = true;
  const rosterHeading = add('div', roster);
  rosterHeading.className = 'procedure-ack-roster-heading';
  const toolbar = add('div', rosterHeading);
  toolbar.className = 'procedure-ack-toolbar';
  const rosterTitle = add('h4', toolbar, 'Recipients');
  rosterTitle.id = `${prefix}-recipients`;
  roster.setAttribute('aria-labelledby', rosterTitle.id);
  const resend = button(toolbar, 'Resend selected');
  const rosterFeedback = feedback(rosterHeading);
  const scroll = add('div', roster);
  scroll.className = 'procedure-ack-roster-scroll';
  const pending = add('section', scroll);
  const pendingTitle = add('h5', pending);
  const pendingList = add('ul', pending);
  pendingList.setAttribute('aria-label', 'Pending recipients');
  pendingList.setAttribute('role', 'list');
  pending.hidden = true;
  const acknowledged = add('details', scroll);
  const acknowledgedTitle = add('summary', acknowledged);
  const acknowledgedList = add('ul', acknowledged);
  acknowledgedList.setAttribute('aria-label', 'Acknowledged recipients');
  acknowledgedList.setAttribute('role', 'list');
  acknowledged.hidden = true;

  const invite = add('section', workspace);
  invite.className = 'procedure-ack-invite';
  const inviteTitle = add('h4', invite, 'New requests');
  inviteTitle.id = `${prefix}-invite`;
  invite.setAttribute('aria-labelledby', inviteTitle.id);
  const unavailable = add('p', invite);
  unavailable.hidden = invite.hidden = true;
  const form = add('form', invite);
  const sender = doc.createElement('select');
  label(form, 'Sending mailbox', sender, 'sender');
  const emails = doc.createElement('textarea');
  emails.rows = 4;
  emails.maxLength = NOTE_PROCEDURE_RECIPIENT_LIMIT * 255;
  emails.placeholder = 'One email address per line';
  label(form, 'New recipient emails', emails, 'emails');
  const inviteFeedback = feedback(form);
  const send = button(form, 'Email requests');
  send.type = 'submit';

  const footerFeedback = feedback(ui.actions);
  const refresh = button(ui.actions, 'Refresh status');
  const feedbackFor = { refresh: footerFeedback, resend: rosterFeedback, invite: inviteFeedback };
  const showFeedback = (kind: Work, copy: string, failed = false) => {
    const { status, alert } = feedbackFor[kind];
    status.textContent = failed ? '' : copy;
    alert.textContent = failed ? copy : '';
    status.hidden = failed || !copy;
    alert.hidden = !failed || !copy;
  };

  const selected = new Set<string>();
  const rows = new Map<string, HTMLLIElement>();
  let approvalId = approval.approval_id;
  let view: NoteProcedureAcknowledgments | undefined;
  let busy: Work | undefined;
  let attempt: { key: string; id: string } | undefined;

  const canEdit = () => view?.can_send === true && view.senders.length > 0;
  const writeReady = () => !busy && canEdit() && !!sender.value;
  const controls = () => {
    ui.body.setAttribute('aria-busy', String(!!busy));
    ui.cancel.disabled = busy === 'invite' || busy === 'resend';
    revision.disabled = refresh.disabled = sender.disabled = emails.disabled = !!busy;
    resend.hidden = !canEdit() || !view?.recipients.some(eligible);
    resend.disabled = !writeReady() || !selected.size;
    send.disabled = !writeReady() || !emails.value.trim();
    for (const box of scroll.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) {
      box.disabled = !!busy;
      box.checked = selected.has(box.value);
    }
  };

  const scrollHost = () => split.matches ? scroll : ui.body;
  const readingPosition = (anchor?: HTMLElement) => {
    const host = scrollHost();
    const port = host.getBoundingClientRect();
    const control = anchor && host.contains(anchor) && anchor.getClientRects().length ? anchor : undefined;
    const first = control ? undefined : [...rows].find(([, row]) => {
      if (!row.getClientRects().length) return false;
      const rect = row.getBoundingClientRect();
      return rect.bottom > port.top && rect.top < port.bottom;
    });
    const target = control ?? first?.[1];
    return { top: host.scrollTop, id: first?.[0], control, offset: target ? target.getBoundingClientRect().top - port.top : 0 };
  };
  const restoreReading = ({ top, id, control, offset }: ReturnType<typeof readingPosition>) => {
    const host = scrollHost();
    const target = control ?? (id === undefined ? undefined : rows.get(id));
    if (target?.getClientRects().length) host.scrollTop += target.getBoundingClientRect().top - host.getBoundingClientRect().top - offset;
    else host.scrollTop = top;
  };

  const renderRecipients = (result: NoteProcedureAcknowledgments) => {
    const outstanding = result.recipients.filter(row => row.acknowledged_at === null);
    const confirmed = result.recipients.filter(row => row.acknowledged_at !== null);
    const renderList = (list: HTMLUListElement, recipients: readonly NoteProcedureAcknowledgment[]) => {
      list.replaceChildren();
      for (const recipient of recipients) {
        const row = add('li', list);
        const name = recipient.email ?? 'Recipient unavailable';
        const state = recipient.acknowledged_at !== null ? `Acknowledged ${date(recipient.acknowledged_at)}`
          : recipient.expires_at <= Date.now() ? 'Link expired' : deliveryLabels[recipient.delivery];
        const content = doc.createElement('span');
        add('strong', content, name);
        add('small', content, state);
        if (canEdit() && eligible(recipient)) {
          const label = add('label', row);
          const box = add('input', label);
          box.type = 'checkbox';
          box.value = recipient.id;
          box.addEventListener('change', () => {
            if (box.checked) selected.add(recipient.id);
            else selected.delete(recipient.id);
            controls();
          });
          label.append(content);
        } else row.append(content);
        rows.set(recipient.id, row);
      }
    };
    rows.clear();
    renderList(pendingList, outstanding);
    renderList(acknowledgedList, confirmed);
    pendingTitle.textContent = `Pending (${outstanding.length})`;
    acknowledgedTitle.textContent = `Acknowledged (${confirmed.length})`;
    roster.hidden = !result.recipients.length;
    pending.hidden = !outstanding.length;
    acknowledged.hidden = !confirmed.length;
    progress.hidden = false;
    progress.textContent = result.recipients.length ? `${confirmed.length} of ${result.recipients.length} acknowledged`
      : 'No requests for this revision yet.';
  };
  const accept = (result: NoteProcedureAcknowledgments) => {
    view = result;
    const history = new Map([[approval.approval_id, approval.approved_at]]);
    for (const row of result.history) history.set(row.approval_id, row.approved_at);
    revision.replaceChildren();
    for (const [id, at] of [...history].sort((a, b) => b[1] - a[1])) {
      add('option', revision, date(at) + (id === approval.approval_id ? ' · Opened revision' : '')).value = id;
    }
    revision.value = approvalId;
    approved.hidden = history.size > 1;
    revision.hidden = revisionLabel.hidden = !approved.hidden;

    const previousSender = sender.value;
    sender.replaceChildren();
    for (const mailbox of result.senders) add('option', sender, mailbox.email).value = mailbox.slug;
    if (result.senders.some(row => row.slug === previousSender)) sender.value = previousSender;
    const stillPending = new Set(result.recipients.filter(eligible).map(row => row.id));
    for (const id of selected) if (!stillPending.has(id)) selected.delete(id);
    renderRecipients(result);

    const editable = canEdit();
    unavailable.textContent = result.can_send ? 'Connect a mailbox with send permission to email requests.'
      : result.revision_state === 'review_due' ? 'Review and approve the procedure before emailing requests.'
        : result.revision_state === 'current' ? 'Set up a secure Reception address to email requests.' : '';
    unavailable.hidden = editable || !unavailable.textContent;
    invite.hidden = !editable && unavailable.hidden;
    form.hidden = !editable;
  };

  const run = async (kind: Work, trigger: HTMLElement | undefined, work: () => Promise<NoteProcedureAcknowledgments>,
    onSuccess: () => void, switchRevision = false) => {
    if (busy || !ui.alive()) return;
    busy = kind;
    const startFocus = doc.activeElement;
    for (const zone of ['refresh', 'resend', 'invite'] as const) showFeedback(zone, '');
    showFeedback(kind, kind === 'refresh' ? 'Reading acknowledgment status…' : 'Queueing requests…');
    controls();
    let result: NoteProcedureAcknowledgments | undefined;
    let problem = '';
    try { result = await work(); }
    catch (error) { problem = humanizeRpcError(error); }
    if (!ui.alive()) return;

    const reading = readingPosition(kind === 'invite' ? send : undefined);
    busy = undefined;
    if (result) {
      onSuccess();
      accept(result);
    } else revision.value = approvalId;
    showFeedback(kind, problem || (kind === 'refresh' ? '' : 'Requests queued for sending.'), !!problem);
    controls();
    if (switchRevision && result) scrollHost().scrollTop = 0;
    else restoreReading(reading);
    const active = doc.activeElement;
    if (active === doc.body || active === dialog || active === startFocus || active === trigger) {
      const fallback = kind === 'invite' && !invite.hidden && !form.hidden ? emails : refresh;
      const target = trigger ? (trigger.getClientRects().length && !trigger.matches(':disabled') ? trigger : fallback) : heading;
      target.focus({ preventScroll: true });
    }
  };
  const load = (id = approvalId, trigger?: HTMLElement) => {
    const switching = id !== approvalId;
    return run('refresh', trigger, () => callers.list({ note_id: approval.note_id, approval_id: id }), () => {
      approvalId = id;
      if (switching) {
        selected.clear();
        acknowledged.open = false;
      }
    }, switching);
  };
  const submit = (input: Omit<NoteProcedureAcknowledgmentSend, 'request_id'> &
    ({ action: 'invite'; emails: string[] } | { action: 'resend'; ids: string[] })) => {
    const key = JSON.stringify(input);
    if (attempt?.key !== key) attempt = { key, id: crypto.randomUUID() };
    const request_id = attempt.id;
    void run(input.action, input.action === 'invite' ? send : resend, () => callers.send({ ...input, request_id }), () => {
      if (input.action === 'invite') emails.value = '';
      else selected.clear();
      attempt = undefined;
    });
  };

  const ref = (): NoteProcedureRef => ({ note_id: approval.note_id, approval_id: approvalId });
  emails.addEventListener('input', controls);
  sender.addEventListener('change', controls);
  revision.addEventListener('change', () => { void load(revision.value, revision); });
  refresh.addEventListener('click', () => { void load(approvalId, refresh); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!writeReady()) return;
    const addresses = emails.value.split(/[\n,;]+/u).map(value => value.trim()).filter(Boolean);
    if (!addresses.length || addresses.length > NOTE_PROCEDURE_RECIPIENT_LIMIT || !addresses.every(isMailboxAddress)) {
      showFeedback('invite', `Enter up to ${NOTE_PROCEDURE_RECIPIENT_LIMIT} valid email addresses.`, true);
      return;
    }
    submit({ ...ref(), sender: sender.value, action: 'invite', emails: [...new Set(addresses.map(canonicalizeEmail))].sort() });
  });
  resend.addEventListener('click', () => {
    if (writeReady() && selected.size) submit({ ...ref(), sender: sender.value, action: 'resend', ids: [...selected].sort() });
  });

  controls();
  ui.show();
  void load();
  return ui.result;
}

const ACKNOWLEDGMENT_STYLES = `
dialog[data-procedure-acknowledgments] { max-height:calc(100dvh - 24px); }
dialog[data-procedure-acknowledgments] :is(h3,h4,h5,p,ul) { margin:0; }
dialog[data-procedure-acknowledgments] h3 { font-size:1rem; }
dialog[data-procedure-acknowledgments] h4 { font-size:.94rem; }
dialog[data-procedure-acknowledgments] h5 { font-size:.85rem; }
dialog[data-procedure-acknowledgments] .file-picker-actions {
  padding-top:12px; align-items:center; border-top:1px solid var(--border);
}
dialog[data-procedure-acknowledgments] .file-picker-actions button { min-height:44px; }
.procedure-ack-header { display:grid; gap:10px; padding:0 0 12px; }
.procedure-ack-header p { color:var(--muted); font-size:.875rem; }
.procedure-ack-revisions { min-width:0; }
.procedure-ack-workspace { display:grid; min-height:0; gap:16px; border-top:1px solid var(--border); }
.procedure-ack-roster, .procedure-ack-invite { min-width:0; }
.procedure-ack-toolbar { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:4px 10px; }
.procedure-ack-roster-heading { position:sticky; top:0; z-index:1; padding-block:10px 6px; background:var(--surface); }
dialog[data-procedure-acknowledgments] .procedure-ack-toolbar button { min-height:40px; margin:0; }
.procedure-ack-roster-scroll { display:grid; align-content:start; gap:8px; padding:0 2px 8px; }
.procedure-ack-roster-scroll ul { list-style:none; padding:0; }
.procedure-ack-roster-scroll li { padding:9px 0; border-bottom:1px solid var(--border); }
.procedure-ack-roster-scroll :is(label,li > span) { min-width:0; }
dialog[data-procedure-acknowledgments] .procedure-ack-roster-scroll label { align-items:flex-start; cursor:pointer; }
.procedure-ack-roster-scroll input { margin:3px 0 0; width:16px; height:16px; flex:none; }
.procedure-ack-roster-scroll:has(input) li > span { display:block; padding-inline-start:24px; }
.procedure-ack-roster-scroll small { display:block; color:var(--muted); }
.procedure-ack-roster-scroll summary { cursor:pointer; padding:7px 0; font-size:.875rem; font-weight:600; }
.procedure-ack-invite { display:grid; align-content:start; gap:6px; padding-block:12px; border-top:1px solid var(--border); }
.procedure-ack-invite form { display:grid; gap:6px; min-width:0; }
.procedure-ack-invite textarea {
  box-sizing:border-box; width:100%; resize:vertical; padding:8px;
  border:1px solid var(--border); border-radius:6px; color:inherit; background:var(--surface); font:inherit;
}
dialog[data-procedure-acknowledgments] .procedure-ack-invite button { justify-self:start; min-height:44px; margin:0; }
.procedure-ack-invite button:not(:disabled) { background:var(--accent); color:var(--accent-fg,white); border-color:transparent; }
dialog[data-procedure-acknowledgments] .procedure-ack-feedback p { margin:4px 0; font-size:.875rem; }
.procedure-ack-feedback [role=alert] { color:var(--danger); }
.procedure-ack-feedback:has(> :not([hidden])) { min-width:0; }
.file-picker-actions > .procedure-ack-feedback:has(> :not([hidden])) { margin-inline-end:auto; flex:1 1 12rem; }
@media ${splitQuery} {
  dialog[data-procedure-acknowledgments] {
    width:min(70rem,calc(100vw - 32px)); height:min(44rem,calc(100dvh - 24px)); max-height:calc(100dvh - 24px);
  }
  dialog[data-procedure-acknowledgments] > .file-picker-body {
    display:flex; flex-direction:column; flex:1; overflow:hidden;
  }
  .procedure-ack-header { flex:none; grid-template-columns:minmax(0,1fr) minmax(15rem,.65fr); align-items:end; }
  .procedure-ack-workspace { flex:1; overflow:hidden; }
  .procedure-ack-workspace:has(.procedure-ack-roster:not([hidden])):has(.procedure-ack-invite:not([hidden])) {
    grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);
  }
  .procedure-ack-roster { display:flex; flex-direction:column; min-height:0; }
  .procedure-ack-roster-heading { position:static; flex:none; padding-inline:2px; }
  .procedure-ack-roster-scroll { flex:1; min-height:0; padding-inline:4px 10px; overflow:auto; overscroll-behavior:contain; }
  .procedure-ack-invite { border-top:0; overflow:auto; }
  .procedure-ack-roster:not([hidden]) + .procedure-ack-invite { border-inline-start:1px solid var(--border); padding:12px 2px 12px 18px; }
  .procedure-ack-roster[hidden] + .procedure-ack-invite { max-width:36rem; }
}
`;
