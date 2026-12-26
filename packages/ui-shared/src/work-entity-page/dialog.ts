/** D-145 PA6 — create / edit dialog renderer.
 *
 *  Wraps the PA5 form-renderer with:
 *    - per-kind dialog title (singular_label)
 *    - Source picker (create mode — read-only Source label in edit
 *      mode since we don't move rows between Sources at PA6)
 *    - submit-error banner
 *    - submit + cancel buttons
 *
 *  Host event wiring:
 *    - `data-action="select-create-source"` on the Source `<select>`
 *      in create mode — host must pipe the chosen value through
 *      `setDialogSourceTransition` so the next submit dispatches
 *      against the right Source.
 *    - `data-action="submit-work-entity-dialog"` on the submit button.
 *    - `data-action="close-work-entity-dialog"` on the close X button
 *      and the Cancel button — UNCONDITIONAL close.
 *    - `data-action="close-work-entity-dialog-on-backdrop"` on the
 *      modal backdrop. The host MUST check `event.target ===
 *      event.currentTarget` before closing — otherwise click-bubbling
 *      from form fields / buttons inside the dialog dismisses the
 *      dialog (Codex P1 fold).
 *
 *  Spec: D-145 § Phase PA6 (Create-new flow uses form
 *  renderer / Per-item edit flow).
 */

import {
  SCHEDULE_REPEAT_CHOICES,
  workEntityNavSpec,
  type FormDefinition,
  type SourceDropdownOption,
  type WorkEntityKind,
  type WorkEntityPageDialogState,
} from '@recued/contracts';
import { e } from '../template.js';
import { renderField, renderForm } from '../form-renderer/render.js';
import { renderTaskDueActions } from '../task-due.js';
import { renderNoteReader, type WorkEntityNoteView } from './note-reader.js';
import { renderCommitmentReader, type WorkEntityCommitmentView } from './commitment-reader.js';
import { renderTaskReader, type WorkEntityTaskView } from './task-reader.js';
import { renderTaskChecklistForm } from './task-checklist.js';

export const WORK_ENTITY_DIALOG_DISCARD_GUARD_ATTR =
  'data-recued-data-work-entity-discard-guard';
export const WORK_ENTITY_DIALOG_DISCARD_KEEP_ATTR =
  'data-recued-data-work-entity-discard-keep';
export const WORK_ENTITY_DIALOG_DISCARD_COMMIT_ATTR =
  'data-recued-data-work-entity-discard-commit';
export const WORK_ENTITY_DIALOG_DISCARD_KEEP_ACTION =
  'keep-work-entity-dialog';
export const WORK_ENTITY_DIALOG_DISCARD_COMMIT_ACTION =
  'discard-work-entity-dialog';

export interface WorkEntityDialogProps {
  kind: WorkEntityKind;
  /** PA5 `FormDefinition` — caller passes whichever generator output
   *  applies (canonical-only or canonical+extension). */
  definition: FormDefinition;
  state: WorkEntityPageDialogState;
  /** Sources available for the create dialog's Source picker. The
   *  dialog filters to write-capable Sources matching `kind`. Edit
   *  mode renders the Source label for `state.source_id` from this
   *  list as well; a missing entry surfaces the raw id. */
  sources: readonly SourceDropdownOption[];
  /** Render contact refs and project refs in task, note, and project forms
   *  as name→id pickers (the host must ATTACH them after render via
   *  `wireRefPicker`). Default false
   *  — only the data route, which wires the pickers, opts in. */
  ref_picker?: boolean;
  /** Replace the editor's interactive layer with a local discard review. */
  discard_guard?: boolean;
  /** D-267 — pre-rendered provenance feed for an EDIT dialog: what has
   *  happened to this entity, from `data.timeline('<kind>:<id>')`.
   *
   *  ⚠ A STRING the host builds, exactly as the collection explorer's
   *  `detailTimelineHtml` works — the renderer places it and knows nothing
   *  about runs, cursors or payload shapes. Absent on create (a row that does
   *  not exist yet has no history) and absent while the read is in flight, so
   *  the section never claims an empty past for an entity still loading. */
  history_html?: string;
  /** Owner task lifecycle action, separate from saving the form's edits. */
  task_completion?: { done: boolean; can_change: boolean; busy?: boolean; notice?: string };
  task_details_open?: boolean;
  task_view?: WorkEntityTaskView;
  work_reader_inline?: boolean;
  note_details_open?: boolean;
  note_view?: WorkEntityNoteView;
  duplicate?: { can_duplicate: boolean; busy?: boolean; from?: string };
  close_label?: string;
  commitment_lifecycle?: { state: string; can_change: boolean; can_fulfill?: boolean; can_cancel?: boolean; can_reopen?: boolean };
  commitment_view?: WorkEntityCommitmentView;
}

