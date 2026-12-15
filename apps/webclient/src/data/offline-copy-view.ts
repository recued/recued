import { filePreviewKind } from '@recued/contracts';
import { e } from '@recued/ui-shared';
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
  const time = new Date(savedAt);
  return `<time datetime="${e(time.toISOString())}">${e(time.toLocaleString())}</time>`;
};

export const OFFLINE_COPY_VIEW_STYLES = `
  .offline-copies { box-sizing:border-box; margin-inline:auto; width:min(100%, 760px);
    padding:clamp(16px, 4vw, 32px); overflow-wrap:anywhere; }
  .offline-copies h1 { margin:0 0 12px; }
  .offline-copies nav { display:flex; flex-wrap:wrap; gap:12px; margin-bottom:16px; }
  .offline-copies ul { list-style:none; padding:0; display:grid; gap:10px; }
  .offline-copies li, .offline-copies article { border:1px solid var(--border);
    border-radius:var(--wc-radius, 10px); padding:16px; background:var(--surface); }
  .offline-copies :is(h2,h3) { margin:0 0 8px; }
  .offline-copies li p { margin:4px 0 0; }
  .offline-copies dl { display:grid; gap:10px; }
  .offline-copies dt { font-weight:600; }
  .offline-copies dd { margin:0; }
  .offline-copies .offline-calendar-description { white-space:pre-wrap; }
  .offline-copies [data-offline-file-content] { margin-block:16px; }
  .offline-copies .offline-copy-actions { display:flex; flex-wrap:wrap; gap:8px; }
  .offline-copies .data-button:disabled { cursor:default; opacity:.6; }
  .offline-copies [hidden] { display:none !important; }
  .offline-copies summary { cursor:pointer; min-height:44px; align-content:center; }
  .offline-copies .data-button {
    display:inline-flex; align-items:center; min-height:44px; padding:6px 12px;
    border:1px solid var(--border); border-radius:var(--wc-radius, 9px);
    background:var(--surface); color:var(--fg); font:inherit; text-decoration:none; cursor:pointer;
  }
  .offline-copies :is(a,button,summary):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  .offline-copies img { display:block; max-width:100%; object-fit:contain; }
  .offline-copies pre { white-space:pre-wrap; overflow-wrap:anywhere; }
`;

export const mountOfflineFileContent = (host: HTMLElement, file: OfflineCopyFile): (() => void) => {
  const doc = host.ownerDocument;
  const urls: string[] = [];
  const download = doc.createElement('a');
  download.className = 'data-button';
  download.href = URL.createObjectURL(new Blob([file.bytes], { type: 'application/octet-stream' }));
  urls.push(download.href);
  download.download = file.filename;
  download.textContent = `Download ${file.filename}`;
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
