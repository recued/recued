/** D-159 N.3 / I-5 -- packages/engine/src/ is exactly the keep-list.
 *
 *  After D-159 P0-P2 the deterministic recipe-plan executor is all
 *  that remains in `packages/engine/src/`: the N.3 keep-list of source
 *  files + the `index.ts` barrel, the `adapters/` directory
 *  (one file, `registry.ts`), and the `__tests__/` directory. Any
 *  other entry means non-engine code crept back into the engine
 *  package -- the I-5 failure mode.
 *
 *  `.ts` sources are asserted exactly; build artifacts (a stale
 *  `.js` / `.d.ts` next to its source, which the repo's vitest
 *  config explicitly tolerates) are not engine code and do not fail
 *  the ratchet.
 *
 *  Spec: D-159 section N.3 + I-5 + A.3. */

import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { isTypeScriptSource } from '../../../../test/source-file-extensions.js';

const SRC = resolve(__dirname, '..'); // packages/engine/src

// D-159 N.3 -- the deterministic recipe-plan executor: 15 source
// files + the index.ts barrel. (D-159 P2 retired step-cache.ts --
// the dead withStepCache wrapper, superseded by execute.ts's inlined
// buildCachedStepRunner. D-165 P0 added catalog-gateway.ts -- the
// catalog-form gateway-routing branch that `runIngredient` dispatches
// to when a manifest carries an `operations` map. D-181 slice 2 added
// lane.ts -- the long-op governor's engine-side `invokeGoverned`
// wrapper, on the same deterministic step/prefetch dispatch path.
// D-182 step 7 added require-recipe.ts -- the `ExecutionContext.recipe`
// optional-narrowing guard the recipe-run path asserts now that a raw
// op can form a recipe-less context.
//
// D-217 slice 2a added chunked-upload-walk.ts and the s8a AMENDMENT
// took it back out: the walk moved BELOW the commit boundary, into
// @recued/ingredients, so the engine no longer owns it. The fence is
// NARROWER than before this D, not wider.)
const KEEP_FILES = [
  // A card's fields with the format their value is written with, for the step runner and the cache key.
  'card-formats.ts',
  'catalog-gateway.ts',
  'condition.ts',
  // D-232 — gateway-routed local recipe invocation: the cycle guard.
  'local-recipe-cycle.ts',
  // D-232 §19 — the post-run fire point.
  'fire-exchange-output.ts',
  'context-recipe.ts',
  'context.ts',
  'dry-run.ts',
  'execute.ts',
  'index.ts',
  'lane.ts',
  // What a result page can say about how much of a list was read and shown.
  'list-coverage.ts',
  'prefetch.ts',
  'preflight.ts',
  // Kitchen's fixture-only deterministic executor reuses the real step core;
  // its owner RPC and lifecycle live in the server, never in the browser.
  'recipe-simulation.ts',
  // Fixture assertions and comparisons reuse that executor; storage and RPC stay in the host.
  'recipe-regression.ts',
  // A reviewed run captured as a saved test: a fixture draft built from the
  // engine's own result over that executor; storage and RPC stay in the host.
  'recipe-run-capture.ts',
  'require-recipe.ts',
  // Shared in-process checkpoint derivation, including phase and loop state.
  'resume-from-approval.ts',
  'run-mode.ts',
  // D-402 ruling 19 — the steps a run's settings alone decide, worked out before it by the step runner's transform code.
  'settled-steps.ts',
  'shared-prefetch.ts',
  // D-182 — a step's arguments with the owner's settings filled in, an optional one left blank left out.
  'step-args.ts',
  'step-runner.ts',
  'step-seed.ts',
  'store-safety.ts',
  'types.ts',
];

// adapters/ + __tests__/ are the only directories the engine keeps.
const KEEP_DIRS = ['__tests__', 'adapters'];

const sorted = (xs: string[]): string[] => [...xs].sort();

/** A first-party source file -- a `.ts` that is not a `.d.ts`
 *  declaration build artifact. */
const isSource = (name: string): boolean =>
  isTypeScriptSource(name);

describe('D-159 N.3 / I-5 -- packages/engine/src is exactly the keep-list', () => {
  const entries = readdirSync(SRC, { withFileTypes: true });

  it('engine/src .ts sources are exactly the N.3 keep-list', () => {
    const tsFiles = entries
      .filter((e) => e.isFile() && isSource(e.name))
      .map((e) => e.name);
    expect(sorted(tsFiles)).toEqual(sorted(KEEP_FILES));
  });

  it('engine/src has no directories beyond adapters/ + __tests__/', () => {
    const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    expect(sorted(dirs)).toEqual(sorted(KEEP_DIRS));
  });

  it('adapters/ holds only registry.ts (N.3: adapters/registry.ts)', () => {
    const adapterTs = readdirSync(resolve(SRC, 'adapters')).filter(isSource);
    expect(sorted(adapterTs)).toEqual(['registry.ts']);
  });
});