/** Render a modal or a reader within its list workspace. */
export const renderWorkEntityDialog = (props: WorkEntityDialogProps): string => {
  if (props.kind === 'task' && props.state.mode === 'edit' && props.task_view?.mode === 'read') {
    return renderTaskReader(props.task_view, {
      source_label: props.sources.find(source => source.id === props.state.source_id)?.label ?? 'Source unavailable',
      busy: props.state.submitting, error: props.state.submit_error, history_html: props.history_html,
      close_label: props.close_label, completion: props.task_completion, duplicate: props.duplicate,
      inline: props.work_reader_inline,
    });
  }
  if (props.kind === 'commitment' && props.state.mode === 'edit' && props.commitment_view?.mode === 'read') {
    return renderCommitmentReader(props.commitment_view, {
      source_label: props.sources.find(source => source.id === props.state.source_id)?.label ?? 'Source unavailable',
      can_fulfill: props.commitment_lifecycle?.can_fulfill ?? (props.commitment_lifecycle?.can_change === true),
      can_cancel: props.commitment_lifecycle?.can_cancel ?? (props.commitment_lifecycle?.can_change === true),
      can_reopen: props.commitment_lifecycle?.can_reopen === true,
      busy: props.state.submitting, error: props.state.submit_error,
      history_html: props.history_html, close_label: props.close_label, inline: props.work_reader_inline,
    });
  }
  if (props.kind === 'note' && props.state.mode === 'edit' && props.note_view?.mode === 'read') {
    return renderNoteReader(props.note_view,
      props.sources.find(source => source.id === props.state.source_id)?.label ?? 'Source unavailable',
      props.history_html, props.close_label, props.work_reader_inline);
  }
  const spec = workEntityNavSpec(props.kind);
  const editorClass = props.kind === 'commitment' ? ' work-entity-commitment-editor'
    : props.kind === 'project' ? ' work-entity-project-editor' : '';
  const title =
    props.state.mode === 'create'
      ? `New ${spec.singular_label}`
      : `Edit ${spec.singular_label}`;
  const writableForCreate = props.sources.filter(
    (s) => s.source_kind !== 'sentinel' && s.write_capable,
  );
  const sourcePicker =
    props.state.mode === 'create'
      ? renderCreateSourcePicker(props.state.source_id, props.sources, props.kind)
      : renderEditSourceLabel(props.state.source_id, props.sources);
  const submitError = props.state.submit_error
    ? `<div class="work-entity-dialog-submit-error" role="alert" tabindex="-1">${e(props.state.submit_error)}</div>`
    : '';
  // Codex P2 fold — disable submit when create-mode dialog has no
  // writable Source. The dialog can still mount in this state
  // (defense-in-depth — page-level `can_create` guard normally hides
  // the create button) but the user must not be able to dispatch
  // against a missing target.
  const cannotSubmitForCreate =
    props.state.mode === 'create' && writableForCreate.length === 0;
  const submitStateAttr = props.state.submitting === true
    ? ' aria-disabled="true" aria-busy="true"'
    : cannotSubmitForCreate
      ? ' disabled'
      : '';
  const submitLabel = props.state.submitting === true ? 'Saving…' : 'Save';
  const closeStateAttr = props.state.submitting === true
    ? ' aria-disabled="true"'
    : '';
  const editorStateAttr = props.discard_guard === true
    ? ' inert aria-hidden="true"'
    : '';
  const discardGuard = props.discard_guard === true
    ? `
        <section
          ${WORK_ENTITY_DIALOG_DISCARD_GUARD_ATTR}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="work-entity-dialog-discard-title"
          aria-describedby="work-entity-dialog-discard-description"
          tabindex="-1"
        >
          <h3 id="work-entity-dialog-discard-title">Discard your ${e(spec.singular_label.toLowerCase())} changes?</h3>
          <p id="work-entity-dialog-discard-description">Your unfinished changes will be lost.</p>
          <div class="work-entity-dialog-discard-actions">
            <button type="button"
              data-action="${WORK_ENTITY_DIALOG_DISCARD_KEEP_ACTION}"
              ${WORK_ENTITY_DIALOG_DISCARD_KEEP_ATTR}>Keep editing</button>
            <button type="button"
              data-action="${WORK_ENTITY_DIALOG_DISCARD_COMMIT_ACTION}"
              ${WORK_ENTITY_DIALOG_DISCARD_COMMIT_ATTR}>Discard changes</button>
          </div>
        </section>`
    : '';
  const completion = props.kind === 'task' && props.state.mode === 'edit'
    ? props.task_completion : undefined;
  const completionHtml = completion === undefined ? '' : `
    <section class="work-entity-task-completion" aria-label="Task completion">
      <p data-task-completion-status role="status" tabindex="-1">${e(
        completion.notice ?? (completion.done ? 'Task complete.' : 'Task unfinished.'),
      )}</p>
      ${completion.can_change ? `<button type="button" class="work-entity-dialog-cancel"
        data-action="${completion.done ? 'reopen-work-entity-task' : 'complete-work-entity-task'}"${
          props.state.submitting ? ' disabled aria-busy="true"' : ''
        }>${completion.busy ? (completion.done ? 'Reopening…' : 'Completing…')
          : (completion.done ? 'Reopen' : 'Complete')}</button>` : ''}
    </section>`;
  const commitment = props.kind === 'commitment' && props.state.mode === 'edit' ? props.commitment_lifecycle : undefined;
  const commitmentHtml = commitment === undefined ? '' : `
    <section class="work-entity-commitment-edit-status" aria-label="Commitment status">
      <p data-commitment-status role="status" tabindex="-1">${e(commitment.state)}</p>
      ${(commitment.can_fulfill ?? commitment.can_change) ? `<button type="button" data-action="fulfill-work-entity-commitment"${props.state.submitting ? ' disabled' : ''}>Mark fulfilled</button>` : ''}
      ${(commitment.can_cancel ?? commitment.can_change) ? `<button type="button" data-action="cancel-work-entity-commitment"${props.state.submitting ? ' disabled' : ''}>Cancel commitment</button>` : ''}
      ${commitment.can_reopen ? `<button type="button" data-action="reopen-work-entity-commitment"${props.state.submitting ? ' disabled' : ''}>Reopen</button>` : ''}
    </section>`;
  return `
    <div
      class="work-entity-dialog-backdrop"
      data-action="close-work-entity-dialog-on-backdrop"
      data-mode="${e(props.state.mode)}"
    >
      <div
        class="work-entity-dialog${editorClass}"
        role="dialog"
        aria-modal="true"
        aria-labelledby="work-entity-dialog-title"
        data-mode="${e(props.state.mode)}"
        data-kind="${e(props.kind)}"
      >
        <header class="work-entity-dialog-header"${editorStateAttr}>
          <h2 class="work-entity-dialog-title" id="work-entity-dialog-title" tabindex="-1">${e(title)}</h2>
          <button
            type="button"
            class="work-entity-dialog-close"
            data-action="close-work-entity-dialog"
            aria-label="Close"
            ${closeStateAttr}
          >×</button>
        </header>
        <form class="work-entity-dialog-form" data-form-kind="${e(props.kind)}"${editorStateAttr}>
          <div class="work-entity-dialog-body${props.kind === 'task' ? ' work-entity-task-content' : props.kind === 'note' ? ' work-entity-note-content' : ''}" data-dialog-scroll-key="${e(props.kind)}:${e(props.state.mode)}:${e(props.state.entity_id ?? props.state.source_id ?? '')}">
          ${sourcePicker}
          ${completionHtml}
          ${commitmentHtml}
          ${props.kind === 'task' ? renderTaskForm(props) : props.kind === 'note' ? renderNoteForm(props) : renderForm(props.definition, {
            values: props.state.values,
            errors: props.state.errors,
            refPicker: props.ref_picker === true,
            projectRefPicker: props.kind === 'project' && props.ref_picker === true,
          })}
          ${submitError}
          ${props.state.mode === 'edit' && props.history_html
            ? props.kind === 'note' ? `<details class="work-entity-note-secondary"><summary>Activity timeline</summary>${props.history_html}</details>`
              : `<section class="work-entity-dialog-history" aria-label="What has happened to this ${e(spec.singular_label.toLowerCase())}">${props.history_html}</section>`
            : ''}
          ${props.duplicate?.from ? `<p class="work-entity-note-meta" role="status">${props.state.mode === 'create' ? `New ${e(props.kind)} draft from ${e(props.duplicate.from)}. Review the Source and details before saving.` : `Copied from ${e(props.duplicate.from)}.`}</p>` : ''}
          </div><footer class="work-entity-dialog-actions">
            ${props.kind === 'task' && props.state.mode === 'edit' && props.duplicate?.can_duplicate ? `<button type="button" class="work-entity-dialog-cancel" data-action="duplicate-work-entity"${props.state.submitting || props.duplicate.busy ? ' disabled' : ''}>${props.duplicate.busy ? 'Opening copy…' : 'Duplicate task'}</button>` : ''}
            <button
              type="button"
              class="work-entity-dialog-cancel"
              data-action="${props.kind === 'task' && props.state.mode === 'edit' && props.task_view ? 'return-task-reader' : props.kind === 'note' && props.state.mode === 'edit' && props.note_view ? 'return-note-reader'
                : props.kind === 'commitment' && props.state.mode === 'edit' && props.commitment_view ? 'return-commitment-reader' : 'close-work-entity-dialog'}"
              ${closeStateAttr}
            >${e((props.kind === 'task' && props.state.mode === 'edit' && props.task_view || props.kind === 'note' && props.state.mode === 'edit' && props.note_view
                || props.kind === 'commitment' && props.state.mode === 'edit' && props.commitment_view) ? 'Cancel' : props.close_label ?? 'Cancel')}</button>
            <button
              type="button"
              class="work-entity-dialog-submit"
              data-action="submit-work-entity-dialog"${submitStateAttr}
            >${e(submitLabel)}</button>
          </footer>
        </form>
        ${discardGuard}
      </div>
    </div>
  `;
};

