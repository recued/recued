import {
  RECIPE_MEASURE_NOT_COUNTED_MAX,
  isPeerAnswerRequiredSignal,
  isPreflightRequiredSignal,
  recipeOutputSections,
  resolveRecordFields,
  resolveRecordColumns,
  resolveValue,
} from '@recued/contracts';
import { hashRecipe, parseRecipe, type ValidationIssue } from '@recued/recipes';
import { listNotes, listReads, restoreLists, trackList } from './list-coverage.js';
import { fireExchangeOutput } from './fire-exchange-output.js';
import type {
  FilterOutputSection,
  OutputSection,
  RecipeImport,
  RecipeMeasure,
  RecipeStep,
  ResolvedFilterDescriptor,
  ResolvedRecordColumnsDescriptor,
  TableEditSpec,
  ResolvedOutputSection,
  ResolvedImportPart,
  ResolvedRecipeMeasure,
  VariableDefault,
} from '@recued/contracts';
import { estimateSize, type CacheEntry } from '@recued/cache';
import { createPiiLedgerStore } from '@recued/transforms';
import type { ExecutionContext, ExecutionResult, StepLog, ProgressEvent } from './types.js';
import { requireRecipe } from './require-recipe.js';
import {
  injectContextRecipe,
  snapshotContextRecipe,
} from './context-recipe.js';
import { findRoleRestrictions } from './preflight.js';
import { runPrefetch, PrefetchPause } from './prefetch.js';
import { loadNamedRecords, runStep, stopsRun, trackContextSize } from './step-runner.js';
import { throwIfRunKilled } from './lane.js';
import { analyzeSteps, readFreshStepIds, type StepSeed } from './step-seed.js';
import { assignOwnSafe, hasOwnSafe, setNamespaceValue } from './store-safety.js';

/** D-115 Phase 5 — magic step id whose numeric result (epoch ms) is
 *  surfaced as `ExecutionResult.next_run_at` for dynamic-interval
 *  `auto_run` recipes. Any other shape (undefined, NaN, non-finite,
 *  non-numeric) is ignored — static interval applies. */
const NEXT_RUN_AT_STEP_ID = 'next_run_at';

const emptyOutput = (): ExecutionResult['output'] => ({ render: [], sidebar: [] });

const renderOutput = (
  sections: ResolvedOutputSection[],
): ExecutionResult['output'] => ({
  render: sections,
  sidebar: sections,
});

// D-207 slice 2c — `recipeOutputSections` moved to @recued/contracts. It was
// private here, and the reception submit path now needs the SAME answer: whether
// a paired recipe's response carries anything decides whether a rejected visitor
// may still be told "Submission received". Two copies of this rule could
// disagree, and the disagreement would be a lie told to a real person.

const outputSourceStepId = (source: string): string | null => {
  const trimmed = source.trim();
  if (!trimmed.startsWith('step.')) return null;
  const rest = trimmed.slice('step.'.length);
  if (rest.length === 0) return null;
  const dot = rest.indexOf('.');
  return dot === -1 ? rest : rest.slice(0, dot);
};

/** Execute a recipe end-to-end.
 *
 *  Zero-retry policy:
 *  - Any error halts execution immediately (prefetch error → no sequential
 *    steps; sequential step error → break the loop). No recovery, no
 *    continuation, no silent retries, no cooldown state.
 *  - The user decides when to re-run: by navigating back to the page,
 *    ticking a scheduled trigger, or pressing the manual Run button.
 *    The engine doesn't gate anything.
 *  - Write/admin/destructive errors in the HTTP/MCP layer surface as
 *    ACTION_DELIVERY_UNCERTAIN, which the UI should display with an
 *    explicit "please verify in your CRM before retrying" prompt — the
 *    executor does NOT auto-retry such calls.
 *
 *  Progress reporting:
 *  - The optional `ctx.onProgress` callback receives `ProgressEvent`s
 *    in real time as prefetch steps arrive and sequential steps run.
 *    Consumers compute the "current cursor" from the event stream:
 *    `[all_prefetch − arrived_prefetch]` during prefetch, then the
 *    latest `sequential_step_started` step id during the sequential
 *    phase. Callback exceptions are swallowed — UI bugs never break
 *    execution. */
export const executeRecipe = async (inputCtx: ExecutionContext): Promise<ExecutionResult> => {
  // D-167 P4 — secure one run-local PII alias ledger store for the WHOLE run. It
  // holds real PII values in process RAM (the reverse alias→value map that
  // bridges a `pii-protect` step and its later `pii-restore` step). Reuse a
  // caller-supplied store if present (lets a host own the ledger itself), else
  // mint one per run.
  //
  // OWNERSHIP GUARD (`ownsStore`): executeRecipe disposes ONLY a store it minted
  // itself. A minted store is disposed when the run resolves — INCLUDING when a
  // budget timeout makes the caller abandon a still-running inner run — so real
  // values never outlive the run from the caller's perspective. A caller-supplied
  // store is the CALLER's to dispose; executeRecipe never disposes state it did
  // not create. This is purely an ownership boundary — it does NOT relax the
  // spec's hard rule that a ledger is never shared across runs / recipes /
  // sessions: a supplied store must STILL be per-run, because output restore
  // (resolveOutputRender -> restoreAll, which runs regardless of ownership) resolves a
  // run's output against the store's WHOLE alias namespace — so a store carried
  // into a second run would let that run's restore surface the FIRST run's real
  // PII. The guard does not make reuse safe; it stops the engine owning what it
  // didn't create. Its value: the old always-dispose behavior tore down a
  // caller's store on settle, and — worse — if such a store were (wrongly) shared
  // across CONCURRENT runs, the first to resolve would clear the alias maps out
  // from under a still-executing run, whose restore would then leak aliases. Not
  // disposing unowned state removes that engine-side failure mode. The server
  // supplies one per run (`execute-handler.ts`): its AI adapter gives a call the
  // stand-ins the run has handed out (`PiiLedgerStore.fork`).
  const ownsStore = !inputCtx.piiLedgerStore;
  // § 7 follow-on (pii-ledger-in-checkpoint) — a preflight RESUME threads the
  // consumed checkpoint's ledger snapshot through `resumeFrom.pii_ledgers`;
  // minting the store FROM it (rather than accepting a live store) keeps the
  // ownership/dispose discipline above intact: the engine still owns what it
  // created, and the hydrated maps die with this run like any fresh store's.
  const ctx: ExecutionContext = ownsStore
    ? {
        ...inputCtx,
        piiLedgerStore: createPiiLedgerStore(inputCtx.resumeFrom?.pii_ledgers),
      }
    : inputCtx;
  // D-182 §10 step 7 — `executeRecipe` is the recipe-run entry; the recipe is
  // required (a raw op never enters here). `requireRecipe` narrows the optional
  // `recipe` once; the body + the budget-timer closure read this local.
  const recipe = requireRecipe(ctx);
  const piiStore = ctx.piiLedgerStore;
  // Read fresh before a write (`step-seed.ts`) — decided once, honoured by the
  // L2 runner below and by `StepOptions.cache` for the host's L1 cache.
  if (ctx.stepEffect !== undefined) ctx.readFreshSteps = readFreshStepIds(recipe, ctx.stepEffect);

  // Optional-chain `metadata`: a malformed recipe with no `metadata` object
  // must reach `executeRecipeInner`'s validation (which emits the clean
  // `metadata_required` error) rather than crashing here on
  // `undefined.budget_ms` before validation ever runs.
  const budgetMs = recipe.metadata?.budget_ms;
  if (!budgetMs || budgetMs <= 0) {
    try {
      return await executeRecipeInHostScope(ctx, async () => {
        const result = restoreRunErrors(ctx, await executeRecipeInner(ctx));
        // An owner-abandoned run still drains its active transport, but its late
        // terminal must not fire an exchange after the caller has already
        // received `killed`.
        return ctx.runAbortSignal?.aborted
          ? result
          : await fireExchangeOutput(ctx, result);
      });
    } finally {
      if (ownsStore) piiStore?.dispose();
    }
  }
  // Race the full run against the declared wall-clock budget. D-259 gives the
  // run a linked abort signal: a budget expiry reaches queued lane calls and
  // an active finite CLI process tree. The public result remains the budget
  // failure, but we wait for the inner run's cancellation cleanup before
  // settling so a lane cannot be released while descendants still run.
  // Approvals sit outside the engine boundary
  // (the host wakes the engine only once granted) so they do
  // not count against this timer. D-116 adds the same treatment for
  // deliberate in-engine pauses via `ctx.extendBudget`: the `wait`
  // transform reports its sleep here so the timer is re-armed with
  // the extra ms added on top.
  const recipe_hash = hashRecipe(recipe);
  const start = Date.now();
  let extraMs = 0;
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;
  let resolveBudget: ((r: ExecutionResult) => void) | undefined;
  let budgetExpired = false;
  const budgetAbort = new AbortController();
  const abortFromCaller = (): void => {
    if (!budgetAbort.signal.aborted) {
      budgetAbort.abort(inputCtx.runAbortSignal?.reason);
    }
  };
  inputCtx.runAbortSignal?.addEventListener('abort', abortFromCaller, { once: true });
  if (inputCtx.runAbortSignal?.aborted) abortFromCaller();
  const arm = (): void => {
    const remaining = Math.max(0, (budgetMs + extraMs) - (Date.now() - start));
    budgetTimer = setTimeout(() => {
      budgetExpired = true;
      if (!budgetAbort.signal.aborted) {
        budgetAbort.abort(new Error(`Recipe '${recipe.recipe_id}' budget expired`));
      }
      fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });
      // Coarse-resolution timers + worker scheduling can land Date.now()
      // a hair before the scheduled `remaining`, so report at least the
      // configured budget — saying elapsed < budget would misrepresent
      // why the recipe was killed.
      const elapsed = Math.max(Date.now() - start, budgetMs + extraMs);
      resolveBudget?.({
        recipe_id: recipe.recipe_id,
        recipe_hash,
        success: false,
        output: emptyOutput(),
        steps: [],
        errors: [buildBudgetExceededError(recipe.recipe_id, budgetMs, elapsed)],
        duration_ms: elapsed,
        validation_issues: [],
      });
    }, remaining);
  };
  const budgetSignal = new Promise<ExecutionResult>((resolve) => {
    resolveBudget = resolve;
    arm();
  });
  const innerCtx: ExecutionContext = {
    ...ctx,
    runAbortSignal: budgetAbort.signal,
    extendBudget: (ms: number) => {
      if (!Number.isFinite(ms) || ms <= 0) return;
      extraMs += ms;
      if (budgetTimer) clearTimeout(budgetTimer);
      arm();
    },
  };
  // Never publish the inner run's exchange output after its budget expired.
  // Its only remaining job is to settle cancellation and dispose run-local PII.
  // Exchange delivery can re-enter the host's recipe runner. Keep it within
  // the same effective signal scope as the steps that produced its payload.
  const run = executeRecipeInHostScope(innerCtx, () => executeRecipeInner(innerCtx)
    .then((inner) => {
      const r = restoreRunErrors(innerCtx, inner);
      return budgetExpired || innerCtx.runAbortSignal?.aborted
        ? r
        : fireExchangeOutput(innerCtx, r);
    }))
    .finally(() => { if (ownsStore) piiStore?.dispose(); });
  try {
    const raced = await Promise.race([run, budgetSignal]);
    if (!budgetExpired) return raced;
    // A finite CLI reacts to the linked signal by killing its owned tree and
    // resolves this promise only from the child's close/error event. Ignore the
    // inner outcome; the budget remains the externally authoritative terminal.
    await run.catch(() => undefined);
    return raced;
  } finally {
    if (budgetTimer) clearTimeout(budgetTimer);
    inputCtx.runAbortSignal?.removeEventListener('abort', abortFromCaller);
  }
};

