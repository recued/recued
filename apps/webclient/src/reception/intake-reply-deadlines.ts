import {
  INTAKE_REPLY_NOTE_MAX, intakeReplyHref,
  type IntakeReplyPolicy, type IntakeReplySummary, type ServerRpcRegistry,
} from '@recued/contracts';
import { badge, button } from '@recued/ui-shared/primitives';
import { e } from '@recued/ui-shared/template';
import type { MailComposeDeps, MailDraftCallers } from '../mail/mail-compose-host.js';
import { mountTimezonePicker, TIMEZONE_PICKER_STYLES } from '../timezone-picker.js';
import { mountReceptionDraftMail } from './booking-offer-mail.js';
import {
  bindIntakeReplyQueueReturn, dateLabel, errorText, INTAKE_REPLY_QUEUE_STYLES, mountIntakeReplyQueue, replyStatus, timeLabel,
} from './intake-reply-queue.js';
import { receptionEndpointDetailAddress, type ReceptionAddress } from './navigation.js';

type ReceptionCaller<Name extends keyof ServerRpcRegistry> =
  (args: ServerRpcRegistry[Name]['request']) => Promise<ServerRpcRegistry[Name]['response']>;

export interface IntakeReplyCallers {
  list: ReceptionCaller<'reception.intake_replies.list'>;
  read: ReceptionCaller<'reception.intake_replies.read'>;
  settings: ReceptionCaller<'reception.intake_replies.settings'>;
  change: ReceptionCaller<'reception.intake_replies.change'>;
  record: ReceptionCaller<'reception.record.open'>;
}
export interface IntakeReplyOptions {
  host: HTMLElement;
  workspace: HTMLElement;
  address: ReceptionAddress;
  callers: IntakeReplyCallers;
  mail: MailComposeDeps & { drafts: MailDraftCallers };
}

