import { dueDayIso, reminderEventLeadText, taskEventDeadlineIssue, type WorkEntity } from '@recued/contracts';
import { e } from '../template.js';
import { renderTaskNotes } from './task-notes.js';
import { renderTaskDueActions } from '../task-due.js';
import type { NoteRelatedRecordView, WorkEntityDuplicateView } from './note-reader.js';
import { renderReaderCopyFallback, type WorkReaderCopyView } from './reader-copy.js';
import { renderTaskChecklist } from './task-checklist.js';
import { renderTaskCommitmentBlocker } from './task-blockers.js';

type Task = Extract<WorkEntity, { _kind: 'task' }>;
export interface WorkEntityTaskView {
  entity: Task;
  mode: 'read' | 'edit';
  can_edit: boolean;
  opening?: boolean;
  calendar?: { available: boolean; busy?: boolean };
  scheduled_time?: boolean;
  time_worked?: boolean;
  notice?: string;
  find?: { open: boolean; query: string; can_search_everywhere?: boolean };
  navigation_html?: string;
  delete_html?: string;
  reminder_html?: string;
  reply_watch_html?: string;
  repeat_html?: string;
  can_change_checklist?: boolean;
  handoff_html?: string;
  review_duplicates?: boolean;
  review_pending_title?: boolean;
  copy?: WorkReaderCopyView;
  related?: { records: readonly NoteRelatedRecordView[]; more: boolean };
  dependency_summary?: string;
  dependency_list_uncertain?: boolean;
  ready_reminder_html?: string;
  activity_open?: boolean;
  completion_file_preview?: boolean;
  completion_page?: { loading: boolean; error?: string };
  updates_page?: { loading: boolean; error?: string };
}

export const taskDeadlineLabel = (task: Pick<Task, 'due_at'>): string => task.due_at == null ? 'No due date'
  : dueDayIso(task.due_at) !== null
    ? new Date(task.due_at).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
    : new Date(task.due_at).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

export const taskReaderWarning = (task: Pick<Task, 'pending_write' | 'deleted_at' | 'sync_state'>): string => task.pending_write ? 'A change is waiting for source confirmation.'
  : task.deleted_at != null || task.sync_state === 'tombstoned' ? 'This task was deleted at its source.'
  : task.sync_state === 'orphaned' ? 'This task’s source was removed.'
  : task.sync_state !== 'live' ? 'This source cannot be reached. The task may be out of date.' : '';

const renderCompletionEvidence = (view: WorkEntityTaskView, blocked: string): string => {
  const evidence = view.entity.completion_evidence;
  if (!evidence?.entries.length) return '';
  const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return `<section aria-label="Task completions">
    <ol class="work-entity-completion-list">${evidence.entries.map(entry => `<li>
      <time datetime="${new Date(entry.completed_at).toISOString()}">Completed ${e(timestamp.format(entry.completed_at))}</time>
      ${entry.note ? `<p class="work-entity-task-notes">${e(entry.note)}</p>` : ''}
      ${entry.file?.target && view.completion_file_preview
        ? `<button type="button" class="work-entity-dialog-cancel" data-action="open-task-completion-file"
            data-task-completion-id="${e(entry.id)}"${blocked}>${e(entry.file.filename)}</button>`
        : entry.file ? `<p>${e(entry.file.filename)}${entry.file.target ? '' : ' · Original version unavailable'}</p>` : ''}
    </li>`).join('')}</ol>
    ${evidence.next_before ? `<button type="button" class="work-entity-dialog-cancel" data-action="load-task-completion-history"${blocked}
      ${view.completion_page?.loading ? ' disabled' : ''}>${view.completion_page?.loading ? 'Loading…' : 'Show earlier completions'}</button>` : ''}
    ${view.completion_page?.error ? `<p role="alert">${e(view.completion_page.error)}</p>` : ''}
  </section>`;
};