const executeRecipeInHostScope = async (
  ctx: ExecutionContext, run: () => Promise<ExecutionResult>,
): Promise<ExecutionResult> =>
  ctx.withRunAbortSignal
    ? ctx.withRunAbortSignal(ctx.runAbortSignal, run, ctx.extendBudget)
    : run();

/** A step's error message can quote the data it failed on — a provider rejecting a
 *  draft addressed to `m1@d1.invalid` says so — and that data may be a `pii-protect`
 *  alias. The run's ledger dies with the run, so its errors leave it restored, like
 *  its rendered output (D-167 Slice 3) and the exchange it fires: in `errors` and on
 *  each step's log, which the host hands on too. ⛔ They did not: an alias reached
 *  the owner's run view, the audit row and a chat turn, where it names no one. */
const restoreRunErrors = (ctx: ExecutionContext, result: ExecutionResult): ExecutionResult => {
  const store = ctx.piiLedgerStore;
  if (!store || (result.errors.length === 0 && !result.steps.some((step) => step.error))) return result;
  return {
    ...result,
    errors: store.restoreAll(result.errors),
    steps: result.steps.map((step) => (step.error ? { ...step, error: store.restoreAll(step.error) } : step)),
  };
};

const executeRecipeInner = async (ctx: ExecutionContext): Promise<ExecutionResult> => {
  const start = Date.now();
  const logs: StepLog[] = [];
  const errors: ExecutionResult['errors'] = [];
  // D-182 §10 step 7 — recipe-run path; narrow the optional `recipe` once.
  const recipe = requireRecipe(ctx);
  const recipe_hash = hashRecipe(recipe);

  // Optional preflight validation. When strict mode is on, any
  // error-severity finding short-circuits execution before the engine
  // touches the ingredient executor. Warnings and info are not surfaced
  // here — consumers that want them should call `parseRecipe` themselves.
  if (ctx.strict) {
    const parsed = parseRecipe(recipe);
    if (!parsed.ok) {
      const errorIssues = parsed.issues.filter((i) => i.severity === 'error');
      fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });
      return {
        recipe_id: recipe.recipe_id,
        recipe_hash,
        success: false,
        output: emptyOutput(),
        steps: [],
        errors: [buildValidationError(recipe.recipe_id, errorIssues)],
        duration_ms: Date.now() - start,
        validation_issues: errorIssues,
      };
    }
  }

  // Role-based adapter restriction: reject recipes with browser-only
  // ingredients (DOM) when running on the server.
  if (ctx.manifestGetter) {
    const restricted = findRoleRestrictions(recipe, ctx.manifestGetter, undefined, ctx.browserBridge === true);
    if (restricted.length > 0) {
      const slugs = restricted.map(r => `${r.slug} (${r.adapter})`).join(', ');
      fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });
      return {
        recipe_id: recipe.recipe_id,
        recipe_hash,
        success: false,
        output: emptyOutput(),
        steps: [],
        errors: [{
          error_id: `role-${Date.now().toString(36)}`,
          code: 'ROLE_RESTRICTION',
          message: `This recipe acts on web pages through the Browser Bridge, and no Browser Bridge is connected to `
            + `this server: open Chrome with the Recued Browser Bridge paired to it. Nothing ran. (${slugs})`,
          severity: 'fatal',
          source: { recipe_id: recipe.recipe_id, step_id: null, ingredient_slug: restricted[0].slug },
          details: { restricted },
          timestamp: new Date().toISOString(),
          retryable: false,
        }],
        duration_ms: Date.now() - start,
        validation_issues: [],
      };
    }
  }

  // Populate meta from recipe metadata. `recipe_id` is mirrored onto
  // `meta.recipe_id` so recipes can reference it in trigger-step /
  // prefetch inputs. (A watcher's own per-recipe state is keyed by the
  // engine's id, never an authored one — `RECIPE_KEYED_WATCHER_SLUGS`.)
  // Author-declared `metadata.recipe_id` wins if present (never likely;
  // kept for forward-compatibility).
  assignOwnSafe(
    ctx.stores.meta as Record<string, unknown>,
    // `?? {}`: a malformed recipe with no `metadata` (strict validation off,
    // or a non-server caller) must not crash this Object copy on `undefined`.
    (recipe.metadata ?? {}) as unknown as Record<string, unknown>,
  );
  if (!hasOwnSafe(ctx.stores.meta as Record<string, unknown>, 'recipe_id')) {
    setNamespaceValue(ctx.stores.meta as Record<string, unknown>, 'recipe_id', recipe.recipe_id);
  }

  // Populate config from recipe variables (defaults). D-201 Slice 10AW (10AS
  // finding 30) — a recipe may leave them out, as the validator allows: every
  // run of one threw "Cannot convert undefined or null to object" here.
  for (const [key, val] of Object.entries(recipe.variables ?? {})) {
    if (!hasOwnSafe(ctx.stores.config as Record<string, unknown>, key)) {
      setNamespaceValue(ctx.stores.config as Record<string, unknown>, key, extractDefault(val));
    }
  }

  // D-120 Phase 4.5 — inject prior-run `context.recipe.*` snapshot.
  // Idempotent: caller-set value wins (mirrors the `context.server`
  // injection rule). When the host didn't supply a snapshot, the
  // namespace populates as empty `{}` so `{{context.recipe.X}}` refs
  // resolve to undefined and `coalesce` wrappers fall through to
  // first-run defaults. The snapshot at this point is whatever the
  // host loaded from prefs — engine doesn't care about reactive vs
  // cron timing here; that decision lives in the host's snapshot
  // commit policy.
  injectContextRecipe(ctx.stores, ctx.contextRecipeSnapshot ?? null);
  try { ctx.onTestCaptureInput?.({ recipe,sample: { config: ctx.stores.config,context: ctx.stores.context,data: ctx.stores.data } }); }
  catch { /* Recording is observational; it cannot fail a live recipe run. */ }


  // Resume the exact phase and occurrence. Legacy checkpoints start at a
  // sequential step; watcher holds must still qualify, and prefetch holds
  // preserve completed parallel reads rather than repeating their effects.
  const sequentialSteps = recipe.steps;
  const resumePhase = ctx.resumeFrom?.execution_phase ?? 'sequential';
  let startIndex = 0;
  let triggerStartIndex = 0;
  if (ctx.resumeFrom) {
    const gated = ctx.resumeFrom.gated_step_id;
    const phaseSteps = resumePhase === 'trigger' ? recipe.trigger_steps ?? []
      : resumePhase === 'prefetch' ? recipe.prefetch_steps ?? [] : sequentialSteps;
    const gatedIndex = phaseSteps.findIndex(
      (s) => (s as { id?: string }).id === gated,
    );
    if (resumePhase === 'sequential') startIndex = gatedIndex;
    if (resumePhase === 'trigger') triggerStartIndex = gatedIndex;
    const completed = ctx.resumeFrom.prefetch_completed ?? [];
    if (gatedIndex < 0 || (resumePhase === 'prefetch' && (completed.includes(gated)
      || new Set(completed).size !== completed.length
      || completed.some(id => !phaseSteps.some(step => step.id === id) || !hasOwnSafe(ctx.stores.step as Record<string, unknown>, id))))) {
      // The recipe drifted between pause and resume — the checkpoint
      // names a step the current recipe doesn't have. Fatal: the run
      // cannot be resumed (the gated call's identity is lost).
      fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });
      return {
        recipe_id: recipe.recipe_id,
        recipe_hash,
        success: false,
        output: emptyOutput(),
        steps: [],
        errors: [{
          error_id: `resume-${Date.now().toString(36)}`,
          code: 'CHECKPOINT_STEP_NOT_FOUND',
          message:
            `Checkpoint references step '${gated}' which is not present in recipe '${recipe.recipe_id}' — `
              + 'the recipe may have changed since the run was paused.',
          severity: 'fatal',
          source: {
            recipe_id: recipe.recipe_id,
            step_id: gated,
            ingredient_slug: null,
          },
          details: { gated_step_id: gated },
          timestamp: new Date().toISOString(),
          retryable: false,
        }],
        duration_ms: Date.now() - start,
        validation_issues: [],
      };
    }
    if (ctx.resumeFrom.trigger_state) {
      ctx.stores.trigger = Object.create(null) as Record<string, unknown>;
      assignOwnSafe(ctx.stores.trigger, ctx.resumeFrom.trigger_state);
    }
    restoreLists(recipe, ctx.stores, ctx.resumeFrom.list_reads);
  }

  // D-115 Phase 5 — trigger phase. Runs BEFORE prefetch on reactive
  // ticks: every step's output must satisfy `TriggerOutput` with
  // `should_run: true` for the tick to proceed. Any false is a silent
  // skip — no audit entry, no sidebar, no prefetch/steps. An error
  // inside a trigger step halts the run as a regular failure (halts
  // the counter toward circuit breaker).
  //
  // A watcher hold resumes only its remaining trigger calls. Later-phase
  // holds already qualified and must not repeat polling.
  ctx.executionPhase = 'trigger';
  if ((!ctx.resumeFrom || resumePhase === 'trigger') && recipe.trigger_steps && recipe.trigger_steps.length > 0) {
    const triggerResult = await runTriggerSteps(ctx, triggerStartIndex, recipe_hash, start);
    throwIfRunKilled(ctx);
    logs.push(...triggerResult.logs);
    if (triggerResult.held) return triggerResult.held;
    if (triggerResult.error) {
      errors.push(triggerResult.error);
      fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });
      return buildResult(ctx, recipe_hash, false, logs, errors, start);
    }
    if (triggerResult.skipped) {
      fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });
      const result = buildResult(ctx, recipe_hash, true, logs, errors, start);
      result.trigger_skipped = true;
      return result;
    }
  }

  // D-261: only a qualifying auto-run candidate can claim the future run. The
  // claim must precede prefetch because those reads may be approved members.
  if ((!ctx.resumeFrom || resumePhase === 'trigger') && ctx.afterTriggerQualification) {
    const claimed = await ctx.afterTriggerQualification();
    throwIfRunKilled(ctx);
    if (claimed) {
      // executeRecipe may own a cloned context (including its PII ledger).
      // Install the host-issued run into that live context, not the caller's
      // original options object. Trigger polling has already used normal gates.
      ctx.reviewedExecution = claimed.reviewedExecution;
      ctx.preapprovalAddressing = claimed.preapprovalAddressing;
      ctx.stepCache = undefined;
    }
  }

  // Prefetch (parallel, per-step progress events fired from within runPrefetch).
  // Sequential holds skip this phase. A prefetch hold retains its completed
  // set and resumes only unfinished calls (TR-5).
  ctx.executionPhase = 'prefetch';
  if (!ctx.resumeFrom || resumePhase !== 'sequential') {
    let prefetchLogs: StepLog[];
    try { prefetchLogs = await runPrefetch(ctx); }
    catch (error) {
      if (!(error instanceof PrefetchPause)) throw error;
      return pauseExecution(ctx, recipe_hash, [...logs, ...error.logs], start, error.step_id, error.signal, 'prefetch');
    }
    throwIfRunKilled(ctx);
    logs.push(...prefetchLogs);
    const fatal = prefetchLogs.find(l => l.error);
    if (fatal?.error) {
      errors.push(fatal.error);
      fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });
      return buildResult(ctx, recipe_hash, false, logs, errors, start);
    }
  }
  ctx.executionPhase = 'sequential';

  // Sequential steps — halt on first error. Each step gets focus_update
  // followed by sequential_step_started (one for display, one for audit).

  // L2 step cache (opt-in). When ctx.stepCache is set, analyze the
  // sequential steps once up front, then short-circuit runStep on hit.
  // Prefetch stays uncached at this level — L1 ingredient cache
  // handles it, and prefetch outputs flow into the sequential seeds'
  // dep hashes via the `prefetch` namespace in ctx.stores.
  const executeStep = ctx.stepCache && !ctx.preapprovalAddressing
    ? await buildCachedStepRunner(ctx, sequentialSteps)
    : (step: RecipeStep) => runStep(step, ctx);

  // D-068 / D-195: Progressive output rendering. Track whether all output
  // render sources are available. Once the threshold is met, re-emit the full
  // render array after every step completion (later steps can transform data
  // referenced by earlier output sections).
  const renderSections = recipeOutputSections(recipe);
  const renderSourceIds = renderSections.map(s => outputSourceStepId(s.source));
  const hasRender = renderSections.length > 0;
  let allSourcesReady = false;

  // Set when a step's `stop_when` held: the run ends there, as a success.
  let stopped: ExecutionResult['stopped'];

  // On resume, `startIndex` points at `gated_step_id` (the step the
  // checkpoint was minted at); fresh runs start at 0. Either way the
  // loop runs over `sequentialSteps[startIndex..]`.
  for (let i = startIndex; i < sequentialSteps.length; i++) {
    throwIfRunKilled(ctx);
    const step = sequentialSteps[i];
    const stepId = (step as { id?: string }).id ?? `step_${i}`;
    fireProgress(ctx, { type: 'focus_update', phase: 'sequential', step_id: stepId });
    fireProgress(ctx, {
      type: 'sequential_step_started',
      step_id: stepId,
      index: i,
      total: sequentialSteps.length,
    });
    let log: StepLog;
    try {
      log = ctx.resumeFrom?.approval_recovery && ctx.resumeFrom.gated_step_id === stepId
        ? await runStep(step, ctx)
        : await executeStep(step);
    } catch (e) {
      return pauseExecution(ctx, recipe_hash, logs, start, stepId, e);
    }
    logs.push(log);
    fireProgress(ctx, {
      type: 'sequential_step_finished',
      step_id: stepId,
      index: i,
      total: sequentialSteps.length,
      skipped: log.skipped,
      error: log.error,
    });

    // D-068 / D-195: Check threshold, emit render_ready when all sources resolved.
    if (hasRender) {
      if (!allSourcesReady) {
        allSourcesReady = renderSourceIds.every(
          src => src !== null
            && hasOwnSafe(ctx.stores.step as Record<string, unknown>, src),
        );
      }
      if (allSourcesReady) {
        fireProgress(ctx, {
          type: 'render_ready',
          render: resolveOutputRender(
            renderSections,
            ctx,
            ctx.outputRecipeHash ?? recipe_hash,
          ),
        });
      }
    }

    if (log.error) {
      errors.push(log.error);
      break;
    }
    // `stop_when` held — nothing more to do. The steps after this one do not run;
    // the output below still renders from the ones that did.
    if (log.stopped === true && step.stop_when !== undefined) {
      stopped = { step_id: stepId, condition: step.stop_when };
      break;
    }
  }

  // Resolve output (final, authoritative render data)
  const render = resolveOutputRender(
    renderSections,
    ctx,
    ctx.outputRecipeHash ?? recipe_hash,
  );

  // Final focus signal: recipe is done (success or error — either way,
  // nothing is "in focus" anymore).
  fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });

  const result = buildResult(ctx, recipe_hash, errors.length === 0, logs, errors, start, render);
  if (stopped !== undefined) result.stopped = stopped;
  if (result.success && recipe.output?.measures !== undefined) result.measures = resolveMeasures(recipe.output.measures, ctx);
  if (result.success && recipe.output?.import !== undefined) result.import_part = resolveImportPart(recipe.output.import, ctx);

  // D-115 Phase 5 — dynamic-interval hint. Authors opt into this path
  // by writing a step with id `next_run_at` whose result is an epoch
  // ms number; the scheduler picks it up via `markFinished`'s
  // nextRunHint. Static-interval recipes leave the step absent and
  // this stays undefined. Non-finite / negative / non-numeric values
  // are ignored rather than surfaced as an error — a malformed value
  // would wedge the scheduler. `auto_run.dynamic` gating lives in the
  // scheduler (which ignores the hint when false); the engine always
  // surfaces what the recipe computed.
  const nextRunAt = hasOwnSafe(ctx.stores.step as Record<string, unknown>, NEXT_RUN_AT_STEP_ID)
    ? (ctx.stores.step as Record<string, unknown>)[NEXT_RUN_AT_STEP_ID]
    : undefined;
  if (typeof nextRunAt === 'number' && Number.isFinite(nextRunAt) && nextRunAt > 0) {
    result.next_run_at = nextRunAt;
  }

  // D-120 Phase 4.5 — emit the snapshot the next run should see.
  // Only on success: a partial run shouldn't poison `context.recipe.*`
  // with mid-execution outputs. The engine doesn't know the trigger
  // source, so it emits every time and lets the host choose; the server
  // host persists on cron + manual and DROPS it for `auto_run`.
  // Reactive continuity is a paired recipe with a convergent write, not
  // an engine snapshot (closed 2026-07-27) —
  // internal design notes.
  if (result.success && ctx.onContextRecipeSnapshot) {
    try {
      const snapshotResult = snapshotContextRecipe(recipe, ctx.stores);
      ctx.onContextRecipeSnapshot(snapshotResult);
    } catch {
      // Snapshot is best-effort — never break the run path. A failed
      // snapshot leaves prior state intact (next run still reads the
      // last successful snapshot from the per-pair store).
    }
  }

  return result;
};

