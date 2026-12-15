import { createOfflineCopyStore, type OfflineCopyStore, type OfflineCopySummary } from '../storage/offline-copy-store.js';

export interface OfflineFileSummary extends OfflineCopySummary {
  readonly filename: string;
  readonly size: number;
  readonly selectionRevision: string;
}

export type OfflineFileStore = OfflineCopyStore<OfflineFileSummary>;

export const createOfflineFileStore = (factory: IDBFactory, app: URL, scope: string): OfflineFileStore =>
  createOfflineCopyStore<OfflineFileSummary>(factory, app, 'files', scope);