export const mountIntakeReplies = ({ host, workspace, address, callers, mail }: IntakeReplyOptions) => {
  if (address.kind !== 'intake-reply-settings' && address.kind !== 'intake-reply') {
    return mountIntakeReplyQueue(host, workspace, callers.list);
  }
  const doc = host.ownerDocument;
  const panel = doc.createElement('section');
  panel.setAttribute('data-intake-replies', '');
  const header = doc.createElement('header');
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const content = doc.createElement('div');
  panel.append(header, status, content);
  host.appendChild(panel);

  let disposed = false;
  let busy = false;
  let dirty = () => false;
  let disposeDetails = () => {};
  const current = () => !disposed;
  const tell = (message: string, retry?: () => void) => {
    status.textContent = message;
    if (retry) {
      const control = doc.createElement('button');
      control.className = 'rx-btn rx-btn-secondary rx-btn-xs';
      control.type = 'button';
      control.textContent = 'Retry';
      control.addEventListener('click', retry);
      status.append(' ', control);
    }
  };
  const run = async (task: () => Promise<void>, recover?: () => void): Promise<void> => {
    if (busy || disposed) return;
    busy = true;
    panel.setAttribute('aria-busy', 'true');
    tell('');
    try { await task(); }
    catch (cause) { if (current()) tell(errorText(cause), recover); }
    finally {
      busy = false;
      if (current()) panel.removeAttribute('aria-busy');
    }
  };
  const backToQueue = `<a href="${intakeReplyHref()}">Back to Replies due</a>`;

  if (address.kind === 'intake-reply-settings') {
    const endpointId = address.endpointId;
    header.innerHTML = `<a href="${e(receptionEndpointDetailAddress(endpointId).hash)}">Back to intake form</a>
      <h2>Reply deadline</h2>`;
    const load = () => void run(async () => {
      tell('Loading reply deadline…');
      const settings = await callers.settings({ endpoint_id: endpointId });
      if (!current()) return;
      let policy: IntakeReplyPolicy = settings.policy;
      content.innerHTML = `<form class="intake-reply-settings">
        <p><strong>${e(settings.form_name)}</strong></p>
        <label class="intake-reply-checkbox"><input type="checkbox" name="enabled"> Reply by the next working day</label>
        ${settings.can_enable ? '<p>Applies to new submissions with an email address. The deadline falls at the end of the next working day.</p>'
          : '<p>This form must collect a visitor email address to enable reply deadlines.</p>'}
        <label for="intake-reply-zone">Time zone</label>
        <div data-intake-reply-zone><input id="intake-reply-zone" name="time_zone" type="text" maxlength="128" required></div>
        <label for="intake-reply-calendar">Closure calendar</label>
        <select id="intake-reply-calendar" name="calendar_id">
          <option value="">Weekdays only</option>
          ${settings.calendars.map(calendar => `<option value="${e(calendar.calendar_id)}">${e(calendar.name)}</option>`).join('')}
          ${policy.calendar_id && !settings.calendars.some(calendar => calendar.calendar_id === policy.calendar_id)
            ? `<option value="${e(policy.calendar_id)}">Unavailable calendar</option>` : ''}
        </select>
        ${button({ label: 'Save reply deadline', type: 'submit', variant: 'primary' })}
      </form>`;
      const form = content.querySelector('form')!;
      const enabled = form.querySelector<HTMLInputElement>('[name="enabled"]')!;
      const zone = form.querySelector<HTMLInputElement>('[name="time_zone"]')!;
      const calendar = form.querySelector<HTMLSelectElement>('[name="calendar_id"]')!;
      const save = form.querySelector('button')!;
      dirty = () => enabled.checked !== policy.enabled || zone.value.trim() !== policy.time_zone
        || (calendar.value || null) !== policy.calendar_id;
      const sync = () => {
        enabled.checked = policy.enabled;
        enabled.disabled = !settings.can_enable && !policy.enabled;
        zone.value = policy.time_zone;
        calendar.value = policy.calendar_id ?? '';
        save.disabled = true;
      };
      sync();
      const picker = mountTimezonePicker({
        document: doc, host: form.querySelector<HTMLElement>('[data-intake-reply-zone]')!, input: zone, label: 'Time zone',
      });
      disposeDetails = () => picker.dispose();
      form.addEventListener('input', () => { save.disabled = busy || !dirty(); });
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (!dirty()) return;
        void run(async () => {
          save.disabled = true;
          const input = { enabled: enabled.checked, time_zone: zone.value.trim(), calendar_id: calendar.value || null };
          const unchanged = () => enabled.checked === input.enabled && zone.value.trim() === input.time_zone
            && (calendar.value || null) === input.calendar_id;
          try {
            const result = await callers.change({ action: 'set_policy', endpoint_id: endpointId,
              expected_revision: policy.revision, ...input });
            if (!current()) return;
            if (!result.policy) throw new Error('Could not confirm the saved reply deadline.');
            const apply = unchanged();
            policy = result.policy;
            if (apply) sync();
            tell('Reply deadline saved.');
          } finally { if (current()) save.disabled = !dirty(); }
        });
      });
      tell('');
    }, load);
    load();
  } else {
    const submissionId = address.submissionId;
    panel.setAttribute('data-intake-reply-detail', '');
    header.innerHTML = `${backToQueue}<h2>Intake reply</h2>`;
    bindIntakeReplyQueueReturn(workspace, header.querySelector('a')!, submissionId);
    const composer = mountReceptionDraftMail(panel, {
      ...mail,
      runExecute: async args => {
        try { return await mail.runExecute(args); }
        finally { if (current()) void refreshReply(); }
      },
    }, 'reply');
    disposeDetails = composer.dispose;
    let lastReply: IntakeReplySummary | undefined;
    let renderReply: (reply: IntakeReplySummary) => void;
    let refreshGeneration = 0;
    const read = () => callers.read({ submission_id: submissionId });
    const refreshReply = async (): Promise<void> => {
      const generation = ++refreshGeneration;
      try {
        const reply = await read();
        if (current() && generation === refreshGeneration && JSON.stringify(lastReply) !== JSON.stringify(reply)) {
          renderReply(reply);
        }
      } catch (cause) {
        if (current() && generation === refreshGeneration) tell(errorText(cause), () => void run(refreshReply));
      }
    };

    const load = () => void run(async () => {
      tell('Loading intake request…');
      const [reply, record] = await Promise.all([read(), callers.record({ record_id: submissionId })]);
      if (!current()) return;
      header.querySelector('h2')!.textContent = reply.form_name;
      content.innerHTML = `<div class="intake-reply-detail">
        <aside class="intake-reply-response" aria-label="Reply details">
          <div class="intake-reply-status" tabindex="-1"></div>
          <p class="intake-reply-meta"></p>
          <p data-intake-reply-answered hidden></p>
          <p class="intake-reply-answer" data-intake-reply-recorded-note hidden></p>
          <div class="intake-reply-actions">
            ${button({ label: 'Reply', variant: 'primary', action: 'intake-reply-compose' })}
            ${button({ label: 'Refresh status', action: 'intake-reply-refresh' })}
          </div>
          <details>
            <summary>Record response elsewhere</summary>
            <form class="intake-reply-settings">
              <label for="intake-reply-note">Note (optional)</label>
              <textarea id="intake-reply-note" name="note" rows="3" maxlength="${INTAKE_REPLY_NOTE_MAX}"></textarea>
              ${button({ label: 'Record response', type: 'submit' })}
            </form>
          </details>
          <p data-intake-reply-mail-pending hidden>Check the Mail outcome before recording a separate response.</p>
        </aside>
        ${record.answers.length ? `<section class="intake-reply-submission" aria-label="Submitted answers">
          <h3>Submitted answers</h3>
          <dl class="intake-reply-answers">${record.answers.map(answer =>
            `<div><dt>${e(answer.label)}</dt><dd class="intake-reply-answer">${e(answer.value)}</dd></div>`).join('')}</dl>
        </section>` : ''}
      </div>`;
      const response = content.querySelector<HTMLElement>('.intake-reply-response')!;
      const replyStatusLine = response.querySelector<HTMLElement>('.intake-reply-status')!;
      const received = response.querySelector<HTMLElement>('.intake-reply-meta')!;
      const answered = response.querySelector<HTMLElement>('[data-intake-reply-answered]')!;
      const recordedNote = response.querySelector<HTMLElement>('[data-intake-reply-recorded-note]')!;
      const actions = response.querySelector<HTMLElement>('.intake-reply-actions')!;
      const composeButton = actions.querySelector<HTMLButtonElement>('[data-action="intake-reply-compose"]')!;
      const refreshButton = actions.querySelector<HTMLButtonElement>('[data-action="intake-reply-refresh"]')!;
      const recordResponse = response.querySelector('details')!;
      const form = recordResponse.querySelector('form')!;
      const note = form.querySelector('textarea')!;
      const save = form.querySelector('button')!;
      const mailPending = response.querySelector<HTMLElement>('[data-intake-reply-mail-pending]')!;
      response.append(status);

      renderReply = row => {
        const focused = doc.activeElement;
        const label = replyStatus(row);
        const waiting = row.status === 'waiting';
        const sending = row.status === 'sending';
        lastReply = row;
        replyStatusLine.innerHTML = `${badge({ label, tone: row.overdue ? 'idle' : 'neutral' })}
          <span>Reply by the end of ${e(dateLabel(row.due_on))} · ${e(row.time_zone)}</span>`;
        received.innerHTML = `Received ${e(timeLabel(row.received_at))}
          ${record.visitor_email ? `from <strong>${e(record.visitor_email)}</strong>` : ''}`;
        answered.hidden = row.answered_at === undefined;
        answered.textContent = row.answered_at === undefined ? '' : `${label} ${timeLabel(row.answered_at)}`;
        recordedNote.textContent = row.note ?? '';
        recordedNote.hidden = !row.note;
        actions.hidden = !waiting && !sending;
        composeButton.textContent = sending ? 'Open reply' : 'Reply';
        mailPending.hidden = !sending;
        recordResponse.hidden = !waiting && !note.value.trim();
        note.readOnly = !waiting;
        save.hidden = !waiting;
        if ((actions.hidden && actions.contains(focused)) || (recordResponse.hidden && recordResponse.contains(focused))
          || (save.hidden && focused === save)) replyStatusLine.focus();
      };
      composeButton.addEventListener('click', () => void run(async () => {
        if (actions.hidden) return;
        composeButton.disabled = true;
        try {
          const draft = await composer.save(async sender => {
            const response = await callers.change({ action: 'prepare_reply', submission_id: submissionId, sender });
            if (!response.draft) throw new Error('Could not prepare the reply draft.');
            return response.draft;
          }, current);
          if (draft && current()) await composer.open(draft, current);
        } finally { if (current()) composeButton.disabled = false; }
      }));
      refreshButton.addEventListener('click', () => void run(refreshReply));
      dirty = () => Boolean(note.value.trim()) || composer.hasUnsavedChanges();
      form.addEventListener('submit', event => {
        event.preventDefault();
        void run(async () => {
          if (lastReply?.status !== 'waiting') return;
          const value = note.value.trim();
          save.disabled = true;
          try {
            const response = await callers.change({ action: 'record_elsewhere', submission_id: submissionId, ...(value ? { note: value } : {}) });
            if (!current()) return;
            if (!response.reply) throw new Error('Could not confirm the recorded response.');
            ++refreshGeneration;
            note.value = '';
            recordResponse.open = false;
            renderReply(response.reply);
            tell('Response recorded.');
          } finally { if (current()) save.disabled = false; }
        });
      });
      renderReply(reply);
      tell('');
    }, load);
    load();
    return {
      hasInFlightWork: () => busy || composer.hasInFlightWork(),
      hasUnsavedChanges: () => dirty(),
      dispose: () => { disposed = true; disposeDetails(); panel.remove(); },
    };
  }
  return {
    hasInFlightWork: () => busy,
    hasUnsavedChanges: () => dirty(),
    dispose: () => { disposed = true; disposeDetails(); panel.remove(); },
  };
};