/** Capture the same bounded hold in every execution phase. */
const pauseExecution = (
  ctx: ExecutionContext, recipe_hash: string, logs: StepLog[], start: number,
  stepId: string, e: unknown, phase: 'trigger' | 'prefetch' | 'sequential' = 'sequential',
): ExecutionResult => {
  const recipe = requireRecipe(ctx);
  // D-157 P1 slice 3 — preflight pause. The gateway wrapper around
  // `ctx.ingredientExecutor` raised `PreflightRequiredSignal`; the
  // step-runner re-threw it (not a normal step error). Snapshot the
  // run's `step.*` and end the execution with `awaiting_approval`
  // (I-4 — no held call). The host mints + persists the
  // `Checkpoint` from the snapshot; on `Approve` it re-instantiates
  // a fresh execution with `ctx.resumeFrom = { gated_step_id }` and
  // `ctx.stores.step` seeded from the checkpoint.
  // D-234 § 234.4 — THE SECOND CHECKPOINT MINT POINT. Structurally identical
  // to the preflight pause below it: a control-flow signal raised inside the
  // step, caught here rather than captured as a step error, ending the run
  // with a snapshot the host turns into a `Checkpoint`.
  //
  // ⛔ IT MUST PRECEDE THE PREFLIGHT BRANCH ONLY IF THE GUARDS OVERLAP — they
  // do not (different marker names), so order is not load-bearing here. What
  // IS load-bearing is that `step-runner` re-throws this signal instead of
  // swallowing it into `StepLog.error`; without that it never reaches this
  // loop and the run fails with an opaque error instead of pausing.
  if (isPeerAnswerRequiredSignal(e)) {
    fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });
    const piiSnapshot = ctx.piiLedgerStore?.serialize();
    return {
      recipe_id: recipe.recipe_id,
      recipe_hash,
      success: false,
      output: emptyOutput(),
      steps: logs,
      errors: [],
      duration_ms: Date.now() - start,
      validation_issues: [],
      awaiting_peer: {
        gated_step_id: stepId,
        ...(phase !== 'sequential' ? { execution_phase: phase } : {}),
        ...(ctx.stores.trigger ? { trigger_state: structuredClone(ctx.stores.trigger) } : {}),
        ...(phase === 'prefetch' ? { prefetch_completed: [...ctx.prefetchCompleted ?? []] } : {}),
        // Same structured clone the preflight pause takes — the host passes
        // it straight to `CheckpointStore.write` with no further copying.
        step_state: structuredClone(ctx.stores.step as Record<string, unknown>),
        ...listReads(ctx.stores),
        ...(e.foreach_progress !== undefined
          ? { foreach_progress: structuredClone(e.foreach_progress) }
          : {}),
        ...(piiSnapshot !== undefined ? { pii_ledgers: piiSnapshot } : {}),
        exchange_ref: e.exchange_ref,
        spec: e.spec,
      },
    };
  }
  // D-410 ruling 16, part 5c — A CALL HELD FOR A COLLEAGUE'S YES ENDS THE RUN AS A PEER'S QUESTION DOES. The gate
  // raises it as the preflight signal it already raises, so every catch between it and here re-throws it unchanged;
  // this is the one place that tells the two apart. ⛔ Never `awaiting_approval`: every consumer of that goes on to
  // raise or pair the OWNER's ask, and the owner answering here would be the owner's word, not the check (§3.8).
  if (isPreflightRequiredSignal(e) && e.person_approval !== undefined) {
    fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });
    const piiSnapshot = ctx.piiLedgerStore?.serialize();
    return {
      recipe_id: recipe.recipe_id,
      recipe_hash,
      success: false,
      output: emptyOutput(),
      steps: logs,
      errors: [],
      duration_ms: Date.now() - start,
      validation_issues: [],
      awaiting_peer: {
        gated_step_id: stepId,
        ...(phase !== 'sequential' ? { execution_phase: phase } : {}),
        ...(ctx.stores.trigger ? { trigger_state: structuredClone(ctx.stores.trigger) } : {}),
        ...(phase === 'prefetch' ? { prefetch_completed: [...ctx.prefetchCompleted ?? []] } : {}),
        step_state: structuredClone(ctx.stores.step as Record<string, unknown>),
        ...listReads(ctx.stores),
        ...(e.foreach_progress !== undefined
          ? { foreach_progress: structuredClone(e.foreach_progress) }
          : {}),
        ...(piiSnapshot !== undefined ? { pii_ledgers: piiSnapshot } : {}),
        person: e.person_approval,
      },
    };
  }
  if (isPreflightRequiredSignal(e)) {
    fireProgress(ctx, { type: 'focus_update', phase: 'done', step_id: null });
    // § 7 follow-on (pii-ledger-in-checkpoint) — serialize the run's pii
    // ledgers BEFORE the execution ends (the caller disposes the store on
    // settle). Undefined for the ~all runs that never minted a ledger —
    // the checkpoint then carries no snapshot field at all.
    const piiSnapshot = ctx.piiLedgerStore?.serialize();
    // D-157 server-wiring — read the gateway-attached `(tool_slug,
    // risk_tier, reason)` trio off the caught signal (when present)
    // and surface it on `awaiting_approval` so the host can pass it
    // straight into `PreflightAskContext`. Each field is forwarded
    // only when set — a legacy raise site (no details) leaves them
    // undefined and the host falls back to a bare ask.
    return {
      recipe_id: recipe.recipe_id,
      recipe_hash,
      success: false,
      output: emptyOutput(),
      steps: logs,
      errors: [],
      duration_ms: Date.now() - start,
      validation_issues: [],
      awaiting_approval: {
        ...(e.preapproval_nested_wait ? { preapproval_nested_wait: e.preapproval_nested_wait } : {}),
        gated_step_id: stepId,
        ...(phase !== 'sequential' ? { execution_phase: phase } : {}),
        ...(ctx.stores.trigger ? { trigger_state: structuredClone(ctx.stores.trigger) } : {}),
        ...(phase === 'prefetch' ? { prefetch_completed: [...ctx.prefetchCompleted ?? []] } : {}),
        step_state: structuredClone(ctx.stores.step as Record<string, unknown>),
        ...listReads(ctx.stores),
        ...(e.foreach_progress !== undefined
          ? { foreach_progress: structuredClone(e.foreach_progress) }
          : {}),
        ...(e.foreach_call !== undefined ? { foreach_call: structuredClone(e.foreach_call) } : {}),
        ...(e.tool_slug !== undefined ? { tool_slug: e.tool_slug } : {}),
        ...(e.risk_tier !== undefined ? { risk_tier: e.risk_tier } : {}),
        ...(e.reason !== undefined ? { reason: e.reason } : {}),
        // D-165 follow-on (op-identity binding) — forward the resolved
        // identity so the host persists it on `Checkpoint.approved_target`
        // for resume-time re-verification.
        ...(e.ingredient_slug !== undefined
          ? { ingredient_slug: e.ingredient_slug }
          : {}),
        ...(e.operation_id !== undefined
          ? { operation_id: e.operation_id }
          : {}),
        ...(e.connection_name !== undefined
          ? { connection_name: e.connection_name }
          : {}),
        // D-177 P5a (N.10) — forward the gateway-attached action-identity
        // hashes + resolved-args preview so the host can register the
        // hold as a batch-ask member. Absent on a non-canonicalizable
        // payload (per-hold ask fallback).
        ...(e.arg_shape_hash !== undefined
          ? { arg_shape_hash: e.arg_shape_hash }
          : {}),
        ...(e.canonical_payload_hash !== undefined
          ? { canonical_payload_hash: e.canonical_payload_hash }
          : {}),
        ...(e.resource_review !== undefined ? { resource_review: structuredClone(e.resource_review) } : {}),
        ...(e.args_preview !== undefined
          ? { args_preview: e.args_preview }
          : {}),
        ...(e.args_brief !== undefined ? { args_brief: e.args_brief } : {}),
        // D-177 P5b (N.11) — forward the open-projection preview: the
        // host's `grant_mode: 'open'` offer-feasibility marker + the
        // ask body's pinned/varies rendering. Absent on a refused walk
        // (the offer stays exact).
        ...(e.open_projection_preview !== undefined
          ? { open_projection_preview: e.open_projection_preview }
          : {}),
        // D-217 § 6.1 — forward the amplification bound so the ask body can
        // state what ONE approval actually buys. Absent on every
        // single-request hold.
        ...(e.egress_bound !== undefined
          ? { egress_bound: e.egress_bound }
          : {}),
        // D-202 Slice 1b — forward the quality-relevance marker so the host
        // persists it onto `Checkpoint.quality_relevant` and the answer-path
        // resumer records the owner's reject-driven quality signal. Absent on
        // every non-quality ask ⇒ no signal (behaviour-preserving).
        ...(e.quality_relevant !== undefined
          ? { quality_relevant: e.quality_relevant }
          : {}),
        ...(e.owner_override_offer !== undefined
          ? { owner_override_offer: e.owner_override_offer }
          : {}),
        ...(e.approval_clamped_from !== undefined
          ? { approval_clamped_from: e.approval_clamped_from }
          : {}),
        ...(e.authorization_provenance !== undefined
          ? { authorization_provenance: e.authorization_provenance }
          : {}),
        // § 7 follow-on — the run's pii ledgers ride the pause so a
        // fresh-process resume can still restore its aliases.
        ...(piiSnapshot !== undefined ? { pii_ledgers: piiSnapshot } : {}),
      },
    };
  }
  // Non-preflight exceptions are wrapped by `runStep` into a
  // `StepLog.error` — they never reach this catch in practice.
  // Defensive re-throw preserves the originating stack so a
  // genuine engine bug surfaces.
  throw e;
};

