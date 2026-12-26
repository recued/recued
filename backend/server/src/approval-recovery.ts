import { randomUUID } from 'node:crypto';
import { isEphemeralDishId, RpcError, type Checkpoint, type RunApprovalRecovery } from '@recued/contracts';
import { buildPreflightAsk, type PreflightNotifier } from '@recued/gateway';
import { buildAuditEntry, newRunId, type AuditEntry, type AuditLogStore, type CheckpointStore, type CommitStore } from '@recued/storage';
import { approvalRecoveryTarget, isOwnerRecipeSource } from './approval-recovery-target.js';
import { runAsklessCheckpointDecision } from './checkpoint-decisions.js';
import { connectionRevisionGuard } from './connection-revision.js';
import type { ExecuteHandlerDeps } from './execute-handler.js';
import type { GatedActionRecord, GatedActionStore } from './gated-action-store.js';
import { isRecipeOfHold } from './hold-recipe.js';

const RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1_000;

/** Stage the continuation before writing the terminal audit row. Its checkpoint
 * has no run anchor or ask until requested, so it cannot resume. The ordinary
 * orphan checkpoint sweep reclaims a continuation that is never requested. */
export const stageApprovalRecovery = async (
  deps: { checkpointStore: CheckpointStore; commitStore?: Pick<CommitStore, 'listByRun'> | undefined },
  anchor: AuditEntry,
  checkpoint: Checkpoint,
  action: GatedActionRecord | null,
  now: number,
): Promise<Record<string, unknown> | undefined> => {
  if (!deps.commitStore || !isOwnerRecipeSource(anchor.execution_source) || anchor.contract_snapshot
    || anchor.granted_by_recipe || anchor.exchange_ref || !anchor.ask_id
    || !checkpoint.approval_recovery_fingerprint || !checkpoint.recipe_source_hash
    || (checkpoint.execution_phase ?? 'sequential') !== 'sequential' || checkpoint.foreach_progress !== undefined
    || checkpoint.resource_review || checkpoint.preflight_context?.egress_bound
    || checkpoint.approval_recovery || checkpoint.run_question || checkpoint.trial
    || checkpoint.recipe_snapshot || checkpoint.predecessor_commit_id || checkpoint.asked_again_in_doubt
    || checkpoint.preapproval_execution_ref || checkpoint.arg_overrides
    || !action || action.status !== 'awaiting_approval' || action.settlement_mode !== 'returned_result'
    || action.dispatch_attempt_id || action.predecessor_action_ref
    || action.run_id !== checkpoint.run_id || action.gated_step_id !== checkpoint.gated_step_id
    || action.current_checkpoint_id !== checkpoint.checkpoint_id
    || action.approval_ref !== action.action_ref || action.current_ask_id !== anchor.ask_id) return undefined;
  const held = checkpoint.step_state[action.gated_step_id] as { input?: unknown } | undefined;
  const args = held?.input;
  if (!args || typeof args !== 'object' || Array.isArray(args)
    || Object.keys(args).some(key => key.startsWith('body_file.'))) return undefined;
  const commits = await deps.commitStore.listByRun(anchor.run_id);
  if (commits.some(commit => commit.status !== 'succeeded')) return undefined;

  const checkpointId = `approval-recovery-${checkpoint.checkpoint_id}`;
  let staged = await deps.checkpointStore.get(checkpointId);
  if (staged === null) {
    const context = checkpoint.preflight_context;
    staged = {
      ...checkpoint,
      checkpoint_id: checkpointId,
      run_id: newRunId(now),
      created_at: now,
      approval_recovery: {
        original_run_id: anchor.run_id,
        expires_at: now + RECOVERY_WINDOW_MS,
        ask_id: randomUUID(),
        ...(anchor.context_snapshot ? { context_snapshot: anchor.context_snapshot } : {}),
        ...(anchor.connection_revisions ? { connection_revisions: anchor.connection_revisions } : {}),
      },
      preflight_context: {
        reason: 'The previous approval expired. Approving continues from this step using the saved results.',
        ...(context?.tool_slug ? { tool_slug: context.tool_slug } : {}),
        ...(context?.risk_tier ? { risk_tier: context.risk_tier } : {}),
        ...(context?.connection_name ? { connection_name: context.connection_name } : {}),
        ...(context?.recipe_title ? { recipe_title: context.recipe_title } : {}),
        ...(context?.value_labels ? { value_labels: context.value_labels } : {}),
        ...(context?.held_details ? { held_details: context.held_details } : {}),
        ...(context?.message_gaps ? { message_gaps: context.message_gaps, authorization_provenance: context.authorization_provenance } : {}),
        ...(context?.ai_written_args ? { ai_written_args: context.ai_written_args } : {}),
        ...(context?.email_picked_args ? { email_picked_args: context.email_picked_args } : {}),
        ...(context?.event_picked_by ? { event_picked_by: context.event_picked_by } : {}),
      },
    };
    await deps.checkpointStore.write(staged);
  }
  const recovery = staged.approval_recovery;
  if (recovery?.original_run_id !== anchor.run_id || now >= recovery.expires_at) return undefined;
  return {
    recovery_run_id: staged.run_id,
    recovery_checkpoint_id: staged.checkpoint_id,
    recovery_expires_at: recovery.expires_at,
  };
};

