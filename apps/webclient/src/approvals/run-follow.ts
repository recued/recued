/** The page of a run approved in advance follows its run (2027-01-01; until then it said "Approved, not run yet" until "Refresh").
 *  The server says that the run changed, with its id only, and the page reads it again: at most once at each `tick`, and never
 *  while something that the owner asked for is under way. */
import { RpcError, type PreapprovalInspection } from '@recued/contracts';
import type { WebclientReconnectSubscriber } from '../realtime/connection-status.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';

/** So many ticks it waits after a reading that failed: a server that is just starting refuses each until it is up. */
const REST = 10;

/** All that a page can show of a run. The server's clock is another one in every answer. */
const shownOf = (run: PreapprovalInspection | null): string =>
  JSON.stringify(run, (key, value: unknown) => key === 'server_now' ? undefined : value);

export const followRun = (deps: {
  proposalId: string;
  read(): Promise<PreapprovalInspection>;
  /** Which of its readings the page shows, or undefined while the owner waits for something: that reads the run itself. */
  settled(): number | undefined;
  current(): PreapprovalInspection | null;
  show(next: PreapprovalInspection): void;
  subscribe?: BroadcastSubscriber['on'];
  reconnect?: WebclientReconnectSubscriber;
}) => {
  let changed = false, reading = false, stopped = false, rest = 0;
  const told = (): void => { changed = true; rest = 0; };
  const stops = [
    deps.subscribe?.('reviewed_run_changed', event => { if (event.proposal_id === deps.proposalId) told(); }),
    // What a server said before it was started again is gone.
    deps.reconnect?.(told),
  ];
  return {
    /** `due`: read it also without being told. */
    async tick(due = false): Promise<void> {
      const at = deps.settled();
      if (stopped || reading || at === undefined || !(changed || due)) return;
      if (rest > 0) { rest -= 1; return; }
      changed = false; reading = true;
      // `null`: the server has answered, and asking again gives the same: there is no such run.
      const next = await deps.read().catch((cause: unknown) => cause instanceof RpcError && (cause.status ?? 500) < 500 ? null : undefined);
      reading = false;
      if (stopped || next === null) return;
      if (next === undefined) { rest = changed ? 0 : REST; changed = true; }
      // The page has read it itself meanwhile, or is about to: this answer may be the older one.
      else if (deps.settled() !== at) changed = true;
      else if (shownOf(next) !== shownOf(deps.current())) deps.show(next);
    },
    stop(): void { stopped = true; for (const stop of stops) stop?.(); },
  };
};