/** D-115 Phase 5 — run the `trigger_steps` phase.
 *
 *  Each trigger step executes via the same `runStep` path as sequential
 *  steps (so `transform` / `ingredient` / `guard` / `skip_when` /
 *  `fail_on` / `foreach` all work the same way). The step's result is
 *  stored under both `stores.step.<id>` (for in-phase refs like a later
 *  trigger step referencing an earlier one) and `stores.trigger.<id>`
 *  with `should_run` stripped so downstream prefetch + steps read
 *  `{{trigger.<id>.<field>}}` without the gate flag leaking through.
 *
 *  Outcomes:
 *    - step error          → treated like any sequential step error
 *                            (counter increments toward circuit breaker).
 *    - `should_run` absent  → defaulted to `false`; silent-skip. (Defensive
 *                            path — the validator shape-checks watchers
 *                            declaring `should_run: "boolean"` but refs
 *                            can produce surprises at runtime.)
 *    - any `should_run: false` → silent-skip, NO further trigger steps run.
 *    - all true            → proceed; `stores.trigger` stays populated. */
const runTriggerSteps = async (
  ctx: ExecutionContext, startIndex: number, recipeHash: string, startedAt: number,
): Promise<{ logs: StepLog[]; skipped: boolean; error?: ExecutionResult['errors'][number]; held?: ExecutionResult }> => {
  const recipe = requireRecipe(ctx);
  const triggerSteps = recipe.trigger_steps ?? [];
  const logs: StepLog[] = [];
  const storesMut = ctx.stores as { trigger?: Record<string, unknown> };
  if (!storesMut.trigger) storesMut.trigger = Object.create(null) as Record<string, unknown>;
  const previousAddressing = ctx.preapprovalAddressing;
  if (previousAddressing) ctx.preapprovalAddressing = { ...previousAddressing, phase: 'trigger' };
  try {
    for (const step of triggerSteps.slice(startIndex)) {
      let log: StepLog;
      try { log = await runStep(step, ctx); }
      catch (error) {
        return { logs, skipped: false, held: pauseExecution(ctx, recipeHash, logs, startedAt, step.id, error, 'trigger') };
      }
      logs.push(log);

      if (log.error) {
        return { logs, skipped: false, error: log.error };
      }

      if (log.skipped) {
        // `skip_when` or D-101 account gate zeroed the step result; treat
        // as should_run=false (the author's skip_when expresses "don't
        // run this tick", which is exactly the silent-skip semantics).
        return { logs, skipped: true };
      }

      const out = log.result;
      const shouldRun = isTriggerShouldRun(out);
      const triggerStore = storesMut.trigger as Record<string, unknown>;
      setNamespaceValue(triggerStore, step.id, stripShouldRun(out));

      if (!shouldRun) {
        return { logs, skipped: true };
      }
    }
    return { logs, skipped: false };
  } finally {
    if (previousAddressing) ctx.preapprovalAddressing = previousAddressing;
  }
};

