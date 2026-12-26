import { classifyAutomationFailure, RECORDS_MAX_CAUSAL_DEPTH, type RecordsWatcherAttempt } from '@recued/contracts';

import type { RecordsStore } from './store.js';
import type { RecordsSubscriberBinding } from './subscribers.js';

export interface RecordsWatcherDispatch {
  event: ReturnType<RecordsStore['listOutbox']>[number];
  subscriber: RecordsSubscriberBinding;
  mutation_context: {
    root_event_id: string;
    causal_depth: number;
    watcher_digest: string;
  };
}

export interface RecordsOutboxRuntime {
  /** Re-check recipe body, trigger registration, grants/config and revocation
   * against the exact installed binding before crossing a side-effect seam. */
  admit(subscriber: RecordsSubscriberBinding): boolean | Promise<boolean>;
  /** `error` = it failed, and the change is delivered again. Without one the change is handed over, whatever the outcome
   *  says: done, skipped, or waiting for an answer. */
  deliver(dispatch: RecordsWatcherDispatch): Promise<void | { attempt: RecordsWatcherAttempt; error?: string }>;
}

/** How a run that did not succeed ended, for the change that started it: skipped when the recipe found nothing to do and
 *  stopped with its reason, as every other automation reads it (D-268). */
export const stoppedRunOutcome = (code: string | undefined): 'skipped' | 'failed' =>
  classifyAutomationFailure({ code }).kind === 'not_a_failure' ? 'skipped' : 'failed';

export interface RecordsOutboxDrainResult {
  attempted: number;
  delivered: number;
  retried: number;
  dead_lettered: number;
}

/** Thrown by a runtime's `admit` or `deliver` when the server is stopping: the
 *  watcher run never started (the server refused it) or the restart stopped it.
 *  The pass ends there, and that delivery and every one after it stay pending
 *  for the next boot, as after a crash, with no retry counted. */
export class RecordsOutboxStopping extends Error {
  constructor() {
    super('records outbox: the server is stopping');
  }
}

export const drainRecordsOutboxOnce = async (
  store: RecordsStore,
  runtime: RecordsOutboxRuntime,
  options: { limit?: number; max_retries?: number } = {},
): Promise<RecordsOutboxDrainResult> => {
  const deliveries = store.listPendingDeliveries(options.limit);
  const result: RecordsOutboxDrainResult = {
    attempted: deliveries.length,
    delivered: 0,
    retried: 0,
    dead_lettered: 0,
  };
  for (const delivery of deliveries) {
    const { event, subscriber } = delivery;
    const namespaceCurrent = (): boolean => {
      const namespace = store.getNamespace(event.owner);
      return namespace?.state.state === 'ready'
        && namespace.activation_generation === event.activation_generation
        && namespace.subscriber_digest === event.subscriber_digest;
    };
    // A preceding delivery may have awaited while this receipt was retired or settled.
    if (!store.isDeliveryPending(event.event_id, subscriber.binding_digest)) continue;
    const admitted = namespaceCurrent() && await runtime.admit(subscriber);
    // Admission awaits recipe/grant lookups. Re-read persisted authority after that wait,
    // keeping these checks synchronous through the call to deliver. A completed retirement
    // or acknowledgement belongs to its writer: preserve its reason and retry accounting.
    if (!store.isDeliveryPending(event.event_id, subscriber.binding_digest)) continue;
    const bindingCurrent = admitted && namespaceCurrent();
    const recursion = delivery.watcher_digest === subscriber.binding_digest;
    const exhausted = delivery.causal_depth >= RECORDS_MAX_CAUSAL_DEPTH;
    if (!bindingCurrent || recursion || exhausted) {
      const reason = !bindingCurrent
        ? 'Records watcher binding/activation is no longer admitted'
        : recursion
          ? 'Records watcher direct recursion refused'
          : 'Records watcher causal depth exhausted';
      if (store.failDelivery(event.event_id, subscriber.binding_digest, reason, 1)) {
        result.dead_lettered += 1;
      }
      continue;
    }
    let attempt: RecordsWatcherAttempt | undefined;
    let failure: string | undefined;
    try {
      const response = await runtime.deliver({
        event,
        subscriber,
        mutation_context: {
          root_event_id: delivery.root_event_id,
          causal_depth: delivery.causal_depth + 1,
          watcher_digest: subscriber.binding_digest,
        },
      });
      attempt = response?.attempt;
      failure = response?.error;
    } catch (error) {
      // ⛔ NOT RUN IS NOT FAILED. Counted as a retry, ten restarts at the wrong
      // moment dead-lettered a watcher event.
      if (error instanceof RecordsOutboxStopping) throw error;
      failure = error instanceof Error ? error.message : String(error);
    }
    if (failure === undefined) {
      if (store.acknowledgeDelivery(event.event_id, subscriber.binding_digest, attempt)) result.delivered += 1;
      continue;
    }
    const maxRetries = options.max_retries ?? 10;
    if (store.failDelivery(event.event_id, subscriber.binding_digest, failure, maxRetries, attempt)) {
      if (delivery.retry_count + 1 >= maxRetries) result.dead_lettered += 1;
      else result.retried += 1;
    }
  }
  return result;
};
