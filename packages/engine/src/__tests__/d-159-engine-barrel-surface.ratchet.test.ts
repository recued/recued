/** D-159 N.3 / I-7 -- the engine barrel exposes only the core surface.
 *
 *  A barrel re-exporting moved Part-B symbols re-creates the
 *  engine->middleware coupling (TR-3). Pin `packages/engine/src/index.ts`
 *  to the N.3 keep-list and assert the runtime value surface stays narrow.
 *
 *  Spec: D-159 section N.3 + I-7 + A.3. */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import * as barrel from '@recued/engine';

const SRC = resolve(__dirname, '..'); // packages/engine/src
const PKGS = resolve(SRC, '..', '..'); // packages/
const INDEX = resolve(SRC, 'index.ts');
const MW = join(PKGS, 'middleware') + '/';
const MWR = join(PKGS, 'middleware-recued') + '/';

const REEXPORT = /\bexport\s+(?:type\s+)?(?:\*\s+as\s+\w+|\*|\{[\s\S]*?\})\s+from\s+['"]([^'"]+)['"]/g;
const MIDDLEWARE_ALIAS = /^@recued\/middleware(?:-recued)?(?:\/|$)/;

const KEEP_MODULES = new Set([
  'condition',
  // D-232 — gateway-routed local recipe invocation: the cycle guard.
  'local-recipe-cycle',
  'fire-exchange-output',
  'context-recipe',
  'context',
  'dry-run',
  'execute',
  'prefetch',
  'preflight',
  // Fixture-only deterministic execution; the host owns transport/lifecycle.
  'recipe-simulation',
  // Pure fixture-suite validation and comparison over the same simulator.
  'recipe-regression',
  // A reviewed run captured as a fixture draft over the same simulator.
  'recipe-run-capture',
  // Shared in-process checkpoint derivation (also carries D-261 phases).
  'resume-from-approval',
  'run-mode',
  // D-402 ruling 19 — the steps a run's settings alone decide, over the step runner's own transform code.
  'settled-steps',
  'shared-prefetch',
  // D-182 — a step's arguments with the owner's settings filled in, an optional one left blank left out.
  'step-args',
  'step-runner',
  'step-seed',
  'store-safety',
  'types',
  'adapters/registry',
  // Poll-manager / G6 — the watch poll invokes catalog operations
  // directly (one gated + audited `<entity>.search` per tick) with a
  // scoped ExecutionContext; the gateway is engine-core (D-165
  // enforcement boundary), not a moved Part-B middleware module, so
  // re-exporting it does not re-create the engine→middleware coupling
  // this ratchet guards.
  'catalog-gateway',
]);