const isTriggerShouldRun = (result: unknown): boolean => {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
  const v = (result as Record<string, unknown>).should_run;
  return v === true;
};

const stripShouldRun = (result: unknown): unknown => {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result;
  const { should_run: _, ...rest } = result as Record<string, unknown>;
  return rest;
};

const buildBudgetExceededError = (
  recipeId: string,
  budgetMs: number,
  elapsedMs: number,
): ExecutionResult['errors'][number] => ({
  error_id: `budget-${Date.now().toString(36)}`,
  code: 'RECIPE_BUDGET_EXCEEDED',
  message: `Recipe exceeded its ${budgetMs}ms budget (elapsed ${elapsedMs}ms).`,
  severity: 'error',
  source: {
    recipe_id: recipeId,
    step_id: null,
    ingredient_slug: null,
  },
  details: {
    budget_ms: budgetMs,
    elapsed_ms: elapsedMs,
  },
  timestamp: new Date().toISOString(),
  retryable: false,
});

/** Synthesize a RecipeError from a list of validation issues. Uses the
 *  first error as the primary message and lists the rest in details. */
const buildValidationError = (
  recipeId: string,
  issues: ValidationIssue[],
): ExecutionResult['errors'][number] => {
  const first = issues[0];
  const message = first
    ? `Recipe failed preflight validation: [${first.code}] ${first.path || '<root>'} — ${first.message}`
    : 'Recipe failed preflight validation';
  return {
    error_id: `val-${Date.now().toString(36)}`,
    code: 'RECIPE_VALIDATION_FAILED',
    message,
    severity: 'fatal',
    source: {
      recipe_id: recipeId,
      step_id: null,
      ingredient_slug: null,
    },
    details: {
      issue_count: issues.length,
      issues: issues.map((i) => ({
        code: i.code, path: i.path, message: i.message, severity: i.severity,
      })),
    },
    timestamp: new Date().toISOString(),
    retryable: false,
  };
};

/** Fire a progress event if the caller supplied a callback. Swallows
 *  callback exceptions so a bad UI listener can never break a run. */
export const fireProgress = (ctx: ExecutionContext, event: ProgressEvent): void => {
  if (!ctx.onProgress) return;
  try {
    ctx.onProgress(event);
  } catch {
    // Intentional: progress delivery is best-effort. A broken listener
    // is a UI bug, not an execution bug.
  }
};

/** Extract default value from a recipe variable (primitive shorthand or ValueHint object).
 *  Exported as `extractVariableDefault` (engine index) so the held-action
 *  idempotency identity can resolve a recipe's variable defaults the SAME way
 *  the engine does — the audit anchor's `config_snapshot` carries resolved
 *  defaults, so the dedup key must resolve them too or it never matches. */
export const extractDefault = (val: unknown): unknown => {
  if (Array.isArray(val)) return val[0];
  if (val != null && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (hasOwnSafe(obj, 'default')) return obj.default;
    // A plain object here is a ValueHint by the VariableDefault contract
    // (same `label` discriminant as ui-shared's isValueHint). A hint with
    // no `default` must NOT materialize the hint object itself into
    // config — an optional unset variable stays undefined so `is_null`
    // guards and `coalesce` fallbacks behave.
    // ⛔ A choice (`enum`) too: it used to take its first option, so a
    // partner who renamed a task also set its priority to "low".
    if (hasOwnSafe(obj, 'label') && typeof obj.label === 'string') return undefined;
  }
  return val;
};