const TASK_MAIN_FIELDS = ['title', 'body', 'priority', 'due_at', 'event_deadline_minutes'];

const renderNoteForm = (props: WorkEntityDialogProps): string => {
  const main = ['title', 'body'].flatMap(name => props.definition.fields.filter(field => field.name === name));
  const details = props.definition.fields.filter(field => field.name !== 'title' && field.name !== 'body');
  const open = props.note_details_open === true || details.some(field => {
    const value = props.state.values[field.name] ?? field.default;
    return !field.hidden && (props.state.errors[field.name] !== undefined || field.required && (value == null || value === ''));
  });
  const options = { values: props.state.values, errors: props.state.errors, refPicker: props.ref_picker === true, projectRefPicker: props.ref_picker === true };
  return `<div class="form-renderer-form work-entity-note-form" data-form-kind="note" data-note-details-open="${open}">
    ${main.map(field => renderField(field.name === 'body' ? { ...field, label: 'Note text' } : field, options)).join('')}
    ${details.some(field => !field.hidden) ? `<button type="button" class="work-entity-task-details-toggle" data-action="toggle-note-details"
      aria-expanded="${open}"${props.state.submitting ? ' disabled' : ''}>${open ? 'Fewer details' : 'More details'}</button>` : ''}
    ${details.map(field => renderField(field, options)).join('')}
  </div>`;
};

