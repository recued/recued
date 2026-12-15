import type { MailAttachmentVersionRequest, MailAttachmentVersionResult } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export type MailAttachmentVersionCaller = (input: MailAttachmentVersionRequest) => Promise<MailAttachmentVersionResult>;

export const versionNeedsReview = (cause: unknown): boolean => {
  const code = classifyRpcError(cause).code;
  return code === 'resource_changed' || code === 'file_not_found' || code === 'not_found';
};

export const openMailAttachmentVersionReview = (
  doc: Document,
  review: Extract<MailAttachmentVersionResult, { action: 'review' }>,
  saveVersion: () => Promise<MailAttachmentVersionResult>,
  signal: AbortSignal,
): Promise<'saved' | 'stale' | null> => {
  const dialog = createFilePickerDialog<'saved'>(doc, 'Review new version', signal);
  const details = doc.createElement('dl');
  for (const [label, file] of [['Email attachment', review.attachment], ['Current library file', review.destination]] as const) {
    const term = doc.createElement('dt');
    term.textContent = label;
    const description = doc.createElement('dd');
    description.textContent = `${file.filename} · ${file.size.toLocaleString()} bytes`;
    details.append(term, description);
  }
  const description = doc.createElement('p');
  description.textContent = 'The attachment becomes the current version. The previous copy moves into version history.';
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  dialog.body.append(details, description, error);
  const save = doc.createElement('button');
  save.type = 'button';
  save.textContent = 'Save new version';
  dialog.actions.append(save);
  let saving = false;
  let needsReview = false;
  save.addEventListener('click', async () => {
    if (saving || needsReview || !dialog.alive()) return;
    saving = true;
    save.textContent = 'Saving…';
    save.setAttribute('aria-disabled', 'true');
    dialog.cancel.disabled = true;
    error.hidden = true;
    try {
      const result = await saveVersion();
      if (result.action !== 'save' || result.record_id !== review.destination.file_id || !/^[a-f0-9]{64}$/.test(result.version_key)) {
        throw new Error('The new version could not be confirmed. Try again to check it.');
      }
      dialog.close('saved');
    } catch (cause) {
      if (!dialog.alive()) return;
      needsReview = versionNeedsReview(cause);
      error.textContent = needsReview
        ? 'The attachment or library file changed. Close this review and choose the current files again.'
        : humanizeRpcError(cause);
      error.hidden = false;
      dialog.cancel.disabled = false;
      save.textContent = needsReview ? 'Save new version' : 'Try again';
      if (needsReview) dialog.cancel.focus();
      else save.removeAttribute('aria-disabled');
    } finally { saving = false; }
  });
  dialog.show();
  dialog.cancel.focus();
  return dialog.result.then(result => result ?? (needsReview ? 'stale' : null));
};