const renderTaskUpdates = (view: WorkEntityTaskView, blocked: string): string => {
  const updates = view.entity.updates;
  if (!updates?.entries.length) return '';
  const format = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return `<section aria-label="Updates"><h3>Updates</h3>
    <ol class="work-entity-completion-list">${updates.entries.map(entry => `<li>
      <time datetime="${new Date(entry.recorded_at).toISOString()}">${e(format.format(entry.recorded_at))}</time>
      <p class="work-entity-task-notes">${e(entry.note)}</p>
      ${entry.email ? `<button type="button" class="work-entity-dialog-cancel" data-action="open-task-update-email"
        data-task-update-id="${e(entry.id)}" data-task-focus="update:${e(entry.id)}"${blocked}>Open source email${entry.email.subject ? ` · ${e(entry.email.subject)}` : ''}</button>`
        : '<p>Source email unavailable</p>'}
    </li>`).join('')}</ol>
    ${updates.next_before ? `<button type="button" class="work-entity-dialog-cancel" data-action="load-task-updates" data-task-focus="more-updates"
      ${blocked}${view.updates_page?.loading ? ' disabled' : ''}>${view.updates_page?.loading ? 'Loading…' : 'Show earlier updates'}</button>` : ''}
    ${view.updates_page?.error ? `<p role="alert">${e(view.updates_page.error)}</p>` : ''}
  </section>`;
};

/** The saved task is readable without starting a draft. Hosts own all reads,
 * source checks and writes; date shortcuts enter the existing editor. */
