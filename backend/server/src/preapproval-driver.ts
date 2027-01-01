/** Owned automation entry. The legacy row stays parked until the repository
 * records the selected occurrence and hands this driver its private run. */
import { RpcError, type Checkpoint, type EventTrigger } from '@recued/contracts';
import type { WarehouseEvent } from '@recued/warehouse-events';
import { handleExecute, resumeReviewedParent, type ExecuteHandlerDeps } from './execute-handler.js';
import type { PreapprovalStorage } from './storage/preapproval-storage.js';
import type { PreapprovalActivations, TriggerOccurrence } from './storage/preapproval-activations.js';
import type { createPreapprovalExecutionRuntime } from './preapproval-execution.js';
import type { ExecuteRequest, ExecuteResponse, InternalExecuteOverrides } from './types.js';
import { triggerEventContext } from './triggers/event-context.js';
import { isRunRefusedForNow } from './pause-approval.js';
import { withScheduleFailureTest } from './storage/schedule-failure-tests.js';
import { emitSchedule } from './events/emit-sites.js';

export const createPreapprovalDriver = (deps: {
  storage: PreapprovalStorage;
  activations: PreapprovalActivations;
  runtime: ReturnType<typeof createPreapprovalExecutionRuntime>;
  execution: ExecuteHandlerDeps;
  onError?: (futureRef: string, error: unknown) => void;
  pumpOutbox?: () => Promise<void>;
  isDealPaused?: (triggerId: string, event: WarehouseEvent) => boolean;
  /** D-315 §6.4 — a sealed event the recovery clock runs itself is kept on
   *  the trigger dispatcher's books (`trigger_fired`, the run's link to the
   *  email that caused it), as a fire the dispatcher queued is. */
  settleRecovered?: (
    trigger_id: string,
    event: WarehouseEvent,
    run: (observe: Pick<InternalExecuteOverrides, 'onRunMinted' | 'beforeRunStart'>) => Promise<ExecuteResponse | null>,
  ) => Promise<void>;
}) => {
  const triggerCandidates = new WeakMap<object, { occurrence: TriggerOccurrence; entered: boolean }>();
  /** ⛔ A DRAINING SERVER CLAIMS NOTHING. `handleExecute` refuses every run
   *  once the restart drain begins (`draining`), and a claim is durable: one
   *  spent on a refused run is finished `failed` and retired, so the owner's
   *  approval would be used up by the restart. Unclaimed, the occurrence is
   *  still pending, and the next boot's pump runs it. Asked before EVERY claim,
   *  not once per sweep: a sweep's earlier runs can outlast the start of a drain.
   *  A drain that begins in the instant between this check and the run's own
   *  entry check refuses a claimed run: nothing ran, so the claim is handed
   *  back for the same occurrence (`handBackRefused`) rather than failed. */
  const draining = (): boolean => deps.execution.isDraining?.() === true;
  /** The run was refused at entry because the server is restarting. */
  const refusedByRestart = (error: unknown): boolean => isRunRefusedForNow(error); // D-188: or paused
  /** Finish a claim whose run threw — unless the restart refused it, which
   *  hands the approval back unused (D-261 amendment 2026-10-26). */
  const handBackRefused = async (handle: object, error: unknown): Promise<void> => {
    if (refusedByRestart(error) && await deps.runtime.handBack(handle)) return;
    await deps.runtime.finish(handle, 'failed', error);
  };
  const refuseWhileDraining = (): void => {
    if (draining()) {
      throw new RpcError('draining', 'The server is restarting; the reviewed run waits for it.', 503);
    }
  };
  const runReviewedTrigger = async (
    futureRef: string,
    observe: Pick<InternalExecuteOverrides, 'onRunMinted' | 'beforeRunStart'> = {},
  ): Promise<ExecuteResponse | null> => {
    let handle: object | undefined;
    try {
      const { candidate, event } = await deps.storage.triggerIngress.read(futureRef);
      const selected = deps.activations.resolveAutomationActivation('next_trigger', candidate.trigger_id, false);
      if (selected.kind !== 'preapproved' || selected.future_execution_ref !== futureRef || selected.status !== 'active') return null;
      refuseWhileDraining();
      const claimed = await deps.runtime.claim({ future_execution_ref: futureRef, occurrence_key: candidate.event_key,
        occurrence_sequence: selected.selector_sequence + 1, payload_hash: candidate.payload_hash },
      deps.isDealPaused ? () => deps.isDealPaused!(candidate.trigger_id, event) : undefined);
      handle = claimed.handle;
      const plan = claimed.plan;
      return await handleExecute(deps.execution, { recipe_id: plan.recipe.recipe_id,
        config: plan.recipe_snapshots[0]!.effective_config,
        // D-315 §6.3 — the sealed event keeps a backfill's origin.
        trigger_source: event.origin === 'backfill' ? 'backfill' : 'event_trigger',
        execution_source: plan.origin.source, ...deps.runtime.resolveOrigin(handle),
        context: triggerEventContext(candidate.trigger_id, event),
      }, { run_id: claimed.run_id, preapproval_run: handle, ...observe });
    } catch (error) {
      if (handle) await handBackRefused(handle, error);
      if (error instanceof RpcError && ['preapproval_already_claimed', 'preapproval_cancelled',
        'preapproval_expired', 'preapproval_stale', 'preapproval_authority_changed'].includes(error.code)) return null;
      throw error;
    } finally { deps.activations.retire(futureRef); await deps.pumpOutbox?.(); }
  };
  /** The recovery clock's own run of a sealed event. */
  const recoverTrigger = async (futureRef: string): Promise<void> => {
    if (!deps.settleRecovered) {
      await runReviewedTrigger(futureRef);
      return;
    }
    const { candidate, event } = await deps.storage.triggerIngress.read(futureRef);
    await deps.settleRecovered(candidate.trigger_id, event, (observe) => runReviewedTrigger(futureRef, observe));
  };
  /** D-319 — a timer is one DISH's: activation is keyed by the dish. */
  const autoRunActivation = (dishId: string, enabled: boolean) => {
    if (!deps.storage.isReady()) return { kind: 'disabled' as const };
    deps.storage.repository.expire();
    for (const managed of deps.activations.listManaged()) {
      if (managed.target_kind === 'next_auto_run' && managed.target_key === dishId) {
        // Retirement can restore the ordinary row, so return disabled for this
        // stale timer; the next roster refresh reads the restored value.
        if (deps.activations.retire(managed.future_execution_ref)) return { kind: 'disabled' as const };
      }
    }
    return deps.activations.resolveAutomationActivation('next_auto_run', dishId, enabled);
  };
  return {
  triggerEligible(triggerId: string, enabled: boolean): boolean {
    if (!deps.storage.isReady()) return false;
    deps.storage.repository.expire();
    for (const managed of deps.activations.listManaged()) {
      if (managed.target_kind === 'next_trigger' && managed.target_key === triggerId
        && deps.activations.retire(managed.future_execution_ref)) return false;
    }
    const selected = deps.activations.resolveAutomationActivation('next_trigger', triggerId, enabled);
    return selected.kind === 'ordinary' || (selected.kind === 'preapproved' && selected.status === 'active');
  },
  captureTrigger(trigger: EventTrigger, event: WarehouseEvent): object | null {
    if (!deps.storage.isReady()) return null;
    deps.storage.repository.expire();
    const occurrence = deps.activations.captureTrigger(trigger, event, deps.storage.triggerIngress);
    if (!occurrence) return null;
    const handle = Object.freeze({});
    triggerCandidates.set(handle, { occurrence, entered: false });
    return handle;
  },
  async executeTrigger(
    request: ExecuteRequest,
    candidate: object,
    observe: Pick<InternalExecuteOverrides, 'onRunMinted' | 'beforeRunStart'> = {},
  ): Promise<ExecuteResponse | null> {
    if (!deps.storage.isReady()) return null;
    const entry = triggerCandidates.get(candidate);
    if (!entry || entry.entered) throw new RpcError('preapproval_stale', 'This trigger candidate was not issued by the active driver.', 409);
    entry.entered = true;
    if (entry.occurrence.kind === 'preapproved') return runReviewedTrigger(entry.occurrence.future_execution_ref, observe);
    if (!deps.activations.claimOrdinaryTrigger(entry.occurrence)) return null;
    return handleExecute(deps.execution, request, observe);
  },
  /** A selected event is encrypted before queueing, so queue pressure or a
   * process restart cannot replace it with a later event. The same root CAS
   * arbitrates this recovery sweep against the live dispatcher. */
  async tickTriggers(): Promise<void> {
    if (!deps.storage.isReady() || draining()) return;
    deps.storage.repository.expire();
    for (const futureRef of deps.storage.triggerIngress.pending()) {
      // The rest wait for the next boot.
      if (draining()) return;
      try { await recoverTrigger(futureRef); }
      catch (error) {
        // Refused by the restart: handed back, not failed.
        if (refusedByRestart(error)) return;
        if (deps.onError) deps.onError(futureRef, error);
        else console.warn('[preapproval] trigger execution failed', futureRef, error);
      }
    }
  },
  resumeAutoRunQualification(checkpoint: Checkpoint) {
    if (checkpoint.execution_phase !== 'trigger' || !checkpoint.auto_run_qualification
      || checkpoint.preapproval_candidate_ref || checkpoint.preapproval_execution_ref) {
      throw new RpcError('preapproval_stale', 'The checkpoint does not retain its ordinary automatic qualification.', 409);
    }
    const poll = deps.activations.ordinaryAutoRunPoll(checkpoint.recipe_id!,
      checkpoint.auto_run_qualification.dish_id, checkpoint.auto_run_qualification);
    return { after_auto_run_qualification: poll.qualify, auto_run_qualification: poll.qualification };
  },
  autoRunEligible(dishId: string, enabled: boolean): boolean {
    const selected = autoRunActivation(dishId, enabled);
    return selected.kind === 'ordinary' || (selected.kind === 'preapproved' && selected.status === 'active');
  },
  async executeAutoRun(request: ExecuteRequest, enabled: boolean): Promise<ExecuteResponse | null> {
    if (!request.recipe_id) throw new RpcError('preapproval_stale', 'An automatic run requires its installed recipe.', 409);
    // D-319 — an automatic run is one dish's timer.
    if (!request.dish_id) throw new RpcError('preapproval_stale', 'An automatic run requires the dish whose timer fired.', 409);
    const dishId = request.dish_id;
    const selected = autoRunActivation(dishId, enabled);
    if (selected.kind === 'disabled' || (selected.kind === 'preapproved' && selected.status !== 'active')) return null;
    if (selected.kind === 'ordinary') {
      let poll: ReturnType<PreapprovalActivations['ordinaryAutoRunPoll']>;
      try { poll = deps.activations.ordinaryAutoRunPoll(request.recipe_id, dishId); }
      catch (error) {
        // Another process can accept a review between selection and capture.
        if (error instanceof RpcError && error.code === 'preapproval_stale') return null;
        throw error;
      }
      let superseded = false;
      try {
        const result = await handleExecute(deps.execution, request, {
          after_auto_run_qualification: () => {
            try { poll.qualify(); }
            catch (error) {
              superseded = error instanceof RpcError && error.code === 'preapproval_stale';
              throw error;
            }
          },
          auto_run_qualification: poll.qualification,
        });
        // This poll lost its generation before the work phase. Its durable
        // run still records the refusal, but charging it to the scheduler
        // would disarm and invalidate the owner's newly approved execution.
        return superseded ? null : result;
      } catch (error) {
        if (superseded && error instanceof RpcError && error.code === 'preapproval_stale') return null;
        throw error;
      }
    }
    try {
      refuseWhileDraining();
      const candidate = await deps.runtime.autoRunCandidate(selected.future_execution_ref);
      const plan = candidate.plan;
      // D-319 — the reviewed run is the dish's run: attributed to it (the
      // reviewed settings are replayed, never re-merged — a run with a
      // `run_id` binds its dish for attribution only).
      try {
        return await handleExecute(deps.execution, { recipe_id: plan.recipe.recipe_id,
          config: plan.recipe_snapshots[0]!.effective_config, trigger_source: 'auto_run',
          execution_source: plan.origin.source, ...candidate.origin,
          dish_id: dishId,
          ...(request.process_id ? { process_id: request.process_id } : {}),
        }, { run_id: candidate.run_id, preapproval_candidate: candidate.handle });
      } catch (error) {
        // Refused at entry: its qualification poll never ran and claimed
        // nothing, so it is closed — it would otherwise count against the
        // approval's open polls for good — and the approval stays armed.
        if (refusedByRestart(error)) await deps.runtime.finish(candidate.handle, 'failed');
        throw error;
      }
    } finally {
      deps.activations.retire(selected.future_execution_ref);
      await deps.pumpOutbox?.();
    }
  },
  nextOneShotDueAt: (after: number): number | null => deps.storage.isReady() ? deps.activations.nextOneShotDueAt(after) : null,
  async tickSchedules(now: number, skipForMailboxSync?: (scheduleId: string, at: number) => boolean): Promise<string[]> {
    if (!deps.storage.isReady() || draining()) return [];
    deps.storage.repository.expire();
    await deps.pumpOutbox?.();
    // Each loop below asks again before it claims (`draining`): the runs of
    // the loops before it can outlast the start of a drain.
    for (const checkpointId of deps.storage.repository.pendingNestedParents()) {
      if (draining()) break;
      let resumed: Awaited<ReturnType<typeof deps.runtime.resumeReadyParent>> | undefined;
      try {
        resumed = await deps.runtime.resumeReadyParent(checkpointId);
        await resumeReviewedParent(deps.execution, resumed.parent, resumed.checkpoint);
      } catch (error) {
        if (resumed) await deps.runtime.finish(resumed.parent.handle, 'failed', error);
        if (!(error instanceof RpcError && error.code === 'preapproval_already_claimed')) {
          if (deps.onError) deps.onError(resumed?.checkpoint.preapproval_execution_ref ?? checkpointId, error);
          else console.warn('[preapproval] parent continuation failed', checkpointId, error);
        }
      } finally {
        if (resumed) deps.activations.retire(resumed.checkpoint.preapproval_execution_ref!);
      }
    }
    // The schedule pump is also the recovery clock for durably received event
    // candidates; a vanished in-memory dispatcher queue is not a new event.
    for (const futureRef of deps.storage.triggerIngress.pending()) {
      if (draining()) break;
      try { await recoverTrigger(futureRef); }
      catch (error) {
        if (refusedByRestart(error)) break;
        if (deps.onError) deps.onError(futureRef, error);
        else console.warn('[preapproval] trigger recovery failed', futureRef, error);
      }
    }
    const fired: string[] = [];
    for (const managed of deps.activations.listManaged()) {
      // Retirement also handles a grant revoked or expired between ticks.
      if (deps.activations.retire(managed.future_execution_ref)) continue;
      if (managed.target_kind !== 'one_shot' && managed.target_kind !== 'next_schedule') continue;
      const selected = deps.activations.resolveAutomationActivation(managed.target_kind, managed.target_key, false);
      if (selected.kind !== 'preapproved' || selected.status !== 'active'
        || selected.due_at === null || selected.due_at > now) continue;
      if (draining()) break;
      let handle: object | undefined;
      let mailboxSyncSkipped = false;
      const dueAt = selected.due_at;
      try {
        const claimed = await deps.runtime.claim({ future_execution_ref: selected.future_execution_ref,
          occurrence_key: `due:${dueAt}`, occurrence_sequence: selected.selector_sequence + 1 },
        skipForMailboxSync ? () => skipForMailboxSync(managed.target_key, dueAt) : undefined);
        handle = claimed.handle;
        const plan = claimed.plan;
        const origin = deps.runtime.resolveOrigin(claimed.handle);
        // A new future run is always scheduled under the original principal.
        // Physical delivery and the owner's earlier decision supply no source.
        await withScheduleFailureTest(deps.execution.scheduleFailureTests, {
          schedule_id: managed.target_key, recipe_id: plan.recipe.recipe_id,
        }, observer => handleExecute(deps.execution, { recipe_id: plan.recipe.recipe_id,
          config: plan.recipe_snapshots[0]!.effective_config, trigger_source: 'schedule',
          execution_source: plan.origin.source, ...origin,
        }, { run_id: claimed.run_id, preapproval_run: claimed.handle,
          ...(observer ? { regression_capture: observer } : {}) }));
        fired.push(managed.target_key);
      } catch (error) {
        if (handle) await handBackRefused(handle, error);
        // A competing worker, cancellation or material drift never falls
        // through to the ordinary scheduler. The durable state explains why.
        mailboxSyncSkipped = error instanceof RpcError && error.code === 'schedule_mailbox_sync_skipped';
        if (!mailboxSyncSkipped && !(error instanceof RpcError && ['preapproval_already_claimed', 'preapproval_cancelled',
          'preapproval_expired', 'preapproval_stale', 'preapproval_authority_changed', 'draining', 'server_paused'].includes(error.code))) {
          if (deps.onError) deps.onError(managed.future_execution_ref, error);
          else console.warn('[preapproval] scheduled execution failed', managed.future_execution_ref, error);
        }
      } finally {
        deps.activations.retire(managed.future_execution_ref);
        if (mailboxSyncSkipped) emitSchedule(deps.execution.eventBus, 'updated');
      }
    }
    await deps.pumpOutbox?.();
    return fired;
  },
  };
};
export type PreapprovalDriver = ReturnType<typeof createPreapprovalDriver>;
