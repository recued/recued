import type { BookingIntakeSummary, ReceptionRecordOpenResult } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { openFilePreview, type FilePreviewCallers } from '../files/file-preview.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export const openBookingIntakeResponse = (
  doc: Document,
  intake: BookingIntakeSummary,
  read: (recordId: string) => Promise<ReceptionRecordOpenResult>,
  signal: AbortSignal,
  files?: FilePreviewCallers,
) => {
  const recordId = intake.response_id;
  if (!recordId) return Promise.resolve();
  const ui = createFilePickerDialog<void>(doc, intake.form_name, signal);
  ui.cancel.textContent = 'Close';
  const reload = doc.createElement('button');
  reload.type = 'button';
  reload.textContent = 'Try again';
  reload.hidden = true;
  const load = async (): Promise<void> => {
    reload.hidden = true;
    ui.body.innerHTML = '<p role="status">Opening response…</p>';
    try {
      const result = await read(recordId);
      if (!ui.alive()) return;
      if (result.record.record_id !== recordId) throw new Error('This intake response changed. Reopen the booking.');
      ui.body.innerHTML = result.answers.length
        ? `<dl>${result.answers.map(answer => `<dt><strong>${e(answer.label)}</strong></dt><dd>${e(answer.value)}</dd>`).join('')}</dl>`
        : '<p>The visitor submitted the form without answers.</p>';
      if (files && result.attachment) {
        const attachment = result.attachment;
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = `Preview ${attachment.filename}`;
        button.addEventListener('click', () => { void openFilePreview(doc, {
          record_id: attachment.file_id, filename: attachment.filename, selection_revision: attachment.selection_revision,
        }, files, ui.signal); });
        ui.body.append(button);
      }
    } catch (error) {
      if (!ui.alive()) return;
      ui.body.innerHTML = `<p role="alert">${e(humanizeRpcError(error))}</p>`;
      reload.hidden = false;
    }
  };
  reload.addEventListener('click', () => void load());
  ui.show();
  ui.actions.append(reload);
  void load();
  return ui.result;
};