const EXPECTED_RUNTIME_EXPORTS = [
  'executeRecipe',
  'evaluateCondition',
  // D-232 — the local-recipe cycle guard's public surface.
  'RecipeCycleError',
  'NestedRunNotCompletedError',
  'acknowledgementFor',
  'buildExchangeFirePayload',
  // D-232 § 21 — the run-failure classifier. Exported deliberately rather than
  // kept private: the SERVER needs it to classify a failure it did not raise
  // (an outbound dispatch that never became a run on the far side), and the
  // ratchet is here to make that a decision rather than a drift.
  'classifyRunFailure',
  // A call the server makes outside a recipe gets the code a step of a recipe would get, by the step runner's own rule
  // (`backend/server/src/source-mirror/fetch.ts`): a second copy of it told a refused task as a network error.
  'adapterErrorCode',
  'fireExchangeOutput',
  'assertNestedRunCompleted',
  'assertNoRecipeCycle',
  'extendHeldRecipes',
  'seedHeldRecipes',
  'wouldCycle',
  'createTransformContext',
  'createDryRunExecutor',
  'generateMockData',
  'simulateRecipe',
  'runRecipeRegression',
  'normalizeRecipeRegressionSuite',
  'normalizeRegressionRecipe',
  // 63dbd551a8: one saved assertion checked against a simulated run, which the server's model comparison runs on
  // each model's output (`backend/server/src/recipe-model-comparison.ts`). From `recipe-regression`, a kept module.
  'checkRecipeRegressionAssertion',
  'buildRecipeRunCaptureDraft',
  'capturedRecipeDigest',
  'copyRecipeCaptureJson',
  'redactRecipeCapture',
  'preflight',
  'resumeFromApproval',
  'findMissingVariables',
  'findMissingVaultEntries',
  'findRoleRestrictions',
  'collectIngredientSlugs',
  'analyzeStep',
  'analyzeSteps',
  'computeStepCacheKey',
  'canonicalStepSpec',
  // D-182 — the review of a scheduled run compares a step's input with the run's by hash, so it fills in the arguments
  // with the engine's own rule (`backend/server/src/preapproval-prepare.ts`).
  'resolveStepArgs',
  // The same, for one of Recued's own actions: the review and a loop's list show what the run will send.
  'leaveOutBlankSettings',
  'prefetchSharedRefs',
  // D-177 N.11 rule 1 — the prefetch's annotation/link ref grammar,
  // exported so the server's stored-row origin resolver parses the SAME
  // grammar the prefetch resolves (one grammar, never re-implemented).
  'parseAnnotationLinkRef',
  'snapshotContextRecipe',
  'injectContextRecipe',
  'deriveRunMode',
  'KNOWN_TRIGGER_SOURCES',
  'createAdapterRegistry',
  // D-157 Part C — held-action idempotency resolves a recipe's variable
  // defaults the engine's way (the dedup identity's `config_snapshot` must
  // match the audit anchor's) via this canonical extractor.
  'extractVariableDefault',
  // D-157 server-wiring — prototype-safe namespace writers exposed so
  // the host's `ExecuteRequest.resume_from` seeder shares the engine
  // step-runner's `__proto__`/`constructor`/`prototype` reject list.
  'assignOwnSafe',
  'setNamespaceValue',
  'isPrototypeSensitiveKey',
  // Poll-manager / G6 — see the catalog-gateway keep-list note above.
  'runCatalogOperation',
  // D-261 preparation and live dispatch share these pure descriptions and
  // admission rules. They introduce no engine-to-host/middleware dependency.
  'applyCatalogOverrideTightening',
  'catalogInvocationTimeoutMs',
  'describeCatalogAuthority',
  'describeCatalogDispatch',
  'normalizeCatalogDispatchInput',
  // D-259 held-action settlement — the host classifies an already-resolved
  // catalog op as `durable_handoff` vs `returned_result`, and this is the
  // classifier. HOST-FACING BY CONSTRUCTION (its own docstring says so): it
  // reuses the engine's dispatch precedence so a malformed dual-surface op that
  // really takes API dispatch cannot be mislabeled detached merely for also
  // carrying a CLI binding. Re-deriving that in the server would agree until a
  // pack declares both surfaces and then disagree SILENTLY — the same failure
  // `resolveCatalogRecordsPath` below is exported to prevent.
  'catalogOperationUsesDetachedCli',
  // D-254 slice 2 — the records-path resolver, exported for ONE reason: the
  // raw-op door composes routable ids from the returned records and must not
  // re-derive where they sit. The leading `result` segment is an executor-envelope
  // detail and the per-op `result_path` override is a second rule on top, so a
  // second derivation would agree until a pack declares an override and then
  // disagree SILENTLY — no ids emitted, indistinguishable from an empty result.
  // The pagination follower consumes the same function.
  'resolveCatalogRecordsPath',
  // D-437 — whether a pack says how a list goes on, which decides whether the server may ask for a part of it.
  'readsInParts',
  // D-410 part 5c, step 3b — the mark of a case's booking call its automation's grid decided at its case. The marks are
  // the gate's own objects, so only this maker makes one, and the server's case tool is the one caller: a mark the
  // host built any other way would mean a second, unchecked way past the gate's cell.
  'aiAutomationCaseBookingOptions',
  // D-201 Slice 10BN (10BM finding 3) — how a loop's progress at its ask reads.
  // The server's stop decides from it whether a restart keeps the loop, and the
  // engine's replay whether the loop's value can stand in for it. Each held its
  // own copy of the rule, and both read an item the loop's filter skipped as
  // one that ran: one predicate, read by both.
  'loopAskedBeforeAnyItemRan',
  // D-402 ruling 19 — the steps a run's settings alone decide. The server's question before a run shows what they hand
  // on, which is true only while the engine's own transform code works them out.
  'settleSteps',
  // D-321 C2 (2026-12-24) — the steps a run's settings leave out. The server tells the run form, which may hold no engine
  // code, so that it names the programs the owner's choice needs; read off the steps as the engine itself skips them.
  'stepsLeftOut',
  // D-312 (2026-12-25) — the notification adapter's note of which channels missed. It hangs on the answer object, which only
  // the engine reads again: the step's result a recipe works with stays as it was.
  'recordNotificationMisses',
].sort();