/** Resolve all output render sections against the current stores. Shared by
 *  the progressive render_ready emitter and the final output resolution.
 *
 *  D-167 P4 Slice 3 — engine output guarantee. A `pii-protect` step swaps
 *  tagged PII for run-local alias tokens (`pii.Person1`, `m1@d1.invalid`) an LLM
 *  step can reason over; the matching `pii-restore` step swaps them back. If
 *  that restore is missing, skipped, or the run halted before it, the output
 *  would otherwise surface the aliases to the user. We restore each section's
 *  DATA against the run's still-live ledger right here, at the single helper
 *  behind BOTH user-facing renders — the progressive `render_ready` event and
 *  the final `ExecutionResult.output` — so neither can carry a run-local alias
 *  even when the recipe author forgot the restore step. Only `data` is restored:
 *  `type` / `label` come from the recipe's static output config (never a step
 *  output) so they can't hold an alias, and walking them would risk a false
 *  regex match. `restoreAll` short-circuits to the same value when the run never
 *  aliased anything, so the ~all recipes that don't use `pii-protect` pay
 *  nothing (no deep walk). This runs inside `executeRecipeInner`, before the
 *  run-local store is disposed (see `executeRecipe`). The other way a run hands
 *  its result on — a fired `output.exchange` — is restored the same way in
 *  `buildExchangeFirePayload`. Mid-run egress that ACTS
 *  on aliased data (a notify / durable-write step) is deliberately NOT covered
 *  here — that is the `missing_pii_restore` validator warning's remaining job. */
const resolveOutputRender = (
  sections: OutputSection[],
  ctx: ExecutionContext,
  outputRecipeHash: string,
): ResolvedOutputSection[] =>
  listNotes(sections.map((section, sectionIndex) => {
    const data = resolveValue(
      `{{step.${section.source.replace('step.', '')}}}`,
      ctx.stores,
    );
    const restored = ctx.piiLedgerStore
      ? ctx.piiLedgerStore.restoreAll(data)
      : data;
    const filter = section.type === 'filter'
      ? resolveFilterDescriptor(
          section,
          sectionIndex,
          requireRecipe(ctx).variables ?? {},
          ctx.stores.config as Record<string, unknown>,
          restored,
          outputRecipeHash,
        )
      : undefined;
    const record_fields = section.type === 'record_fields'
      ? resolveRecordFields(
          section.entity,
          ctx.entityFields?.(section.entity) ?? null,
          restored,
          section.fields,
        )
      : undefined;
    const record_source = (() => {
      if (!record_fields || record_fields.unresolved) return undefined;
      const stepId = outputSourceStepId(section.source);
      if (stepId === null) return undefined;
      try {
        return ctx.recordOutputSource?.(record_fields.entity, stepId);
      } catch {
        // Source inference is optional; losing it must not lose the result.
        return undefined;
      }
    })();
    // A `table` resolves COLUMNS only when it names an entity. Without one it
    // is the hand-written table it always was and this stays absent, so every
    // shipped table renders through the path it already used.
    const record_columns = section.type === 'table' && typeof section.entity === 'string'
      ? resolveRecordColumns(
          section.entity,
          ctx.entityFields?.(section.entity) ?? null,
          section.fields,
        )
      : undefined;
    // The editable grid. Its editable set is the DERIVED columns minus the
    // identity one — an `id` is what the row IS, and letting it be typed would
    // make a correction indistinguishable from a re-parent.
    // ⛔ An entity is a CONVENIENCE here, not a requirement. The grid collects
    // values; the recipe that receives them decides what they mean, and its
    // rows need not be one entity's shape — a collection sheet's row is a JOIN
    // plus a blank column for a human, which is exactly what someone wants to
    // type into. Requiring an entity forced that case to be reshaped into
    // "seed blank child records" to fit.
    //
    // With an entity the schema names the typeable set (minus the identity);
    // without one the author names it outright. Either way ONLY named columns
    // are typeable, which is the property that matters.
    const table_edit = section.type === 'table' && section.edit !== undefined
      ? {
          section_index: sectionIndex,
          recipe_hash: outputRecipeHash,
          into: section.edit.into,
          submit: section.edit.submit,
          rows: section.edit.rows ?? 'add_remove',
          // Presentation only — narrowing what a ref picker OFFERS, never what
          // the write admits.
          //
          // ⛔ RESOLVED AGAINST CONFIG, because the useful scope is per-RUN.
          // "Which tree is this grid for" is a choice the owner makes at the
          // form, so `{ root_ref: '{{config.tree}}' }` has to become the tree
          // they picked. Authored-static only would serve a pack with a fixed
          // set of dimensions and no other — and tags are DATA.
          ...(section.edit.scopes === undefined ? {} : {
            scopes: resolveTableEditScopes(
              section.edit.scopes, ctx.stores.config as Record<string, unknown>),
          }),
          ...resolveTableEditColumns(section.edit, record_columns),
          hidden: resolveTableEditHidden(
            section.edit,
            requireRecipe(ctx).variables ?? {},
            ctx.stores.config as Record<string, unknown>,
          ),
        }
      : undefined;
    // D-282 B6 — the selectable table. Same two host-derived facts as its
    // editable sibling (the section's immutable identity, and the run-level
    // values that must ride back), plus the ONE thing a selection needs that an
    // edit does not: which row field IS the id.
    //
    // ⛔ THE IDENTITY IS RESOLVED HERE, ONCE. With an entity it is the schema's
    // single `kind: 'id'` column; without one the author names it. Leaving it
    // to each renderer would put a second copy of the identity rule in every
    // surface, and two copies that disagree submit the WRONG records — silently,
    // because one id is as plausible a string as another.
    //
    // ⚠ Unresolvable is REPORTED, never guessed. A table whose entity declares
    // no single id column renders with no checkboxes and a reason, which is the
    // same discipline `record_columns.unresolved` already follows.
    const table_select = section.type === 'table' && section.select !== undefined
      ? (() => {
          const authored = section.select.id_field;
          const declared = authored !== undefined && authored.trim().length > 0
            ? authored
            : (() => {
              const ids = (record_columns?.columns ?? [])
                .filter((column) => column.kind === 'id');
              return ids.length === 1 ? ids[0]!.field : null;
            })();
          return {
            section_index: sectionIndex,
            recipe_hash: outputRecipeHash,
            into: section.select.into,
            submit: section.select.submit,
            id_field: declared ?? '',
            hidden: resolveTableEditHidden(
              section.select,
              requireRecipe(ctx).variables ?? {},
              ctx.stores.config as Record<string, unknown>,
            ),
            ...(declared === null ? { unresolved: 'no_identity' as const } : {}),
          };
        })()
      : undefined;
    return {
      type: section.type,
      data: restored,
      ...(section.label ? { label: section.label } : {}),
      // Authored, not host-derived — it names a field of the rows the step
      // produced, so it rides across unchanged like `label` does. Narrowed on
      // `type` for the same reason `edit` and `entity` above are: it is a facet
      // of the table section, not of every section.
      ...(section.type === 'table'
        && typeof section.group_by === 'string'
        && section.group_by.trim().length > 0
        ? { group_by: section.group_by }
        : {}),
      ...(filter !== undefined ? { filter } : {}),
      ...(record_fields !== undefined ? { record_fields } : {}),
      ...(record_source !== undefined ? { record_source } : {}),
      ...(record_columns !== undefined ? { record_columns } : {}),
      ...(table_edit !== undefined ? { table_edit } : {}),
      ...(table_select !== undefined ? { table_select } : {}),
    };
  }), sections, ctx.stores, requireRecipe(ctx).variables);


/** Split an editable grid's shown columns into the two sets a submission needs:
 *  what the owner may TYPE, and what rides along unchanged.
 *
 *  ⛔ Carry is every shown column that is not editable — computed from the
 *  editable set itself, not from `edit.columns`. When an author omits
 *  `edit.columns` the whole non-identity set is typeable and the IDENTITY is
 *  exactly what is left; deriving carry from the authored list instead would
 *  make that case submit rows that cannot say what they are. */
const resolveTableEditColumns = (
  edit: TableEditSpec,
  columns: ResolvedRecordColumnsDescriptor | undefined,
): { editable: string[]; carry: string[] } => {
  if (columns === undefined) {
    // No entity: the host does not know the shown columns, so nothing can be
    // carried. The author named the typeable set outright.
    return { editable: [...(edit.columns ?? [])], carry: [] };
  }
  const editable: string[] = [];
  const carry: string[] = [];
  for (const column of columns.columns) {
    // An `id` is never typeable: it is what the row IS, and editing it would
    // make a correction indistinguishable from a re-parent.
    const typeable = column.kind !== 'id'
      && (edit.columns === undefined || edit.columns.includes(column.field));
    (typeable ? editable : carry).push(column.field);
  }
  return { editable, carry };
};

/** Effective values for an editable grid's `hidden` variables.
 *
 *  Mirrors `resolveFilterDescriptor`'s discipline deliberately: only DECLARED
 *  variables, values cloned from host state rather than echoed from a client,
 *  and a key with no effective value omitted rather than sent as undefined.
 *  Two copies of that rule could disagree, and the disagreement would be a
 *  submission carrying a value the recipe never declared. */
/** Substitute `{{config.X}}` in a picker scope with the run's effective value.
 *
 *  ⚠ CONFIG ONLY. Literal prefixes/suffixes are supported because record ids
 *  and stored refs intentionally differ (`department` vs `tag/department`),
 *  and a scope filters the STORED field. This is still deliberately tiny: only
 *  config placeholders inside a string, no step/context access or expressions.
 *  A value with no placeholder stays authored-static. */
