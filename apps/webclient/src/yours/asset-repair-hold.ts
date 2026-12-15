import {
  YOURS_REPAIR_NOTE_LIMIT, type FileAttachmentSelection, type YoursAssetDamageReport,
  type YoursAssetRepairHold, type YoursCommand, type YoursCommandResult, type YoursKitReservationPart,
} from '@recued/contracts';
import { createFilePickerDialog, openExistingFilePicker, type ChatFileListCaller } from '../chat/existing-file-picker.js';
import type { FilePreviewCallers } from '../files/file-preview.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export type RepairPhotoPicker = FilePreviewCallers & { list: ChatFileListCaller };

export const createDamageFields = (doc: Document, options: {
  choosePart?: boolean;
  targets: readonly YoursKitReservationPart[];
  files?: RepairPhotoPicker;
  signal: AbortSignal;
  changed(): void;
}) => {
  const fields = doc.createElement('fieldset');
  fields.className = 'file-options';
  const targetLabel = doc.createElement('label');
  targetLabel.textContent = 'Damaged item';
  const select = doc.createElement('select');
  targetLabel.append(select);
  targetLabel.hidden = !options.choosePart;
  const descriptionLabel = doc.createElement('label');
  descriptionLabel.textContent = 'Describe the damage';
  const description = doc.createElement('textarea');
  description.rows = 3;
  description.maxLength = YOURS_REPAIR_NOTE_LIMIT;
  descriptionLabel.append(description);
  fields.append(targetLabel, descriptionLabel);
  let targets: readonly YoursKitReservationPart[] = [];
  let photo: FileAttachmentSelection | undefined;

  const setTargets = (next: readonly YoursKitReservationPart[]) => {
    const previous = select.value;
    targets = next;
    const placeholder = doc.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Choose an item';
    select.replaceChildren(placeholder, ...targets.map(asset => {
      const option = doc.createElement('option');
      option.value = asset.id;
      option.textContent = asset.name;
      return option;
    }));
    select.value = targets.some(item => item.id === previous) ? previous : (targets.length === 1 ? targets[0]!.id : '');
  };
  setTargets(options.targets);
  select.addEventListener('change', options.changed);
  description.addEventListener('input', options.changed);

  if (options.files) {
    const files = options.files;
    const choose = doc.createElement('button');
    choose.type = 'button';
    choose.textContent = 'Choose photo from Files';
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
    const target = targets.find(asset => asset.id === select.value);
    const note = description.value.trim();
    if (!target || !note) return;
    return { asset_id: target.id, asset_created_at: target.created_at, description: note,
      ...(photo ? { photo: { file_id: photo.file_id, selection_revision: photo.selection_revision } } : {}) };
  };
  return { fields, description, read, setTargets };
};

export const openAssetRepairDialog = (doc: Document, options: {
  asset: YoursKitReservationPart;
  files?: RepairPhotoPicker;
  loanId?: string;
  hold?: YoursAssetRepairHold;
  signal: AbortSignal;
  save(input: YoursCommand): Promise<YoursCommandResult>;
}): Promise<YoursCommandResult | null> => {
  const { asset, hold, loanId } = options;
  const ui = createFilePickerDialog<YoursCommandResult>(doc, hold ? 'Return to service' : 'Report damage', options.signal);
  const name = doc.createElement('strong');
  name.textContent = asset.name;
  const explanation = doc.createElement('p');
  explanation.textContent = hold ? 'Record what you checked before putting this item back into service.'
    : 'A repair hold pauses new reservations and checkouts. You can review existing reservations after saving.';
  const recheck = doc.createElement('textarea');
  recheck.rows = 3;
  recheck.maxLength = YOURS_REPAIR_NOTE_LIMIT;
  recheck.addEventListener('input', () => paint());
  const recheckLabel = doc.createElement('label');
  recheckLabel.textContent = 'Recheck notes';
  recheckLabel.append(recheck);
  const returnLabel = doc.createElement('label');
  const returnItem = doc.createElement('input');
  returnItem.type = 'checkbox';
  returnItem.checked = !!loanId;
  returnItem.addEventListener('change', () => paint());
  returnLabel.append(returnItem, 'Also record the loan return');
  returnLabel.hidden = !loanId || !!hold;

  let busy = false;
  let request: YoursCommand | undefined;
  const damage = hold ? undefined : createDamageFields(doc, {
    targets: [asset], files: options.files, signal: options.signal, changed: () => paint(),
  });
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  status.hidden = true;
  const save = doc.createElement('button');
  save.type = 'button';
  const paint = () => {
    const locked = busy || request !== undefined;
    if (damage) damage.fields.disabled = locked;
    recheck.disabled = returnItem.disabled = locked;
    save.disabled = busy || (!request && (hold ? !recheck.value.trim() : !damage?.read()));
    save.textContent = busy ? 'Saving…' : request ? 'Retry save' : hold ? 'Save recheck and clear hold'
      : loanId && returnItem.checked ? 'Return and pause lending' : 'Save repair hold';
    ui.cancel.disabled = busy;
  };
  const submit = async () => {
    if (save.disabled || !ui.alive()) return;
    if (!request && hold) {
      request = { action: 'asset.repair.recheck', asset_id: asset.id, asset_created_at: asset.created_at,
        hold_id: hold.id, note: recheck.value.trim() };
    } else if (!request) {
      const input = damage?.read();
      if (!input) return;
      const repair = { ...input, request_id: globalThis.crypto.randomUUID() };
      request = loanId && returnItem.checked ? { action: 'asset.return', id: asset.id, loan_id: loanId, repair }
        : { action: 'asset.repair.report', ...repair };
    }
    if (!request) return;
    busy = true;
    status.hidden = true;
    paint();
    try {
      const saved = await options.save(request);
      if (ui.alive()) ui.close(saved);
    } catch (cause) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(cause);
      if (!failure.connectionCaused && failure.code !== null) request = undefined;
      status.textContent = request ? `${failure.copy} Retry to check whether the change was saved.` : failure.copy;
      status.hidden = false;
      status.focus();
    } finally {
      busy = false;
      if (ui.alive()) paint();
    }
  };
  save.addEventListener('click', () => { void submit(); });
  ui.body.append(name, explanation, damage?.fields ?? recheckLabel, returnLabel, status);
  ui.actions.append(save);
  paint();
  ui.show();
  if (ui.alive()) (damage?.description ?? recheck).focus();
  return ui.result;
};
