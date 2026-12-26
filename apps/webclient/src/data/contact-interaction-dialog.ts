import {
  CONTACT_INTERACTION_SUMMARY_LIMIT,
  contactInteractionLabel,
  isContactInteractionKind,
  readContactInteraction,
  type ContactInteraction,
  type ContactInteractionChange,
  type TimelineEntry,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export type ContactInteractionCaller = (input: ContactInteractionChange) => Promise<{ id?: string }>;
export const CONTACT_INTERACTION_ID = 'data-contact-interaction-id';
export const LOG_CONTACT_INTERACTION = 'contact-log-interaction';
export const EDIT_CONTACT_INTERACTION = 'contact-edit-interaction';
export const REMOVE_CONTACT_INTERACTION = 'contact-remove-interaction';

export const renderContactInteractionActions = (entry: TimelineEntry): string => {
  const interaction = readContactInteraction(entry);
  if (!interaction) return '';
  const id = e(interaction.episode_id);
  const kind = contactInteractionLabel(interaction.kind).toLowerCase();
  return `<div class="contact-interaction-actions">
    <button type="button" class="data-button" data-action="${EDIT_CONTACT_INTERACTION}" ${CONTACT_INTERACTION_ID}="${id}"
      data-contact-activity-focus="interaction-edit:${id}" aria-label="Edit ${kind}">Edit</button>
    <button type="button" class="data-button" data-action="${REMOVE_CONTACT_INTERACTION}" ${CONTACT_INTERACTION_ID}="${id}"
      data-contact-activity-focus="interaction-remove:${id}" aria-label="Remove ${kind}">Remove</button>
  </div>`;
};

const localTime = (at: number): string => {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export const openContactInteractionDialog = (
  doc: Document,
  options: { contactId: string; contactName: string; change: ContactInteractionCaller; now: () => number }
    & ({ remove: true; interaction: ContactInteraction } | { remove: false; interaction?: ContactInteraction }),
  signal: AbortSignal,
): Promise<boolean | null> => {
  const { interaction } = options;
  const title = options.remove ? 'Remove interaction' : interaction ? 'Edit interaction' : 'Log interaction';
  const ui = createFilePickerDialog<boolean>(doc, title, signal);
  const form = doc.createElement('form');
  form.className = 'contact-interaction-form';
  form.id = 'contact-interaction-form';
  const initialTime = localTime(interaction?.occurred_at ?? options.now());
  form.innerHTML = `<p>${e(options.contactName)}</p>${options.remove
    ? `<p><strong>${e(contactInteractionLabel(options.interaction.kind))}</strong> · ${e(formatClientDateTime(options.interaction.occurred_at))}</p>
       <p>${e(options.interaction.summary)}</p>`
    : `<label>Type <select name="kind">
         <option value="phone_call">Phone call</option>
         <option value="in_person_visit"${interaction?.kind === 'in_person_visit' ? ' selected' : ''}>In-person visit</option>
       </select></label>
       <label>When it happened <input class="data-input" type="datetime-local" name="occurred" required value="${e(initialTime)}"></label>
       <label>Summary <textarea class="data-input" name="summary" maxlength="${CONTACT_INTERACTION_SUMMARY_LIMIT}" rows="3" required autofocus>${e(interaction?.summary ?? '')}</textarea></label>`}
    <p role="alert" tabindex="-1" hidden></p>`;
  const kind = form.querySelector<HTMLSelectElement>('[name=kind]');
  const occurred = form.querySelector<HTMLInputElement>('[name=occurred]');
  const summary = form.querySelector<HTMLTextAreaElement>('[name=summary]');
  const error = form.querySelector<HTMLParagraphElement>('[role=alert]')!;
  const submit = doc.createElement('button');
  const submitLabel = options.remove ? 'Remove interaction' : interaction ? 'Save changes' : 'Log interaction';
  submit.type = 'submit';
  submit.setAttribute('form', form.id);
  submit.textContent = submitLabel;
  const episodeId = interaction?.episode_id ?? `episode-contact-${crypto.randomUUID()}`;
  const address = { contact_id: options.contactId, episode_id: episodeId };
  const showError = (message: string, focus: HTMLElement = error): void => {
    error.textContent = message;
    error.hidden = false;
    focus.focus();
  };
  const setBusy = (busy: boolean): void => {
    submit.disabled = ui.cancel.disabled = busy;
    submit.textContent = busy ? options.remove ? 'Removing…' : 'Saving…' : submitLabel;
    form.setAttribute('aria-busy', String(busy));
    for (const field of [kind, occurred, summary]) if (field) field.disabled = busy;
  };

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !ui.alive()) return;
    let request: ContactInteractionChange;
    if (options.remove) {
      request = { ...address, action: 'contact_interaction.remove', expected_updated_at: options.interaction.updated_at };
    } else {
      if (!occurred || !summary || !isContactInteractionKind(kind?.value)) return;
      const chosen = interaction && occurred.value === initialTime ? interaction.occurred_at : Date.parse(occurred.value);
      if (!Number.isFinite(chosen) || chosen > options.now() || localTime(chosen) !== occurred.value) {
        showError('Choose a valid local date and time that has passed.', occurred);
        return;
      }
      const text = summary.value.trim();
      if (!text) { showError('Enter a short summary.', summary); return; }
      request = {
        ...address, action: 'contact_interaction.save',
        interaction: { kind: kind.value, occurred_at: chosen, summary: text },
        ...(interaction ? { expected_updated_at: interaction.updated_at } : {}),
      };
    }
    error.hidden = true;
    setBusy(true);
    try {
      const saved = await options.change(request);
      if (saved.id !== episodeId) throw new Error('The server did not confirm the change. Try again.');
      ui.close(true);
    } catch (cause) {
      if (!ui.alive()) return;
      setBusy(false);
      showError(humanizeRpcError(cause));
    }
  });
  ui.body.append(form);
  ui.actions.append(submit);
  ui.show();
  if (options.remove) ui.cancel.focus();
  return ui.result;
};

export const CONTACT_INTERACTION_STYLES = `
.contact-interaction-form label { display:grid; align-items:start; gap:4px; margin-block:8px; }
.contact-interaction-form textarea { width:100%; box-sizing:border-box; resize:vertical; }
.contact-interaction-form [role=alert] { color:var(--danger); overflow-wrap:anywhere; }
.contact-interaction-actions { display:flex; flex-wrap:wrap; gap:6px; }
`;