const resolveTableEditScopes = (
  scopes: Readonly<Record<string, Readonly<Record<string, string>>>>,
  config: Record<string, unknown>,
): Record<string, Record<string, string>> => {
  const out: Record<string, Record<string, string>> = {};
  for (const [column, filter] of Object.entries(scopes)) {
    const resolved: Record<string, string> = {};
    for (const [field, value] of Object.entries(filter)) {
      let matched = false;
      let unresolved = false;
      const next = value.replace(
        /\{\{\s*config\.([A-Za-z_][\w]*)\s*\}\}/g,
        (_whole, key: string) => {
          matched = true;
          const from = hasOwnSafe(config, key) ? config[key] : undefined;
          if (
            (typeof from !== 'string' && typeof from !== 'number' && typeof from !== 'boolean')
            || String(from).length === 0
          ) {
            unresolved = true;
            return '';
          }
          return String(from);
        },
      );
      // ⛔ An unresolved ref is DROPPED, never passed through as `{{config.x}}`.
      // A literal template compared against a stored field matches nothing, and
      // a picker that offers nothing reads as "there are none" rather than as a
      // wiring mistake.
      if (!unresolved && next.length > 0) resolved[field] = matched ? next : value;
    }
    if (Object.keys(resolved).length > 0) out[column] = resolved;
  }
  return out;
};

const resolveTableEditHidden = (
  spec: { hidden?: string[] },
  variables: Record<string, VariableDefault>,
  config: Record<string, unknown>,
): Record<string, unknown> => {
  const values: Record<string, unknown> = {};
  for (const key of spec.hidden ?? []) {
    // ⛔ Undeclared keys are dropped here AND refused at install by the
    // validator. The server admits only declared ones, so passing one through
    // would build a submission the server then rejects wholesale — the grid
    // would look broken rather than the recipe.
    if (!hasOwnSafe(variables, key)) continue;
    if (!hasOwnSafe(config, key) || config[key] === undefined) continue;
    values[key] = cloneDescriptorValue(config[key]);
  }
  return values;
};

const cloneDescriptorValue = <T>(value: T): T => structuredClone(value);

/** D-222 — derive the transport descriptor exclusively from the executed
 *  recipe snapshot and effective config. The client supplies none of these
 *  members. Hidden values never transit a DOM string: their JSON type is
 *  cloned directly from host state, with undefined omitted and null retained. */
const resolveFilterDescriptor = (
  section: FilterOutputSection,
  sectionIndex: number,
  variables: Record<string, VariableDefault>,
  config: Record<string, unknown>,
  source: unknown,
  recipeHash: string,
): ResolvedFilterDescriptor | undefined => {
  const listed = [...section.fields, ...section.hidden];
  const definitions: Record<string, VariableDefault> = {};
  const values: Record<string, unknown> = {};
  for (const key of listed) {
    if (!hasOwnSafe(variables, key)) continue;
    definitions[key] = cloneDescriptorValue(variables[key]!);
    if (!hasOwnSafe(config, key) || config[key] === undefined) continue;
    values[key] = cloneDescriptorValue(config[key]);
  }

  let paging: ResolvedFilterDescriptor['paging'];
  const cursorDef = variables.cursor;
  if (
    section.hidden.includes('cursor')
    && cursorDef !== undefined
    && extractDefault(cursorDef) === ''
    && source !== null
    && typeof source === 'object'
    && !Array.isArray(source)
  ) {
    const sourceRecord = source as Record<string, unknown>;
    const next = sourceRecord.next_cursor;
    const prev = sourceRecord.prev_cursor;
    // A present malformed cursor invalidates the resolved filter descriptor.
    // The host then renders its existing invalid-descriptor error instead of
    // silently hiding pagination or coercing an authority-bearing token.
    //
    // `null` is NOT malformed — it is JSON's way of saying "no value", and it
    // is what a real API returns on the LAST page: Cal.com's `/v2/bookings`
    // sends `pagination.nextCursor: null` there (verified live). Treating it as
    // malformed deleted the entire filter block — every control, not just the
    // Next button — on the last page of any vendor-backed list, which is the
    // page you only reach once paging already works. It also forced every such
    // recipe to carry a ternary between two object shapes purely to turn a null
    // into an absent key.
    //
    // A number, boolean, or object still invalidates: those are a token being
    // coerced, which is what the guard was written for.
    const nextAbsent = next === undefined || next === null;
    const prevAbsent = prev === undefined || prev === null;
    if ((!nextAbsent && typeof next !== 'string')
        || (!prevAbsent && typeof prev !== 'string')) return undefined;
    const candidate: NonNullable<ResolvedFilterDescriptor['paging']> = {};
    if (typeof next === 'string') candidate.next_cursor = next;
    if (typeof prev === 'string') candidate.prev_cursor = prev;
    if (Object.keys(candidate).length > 0) paging = candidate;
  }

  return {
    section_index: sectionIndex,
    recipe_hash: recipeHash,
    fields: [...section.fields],
    hidden: [...section.hidden],
    submit: section.submit,
    definitions,
    values,
    ...(paging !== undefined ? { paging } : {}),
  };
};

/** A value of the finished run for its host, with what the run had hidden from a model put back. */
const resolveForHost = (ref: unknown, ctx: ExecutionContext): unknown => {
  const value = resolveValue(ref, ctx.stores);
  return ctx.piiLedgerStore ? ctx.piiLedgerStore.restoreAll(value) : value;
};

/** D-437 §4.2 — `save` is a name, not a value of the run: the import reads it from the recipe. */
const resolveImportPart = ({ rows, next, list, last, total, account }: RecipeImport, ctx: ExecutionContext): ResolvedImportPart => ({
  rows: resolveForHost(rows, ctx),
  ...(next !== undefined ? { next: resolveForHost(next, ctx) } : {}),
  ...(list !== undefined ? { list: resolveForHost(list, ctx) } : {}),
  ...(last !== undefined ? { last: resolveForHost(last, ctx) } : {}),
  ...(total !== undefined ? { total: resolveForHost(total, ctx) } : {}),
  ...(account !== undefined ? { account: resolveForHost(account, ctx) } : {}),
});

/** D-419 §5.2 — the numbers a goal follows, read from the finished run's steps. A value is a number, or a decimal as
 *  Records writes one; anything else (a step that did not run, text) is no number, and `complete` is true only when the
 *  run says true: a goal keeps the rest as a read that failed, never as a zero. */
const resolveMeasures = (measures: readonly RecipeMeasure[], ctx: ExecutionContext): ResolvedRecipeMeasure[] =>
  measures.map((measure) => {
    const read = (ref: unknown): unknown => resolveForHost(ref, ctx);
    const raw = read(measure.value);
    const value = typeof raw === 'string' && /^-?\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw) : raw;
    const unit = measure.unit === undefined ? undefined : read(measure.unit);
    const left_out = measure.not_counted === undefined ? undefined : read(measure.not_counted);
    return {
      label: measure.label,
      value: typeof value === 'number' && Number.isFinite(value) ? value : null,
      ...(typeof unit === 'string' && unit.trim() !== '' ? { unit: unit.trim() } : {}),
      complete: read(measure.complete) === true,
      ...(typeof left_out === 'string' && left_out.trim() !== '' ? { not_counted: left_out.trim().slice(0, RECIPE_MEASURE_NOT_COUNTED_MAX) } : {}),
    };
  });

const buildResult = (
  ctx: ExecutionContext, recipe_hash: string, success: boolean, steps: StepLog[],
  errors: ExecutionResult['errors'], start: number,
  render?: ResolvedOutputSection[],
): ExecutionResult => ({
  recipe_id: requireRecipe(ctx).recipe_id,
  recipe_hash,
  success,
  // PII aliases were already restored when `render` was resolved (see
  // `resolveOutputRender`), so the output is alias-free by construction.
  output: renderOutput(render ?? []),
  steps,
  errors,
  duration_ms: Date.now() - start,
  validation_issues: [],
});

// ────────────────────────────────────────────────────────────────
// L2 step-cache integration
// ────────────────────────────────────────────────────────────────

/** TTL floor for pure-transform + guard step-cache entries. Pure
 *  functions have no data-freshness bound — the content-addressable
 *  key encodes every input that can affect the output, so a stale
 *  entry is literally impossible unless transform code itself changes
 *  (caller can clear the store on an engine-code upgrade to handle
 *  that). The only real bound on a pure entry's lifetime is storage
 *  pressure, handled by LRU. We set a generous floor so recipes with
 *  short recipe.ttl still get meaningful cache coverage. */
const STEP_CACHE_PURE_TTL_SECONDS = 24 * 60 * 60; // 24h

type StepCache = NonNullable<ExecutionContext['stepCache']>;
type CachePolicy = { seed: StepSeed; ttlSec: number; entryCategory: string | undefined };

/** Decide whether a step should hit the L2 cache and, if so, its
 *  effective TTL + broadcast category. Emits `skipped` status with a
 *  reason for every non-cacheable branch so observers see the decision
 *  even when we bypass. Returns null when the step must bypass. */
