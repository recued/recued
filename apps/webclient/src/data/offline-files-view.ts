import { e } from '@recued/ui-shared';
import { offlineCopyTime, type OfflineRow } from './offline-copy-view.js';
import type { OfflineFileSummary } from './offline-file-store.js';

const exactSize = (size: number): string => `${size.toLocaleString()} ${size === 1 ? 'byte' : 'bytes'}`;
const fileSize = (size: number): string => {
  if (size < 1024) return exactSize(size);
  const mib = size >= 1024 ** 2;
  return `${(size / (mib ? 1024 ** 2 : 1024)).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${mib ? 'MiB' : 'KiB'}`;
};

export const fileRows = (copies: OfflineFileSummary[]): OfflineRow[] => {
  const seen = new Set<string>(), repeated = new Set<string>();
  const short = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  // Two copies of one file kept within the same minute show the second.
  const same = (copy: { filename: string; savedAt: number }) => `${short.format(copy.savedAt)} ${copy.filename}`;
  for (const copy of copies) {
    if (seen.has(same(copy))) repeated.add(same(copy));
    seen.add(same(copy));
  }
  const precise = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
  return copies.sort((a, b) => b.savedAt - a.savedAt || a.filename.localeCompare(b.filename))
    .map(({ id, filename, size, savedAt }) => {
      const date = (repeated.has(same({ filename, savedAt })) ? precise : short).format(savedAt);
      const meta = `${fileSize(size)} · Saved ${date}`;
      return { id, title: filename, meta, search: `${filename} ${meta}` };
    });
};

export const fileDetails = (copy: OfflineFileSummary): string => `
  <h2 tabindex="-1">${e(copy.filename)}</h2>
  <p class="offline-saved">${e(exactSize(copy.size))} · Saved ${offlineCopyTime(copy.savedAt)}</p>
  <div data-offline-file-content></div>`;