export const renderTaskReader = (view: WorkEntityTaskView, context: {
  source_label: string; busy?: boolean; error?: string; history_html?: string; close_label?: string;
  completion?: { can_change: boolean; notice?: string; busy?: boolean }; duplicate?: WorkEntityDuplicateView;
  inline?: boolean;
}): string => {
  const task = view.entity;
  const blocked = context.busy || view.opening ? ' aria-disabled="true" aria-busy="true"' : '';
  const skipped = task.repeat_series?.occurrence.status === 'skipped';
  const warning = skipped ? '' : taskReaderWarning(task);
  const meta = (label: string, value: string) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`;
  const records = view.related?.records.filter(record => record.kind !== 'task') ?? [];
  const dependencies = view.related?.records.filter(record => record.kind === 'task') ?? [];
  const commitments = task.commitment_blockers ?? [];
  const evidence = renderCompletionEvidence(view, blocked);
  const inline = context.inline === true;
  const closeLabel = context.close_label ?? (inline ? 'Close task' : 'Back to tasks');
  const duplicate = context.duplicate?.can_duplicate
    ? `<button type="button" class="work-entity-dialog-cancel" data-action="duplicate-work-entity"${blocked}${context.duplicate.busy ? ' disabled aria-busy="true"' : ''}>${context.duplicate.busy ? 'Opening copy…' : 'Duplicate task'}</button>`
    : '';
  const management = duplicate + (view.delete_html ?? '');
  const readerTools = view.find || view.copy
    ? `<button type="button" data-action="reader-start-top" data-task-focus="start-top">Start from top</button>
      ${view.find ? `<button type="button" data-action="task-find-open" data-task-focus="find-open" aria-expanded="${view.find.open}">Find in task</button>` : ''}
      ${view.copy ? `<button type="button" data-action="work-copy-details" data-task-focus="copy-details"${view.copy.disabled ? ' aria-disabled="true"' : ''}>${view.copy.busy === 'details' ? 'Copying…' : 'Copy task details'}</button>
        <button type="button" data-action="work-copy-link" data-task-focus="copy-link"${view.copy.disabled ? ' aria-disabled="true"' : ''}${view.copy.can_link ? '' : ' disabled'}>${view.copy.busy === 'link' ? 'Copying…' : 'Copy link'}</button>` : ''}`
    : '';
  const tools = readerTools + (inline ? management : '');
  const toolbar = tools ? `<div class="work-entity-note-display" role="group" aria-label="Task tools">${tools}</div>` : '';
  const status = `<p data-task-completion-status role="status" tabindex="-1">${e(skipped ? 'Occurrence skipped.' : context.completion?.notice ?? (task.done ? 'Task complete.' : 'Task unfinished.'))}</p>`;
  const hasDependencies = dependencies.length > 0 || commitments.length > 0;
  const dependencyStatus = hasDependencies ? `<p data-task-dependency-summary role="status">${e(view.dependency_summary ?? 'Checking dependencies…')}</p>` : '';
  const dependencyWarning = hasDependencies && view.dependency_list_uncertain ? '<p>The saved dependency list may be out of date.</p>' : '';
  const metadata = `<dl class="work-entity-task-meta">${meta('Due date', taskDeadlineLabel(task))}${meta('Priority', task.priority ? task.priority[0]!.toUpperCase() + task.priority.slice(1) : 'Not set')}${meta('Source', context.source_label)}</dl>`;
  const dueActions = view.can_edit ? `<section aria-label="Change task due date">${renderTaskDueActions({
    actionAttr: 'data-action', prefix: 'work-entity-task-due', hasDue: task.due_at != null, disabled: Boolean(context.busy || view.opening),
  })}<p class="work-entity-task-date-hint">Review and save date changes in the editor.</p></section>` : '';
  const notes = task.body ? `<section aria-label="Task notes"><h3>Notes</h3><div class="work-entity-task-notes" data-task-find-body>${renderTaskNotes(task.body)}</div></section>` : '';
  const checklist = renderTaskChecklist(task.checklist, view.can_change_checklist === true && !context.busy && !view.opening);
  const reminders = view.reminder_html ?? '';
  const repeat = view.repeat_html ?? '';
  const timing = inline && (reminders || repeat) ? `<details class="work-entity-note-secondary" data-task-section="timing">
    <summary>Timing and reminders</summary>${reminders}${repeat}
  </details>` : '';
  const body = `
      <header class="work-entity-dialog-header">
        <h2 class="work-entity-dialog-title" id="work-entity-dialog-title" data-task-find-title tabindex="-1">${e(task.title.trim() || 'Task')}</h2>
        ${inline && toolbar ? `<details class="work-entity-task-tools" data-task-section="tools"><summary>Task tools</summary>${toolbar}</details>` : ''}
        <button type="button" class="work-entity-dialog-close" data-action="close-work-entity-dialog" data-task-focus="close-task"
          aria-label="${e(inline ? closeLabel : 'Close')}"${blocked}>×</button>
      </header>
      ${inline ? '' : toolbar}
      ${view.find?.open ? `<div class="work-entity-note-find" role="search" aria-label="Find in this task">
        <input type="search" data-task-find-input data-task-focus="find-input" aria-label="Find in this task" aria-describedby="work-task-find-status" placeholder="Find in this task" value="${e(view.find.query)}" maxlength="512" autocomplete="off" autocapitalize="off" spellcheck="false">
        <div class="work-entity-note-find-controls">
          <button type="button" data-action="task-find-previous" data-task-focus="find-previous" data-task-find-step aria-label="Previous match" disabled>Previous</button>
          <button type="button" data-action="task-find-next" data-task-focus="find-next" data-task-find-step aria-label="Next match" disabled>Next</button>
          <span id="work-task-find-status" data-task-find-status role="status" aria-live="polite" aria-atomic="true">Type to find text.</span>
          <button type="button" data-action="task-find-close" data-task-focus="find-close" aria-label="Close Find">×</button>
        </div>
        ${view.find.can_search_everywhere ? `<button type="button" class="work-entity-note-find-everywhere" data-action="task-find-everywhere" data-task-focus="find-everywhere" data-task-find-everywhere${context.busy || view.opening ? ' aria-disabled="true"' : ''}${view.find.query.trim() && !context.busy && !view.opening ? '' : ' disabled'}>Search everywhere</button>` : ''}
      </div>` : ''}
      ${view.navigation_html ?? ''}
      <div class="work-entity-task-content work-entity-task-reader-content">
        ${inline ? `<div class="work-entity-task-status">${status}${dependencyStatus}</div>` : status}
        ${inline ? dependencyWarning : ''}
        ${warning ? `<p class="work-entity-note-warning" role="status">${e(warning)}</p>` : ''}
        ${view.review_pending_title ? `<button type="button" class="work-entity-dialog-cancel" data-action="review-task-pending-title" data-task-focus="review-pending-title"${blocked}>Review pending edit</button>` : ''}
        ${!view.can_edit && !warning && !skipped ? '<p class="work-entity-note-meta">This task is read-only here.</p>' : ''}
        ${inline && dueActions ? `<div class="work-entity-task-dates">${metadata}
          <details class="work-entity-task-due-choices" data-task-section="due-date"><summary>Change due date</summary>${dueActions}</details>
        </div>` : metadata}
        ${!task.done && task.event_deadline ? `<p class="work-entity-task-date-hint">${e(taskEventDeadlineIssue(task.event_deadline) ?? `Due ${reminderEventLeadText(task.event_deadline.lead_minutes)}. The deadline follows the event.`)}</p>` : ''}
        ${inline ? notes + checklist : ''}
        ${view.scheduled_time ? '<div data-task-scheduled-time hidden></div>' : ''}
        ${view.time_worked ? '<div data-task-time-worked hidden></div>' : ''}
        ${inline ? '' : checklist}
        ${renderReaderCopyFallback(view.copy, 'task')}
        ${inline ? '' : reminders}
        ${view.reply_watch_html ?? ''}
        ${inline ? '' : repeat}
        ${view.handoff_html ?? ''}
        ${view.review_duplicates ? `<button type="button" class="work-entity-dialog-cancel" data-action="task-review-duplicates" data-task-focus="review-duplicates"${blocked}>Review duplicates</button>` : ''}
        ${inline ? '' : dueActions}
        ${records.length ? `<section aria-label="Related records"><h3>Related records</h3><ul class="work-entity-note-related">${records.map(record => `<li>
          ${record.state === 'ready' ? `<button type="button" class="work-entity-dialog-cancel" data-action="open-task-related" data-task-related-key="${e(record.key)}" data-task-focus="related-${e(record.key)}" aria-label="Open ${record.kind} ${e(record.label)}"${record.opening || context.busy || view.opening ? ' disabled' : ''}>${e(record.label)}${record.opening ? ' — Opening…' : ''}</button>` : `<span>${e(record.label)}</span>`}
          <small>${record.kind === 'contact' ? 'Assigned contact' : 'Project'}${record.state === 'loading' ? ' · Loading…' : ''}</small>
          ${record.message ? `<p role="status">${e(record.message)}</p>` : ''}
          ${record.state === 'missing' || record.state === 'unavailable' ? `<button type="button" class="work-entity-dialog-cancel" data-action="retry-task-related" data-task-related-key="${e(record.key)}" data-task-focus="retry-${e(record.key)}"${context.busy || view.opening ? ' disabled' : ''}>Try again</button>` : ''}
        </li>`).join('')}</ul></section>` : ''}
        ${hasDependencies ? `<details class="work-entity-note-secondary" data-task-section="dependencies"${inline ? '' : ' open'}><summary>Depends on</summary>
          ${inline ? '' : dependencyStatus + dependencyWarning}
          <ul class="work-entity-note-related">${dependencies.map(record => `<li>
            ${record.state === 'ready' || record.can_open ? `<button type="button" class="work-entity-dialog-cancel" data-action="open-task-related" data-task-related-key="${e(record.key)}" data-task-focus="related-${e(record.key)}" aria-label="Open task ${e(record.label)}"${record.state !== 'ready' || record.opening || context.busy || view.opening ? ' aria-disabled="true" aria-busy="true"' : ''}>${e(record.label)}${record.opening ? ' — Opening…' : ''}</button>` : `<span>${e(record.label)}</span>`}
            <small>${e(record.state === 'loading' ? 'Checking status…' : record.task ? [record.task.source,
              record.task.pending ? 'Change awaiting confirmation' : !record.task.current ? 'Status unconfirmed' : record.task.done ? 'Completed' : 'Open'].filter(Boolean).join(' · ') : 'Status unavailable')}</small>
            ${record.message ? `<p role="status">${e(record.message)}</p>` : ''}
            ${record.state === 'missing' || record.state === 'unavailable' ? `<button type="button" class="work-entity-dialog-cancel" data-action="retry-task-related" data-task-related-key="${e(record.key)}" data-task-focus="retry-${e(record.key)}"${context.busy || view.opening ? ' disabled' : ''}>Try again</button>` : ''}
          </li>`).join('')}${commitments.map(blocker => renderTaskCommitmentBlocker(blocker, true)).join('')}</ul>
          ${view.related?.more ? '<button type="button" class="work-entity-dialog-cancel" data-action="more-task-related" data-task-focus="more-dependencies">More dependencies</button>' : ''}
          <button type="button" class="work-entity-dialog-cancel" data-action="refresh-task-dependencies" data-task-focus="refresh-dependencies"${context.busy || view.opening || dependencies.some(record => record.state === 'loading' || record.opening) ? ' aria-disabled="true" aria-busy="true"' : ''}>Check dependencies again</button>
          ${view.ready_reminder_html ?? ''}
        </details>` : ''}
        ${inline ? timing : notes}
        ${renderTaskUpdates(view, blocked)}
        ${evidence || context.history_html ? `<details class="work-entity-note-secondary" data-task-section="activity"${view.activity_open ? ' open' : ''}>
          <summary>Activity timeline</summary>${evidence}${context.history_html ?? ''}</details>` : ''}
        ${context.error ? `<div class="work-entity-dialog-submit-error" role="alert" tabindex="-1">${e(context.error)}</div>` : ''}
        ${view.notice ? `<p data-task-notice role="status" tabindex="-1">${e(view.notice)}</p>` : ''}
      </div>
      <footer class="work-entity-dialog-actions">
        ${view.copy?.notice ? `<p class="work-entity-note-notice" data-work-copy-notice role="${view.copy.notice.kind === 'error' ? 'alert' : 'status'}">${e(view.copy.notice.text)}</p>` : ''}
        ${inline ? '' : `<button type="button" class="work-entity-dialog-cancel" data-action="close-work-entity-dialog"${blocked}>${e(closeLabel)}</button>${management}`}
        ${view.calendar?.available ? `<button type="button" class="work-entity-dialog-cancel" data-action="schedule-task-calendar" data-task-focus="schedule"${blocked}${view.calendar.busy ? ' disabled aria-busy="true"' : ''}>${view.calendar.busy ? 'Checking task…' : 'Schedule time'}</button>` : ''}
        ${view.can_edit ? `<button type="button" class="work-entity-dialog-cancel" data-action="edit-task"${blocked}>${view.opening ? 'Opening…' : 'Edit'}</button>` : ''}
        ${context.completion?.can_change && !task.done && !skipped && task.completion_evidence
          ? `<button type="button" class="work-entity-dialog-cancel" data-action="complete-task-with-evidence"${blocked}>Complete with evidence</button>` : ''}
        ${context.completion?.can_change ? `<button type="button" class="work-entity-dialog-submit" data-action="${task.done ? 'reopen' : 'complete'}-work-entity-task"${blocked}>${context.completion.busy ? (task.done ? 'Reopening…' : 'Completing…') : task.done ? 'Reopen' : 'Complete'}</button>` : ''}
      </footer>
  `;
  const identity = `aria-labelledby="work-entity-dialog-title" data-kind="task" data-mode="read" data-task-id="${e(task.id)}"`;
  if (inline) {
    return `<section class="work-entity-dialog work-entity-task-reader work-entity-reader--inline" ${identity}>${body}</section>`;
  }
  return `<div class="work-entity-dialog-backdrop" data-action="close-work-entity-dialog-on-backdrop" data-mode="read">
    <div class="work-entity-dialog work-entity-task-reader" role="dialog" aria-modal="true" ${identity}>${body}</div>
  </div>`;
};