export const INTAKE_REPLY_STYLES = TIMEZONE_PICKER_STYLES + `
[data-intake-replies] { max-width: 800px; }
[data-intake-replies] h2 { margin: 8px 0 12px; }
[data-intake-replies] a { color: var(--accent); }
[data-intake-replies] > [role=status]:empty { display: none; }
[data-intake-replies] > [role=status] { margin: 12px 0; }
.intake-reply-meta { color: var(--fg-muted); font-size: 13px; }
.intake-reply-status, .intake-reply-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.intake-reply-settings { display: grid; gap: 8px; max-width: 420px; margin: 12px 0; }
.intake-reply-settings p { margin: 0 0 6px; color: var(--fg-muted); }
.intake-reply-settings label { font-weight: 600; }
.intake-reply-settings input:not([type=checkbox]), .intake-reply-settings select, .intake-reply-settings textarea {
  width: 100%; color: var(--fg); background: var(--surface); border: 1px solid var(--border);
  border-radius: 8px; padding: 10px; font: inherit;
}
.intake-reply-settings button { justify-self: start; margin-top: 6px; }
.intake-reply-checkbox { display: flex; gap: 8px; align-items: center; }
[data-intake-replies] details { margin-top: 12px; }
[data-intake-replies] summary { cursor: pointer; width: fit-content; }
.intake-reply-answers dt { font-weight: 650; margin-top: 12px; }
.intake-reply-answers dd { margin: 4px 0 0; }
.intake-reply-answer { white-space: pre-wrap; }
[data-intake-reply-detail] [hidden] { display: none !important; }
.intake-reply-response > [role=status]:empty, .intake-reply-submission h3 { display: none; }
.intake-reply-response > [role=status] { margin: 12px 0 0; }
@media (min-width: 1280px) and (min-height: 560px) and (hover: hover) and (pointer: fine) {
  [data-intake-reply-detail]:has(.intake-reply-submission) { max-width: none; }
  .intake-reply-detail:has(.intake-reply-submission) {
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(17rem, 30%); gap: 24px; align-items: start;
  }
  .intake-reply-detail :is(.intake-reply-submission, .intake-reply-response) {
    min-width: 0; padding: 16px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
    background: var(--surface); overflow-wrap: anywhere;
  }
  .intake-reply-response { grid-column: 2; grid-row: 1; position: sticky; inset-block-start: 16px; }
  .intake-reply-response .intake-reply-status { display: grid; justify-items: start; gap: 6px; }
  .intake-reply-response .intake-reply-meta { margin-block: 12px; }
  .intake-reply-response .intake-reply-settings { margin-block-end: 0; }
  .intake-reply-response textarea { box-sizing: border-box; }
  .intake-reply-submission { grid-column: 1; grid-row: 1; }
  .intake-reply-submission h3 { display: block; margin: 0; font-size: 16px; }
  .intake-reply-submission dl { margin: 8px 0 0; }
  .intake-reply-submission dl > div {
    display: grid; grid-template-columns: minmax(7.5rem, 25%) minmax(0, 1fr); gap: 12px;
    border-block-start: 1px solid var(--border); padding: 10px 0;
  }
  .intake-reply-submission :is(dt, dd) { margin: 0; }
}
` + INTAKE_REPLY_QUEUE_STYLES;
