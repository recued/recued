export { executeRecipe } from './execute.js';
export { simulateRecipe, type RecipeSimulationInput, type RecipeSimulationResult, type SimulatedStep } from './recipe-simulation.js';
export { runRecipeRegression, normalizeRecipeRegressionSuite, normalizeRegressionRecipe, checkRecipeRegressionAssertion } from './recipe-regression.js';
// D-157 Part C — held-action idempotency resolves a recipe's variable defaults
// the SAME way the engine does (the audit `config_snapshot` carries resolved
// defaults; the dedup key must match) via the canonical extractor.
export { extractDefault as extractVariableDefault } from './execute.js';
export { leaveOutBlankSettings, resolveStepArgs } from './step-args.js';
// D-157 server-wiring — prototype-safe namespace writers are exposed
// so the host's `ExecuteRequest.resume_from` seeder
// (`backend/server/src/execute-handler.ts`) reuses the same guards the
// engine's step-runner uses, keeping checkpoint replay on the same
// `__proto__`/`constructor`/`prototype` reject list.
export {
  assignOwnSafe,
  setNamespaceValue,
  isPrototypeSensitiveKey,
} from './store-safety.js';
export {
  NestedRunNotCompletedError,
  assertNestedRunCompleted,
  RecipeCycleError,
  assertNoRecipeCycle,
  extendHeldRecipes,
  seedHeldRecipes,
  wouldCycle,
} from './local-recipe-cycle.js';
export type { LocalRecipeInvokeCall, LocalRecipeInvoker } from './types.js';
export {
  acknowledgementFor,
  buildExchangeFirePayload,
  classifyRunFailure,
  fireExchangeOutput,
} from './fire-exchange-output.js';
export type {
  ExchangeAcknowledgement,
  ExchangeFireHandler,
  ExchangeFireOutcome,
  ExchangeFirePayload,
} from './fire-exchange-output.js';
export { evaluateCondition } from './condition.js';
// D-201 Slice 10BN — the server's stop reads a loop's progress as the engine's
// replay does.
export { adapterErrorCode, loopAskedBeforeAnyItemRan, recordNotificationMisses } from './step-runner.js';
// D-402 ruling 19 — the steps a run's settings alone decide, for the question before it.
export { settleSteps, stepsLeftOut, type SettledSteps } from './settled-steps.js';
export { createTransformContext } from './context.js';
export type { StepEffect } from './step-seed.js';
export { createDryRunExecutor, generateMockData } from './dry-run.js';
export type {
  ExecutionContext, ExecutionResult, StepLog, IngredientExecutor, ReplayedStep,
  CliInvocationCall, CliInvocationExecutor,
  OperationBoundWebhookConsumerIdentity, OperationBoundWebhookCall,
  PreparedOperationBoundWebhookDispatch,
  OperationBoundWebhookResolver,
  ProgressEvent, ProgressCallback,
  CatalogGrantCall, CatalogGrantMintCall, CatalogSessionGrantHooks,
  ListPositionHost, ListPositionOf,
  OperationRefusal,
} from './types.js';
export {
  preflight,
  findMissingVariables,
  findMissingVaultEntries,
  findRoleRestrictions,
  collectIngredientSlugs,
  type MissingInput,
  type MissingKind,
  type ManifestGetter,
  type VaultChecker,
} from './preflight.js';
// ── L2 step cache — content-addressable per-step memoization ──
export {
  analyzeStep,
  analyzeSteps,
  computeStepCacheKey,
  canonicalStepSpec,
  type StepSeed,
  type StepKind,
  type RefPath,
  type DepResolver,
  type AnalyzeStepOptions,
} from './step-seed.js';
export { prefetchSharedRefs } from './shared-prefetch.js';
export { parseAnnotationLinkRef, type AnnotationLinkRef } from '@recued/contracts';
export { resumeFromApproval, type InProcessResumeFrom, type PauseToResume } from './resume-from-approval.js';
export type {
  SharedKeyResolver,
  SharedResolvers,
} from './shared-prefetch.js';
// D-120 Phase 4.5 — `context.recipe.*` durability helpers.
export {
  snapshotContextRecipe,
  injectContextRecipe,
  type ContextRecipeStore,
  type ContextRecipeSnapshotResult,
} from './context-recipe.js';
// D-120 Phase 7.5 — `run_mode` derivation. Pure helper; hosts call
// it before stamping `audit_log.run_mode` so declarative recipe
// overrides + trigger inference share one source of truth.
export {
  deriveRunMode,
  KNOWN_TRIGGER_SOURCES,
  type KnownTriggerSource,
} from './run-mode.js';

// D-126 Phase 2.3 — Adapter registry runtime wiring.
export {
  createAdapterRegistry,
  type AdapterRegistry,
  type AdapterRegistryDeps,
} from './adapters/registry.js';

// Poll-manager / G6 — the watch poll loop invokes catalog operations
// DIRECTLY (one gated + audited `<entity>.search` per watch key per
// tick) with a scoped minimal ExecutionContext, instead of riding a
// synthetic recipe run: the poll is not a run (no run anchors / run
// history / reactive_fire noise), and the caller needs the pagination
// `truncated` flag — reachable only via its own `onGatewayCall` audit
// capture (`runCatalogOperation` returns the merged result alone).
// The same gate resolves policy (admit / deny / ask) and emits the
// `connection_gateway` audit row, so the poll stays inside the D-153
// enforcement boundary.
export {
  applyCatalogOverrideTightening,
  catalogOperationUsesDetachedCli,
  describeCatalogDispatch,
  catalogInvocationTimeoutMs,
  normalizeCatalogDispatchInput,
  describeCatalogAuthority,
  runCatalogOperation,
  readsInParts,
  resolveCatalogRecordsPath,
  // D-410 part 5c, step 3b — a case's booking call, decided by its automation's grid at its case.
  aiAutomationCaseBookingOptions,
} from './catalog-gateway.js';
export type { CatalogDispatchDescription } from './catalog-gateway.js';

export * from './recipe-run-capture.js';
