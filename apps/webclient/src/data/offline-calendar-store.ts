import type { CalendarEventDetails } from '@recued/contracts';
import {
  createOfflineCopyStore, type OfflineCopyFile, type OfflineCopyStore, type OfflineCopySummary,
} from '../storage/offline-copy-store.js';

export type OfflineCalendarEvent = Pick<
  CalendarEventDetails,
  'summary' | 'start_at' | 'end_at' | 'timezone' | 'is_all_day' | 'location' | 'description' | 'description_truncated' | 'status'
>;

export type OfflineCalendarFile = OfflineCopyFile;

export interface OfflineCalendarSummary extends OfflineCopySummary {
  /** Absent on older copies whose attachment is known only when opened. */
  readonly attachmentName?: string | null;
  readonly event: OfflineCalendarEvent;
}

export type OfflineCalendarCopy = OfflineCalendarSummary & { readonly file?: OfflineCalendarFile };
export type OfflineCalendarStore = OfflineCopyStore<OfflineCalendarSummary>;

export const createOfflineCalendarStore = (factory: IDBFactory, app: URL, scope: string): OfflineCalendarStore => {
  const store = createOfflineCopyStore<OfflineCalendarSummary>(factory, app, 'calendar', scope);
  return {
    ...store,
    save: (copy, baseline, signal) => store.save({
      ...copy, attachmentName: copy.file?.filename ?? null,
    }, baseline, signal),
    list: async () => (await store.list()).sort((a, b) => a.event.start_at - b.event.start_at || a.id.localeCompare(b.id)),
  };
};