/** Publish only after the anchor and the new action receipt are durable. The
 * reserved capability gives the RPC and boot repair one shared decision even
 * if either process stops after the notification store commits. */
export const publishRecoveredApproval = async (
  notifier: Pick<PreflightNotifier, 'ask'>,
  actions: GatedActionStore,
  checkpoint: Checkpoint,
): Promise<void> => {
  const askId = checkpoint.approval_recovery!.ask_id;
  const target = checkpoint.approved_target!;
  const action = await actions.createHeld({
    run_id: checkpoint.run_id,
    recipe_id: checkpoint.recipe_id!,
    gated_step_id: checkpoint.gated_step_id!,
    checkpoint_id: checkpoint.checkpoint_id,
    ...(target.ingredient_slug ? { ingredient_slug: target.ingredient_slug } : {}),
    ...(target.operation_id ? { operation_id: target.operation_id } : {}),
    ...(target.connection_name ? { connection_name: target.connection_name } : {}),
  });
  if (action.status !== 'awaiting_approval') return;
  const linked = await actions.linkApproval(action.action_ref, action.action_ref, askId);
  if (linked?.current_ask_id !== askId) throw new Error('Could not link the new approval to its operation receipt.');
  const { message, options, handler, extras } = buildPreflightAsk({
    checkpoint,
    context: { recipe_id: checkpoint.recipe_id!, gated_step_id: checkpoint.gated_step_id!, ...checkpoint.preflight_context },
  });
  await notifier.ask(message, options, handler, undefined, { ...extras, reserved_ask_id: askId });
};

const readExpiry = (entry: AuditEntry) => {
  if (entry.commit_status !== 'failed' || !isOwnerRecipeSource(entry.execution_source)) return undefined;
  const error = entry.errors?.find(candidate =>
    candidate.code === 'RECIPE_APPROVAL_TIMEOUT' && candidate.error_id.startsWith('preflight-stale-'));
  const data = error?.details;
  if (!data || !error?.source?.step_id
    || typeof data.recovery_run_id !== 'string' || typeof data.recovery_checkpoint_id !== 'string'
    || typeof data.checkpoint_id !== 'string' || typeof data.recovery_expires_at !== 'number') return undefined;
  return {
    originalRunId: entry.run_id,
    runId: data.recovery_run_id,
    checkpointId: data.recovery_checkpoint_id,
    originalHoldId: data.checkpoint_id,
    expiresAt: data.recovery_expires_at,
    stepId: error.source.step_id,
  };
};

interface ApprovalRecoveryDeps {
  auditLog: AuditLogStore;
  checkpointStore: CheckpointStore;
  actions: GatedActionStore;
  notifier: Pick<PreflightNotifier, 'ask'> & {
    getAsk(ask_id: string): Promise<{ status: string } | null>;
  };
  execute: ExecuteHandlerDeps;
  now?: () => number;
}

