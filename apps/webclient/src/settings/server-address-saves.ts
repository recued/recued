import type { WebclientServerProfile } from '@recued/contracts';
import { retargetServerUrl, type RetargetDeps, type RetargetOutcome } from '../auth/retarget-server-url.js';

export interface AddressSave {
  readonly address: string;
  readonly result: Promise<RetargetOutcome | { kind: 'unconfirmed' }>;
}

/** One registry per connected client. A route can leave while Save is still
 * checking the address. The next mount joins that write, including the part
 * before the profile store is called. Keep no drafts or results on disk. */
export const createServerAddressSaves = (beginWork?: () => () => void) => {
  const pending = new Map<string, AddressSave>();
  return {
    pending: pending as ReadonlyMap<string, AddressSave>,
    start(profile: WebclientServerProfile, address: string, deps: RetargetDeps): AddressSave {
      const running = pending.get(profile.id);
      if (running) return running;
      const end = beginWork?.();
      const result = retargetServerUrl(profile, address, deps)
        .catch(() => ({ kind: 'unconfirmed' } as const))
        .finally(() => {
          // Retire our own work before deciding whether a reload is safe.
          pending.delete(profile.id);
          end?.();
        });
      const save = { address, result };
      pending.set(profile.id, save);
      return save;
    },
  };
};

export type ServerAddressSaves = ReturnType<typeof createServerAddressSaves>;