const reexportSpecifiers = (txt: string): string[] =>
  [...txt.matchAll(REEXPORT)].map((m) => m[1]);

const sourceModuleFor = (specifier: string, fileDir: string): string => {
  const withoutJs = specifier.replace(/\.js$/, '');
  if (!specifier.startsWith('.')) return withoutJs;
  return relative(SRC, resolve(fileDir, withoutJs)).replace(/\\/g, '/');
};

const isMiddlewareRelativeEscape = (specifier: string, fileDir: string): boolean => {
  if (!specifier.startsWith('.')) return false;
  const resolved = resolve(fileDir, specifier.replace(/\.js$/, ''));
  return resolved.startsWith(MW) || resolved.startsWith(MWR);
};

const barrelReexportViolations = (txt: string, fileDir: string): string[] => {
  const violations: string[] = [];
  for (const specifier of reexportSpecifiers(txt)) {
    if (MIDDLEWARE_ALIAS.test(specifier)) {
      violations.push(`middleware alias: ${specifier}`);
    } else if (isMiddlewareRelativeEscape(specifier, fileDir)) {
      violations.push(`middleware relative escape: ${specifier}`);
    }
    if (sourceModuleFor(specifier, fileDir) === 'step-cache') {
      violations.push(`deleted step-cache re-export: ${specifier}`);
    }
  }
  return violations;
};

describe('D-159 N.3 / I-7 -- engine barrel surface', () => {
  const indexText = readFileSync(INDEX, 'utf8');
  const indexDir = dirname(INDEX);
  const reexports = reexportSpecifiers(indexText);

  it('relative re-exports are a subset of the N.3 keep-list', () => {
    const relativeReexports = reexports.filter((s) => s.startsWith('.'));
    expect(relativeReexports.length).toBeGreaterThan(0);

    const offenders = relativeReexports
      .map((specifier) => ({ specifier, module: sourceModuleFor(specifier, indexDir) }))
      .filter((entry) => !KEEP_MODULES.has(entry.module))
      .map((entry) => `${entry.specifier} -> ${entry.module}`);

    expect(offenders).toEqual([]);
  });

  it('does not re-export middleware* or deleted step-cache', () => {
    expect(barrelReexportViolations(indexText, indexDir)).toEqual([]);
  });

  it('runtime value exports stay pinned to the D-159 core surface', () => {
    expect(Object.keys(barrel).sort()).toEqual(EXPECTED_RUNTIME_EXPORTS);
  });

  it('synthetic regression -- the scanner catches a middleware alias re-export', () => {
    expect(
      barrelReexportViolations("export { x } from '@recued/middleware';", indexDir),
    ).toEqual(['middleware alias: @recued/middleware']);
  });
});
