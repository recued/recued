import { yoursFieldError } from './yours-field-errors.js';
import { assetDocumentDetails, type Asset, type AssetAddEvidenceCommand, type AssetEvidence, type FileAttachmentSelection, type Link } from '@recued/contracts';
import type { FilePreviewTarget } from '../files/file-preview.js';
import { yoursChoice, yoursEmpty, yoursNode } from './yours-view.js';

export const mountAssetEvidenceEditor = (host: HTMLFormElement, asset: Asset, group: 'readings' | 'observations', field: string, links: readonly Link[], changed: () => void,
  readMetadata?: (id: string) => Promise<FileAttachmentSelection>, isCurrent: () => boolean = () => host.isConnected) => {
  const observed = asset[group][field]; if (!observed) throw new Error('Record the observation before adding evidence');
  const attached = links.filter(file => file.role === 'attachment' && file.to_collection === 'file');
  yoursNode(host, 'p', '', 'Cite the version of the file that supports this observation.');
  const choice = yoursChoice(host, 'Supporting file', 'evidence-file', [['', 'Choose an attached file'], ...attached.map(file => [file._id, assetDocumentDetails(asset, file.to_id).purpose ?? 'Attached file · loading name…'] as [string, string])], '', changed);
  choice.required = true;
  if (!attached.length) yoursEmpty(host, 'Attach a supporting file to this asset first.');
  if (attached.length && !readMetadata) yoursEmpty(host, 'File details are unavailable here. Open Files to review the supporting document.');
  const open = yoursNode(host, 'a', '', 'Open this asset’s files'); open.href = `#yours/asset/${encodeURIComponent(asset.id)}/view/files`;
  const selections = new Map<string, FileAttachmentSelection>();
  for (const file of attached) {
    const option = [...choice.options].find(option => option.value === file._id)!; option.disabled = true;
    const status = yoursNode(host, 'div', 'yours-muted'); status.hidden = true; status.setAttribute('role', 'status'); let pending = false;
    const load = async () => {
      if (!readMetadata || pending || !isCurrent()) return;
      pending = true; option.disabled = true; status.hidden = true; status.replaceChildren();
      try {
        const metadata = await readMetadata(file.to_id);
        if (isCurrent() && option.isConnected) {
          selections.set(file._id, metadata);
          option.textContent = metadata.filename;
          option.disabled = false;
        }
      } catch {
        if (!isCurrent() || !option.isConnected) return;
        status.hidden = false;
        option.textContent = `${assetDocumentDetails(asset, file.to_id).purpose ?? 'Attached file'} · details unavailable`;
        yoursNode(status, 'p', '', 'Read the file’s name before choosing it as evidence.');
        const button = yoursNode(status, 'button', '', 'Retry file name'); button.type = 'button'; button.addEventListener('click', () => { void load(); });
      } finally { pending = false; }
    };
    void load();
  }
  return { read(): AssetAddEvidenceCommand {
    const file = attached.find(file => file._id === choice.value);
    const metadata = file && selections.get(file._id);
    if (!file || !metadata || choice.selectedOptions[0]?.disabled) yoursFieldError(choice, 'Choose an attached file whose details can be read');
    const path = `${group}.${field}` as const;
    return { action: 'asset.add_evidence', id: asset.id, path, expected: { value: observed, source: asset.field_sources[path] ?? null },
      attachment_id: file._id, evidence: { collection: 'file', id: file.to_id }, selection_revision: metadata.selection_revision };
  } };
};

export const mountAssetEvidenceReview = (host: HTMLElement, options: {
  asset: Asset;
  group: 'readings' | 'observations';
  field: string;
  cited: AssetEvidence;
  links: readonly Link[];
  submit: HTMLButtonElement;
  readMetadata: (id: string) => Promise<FileAttachmentSelection>;
  preview: (target: FilePreviewTarget) => Promise<void>;
  isCurrent: () => boolean;
}) => {
  const { asset, group, field, cited, links, submit, readMetadata, preview, isCurrent } = options;
  const path = `${group}.${field}` as const;
  const observed = asset[group][field];
  if (!observed) throw new Error('This observation is no longer available.');

  const status = yoursNode(host, 'p', 'yours-muted'); status.setAttribute('role', 'status');
  const versions = yoursNode(host, 'div', 'yours-list');
  const retry = yoursNode(host, 'button', '', 'Retry file details'); retry.type = 'button'; retry.hidden = true;
  let confirmation: AssetAddEvidenceCommand | undefined;

  const showVersion = (title: string, file: FileAttachmentSelection | undefined) => {
    const row = yoursNode(versions, 'section', 'yours-source');
    yoursNode(row, 'h3', '', title);
    if (!file) { yoursNode(row, 'p', 'yours-muted', 'File details unavailable.'); return; }
    yoursNode(row, 'p', '', file.filename);
    const open = yoursNode(row, 'button', '', `Open ${title.toLowerCase()}`); open.type = 'button';
    open.addEventListener('click', () => { void preview({
      record_id: file.file_id, selection_revision: file.selection_revision, filename: file.filename,
    }); });
  };

  const load = async () => {
    confirmation = undefined; submit.disabled = true; submit.hidden = true; retry.disabled = true;
    status.textContent = 'Loading document versions…';
    const resolve = (id: string) => readMetadata(id).catch(() => undefined);
    const original = resolve(cited.id);
    const sourceId = cited.file_version?.source_id;
    const currentFile = sourceId
      ? (sourceId === cited.id ? original : resolve(sourceId))
      : original.then(file => file?.source_file_id && file.source_file_id !== cited.id ? resolve(file.source_file_id) : file);
    const [previous, current] = await Promise.all([original, currentFile]);
    if (!isCurrent()) return;
    versions.replaceChildren();
    retry.disabled = false;
    retry.hidden = !!current && (!cited.file_version || !!previous);
    if (retry.hidden && host.ownerDocument.activeElement === retry) status.focus();

    const sameVersion = !!cited.file_version && previous?.library_version_key === cited.file_version.key
      && current?.library_version_key === cited.file_version.key;
    if (cited.file_version) showVersion('Cited version', previous);
    else if (previous && previous.file_id !== current?.file_id) showVersion('Previously referenced file', previous);
    if (!sameVersion) showVersion('Current version', current);

    const attached = current && links.find(link => link.role === 'attachment' && link.to_collection === 'file'
      && (link.to_id === current.file_id || link.to_id === cited.id));
    status.textContent = !cited.file_version ? 'Version unconfirmed.'
      : sameVersion ? 'The cited version is current.' : !current ? 'The current version is unavailable.'
      : previous ? 'The current file differs from the cited version.' : 'The cited version is unavailable.';
    if (!current || sameVersion) return;
    if (!attached) {
      yoursNode(versions, 'p', 'yours-muted', 'Attach the file to this asset to confirm its current version.');
      return;
    }
    confirmation = { action: 'asset.add_evidence', id: asset.id, path,
      expected: { value: observed, source: asset.field_sources[path] ?? null },
      attachment_id: attached._id, evidence: { collection: 'file', id: current.file_id },
      selection_revision: current.selection_revision, replace_evidence: cited };
    submit.hidden = false; submit.disabled = false;
  };
  status.tabIndex = -1;
  retry.addEventListener('click', () => { void load(); });
  void load();
  return { read: () => confirmation };
};
