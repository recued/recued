import { filePreviewKind } from '@recued/contracts';
import { e, renderActionIcon, clientTimeHtml } from '@recued/ui-shared';
import { previewText } from '../files/file-preview.js';
import { serializeShellRoute } from '../shell/route.js';
import type { OfflineCopyFile } from '../storage/offline-copy-store.js';

export const OFFLINE_CALENDAR_SEGMENT = 'offline-calendar';
export const offlineCalendarHref = (id?: string): string =>
  id === undefined ? serializeShellRoute('data', OFFLINE_CALENDAR_SEGMENT)
    : serializeShellRoute('data', OFFLINE_CALENDAR_SEGMENT, id);

export const OFFLINE_FILES_SEGMENT = 'offline-files';
export const offlineFilesHref = (id?: string): string =>
  id === undefined ? serializeShellRoute('data', OFFLINE_FILES_SEGMENT)
    : serializeShellRoute('data', OFFLINE_FILES_SEGMENT, id);

export const offlineCopyTime = (savedAt: number): string => {
  return clientTimeHtml(savedAt);
};

export interface OfflineRow {
  id: string;
  title: string;
  meta: string;
  location?: string;
  attachment?: string;
  status?: string;
  group?: string;
  search: string;
  distinction?: string;
}

export const mountOfflineFileContent = (host: HTMLElement, file: OfflineCopyFile): (() => void) => {
  const doc = host.ownerDocument;
  const urls: string[] = [];
  const download = doc.createElement('a');
  download.className = 'data-button';
  download.href = URL.createObjectURL(new Blob([file.bytes], { type: 'application/octet-stream' }));
  urls.push(download.href);
  download.download = file.filename;
  download.innerHTML = renderActionIcon('download');
  const name = doc.createElement('span');
  name.textContent = `Download ${file.filename}`;
  download.append(name);
  host.append(download);
  const kind = filePreviewKind(file.mimeType, file.filename);
  const dispose = () => urls.forEach(url => URL.revokeObjectURL(url));
  if (kind !== 'image' && kind !== 'text') return dispose;

  const preview = doc.createElement('details');
  const label = doc.createElement('summary');
  label.textContent = 'Preview saved file';
  preview.append(label);
  preview.addEventListener('toggle', () => {
    if (!preview.open || preview.children.length > 1 || !preview.isConnected) return;
    if (kind === 'image') {
      const image = doc.createElement('img');
      image.alt = file.filename;
      image.src = URL.createObjectURL(new Blob([file.bytes], { type: file.mimeType }));
      urls.push(image.src);
      preview.append(image);
    } else {
      const text = doc.createElement('pre');
      // Bound the on-screen read. The download still has the full file.
      text.textContent = previewText(new Uint8Array(file.bytes, 0, Math.min(file.bytes.byteLength, 400_004))).text;
      preview.append(text);
    }
  });
  host.append(preview);
  return dispose;
};