const renderTaskForm = (props: WorkEntityDialogProps): string => {
  const fields = props.definition.fields;
  const main = TASK_MAIN_FIELDS.flatMap(name => fields.filter(field => field.name === name));
  const checklist = fields.find(field => field.name === 'checklist_steps' && field.origin === 'canonical');
  const details = fields.filter(field => !TASK_MAIN_FIELDS.includes(field.name) && field.name !== 'repeat_frequency'
    && field.name !== 'repeat_mode' && field !== checklist);
  const task = props.task_view?.entity;
  const frequency = props.state.values.repeat_frequency ?? 'none';
  const repeatMode = props.state.values.repeat_mode ?? 'on_schedule';
  const repeat = fields.some(field => field.name === 'repeat_frequency') ? `
    <div class="work-entity-task-repeat-form">
      <label>Repeat
        <select class="form-renderer-select" aria-label="Repeat" data-form-field="repeat_frequency" data-form-type="enum">
          <option value="none"${frequency === 'none' ? ' selected' : ''}>Does not repeat</option>
          ${SCHEDULE_REPEAT_CHOICES.filter(([value]) => value === 'weekly' || value === 'monthly')
            .map(([value, label]) => `<option value="${e(value)}"${value === frequency ? ' selected' : ''}>${e(label)}</option>`).join('')}
        </select>
      </label>
      <div data-task-repeat-options${frequency === 'none' ? ' hidden' : ''}>
        <label>Create the next task
          <select class="form-renderer-select" aria-label="Create the next task" data-form-field="repeat_mode" data-form-type="enum">
            <option value="on_schedule"${repeatMode === 'on_schedule' ? ' selected' : ''}>On schedule</option>
            <option value="after_completion"${repeatMode === 'after_completion' ? ' selected' : ''}>After completion or skip</option>
          </select>
        </label>
        <p class="work-entity-task-date-hint">The first due date sets the repeat day and time.</p>
        <p class="work-entity-task-date-hint" data-task-repeat-monthly${frequency === 'monthly' ? '' : ' hidden'}>Months without the selected day are skipped.</p>
      </div>
    </div>` : '';
  // Keep every row in the same form scope. Collapsing details must preserve
  // their values, including source extensions and reference pickers, on Save.
  const detailsOpen = props.task_details_open === true || details.some(field => {
    const value = props.state.values[field.name] ?? field.default;
    return !field.hidden && (props.state.errors[field.name] !== undefined
      || (field.required && (value == null || value === '')));
  });
  const options = { values: props.state.values, errors: props.state.errors, refPicker: props.ref_picker === true, projectRefPicker: props.ref_picker === true,
    taskRefPicker: props.ref_picker === true };
  return `<div class="form-renderer-form work-entity-task-form" data-form-kind="task" data-task-details-open="${detailsOpen}">
    ${main.map(field => renderField(field.name === 'body' ? { ...field, label: 'Notes' }
      : field.name === 'due_at' ? { ...field, label: 'Due date' } : field, options)).join('')}
    <div class="work-entity-task-date-tools">
      ${renderTaskDueActions({ actionAttr: 'data-action', prefix: 'work-entity-task-due',
        hasDue: props.state.values.due_at != null && props.state.values.due_at !== '',
        disabled: props.state.submitting === true })}
      <p class="work-entity-task-date-hint">Today and Tomorrow keep an existing time. Times use your device’s time zone.</p>
      ${fields.some(field => field.name === 'event_deadline_minutes') ? '<p class="work-entity-task-date-hint">For a deadline that follows the event, enter minutes and leave the fixed due date blank.</p>' : ''}
      ${task?.event_deadline ? '<p class="work-entity-task-date-hint">Editing the due date sets a fixed deadline.</p>' : ''}
      ${task?.repeat_series ? '<p class="work-entity-task-date-hint">Date edits apply to this occurrence.</p>' : ''}
    </div>
    ${repeat}
    ${checklist ? renderTaskChecklistForm(props.state.values.checklist_steps,
      !!task?.repeat_series && task.repeat_series.head_task_id === task.id, props.state.submitting === true,
      props.state.errors.checklist_steps) : ''}
    ${details.some(field => !field.hidden) ? `<button type="button" class="work-entity-task-details-toggle"
      data-action="toggle-work-entity-task-details" aria-expanded="${detailsOpen}"${props.state.submitting ? ' disabled' : ''}>${detailsOpen ? 'Fewer details' : 'More details'}</button>` : ''}
    ${details.map(field => renderField(field.name === 'blocks_task' ? { ...field, label: 'Depends on' } : field, options)).join('')}
  </div>`;
};

