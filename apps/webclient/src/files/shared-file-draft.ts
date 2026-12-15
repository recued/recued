import { createShareTargetDraftStore, type ShareDestination } from '../storage/share-target-draft.js';

export const SHARED_FILE_MAX_MIB = 64;
export const SHARED_FILE_MAX_BYTES = SHARED_FILE_MAX_MIB * 1024 * 1024;
export const SHARED_FILE_HASH_PREFIX = '#data/files/share/';

export type SharedFileProblem = 'invalid' | 'too-large' | 'storage';
export type SharedFileLaunch =
  | { readonly id: string; readonly occupied: boolean }
  | { readonly problem: SharedFileProblem };

export const parseSharedFileLaunch = (hash: string): SharedFileLaunch | undefined => {
  if (!hash.startsWith(SHARED_FILE_HASH_PREFIX)) return;
  const [id, state, ...rest] = hash.slice(SHARED_FILE_HASH_PREFIX.length).split('/');
  if (rest.length || id === undefined) return;
  if (state === undefined && (id === 'invalid' || id === 'too-large' || id === 'storage')) return { problem: id };
  if (/^[0-9a-f-]{36}$/.test(id) && (state === undefined || state === 'occupied')) {
    return { id, occupied: state === 'occupied' };
  }
};

export type SharedFileDestination = ShareDestination;

export interface SharedFileDraft {
  readonly id: string;
  readonly file: File;
  readonly destination?: SharedFileDestination;
  readonly upload?: { readonly id: string; readonly finalizing: boolean };
}

export interface SharedFileStore {
  readonly lockName: string;
  read(): Promise<SharedFileDraft | undefined>;
  stage(file: File): Promise<{ id: string; occupied: boolean }>;
  checkpoint(draft: SharedFileDraft): Promise<void>;
  discard(id: string): Promise<void>;
  clear(): Promise<void>;
}

export const createSharedFileStore = (appScope: URL): SharedFileStore => {
  const { stage, update, ...store } = createShareTargetDraftStore<SharedFileDraft>(
    'recued-shared-file:' + appScope.pathname, 'This shared file is no longer waiting.',
  );
  return {
    ...store,
    stage: file => stage({ file }),
    checkpoint: async draft => { await update(draft.id, () => draft); },
  };
};