export const createApprovalRecovery = (deps: ApprovalRecoveryDeps) => {
  const now = deps.now ?? Date.now;

  const readAsk = (run: AuditEntry): Promise<{ status: string } | null> =>
    run.commit_status === 'awaiting_approval' && run.ask_id
      ? deps.notifier.getAsk(run.ask_id) : Promise.resolve(null);

  const assertRunning = (): void => {
    if (deps.execute.isServerPaused?.() || deps.execute.isDraining?.()) {
      throw new RpcError('server_paused', 'The server must be running before you request approval again.', 409);
    }
  };

  const savedCheckpoint = async (
    original: AuditEntry,
    expiry: NonNullable<ReturnType<typeof readExpiry>>,
  ): Promise<Checkpoint | undefined> => {
    const checkpoint = await deps.checkpointStore.get(expiry.checkpointId);
    if (checkpoint?.approval_recovery?.original_run_id === original.run_id
      && checkpoint.run_id === expiry.runId && checkpoint.recipe_id === original.recipe_id
      && checkpoint.gated_step_id === expiry.stepId
      && checkpoint.approval_recovery.expires_at === expiry.expiresAt) return checkpoint;
    return undefined;
  };

  const wasCancelledBeforeDispatch = async (expiry: NonNullable<ReturnType<typeof readExpiry>>) => {
    const action = await deps.actions.getByCheckpoint(expiry.originalHoldId);
    const outcome = action?.result as { code?: unknown; checkpoint_id?: unknown } | null | undefined;
    return action?.status === 'cancelled' && action.run_id === expiry.originalRunId
      && action.gated_step_id === expiry.stepId && action.dispatch_attempt_id === undefined
      && outcome?.code === 'RECIPE_APPROVAL_TIMEOUT' && outcome.checkpoint_id === expiry.originalHoldId
      && action.observed?.succeeded === 0 && action.observed.failed === 0;
  };

  return {
    async inspect(original: AuditEntry): Promise<RunApprovalRecovery | undefined> {
      const expiry = readExpiry(original);
      if (!expiry) return undefined;
      const continued = await deps.auditLog.get(expiry.runId);
      if (continued !== null && continued.recovered_from_run_id !== original.run_id) return undefined;
      const ask = continued && await readAsk(continued);
      if (continued && (ask || continued.commit_status !== 'awaiting_approval'
        || continued.checkpoint_id !== expiry.checkpointId)) {
        return { state: 'requested', run_id: continued.run_id,
          ...(ask?.status === 'open' && continued.ask_id ? { ask_id: continued.ask_id } : {}) };
      }
      if ((continued || now() < expiry.expiresAt)
        && await savedCheckpoint(original, expiry) && await wasCancelledBeforeDispatch(expiry)) {
        return { state: 'available', step_id: expiry.stepId, ...(!continued ? { expires_at: expiry.expiresAt } : {}) };
      }
      return undefined;
    },

    async request(original: AuditEntry): Promise<{ run_id: string; ask_id?: string }> {
      const expiry = readExpiry(original);
      const unavailable = () => new RpcError('conflict', 'The saved approval can no longer be requested.', 409);
      if (!expiry) throw unavailable();
      assertRunning();
      return runAsklessCheckpointDecision(deps, expiry.checkpointId, async () => {
        const continued = await deps.auditLog.get(expiry.runId);
        if (continued !== null && continued.recovered_from_run_id !== original.run_id) throw unavailable();
        const ask = continued && await readAsk(continued);
        if (continued && (ask || continued.commit_status !== 'awaiting_approval'
          || continued.checkpoint_id !== expiry.checkpointId)) {
          return { run_id: continued.run_id,
            ...(ask?.status === 'open' && continued.ask_id ? { ask_id: continued.ask_id } : {}) };
        }
        const checkpoint = await savedCheckpoint(original, expiry);
        if (!checkpoint || (!continued && now() >= expiry.expiresAt)
          || !await wasCancelledBeforeDispatch(expiry)) throw unavailable();

        const recipe = deps.execute.recipeStore.get(original.recipe_id);
        if (!recipe || !isRecipeOfHold(recipe, checkpoint.recipe_source_hash)) {
          throw new RpcError('conflict', 'The recipe changed since this run. Start a new run to use the current version.', 409);
        }
        const target = approvalRecoveryTarget(deps.execute, checkpoint.approved_target);
        if (!target || target.fingerprint !== checkpoint.approval_recovery_fingerprint) {
          throw new RpcError('conflict', 'The operation, account, or its permissions changed. Review them before starting a new run.', 409);
        }
        const recovery = checkpoint.approval_recovery!;
        const revisions = { ...recovery.connection_revisions, [target.connection]: target.revision };
        connectionRevisionGuard(revisions, name => deps.execute.connectionStore?.get('api', name),
          name => deps.execute.connectionStore?.getAuthSourceId?.('api', name))?.();
        assertRunning();
        if (continued === null) {
          // Recheck the deadline after the storage reads and before admitting the hold.
          const at = now();
          if (at >= expiry.expiresAt) throw unavailable();
          const anchor = buildAuditEntry({
            recipe_id: recipe.recipe_id, recipe_hash: original.recipe_hash,
            run_id: checkpoint.run_id, now: at, commit_status: 'awaiting_approval', duration_ms: 0,
            errors: [], config_snapshot: original.config_snapshot, connection_revisions: revisions,
            ...(recovery.context_snapshot ? { context_snapshot: recovery.context_snapshot } : {}),
            ...(original.execution_source ? { execution_source: original.execution_source } : {}),
            ...(original.dish_id && !isEphemeralDishId(original.dish_id) ? { dish_id: original.dish_id } : {}),
            instance_id: original.instance_id ?? null,
            trigger_source: original.trigger_source ?? null,
            checkpoint_id: checkpoint.checkpoint_id, ask_id: recovery.ask_id,
          });
          await deps.auditLog.append({ ...anchor, recovered_from_run_id: original.run_id });
        }
        await publishRecoveredApproval(deps.notifier, deps.actions, checkpoint);
        const result = await deps.auditLog.get(expiry.runId);
        const published = result && await readAsk(result);
        return { run_id: expiry.runId,
          ...(published?.status === 'open' && result?.ask_id ? { ask_id: result.ask_id } : {}) };
      });
    },
  };
};

export type ApprovalRecovery = ReturnType<typeof createApprovalRecovery>;
