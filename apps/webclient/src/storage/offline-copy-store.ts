import { runIndexedDbStoreRequest } from '../storage/indexed-db-key-value.js';

const STORE = 'copies';
const SCOPE_INDEX = 'scope';
const CLEAR_GENERATION = 'clear-generation';

export class OfflineCopyChangedError extends Error {
  constructor(message = 'This offline copy changed in another tab. Reopen it and try again.') {
    super(message);
  }
}

export interface OfflineCopyFile {
  readonly filename: string;
  readonly mimeType: string;
  readonly bytes: ArrayBuffer;
}

export interface OfflineCopySummary {
  readonly id: string;
  readonly revision: string;
  readonly savedAt: number;
}

type Copy<Summary> = Summary & { readonly file?: OfflineCopyFile };
type SaveBaseline<Summary> = {
  readonly clearGeneration: string | undefined;
  readonly copy: Copy<Summary> | undefined;
};

export interface OfflineCopyStore<Summary extends OfflineCopySummary> {
  list(): Promise<Summary[]>;
  count(): Promise<number>;
  read(id: string): Promise<Copy<Summary> | undefined>;
  prepare(id: string): Promise<SaveBaseline<Summary>>;
  save(copy: Copy<Summary>, baseline: SaveBaseline<Summary>, signal: AbortSignal): Promise<void>;
  remove(copy: OfflineCopySummary): Promise<void>;
}

type CopyKind = 'calendar' | 'files';

/** User-selected copies have their own storage. Connection caches and pairing
 * credentials have independent lifetimes. */
const withDatabase = async <T>(
  factory: IDBFactory, app: URL, kind: CopyKind, action: (db: IDBDatabase) => Promise<T>,
): Promise<T> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(`recued-offline-${kind}:${app.pathname}`, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE).createIndex(SCOPE_INDEX, 'scope');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await action(db);
  } finally {
    db.close();
  }
};

/** Advance the generation in the same transaction as the clear so a save
 * waiting on a file transfer cannot put an old copy back. */
export const clearOfflineCopies = (factory: IDBFactory, app: URL, kind: CopyKind): Promise<void> =>
  withDatabase(factory, app, kind, async db => {
    const generation = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    await runIndexedDbStoreRequest(db, STORE, 'readwrite', store => {
      store.clear();
      return store.put(generation, CLEAR_GENERATION);
    });
  });

export const createOfflineCopyStore = <Summary extends OfflineCopySummary>(
  factory: IDBFactory, app: URL, kind: CopyKind, scope: string,
): OfflineCopyStore<Summary> => {
  type ScopedCopy = Summary & { readonly scope: string };
  const keyFor = (id: string): IDBValidKey => [scope, id];
  // Keep the bytes out of the scope index so listing copies only reads metadata.
  const fileKeyFor = (id: string): IDBValidKey => [scope, id, 'file'];
  const database = <T>(work: (db: IDBDatabase) => Promise<T>) => withDatabase(factory, app, kind, work);
  const prepare = (id: string): Promise<SaveBaseline<Summary>> => database(async db => {
    let generation!: IDBRequest<string | undefined>;
    let summary!: IDBRequest<ScopedCopy | undefined>;
    const file = await runIndexedDbStoreRequest<OfflineCopyFile | undefined>(db, STORE, 'readonly', store => {
      generation = store.get(CLEAR_GENERATION);
      summary = store.get(keyFor(id));
      return store.get(fileKeyFor(id));
    });
    const copy = summary.result;
    return { clearGeneration: generation.result, copy: copy && { ...copy, ...(file ? { file } : {}) } };
  });
  const change = (
    id: string, revision: string | undefined, update: (store: IDBObjectStore, key: IDBValidKey) => void,
    save?: { baseline: SaveBaseline<Summary>; signal: AbortSignal },
  ): Promise<void> => database(db => new Promise<void>((resolve, reject) => {
    save?.signal.throwIfAborted();
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const key = keyFor(id);
    let failure: unknown;
    const abort = (): void => {
      try { tx.abort(); } catch { /* The transaction already finished. */ }
    };
    const clean = () => save?.signal.removeEventListener('abort', abort);
    tx.oncomplete = () => { clean(); resolve(); };
    tx.onabort = () => {
      clean();
      reject(failure ?? save?.signal.reason ?? tx.error ?? new Error('The offline copy could not be changed.'));
    };
    save?.signal.addEventListener('abort', abort, { once: true });
    const checkCopy = (): void => {
      const request = store.get(key) as IDBRequest<ScopedCopy | undefined>;
      request.onsuccess = () => {
        if (request.result?.revision !== revision) {
          failure = new OfflineCopyChangedError();
          abort();
          return;
        }
        try { update(store, key); }
        catch (error) { failure = error; abort(); }
      };
    };
    if (!save) {
      checkCopy();
      return;
    }
    const generation = store.get(CLEAR_GENERATION) as IDBRequest<string | undefined>;
    generation.onsuccess = () => {
      if (generation.result !== save.baseline.clearGeneration) {
        failure = new OfflineCopyChangedError('This browser was cleared. Reopen the original to save it again.');
        abort();
      } else {
        checkCopy();
      }
    };
  }));

  return {
    list: () => database(db => runIndexedDbStoreRequest<ScopedCopy[]>(
      db, STORE, 'readonly', store => store.index(SCOPE_INDEX).getAll(scope),
    )),
    count: () => database(db => runIndexedDbStoreRequest(
      db, STORE, 'readonly', store => store.index(SCOPE_INDEX).count(scope),
    )),
    read: async id => (await prepare(id)).copy,
    prepare,
    save: (copy, baseline, signal) => change(copy.id, baseline.copy?.revision, (store, key) => {
      const { file, ...summary } = copy;
      store.put({ ...summary, scope }, key);
      if (file) store.put(file, fileKeyFor(copy.id));
      else store.delete(fileKeyFor(copy.id));
    }, { baseline, signal }),
    remove: copy => change(copy.id, copy.revision, (store, key) => {
      store.delete(key);
      store.delete(fileKeyFor(copy.id));
    }),
  };
};
