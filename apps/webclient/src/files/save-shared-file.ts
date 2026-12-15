import { Upload } from '@recued/ui-shared';
import type { SharedFileDestination, SharedFileDraft, SharedFileStore } from './shared-file-draft.js';

export interface SharedFileActions {
  readonly store: SharedFileStore;
  destination(): SharedFileDestination;
  save(id: string, onProgress: (progress: Upload.UploadProgress) => void): Promise<string>;
  discard(id: string): Promise<void>;
}

export const createSharedFileActions = (opts: {
  store: SharedFileStore;
  locks: LockManager;
  destination: () => SharedFileDestination;
  assertDestination: () => Promise<void>;
  callers: Upload.UploadCallers;
  connect: Upload.UploadConnectFactory;
}): SharedFileActions => {
  const { store, locks, callers, assertDestination } = opts;
  return {
    store,
    destination: opts.destination,
    discard: async id => await locks.request(store.lockName, () => store.discard(id)),
    save: async (id, onProgress) => await locks.request(store.lockName, async () => {
      let draft = await store.read();
      if (draft?.id !== id) throw new Error('This shared file is no longer waiting.');

      const destination = opts.destination();
      if (draft.destination && draft.destination.scope !== destination.scope) {
        throw new Error(`Switch to ${draft.destination.label} to retry this save.`);
      }
      await assertDestination();
      if (!draft.destination) {
        draft = { ...draft, destination };
        await store.checkpoint(draft);
      }

      const initial = draft;
      const checkpoint = async (upload: NonNullable<SharedFileDraft['upload']>): Promise<void> => {
        await store.checkpoint({ ...initial, upload });
      };
      const finalize: Upload.UploadCallers['finalize'] = async req => {
        await assertDestination();
        // Commit the upload ID before the RPC can create a durable Files record.
        await checkpoint({ id: req.upload_id, finalizing: true });
        const result = await callers.finalize(req);
        if (result.status === 'gone') {
          throw new Error('The server could not confirm this save. Check Files on that server before sharing it again.');
        }
        if (result.status === 'pending') await checkpoint({ id: req.upload_id, finalizing: false });
        return result;
      };

      if (initial.upload?.finalizing) {
        // A successful finalize with a lost reply leaves a receipt but no
        // scratch to probe. Ask for that receipt before considering a restart.
        const recovered = await finalize({ upload_id: initial.upload.id });
        if (recovered.status === 'finalized') {
          await store.discard(id);
          return recovered.record_id;
        }
      }

      const transport = Upload.createWsUploadTransport({ connect: opts.connect });
      const engine = Upload.createUploadEngine({
        callers: {
          ...callers,
          probe: async req => {
            await assertDestination();
            return callers.probe(req);
          },
          create: async req => {
            await assertDestination();
            const result = await callers.create(req);
            if (result.status === 'created') await checkpoint({ id: result.upload_id, finalizing: false });
            return result;
          },
          finalize,
        },
        transport,
        store: {
          get: () => initial.upload?.id ?? null,
          // The call wrappers above commit the checkpoints asynchronously.
          set: () => {},
          delete: () => {},
        },
      });
      const recordId = await new Promise<string>((resolve, reject) => {
        const unsubscribe = engine.on('progress', progress => {
          if (progress.phase === 'done' || progress.phase === 'error') {
            unsubscribe();
            // Destroying the engine also deletes scratch. Leave it resumable.
            transport.reset();
            if (progress.recordId) resolve(progress.recordId);
            else reject(new Error(progress.error || 'The server did not return a file receipt.'));
            return;
          }
          onProgress(progress);
        });
        engine.start(initial.file);
      });
      await store.discard(id);
      return recordId;
    }),
  };
};