const renderCreateSourcePicker = (
  selected_source_id: string,
  sources: readonly SourceDropdownOption[],
  kind: WorkEntityKind,
): string => {
  const writable = sources.filter(
    (s) => s.source_kind !== 'sentinel' && s.write_capable,
  );
  if (writable.length === 0) {
    return `
      <div class="work-entity-dialog-source-readonly" role="status">
        <strong>No write-capable Source for ${e(kind)}.</strong> Connect a Source in Settings before creating ${e(kind)}s.
      </div>
    `;
  }
  if (writable.length === 1) {
    // Single-Source case: render a static label rather than a
    // pointless one-option dropdown.
    const only = writable[0];
    return `
      <div class="work-entity-dialog-source-static">
        <span class="work-entity-dialog-source-label">Source</span>
        <span class="work-entity-dialog-source-value" data-source-id="${e(only.id)}">${e(only.label)}</span>
      </div>
    `;
  }
  const options = writable
    .map((s) => {
      const sel = s.id === selected_source_id ? ' selected' : '';
      return `<option value="${e(s.id)}" data-source-kind="${e(s.source_kind)}"${sel}>${e(s.label)}</option>`;
    })
    .join('');
  return `
    <div class="work-entity-dialog-source-picker">
      <label class="work-entity-dialog-source-label" for="work-entity-dialog-source-select">Source</label>
      <select
        id="work-entity-dialog-source-select"
        class="work-entity-dialog-source-select"
        data-action="select-create-source"
        aria-label="Source"
      >${options}</select>
    </div>
  `;
};

const renderEditSourceLabel = (
  source_id: string,
  sources: readonly SourceDropdownOption[],
): string => {
  const found = sources.find((s) => s.id === source_id);
  const label = found?.label ?? source_id;
  return `
    <div class="work-entity-dialog-source-static" data-source-id="${e(source_id)}">
      <span class="work-entity-dialog-source-label">Source</span>
      <span class="work-entity-dialog-source-value">${e(label)}</span>
    </div>
  `;
};
