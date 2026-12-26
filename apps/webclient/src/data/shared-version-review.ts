import type { FileLibraryVersionHistory } from '@recued/contracts';
import { createFileVersionCompareDialog, type FileVersionCompareCallers } from './file-version-compare-dialog.js';

export interface SharedVersionReviewCallers extends FileVersionCompareCallers {
  versions(input: { record_id: string }): Promise<FileLibraryVersionHistory | undefined>;
}

/** Open only the version the guest received and the current library version.
 * Intervening drafts must never stand in for a missing copy. */
export const createSharedVersionReview = (doc: Document, callers?: SharedVersionReviewCallers) => {
  const dialog = createFileVersionCompareDialog(doc, callers);
  return {
    dispose: dialog.dispose,
    async open(record_id: string, version_key: string, current: () => boolean, restore: () => void) {
      if (!callers || !current()) return;
      const history = await callers.versions({ record_id });
      if (!current()) return;
      const earlier = history?.older.find(item => item.version_key === version_key);
      if (!history || history.current.file_id !== record_id || !earlier?.content_hash || !history.current_content_hash)
        throw new Error('The shared version is no longer available for comparison. Reopen the link list.');
      dialog.open(record_id, { ...history, older: [earlier] }, current, restore);
    },
  };
};
