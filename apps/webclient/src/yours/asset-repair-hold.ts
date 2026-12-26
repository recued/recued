import {
  YOURS_REPAIR_NOTE_LIMIT, type FileAttachmentSelection, type YoursAssetDamageReport,
  type YoursKitReservationPart,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { openExistingFilePicker, type ChatFileListCaller } from '../chat/existing-file-picker.js';
import type { FilePreviewCallers } from '../files/file-preview.js';

export type RepairPhotoPicker = FilePreviewCallers & { list: ChatFileListCaller };

export const createDamageFields = (doc: Document, options: {
  target: YoursKitReservationPart;
  files?: RepairPhotoPicker;
  signal: AbortSignal;
  showIcon?: boolean;
  changed(): void;
}) => {
  const fields = doc.createElement('fieldset');
  fields.className = 'file-options';
  const descriptionLabel = doc.createElement('label');
  descriptionLabel.textContent = 'Describe the damage';
  const description = doc.createElement('textarea');
  description.rows = 3;
  description.maxLength = YOURS_REPAIR_NOTE_LIMIT;
  descriptionLabel.append(description);
  fields.append(descriptionLabel);
  let photo: FileAttachmentSelection | undefined;

  description.addEventListener('input', options.changed);

  if (options.files) {
    const files = options.files;
    const choose = doc.createElement('button');
    choose.type = 'button';
    choose.textContent = 'Choose photo from Files';
    if (options.showIcon) choose.insertAdjacentHTML('afterbegin', renderIcon('attach', undefined, { decorative: true, size: 19 }));
    const remove = doc.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove photo';
    remove.hidden = true;
    const filename = doc.createElement('span');
    filename.setAttribute('role', 'status');
    const images: ChatFileListCaller = async args => {
      const page = await files.list(args);
      return { ...page, files: page.files.filter(file => file.mime_type.startsWith('image/')) };
    };
    choose.addEventListener('click', async () => {
      const selected = await openExistingFilePicker(doc, images, [], options.signal, undefined, files,
        { single: true, title: 'Choose a damage photo' });
      if (!fields.isConnected || !selected?.[0]) return;
      photo = selected[0];
      filename.textContent = photo.filename;
      remove.hidden = false;
      options.changed();
      choose.focus();
    });
    remove.addEventListener('click', () => {
      photo = undefined;
      filename.textContent = '';
      remove.hidden = true;
      options.changed();
      choose.focus();
    });
    const actions = doc.createElement('div');
    actions.className = 'file-actions';
    actions.append(choose, remove, filename);
    fields.append(actions);
  }

  const read = (): Omit<YoursAssetDamageReport, 'request_id'> | undefined => {
    const { target } = options;
    const note = description.value.trim();
    if (!note) return;
    return { asset_id: target.id, asset_created_at: target.created_at, description: note,
      ...(photo ? { photo: { file_id: photo.file_id, selection_revision: photo.selection_revision } } : {}) };
  };
  return { fields, description, read, get photo() { return photo; } };
};