const decideCachePolicy = (
  seed: StepSeed | undefined,
  step: RecipeStep,
  ingredientPolicy: StepCache['ingredientPolicy'],
  recipeTtl: number,
  onStatus: StepCache['onStatus'],
  stepId: string,
): CachePolicy | null => {
  if (!seed) {
    onStatus?.('skipped', { step_id: stepId, reason: 'non-cacheable' });
    return null;
  }
  if (seed.cacheable) {
    // Transforms + guards are pure — content-addressable key captures
    // every input that affects output, so the only bound on lifetime
    // is storage pressure (LRU). 24h floor keeps short-ttl recipes
    // useful for replay.
    return {
      seed,
      ttlSec: Math.max(recipeTtl, STEP_CACHE_PURE_TTL_SECONDS),
      entryCategory: 'step',
    };
  }
  if (seed.ingredientCandidate) {
    const slug = (step as { ingredient?: string }).ingredient;
    if (!slug) {
      onStatus?.('skipped', { step_id: stepId, reason: 'no-manifest' });
      return null;
    }
    const policy = ingredientPolicy(slug);
    if (!policy?.cacheable) {
      onStatus?.('skipped', { step_id: stepId, reason: policy ? 'ingredient-policy' : 'no-manifest' });
      return null;
    }
    return {
      seed,
      ttlSec: Math.max(recipeTtl, policy.ttl_seconds),
      entryCategory: policy.category,
    };
  }
  onStatus?.('skipped', { step_id: stepId, reason: 'non-cacheable' });
  return null;
};

/** Replay a cache hit: populate `stores.step` so downstream refs
 *  resolve, bump LRU (sliding TTL for pure steps — the content-
 *  addressable key guarantees correctness; ingredient steps keep
 *  fixed expiry to match L1's freshness contract), and synthesize
 *  the StepLog the uncached path would have produced. */
const replayCachedEntry = async (
  ctx: ExecutionContext,
  store: StepCache['store'],
  cached: CacheEntry,
  key: string,
  seed: StepSeed,
  stepId: string,
  ttlSec: number,
  nowMs: number,
  onStatus: StepCache['onStatus'],
): Promise<StepLog> => {
  setNamespaceValue(ctx.stores.step as Record<string, unknown>, stepId, cached.value);
  // Cache-hit replays bypass runStep, so the per-ctx size counter
  // wouldn't see the write otherwise — leaving a recipe that's 100%
  // cache hits uncharged against the context cap. Track it here too.
  trackContextSize(ctx, cached.value);
  const nextExpires = seed.cacheable ? nowMs + ttlSec * 1000 : undefined;
  if (store.touch) {
    await store.touch(key, {
      last_accessed_at: nowMs,
      ...(nextExpires !== undefined ? { expires_at: nextExpires } : {}),
    });
  } else {
    // Fallback — full set() path (broadcasts for peer-wrapped stores).
    await store.set({
      ...cached,
      last_accessed_at: nowMs,
      ...(nextExpires !== undefined ? { expires_at: nextExpires } : {}),
    });
  }
  onStatus?.('hit', { step_id: stepId, key, age_ms: nowMs - cached.created_at });
  return {
    id: stepId,
    type: seedKindToStepLogType(seed.kind),
    skipped: false,
    result: cached.value,
    error: null,
    duration_ms: 0,
  };
};

/** Persist a successful step result to the L2 store. Caller guarantees
 *  the step produced a real value (no error, not skipped, not null). */
const writeMissToCache = async (
  store: StepCache['store'],
  key: string,
  log: StepLog,
  seed: StepSeed,
  step: RecipeStep,
  recipeId: string,
  ttlSec: number,
  entryCategory: string | undefined,
  nowMs: number,
): Promise<void> => {
  await store.set({
    key,
    value: log.result,
    expires_at: nowMs + ttlSec * 1000,
    recipe_id: recipeId,
    ingredient_slug: seed.kind === 'ingredient'
      ? ((step as { ingredient?: string }).ingredient ?? `step:${seed.kind}`)
      : `step:${seed.kind}`,
    size_bytes: estimateSize(log.result),
    created_at: nowMs,
    last_accessed_at: nowMs,
    ...(entryCategory ? { category: entryCategory as 'data' | 'ai' | 'step' } : {}),
    risk_tier: 'read',
  });
};

/** Build the sequential-step executor with cache lookup + write.
 *
 *  Separated from the loop so the happy path stays in execute(); when
 *  ctx.stepCache is omitted, we skip all of this and use raw runStep.
 *
 *  The cache lookup/write is inlined here because it needs the full
 *  run context: on a cache hit we populate `ctx.stores.step[id]` (so
 *  downstream steps see the replayed value) and synthesize a StepLog
 *  (so the trace + error surface stay consistent with the uncached
 *  path). A generic step-runner wrapper could reach neither without a
 *  side-channel. */
const buildCachedStepRunner = async (
  ctx: ExecutionContext,
  steps: readonly RecipeStep[],
): Promise<(step: RecipeStep) => Promise<StepLog>> => {
  const recipe = requireRecipe(ctx);
  const { store, ingredientPolicy, onStatus, getIngredientVersion } = ctx.stepCache!;
  const seeds = await analyzeSteps([...steps], { getIngredientVersion });
  const seedById = new Map(seeds.filter((s) => s.id).map((s) => [s.id, s]));
  const recipe_ttl = recipe.ttl ?? 0;
  const recipe_id = recipe.recipe_id;

  const { computeStepCacheKey } = await import('./step-seed.js');
  const { currencyIn, resolveRef } = await import('@recued/contracts');

  return async (step: RecipeStep): Promise<StepLog> => {
    const stepId = (step as { id?: string }).id ?? '';

    // Step-level cache freshness (`BaseStep.cache`). L2 honours the same
    // `CacheFreshness` contract L1 (`withIngredientCache`) does:
    //   - `fresh`      → bypass L2 entirely: neither read nor write.
    //   - `any`        → replay a cached entry even past its TTL.
    //   - `acceptable` → (default) replay only an unexpired entry.
    // A step's own `cache` wins; else a read the run makes before a write is
    // fresh (`step-seed.ts`); else the default.
    // D-410 ruling 16, part 5 — a check's evidence run reads everything fresh, above a step's own `cache`.
    // D-437 — so does a part of a vendor's list.
    const freshness = ctx.allReadsFresh === true || ('ingredient' in step && step.from !== undefined) ? 'fresh'
      : step.cache ?? (ctx.readFreshSteps?.has(stepId) ? 'fresh' : 'acceptable');

    // `fresh` bypasses the cache before any lookup — matches L1 and the
    // `CacheFreshness` contract ("Cache is neither read nor written").
    if (freshness === 'fresh') {
      onStatus?.('skipped', { step_id: stepId, reason: 'fresh' });
      return runStep(step, ctx);
    }

    const policy = decideCachePolicy(
      seedById.get(stepId), step, ingredientPolicy, recipe_ttl, onStatus, stepId,
    );
    if (!policy) return runStep(step, ctx);

    // ⛔ The records the step names are read BEFORE the key is made, and the step then works on those same values. Read as it
    // ran, after the key, each was missing from the key: a step kept what a shared record, a memory or an annotation said on
    // its first run, and as every use keeps an answer for another day, a daily workflow never saw a change (2026-12-24).
    await loadNamedRecords(step, ctx);

    // Content-addressable key — resolver walks live stores so refs
    // like `{{step.prev.field}}` read from steps that already ran.
    const resolver = {
      resolve: (ref: { ns: string; path: string }) =>
        resolveRef(`{{${ref.ns}.${ref.path}}}`, ctx.stores),
      currency: () => currencyIn(ctx.stores),
    };
    const key = await computeStepCacheKey(policy.seed, resolver);
    const nowMs = Date.now();
    const cached = await store.get(key);

    // `acceptable` replays only an unexpired entry; `any` replays a
    // cached entry regardless of TTL (progressive render — staleness is
    // acceptable, a later pass re-runs expired steps).
    if (cached && (cached.expires_at > nowMs || freshness === 'any')) {
      const replayed = await replayCachedEntry(
        ctx, store, cached, key, policy.seed, stepId, policy.ttlSec, nowMs, onStatus,
      );
      trackList(step, replayed.result, ctx.stores);
      // The key covers every ref of the step, `stop_when`'s included, so the
      // condition reads the same inputs it did when this value was cached.
      return stopsRun(step, ctx) ? { ...replayed, stopped: true } : replayed;
    }

    onStatus?.('miss', { step_id: stepId, key });
    const log = await runStep(step, ctx, true);
    if (!log.error && !log.skipped && log.result !== null && log.result !== undefined) {
      await writeMissToCache(
        store, key, log, policy.seed, step, recipe_id,
        policy.ttlSec, policy.entryCategory, nowMs,
      );
    }
    return log;
  };
};

const seedKindToStepLogType = (kind: string): StepLog['type'] =>
  kind === 'transform' || kind === 'ingredient' || kind === 'guard'
    ? kind
    : 'transform';
