import type { FileLifecycleMutation, FileLifecyclePreview, FileOlderVersionScope, FileVersionUpdateTarget } from '@recued/contracts';
import { serializeChatAnswerAddress, serializeChatSessionAddress, serializeShellRoute } from '../shell/route.js';

export interface FileLifecyclePanelState {
  fileId: string;
  preview?: FileLifecyclePreview;
  busy: boolean;
  operation?: FileLifecycleMutation['action'] | 'rename' | 'upload-version' | 'restore-version' | 'review-deletion';
  rename?: { value: string; original: string; revision?: string };
  error?: string;
  confirmDelete?: boolean;
  historyOpen?: boolean;
  updateMode?: 'choose' | FileVersionUpdateTarget['mode'];
  progress?: { sent: number; total: number };
  versionDelete?: { scope: FileOlderVersionScope; preview?: FileLifecyclePreview };
}
const escape = (value: string): string => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export const renderFileLifecyclePanel = (state: FileLifecyclePanelState, actionAttr: string, canRename = false, caps?: {
  upload: boolean; restore: boolean; preview: boolean; download: boolean; downloadLinks?: boolean; compareVersions?: boolean;
  requestVersion?: boolean; checkOriginal?: boolean;
}): string => {
  const p = state.preview;
  const history = p?.version_history;
  const impact = state.versionDelete ? state.versionDelete.preview : p;
  const disabled = state.busy ? ' disabled aria-busy="true"' : '';
  const button = (action: string, label: string, unavailable = false, versionId?: string): string =>
    `<button type="button" class="data-button" ${actionAttr}="${action}"${versionId ? ` data-file-version-id="${escape(versionId)}"` : ''}${disabled}${unavailable && !state.busy ? ' disabled' : ''}>${label}</button>`;
  const showVersions = history && !state.rename && !state.confirmDelete && !state.versionDelete && !p?.deleted;
  const requestVersion = caps?.requestVersion && p?.can_request_version;
  const checkOriginal = caps?.checkOriginal && p?.can_check_original;
  const uploading = state.operation === 'upload-version';
  const picking = state.updateMode === 'add_version' || state.updateMode === 'replace_current';
  const progress = state.progress;
  const count = impact?.version_count;
  const versionDelete = state.versionDelete;
  const reviewedVersionId = versionDelete?.scope.kind === 'version' ? versionDelete.scope.version_id : undefined;
  const reviewedVersion = history?.older.find(version => version.file_id === reviewedVersionId);
  const uploadControls = !state.updateMode
    ? button('file-update-open', 'Update file')
    : `<div class="data-file-version-update" role="group" aria-label="Update file">
      ${state.updateMode === 'choose' ? `<p>Choose what happens to the current copy.</p>
        ${caps?.upload ? `${button('file-update-add', 'Add new version')} ${button('file-update-replace', 'Replace current')}` : ''}
        ${requestVersion ? button('file-update-request-version', 'Request a new version') : ''}
        ${checkOriginal ? button('file-update-check-original', 'Check original') : ''}` : `
        <p>${state.updateMode === 'add_version' ? 'The current copy will move into version history.'
          : 'The upload will replace the current library copy. Chat attachments keep their exact copies. Versions shared in an active file set stay in version history.'}</p>
        ${uploading ? `<p role="status">${progress && progress.sent < progress.total
          ? `Uploading ${Math.floor(progress.sent / progress.total * 100)}%` : 'Saving file…'}</p>`
          : picking ? `<label>Choose file to upload <input class="data-input" type="file" ${actionAttr}="file-update-input" /></label>` : ''}`}
      ${uploading ? (progress && progress.sent < progress.total
        ? `<button type="button" class="data-button" ${actionAttr}="file-update-cancel-upload">Cancel upload</button>` : '')
        : button('file-update-cancel', 'Cancel update')}
    </div>`;
  const versions = showVersions && history ? `<div class="data-file-versions">
    ${caps?.upload || requestVersion || checkOriginal ? uploadControls : ''}
    ${!state.updateMode ? `<button type="button" class="data-button" ${actionAttr}="file-version-history" aria-expanded="${state.historyOpen === true}"${disabled}>Version history</button>` : ''}
    ${caps?.downloadLinks && !state.updateMode ? button('file-download-links', 'Download links') : ''}
    ${state.historyOpen && !state.updateMode ? `<div role="region" aria-label="Version history">
      <p>Current · ${escape(history.current.filename)}</p>
      ${caps?.compareVersions && history.older.some(version => version.content_hash) ? button('file-compare-versions', 'Compare versions') : ''}
      ${history.older.length ? `<ul>${history.older.map(version => {
        const date = new Date(version.saved_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        return `<li><details data-file-version-details="${escape(version.file_id)}">
          <summary>${escape(version.filename)} · ${escape(date)}${version.can_restore ? '' : ' · Retained for reference'}</summary>
          ${caps?.preview ? button('file-version-preview', 'Preview', false, version.file_id) : ''}
          ${caps?.download ? button('file-version-download', 'Download', false, version.file_id) : ''}
          ${caps?.restore && version.can_restore ? button('file-version-restore', 'Restore this version', false, version.file_id) : ''}
          ${button('file-version-delete', 'Delete this version', false, version.file_id)}
        </details></li>`;
      }).join('')}</ul>` : '<p>No older versions.</p>'}
    </div>` : ''}
  </div>` : '';
  return `<section data-file-lifecycle role="region" aria-label="File management" aria-busy="${state.busy}" tabindex="-1">
    <h3>File management</h3>
    ${state.error ? `<p role="alert">${escape(state.error)}</p>` : ''}
    ${requestVersion && p?.version_arrived && showVersions ? `<p role="status">A new version of this file has arrived.</p>
      <p>${button('file-update-request-version', 'Look at the new version')}</p>` : ''}
    ${!p ? `<p>${state.busy ? 'Checking where this file is used…' : 'Recued cannot tell where this file is used.'}</p>${button('file-usage', 'Retry')}` : `
      ${impact ? `<p>${impact.message_count} ${impact.message_count === 1 ? 'message' : 'messages'} in ${impact.conversation_count} ${impact.conversation_count === 1 ? 'conversation' : 'conversations'} · ${impact.queued_count} queued · ${impact.delivery_count} pending deliveries</p>
      ${impact.usages.length ? `<ul>${impact.usages.map(u => `<li><a href="${escape(u.message_id
        ? serializeChatAnswerAddress({ sessionId: u.session_id, messageId: u.message_id })
        : serializeChatSessionAddress({ sessionId: u.session_id }))}">${u.message_id ? 'Open message' : 'Open conversation'}</a>${u.turn_id ? ` · ${escape(u.state)}` : ''}</li>`).join('')}</ul>` : ''}
      ${impact.usages_truncated ? '<p>Showing the first 100 uses. The counts and deletion include every use.</p>' : ''}
      ${impact.held_by?.length ? `<p>${versionDelete ? 'These notes use the selected versions.' : 'Also used outside your conversations. Deleting the file leaves each without it:'}</p>
      <ul data-file-held-by aria-label="Where used">${impact.held_by.map(held => `<li>${held.note_id
        ? `<a href="${escape(serializeShellRoute('data', 'note', held.note_id))}">${escape(held.label)}</a>`
        : escape(held.label)}</li>`).join('')}</ul>` : ''}
      ${impact.retained_as_evidence && (state.confirmDelete || versionDelete)
        ? '<p>Permanent deletion makes citations to these versions unavailable in Yours.</p>' : ''}
      ${impact.retained_for_mail && (state.confirmDelete || versionDelete)
        ? '<p>Drafts that use these versions will need a replacement attachment.</p>' : ''}
      ${impact.project_attachment_count && (state.confirmDelete || versionDelete)
        ? `<p>Permanent deletion makes ${impact.project_attachment_count} project attachment${impact.project_attachment_count === 1 ? '' : 's'} unavailable.</p>` : ''}
      ${impact.note_attachment_count && (state.confirmDelete || versionDelete)
        ? `<p>Permanent deletion makes ${impact.note_attachment_count} note attachment${impact.note_attachment_count === 1 ? '' : 's'} unavailable.</p>` : ''}
      ${impact.task_completion_attachment_count && (state.confirmDelete || versionDelete)
        ? `<p>Permanent deletion makes the file unavailable in ${impact.task_completion_attachment_count} task completion${impact.task_completion_attachment_count === 1 ? '' : 's'}.</p>` : ''}
      ${impact.document_checklist_attachment_count && (state.confirmDelete || versionDelete)
        ? `<p>Permanent deletion makes the file unavailable in ${impact.document_checklist_attachment_count} checklist item${impact.document_checklist_attachment_count === 1 ? '' : 's'}.</p>` : ''}
      ${impact.in_use ? '<p role="status">File currently in use. Permanent deletion is available after the active operation finishes.</p>' : ''}` : '<p role="status">Checking impact for the selected versions…</p>'}
      ${state.rename ? `<div data-file-rename>
        <p>Current name: ${escape(p.filename)}</p>
        <label>Filename <input class="data-input" type="text" maxlength="255" ${actionAttr}="file-rename-input" value="${escape(state.rename.value)}"${state.busy ? ' disabled' : ''} /></label>
        <p>Changes the saved file’s name. Existing chat attachments keep their recorded names.</p>
        ${button('file-rename-save', state.operation === 'rename' ? 'Saving…' : 'Save name', !p.can_rename || !state.rename.revision || !state.rename.value.trim() || state.rename.value.normalize('NFC').trim() === p.filename)}
        ${button('file-rename-cancel', 'Cancel')}
      </div>` : canRename && p.can_rename && !state.updateMode && !state.confirmDelete && !versionDelete ? button('file-rename', 'Rename') : ''}
      ${versions}
      ${state.rename || state.updateMode ? '' : p.deleted ? '<p>File deleted for good. The messages about it are still there.</p>' : versionDelete ? `
        ${impact ? `<p>Permanently delete ${reviewedVersion ? `“${escape(reviewedVersion.filename)}”` : count === 1 ? 'one older version' : `${count} older versions`}? Affected chats will show “File deleted”.</p>
          ${button('file-version-delete-confirm', 'Permanently delete selected versions', impact.in_use)}` : ''}
        ${button('file-delete-cancel', 'Cancel deletion')}` : state.confirmDelete ? `
        <p>Permanently delete this file and its retained attachment versions? Conversations will show “File deleted”. Queued messages needing it will fail. Copies already sent to Messenger remain there.</p>
        ${history?.older.length ? button('file-version-delete-older', 'Review deleting all older versions') : ''}
        ${button('file-delete-confirm', history?.older.length ? 'Delete file and all versions' : 'Yes, delete it for good', p.in_use)}
        ${button('file-delete-cancel', 'Keep file')}` : `
        <p>Archive moves the file to archived files and keeps its attachments available. Permanent deletion removes those attachments too.</p>
        ${!p.archived ? button('file-archive', 'Archive') : `<p>Archived from the file library.</p>
          ${p.can_restore === true ? button('file-restore', state.operation === 'restore' ? 'Restoring…' : 'Restore to library')
            : `<p>${p.can_restore === undefined ? 'Update the server to restore archived files.' : 'This file can no longer be restored to the library.'}</p>`}`}
        ${button('file-delete', 'Permanently delete', p.in_use && !history?.older.length)}`}
      ${state.updateMode ? '' : button('file-usage', 'Check again')}`}
  </section>`;
};
