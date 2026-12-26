import { assetDocumentDetails, filePreviewKind, type Asset, type FileAttachmentSelection, type Link, type YoursCommandResult } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { openFilePreview, renderFilePreviewBody, type FilePreviewCallers } from '../files/file-preview.js';
import { assetObservationFieldName, observationTime } from './asset-observation-editor.js';
import { yoursNode as node } from './yours-view.js';

export type FileInfo = FileAttachmentSelection;
export type Selection = { link: Link; file: FileInfo };

export function evidenceButton(parent: HTMLElement, label: string, action: () => void) {
  const control = node(parent, 'button', '', label);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

export function versionLabel(file: FileInfo) {
  const size = file.size < 1024 ? file.size + ' B' : file.size < 1024 * 1024
    ? (file.size / 1024).toFixed(1) + ' KB' : (file.size / (1024 * 1024)).toFixed(1) + ' MB';
  return [file.version_saved_at !== undefined ? observationTime(file.version_saved_at) : undefined, size].filter(Boolean).join(' · ');
}

export function citedFileLabel(asset: Asset, file: FileInfo) {
  const details = assetDocumentDetails(asset, file.source_file_id ?? file.file_id);
  return [details.purpose, details.revision && 'Rev ' + details.revision, file.filename, versionLabel(file)].filter(Boolean).join(' · ');
}

export function fileContext(host: HTMLElement, asset: Asset, record: string, file?: FileInfo) {
  const { purpose, applies_to, revision } = assetDocumentDetails(asset, record);
  const description = node(host, 'div', 'evidence-description');
  node(description, 'strong', '', purpose || file?.filename || 'Attached file');
  const details = [purpose && file?.filename, revision && 'Rev ' + revision].filter(Boolean);
  if (details.length) node(description, 'span', '', details.join(' · '));
  if (applies_to) node(description, 'span', '', 'Applies to ' + applies_to);
  if (file) node(description, 'small', 'yours-muted', versionLabel(file));
}

// Don't fetch file contents when listing attachments. Inline only a bounded
// preview of the selected file or an explicitly opened version comparison.
export async function showVersion(parent: HTMLElement, title: string, file: FileInfo, files: FilePreviewCallers,
  signal: AbortSignal, changed: () => void) {
  const doc = parent.ownerDocument;
  const target = { record_id: file.file_id, filename: file.filename, selection_revision: file.selection_revision };
  const section = node(parent, 'section', 'evidence-version');
  node(section, 'h4', '', title);
  node(section, 'strong', '', file.filename);
  node(section, 'small', 'yours-muted', versionLabel(file));
  const status = node(section, 'p', 'yours-muted');
  status.setAttribute('role', 'status');
  const body = node(section, 'div', 'evidence-preview');
  evidenceButton(section, 'Open ' + title.toLowerCase(), () => { void openFilePreview(doc, target, files, signal); });
  const kind = filePreviewKind(file.mime_type, file.filename);
  if (!(kind === 'text' || kind === 'image') || file.size > 2 * 1024 * 1024) return;
  status.textContent = 'Loading preview…';
  const active = () => !signal.aborted && section.isConnected;
  const failure = (error: unknown) => {
    if (!active()) return;
    const { code } = classifyRpcError(error);
    if (code === 'file_selection_changed' || code === 'resource_changed' || code === 'file_not_found') {
      changed(); return;
    }
    body.replaceChildren();
    status.textContent = 'Inline preview unavailable. Open the file to check it.';
  };
  await renderFilePreviewBody({
    doc, body, signal, isCurrent: active, compact: true, onFailure: failure,
    status: text => { if (active()) status.textContent = text; },
    urlFor: (bytes, mime) => {
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
      signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
      return url;
    },
  }, target, { preview: async args => {
    const result = await files.preview(args);
    if (result.record_id !== file.file_id || result.selection_revision !== file.selection_revision
      || result.filename !== file.filename || (result.content && result.content.kind !== kind)) {
      if (active()) changed();
      throw new Error('The preview no longer matches this version.');
    }
    return result;
  } }).catch(failure);
}

export function evidenceReceipt(host: HTMLElement, asset: Asset, result: NonNullable<YoursCommandResult['evidence_resolution']>,
  metadata: (id: string) => Promise<FileInfo>, files: FilePreviewCallers | undefined, signal: AbortSignal) {
  if (result.status === 'stopped') {
    node(host, 'p', '', 'The delayed request can no longer change the evidence. Choose a file again when ready.');
    return;
  }
  const [group, field] = result.path.split('.') as ['readings' | 'observations', string];
  const observation = asset[group][field];
  node(host, 'strong', '', assetObservationFieldName(field) + ' · ' + observationTime(result.as_of));
  const current = observation?.as_of === result.as_of && observation.evidence.some(row => row.collection === 'file' && row.id === result.version_id);
  if (!current) node(host, 'p', '', 'This receipt is for an earlier save. Check the current observation separately.');
  const label = node(host, 'span', 'yours-muted', 'Loading cited version…');
  if (!files) { label.textContent = 'File details unavailable.'; return; }
  void metadata(result.version_id).then(file => {
    if (!label.isConnected || signal.aborted) return;
    label.textContent = citedFileLabel(asset, file);
    evidenceButton(host, 'Open cited version', () => { void openFilePreview(host.ownerDocument, {
      record_id: file.file_id, selection_revision: file.selection_revision, filename: file.filename,
    }, files, signal); });
  }, () => { label.textContent = 'The saved file version is unavailable.'; });
}
