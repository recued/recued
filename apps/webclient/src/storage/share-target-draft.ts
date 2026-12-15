import { runIndexedDbStoreRequest } from './indexed-db-key-value.js';

const STORE = 'draft';
const SLOT = 'pending';

export interface ShareDestination {
  readonly scope: string;
  readonly label: string;
}

/** One slot per kind and app scope, shared by the worker and the webclient. */
export const createShareTargetDraftStore = <Draft extends { readonly id: string }>(
  name: string, missingDraft: string,
) => {
  const open = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
    request.onsuccess = () => { resolve(request.result); };
    request.onerror = () => { reject(request.error); };
  });
  const withDb = async <T>(operate: (db: IDBDatabase) => Promise<T>): Promise<T> => {
    const db = await open();
    try {
      return await operate(db);
    } finally {
      db.close();
    }
  };

  // A stale tab must never replace or erase a newer share. Check the slot
  // in the same transaction that writes it.
  const change = <T>(operate: (store: IDBObjectStore, current?: Draft) => T): Promise<T> =>
    withDb(db => new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = store.get(SLOT);
      let result: T;
      request.onsuccess = () => {
        try {
          result = operate(store, request.result as Draft | undefined);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.onabort = () => { reject(tx.error ?? new Error('Shared draft storage did not commit.')); };
      tx.oncomplete = () => { resolve(result); };
    }));

  return {
    lockName: name,
    read: () => withDb(db => runIndexedDbStoreRequest<Draft | undefined>(
      db, STORE, 'readonly', store => store.get(SLOT),
    )),
    stage: (input: Omit<Draft, 'id'>) => change((store, current) => {
      if (current) return { id: current.id, occupied: true };
      const id = crypto.randomUUID();
      store.add({ ...input, id }, SLOT);
      return { id, occupied: false };
    }),
    update: (id: string, update: (current: Draft) => Draft) => change((store, current) => {
      if (current?.id !== id) throw new Error(missingDraft);
      const next = update(current);
      if (next !== current) store.put(next, SLOT);
      return next;
    }),
    discard: (id: string) => change((store, current) => {
      if (current?.id === id) store.delete(SLOT);
    }),
    clear: () => new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => { resolve(); };
      request.onerror = () => { reject(request.error); };
    }),
  };
};
