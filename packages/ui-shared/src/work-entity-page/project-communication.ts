import { e } from '../template.js';

export interface ProjectCommunicationView {
  /** D-408 — `chat.continues`: the project's Chat has history, so the button reads "Continue in Chat". */
  mail_available: boolean; chat: { available: boolean; busy?: boolean; error?: string; continues?: boolean }; busy: boolean;
  chooser: boolean; phase: 'idle' | 'loading' | 'ready' | 'opening'; selected: string;
  choices: readonly { key: string; label: string; email?: string; reason?: string; merged?: boolean }[];
  error?: string; notice?: string;
}

const RECIPIENT_TITLE = 'Choose project update recipient';
const renderProjectRecipientChooser = (view: ProjectCommunicationView, busy: boolean, inDialog: boolean): string => {
  const fields = `<p>Choose a linked contact. Review the project update in the email composer before generating or sending it.</p>
    ${view.phase === 'loading' ? '<p role="status">Loading linked contacts…</p>' : ''}
    ${view.choices.length ? `<label>Recipient<select data-project-recipient data-project-focus="project-recipient"${busy ? ' disabled' : ''}>
      <option value="">Choose a contact</option>${view.choices.map(row => `<option value="${e(row.key)}"${view.selected === row.key ? ' selected' : ''}${!row.email ? ' disabled' : ''}>${e(row.label)}${row.email ? ' · ' + e(row.email) : ''}${row.merged ? ' · Merged contact' : ''}${row.reason ? ' · ' + e(row.reason) : ''}</option>`).join('')}</select></label>`
      : view.phase !== 'loading' && !view.error ? '<p>No contacts are linked to this project. Add a contact in Edit project before drafting an update.</p>' : ''}`;
  const continueButton = `<button type="button" data-action="project-communication-draft" data-project-focus="project-mail-continue"${busy || !view.selected ? ' disabled' : ''}>${view.phase === 'opening' ? 'Opening email…' : 'Continue to email'}</button>`;
  const reloadAndClose = `<button type="button" data-action="project-communication-mail" data-project-focus="project-mail-reload"${busy ? ' aria-disabled="true"' : ''}>Reload contacts</button>
    <button type="button" data-action="project-communication-close" data-project-focus="project-mail-close"${view.phase === 'opening' ? ' disabled' : ''}>Close recipient choice</button>`;
  if (!inDialog) return `<section class="project-work-search" aria-label="${RECIPIENT_TITLE}">
    ${fields}
    <div class="project-work-actions">${continueButton}${reloadAndClose}</div>
  </section>`;
  return `<template data-project-recipient-dialog>
    <header><h2 id="project-recipient-title" data-project-focus="project-recipient-title" tabindex="-1" autofocus>${RECIPIENT_TITLE}</h2></header>
    <div class="project-recipient-body">
      ${fields}
      ${view.error ? `<p role="alert" tabindex="-1" data-project-focus="project-recipient-error">${e(view.error)}</p>` : ''}
    </div>
    <footer>${reloadAndClose}${continueButton}</footer>
  </template>`;
};

export const renderProjectCommunication = (view: ProjectCommunicationView | undefined, blocked = false, desktopRecipient = false): string => {
  if (!view || !view.mail_available && !view.chat.available) return '';
  const busy = view.busy || blocked;
  const disabled = busy ? ' aria-disabled="true"' : '';
  return `<section class="project-work-section" aria-label="Project communication" data-project-communication>
    <div class="project-work-actions">
      ${view.mail_available ? `<button type="button" data-action="project-communication-mail" data-project-focus="project-mail"${desktopRecipient ? ' aria-haspopup="dialog"' : ''}${disabled}>${view.phase === 'loading' && !desktopRecipient ? 'Checking project…' : 'Draft status email'}</button>` : ''}
      ${view.chat.available ? `<button type="button" data-action="project-communication-chat" data-project-focus="project-chat"${disabled}>${view.chat.busy ? 'Checking project…' : view.chat.continues ? 'Continue in Chat' : 'Chat about project'}</button>` : ''}
    </div>
    ${view.chat.error ? `<p role="alert">${e(view.chat.error)}</p>` : ''}${view.error && !(desktopRecipient && view.chooser) ? `<p role="alert">${e(view.error)}</p>` : ''}
    ${view.notice ? `<p role="status">${e(view.notice)}</p>` : ''}
    ${view.chooser ? renderProjectRecipientChooser(view, busy, desktopRecipient) : ''}
  </section>`;
};
