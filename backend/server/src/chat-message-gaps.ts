/** D-429 §3.2 — give Chat one chance to finish its message. Never run a recipe in order to find out.
 *  Anything known only at dispatch is checked there, even on a call Chat has already corrected. */
import {
  aiAutomationOf, goalWakeOf, kernelOpNamed, refsIn, resolveDeep, walkPath, type ExecutionSource, type NamespaceStores, type ToolEntry,
} from '@recued/contracts';
import { settleSteps, stepsLeftOut } from '@recued/engine';
import type { ExecuteHandlerDeps } from './execute-handler.js';
import { unfinishedEmailAdvice } from './goals/goal-email.js';
import { recipeMessageReader } from './message-gaps.js';
import { concreteSteps } from './trigger-preapproval-ops.js';

interface Draft {
  readonly key: string;
  readonly advice: string;
  /** Only a message field consisting of the very bracket the gate will hold. */
  readonly placeholderAt: (path: string, value: unknown) => boolean;
}

export type ChatMessageCheck = (tool: ToolEntry, raw: unknown, source: ExecutionSource) => Draft | undefined;

const object = (raw: unknown): raw is Record<string, unknown> => raw !== null && typeof raw === 'object' && !Array.isArray(raw);

export const chatMessageCheck = (getDeps: () => ExecuteHandlerDeps | undefined): ChatMessageCheck => (tool, raw, source) => {
  if (aiAutomationOf(source) || goalWakeOf(source)) return undefined;
  if (!object(raw) || !(tool.tier === 2 || (tool.tier === 1 && tool.name === 'recipe.run'))) return undefined;
  const flat = tool.tier === 2;
  const id = flat ? tool.name.slice(tool.name.indexOf('/') + 1) : raw.recipe_id;
  const config = flat ? raw : raw.config;
  if (typeof id !== 'string' || !object(config)) return undefined;
  const deps = getDeps();
  const recipe = deps?.recipeStore.get(id);
  if (!deps || !recipe) return undefined;
  const opDeps = { manifestOf: (slug: string) => deps.executorConfig.manifests.get(slug) };
  const stores: NamespaceStores = { vault: {}, config, context: {}, step: {}, meta: {} };
  const read = recipeMessageReader(recipe, opDeps, source, stores,
    deps.ownerMailboxAddresses ?? (() => deps.listSendCapableMailboxes?.().map((box) => box.address) ?? []));
  const steps = concreteSteps(recipe, opDeps);
  if (![...steps].some(([stepId, step]) => typeof step.ingredient === 'string' && read(step.ingredient, stepId))) return undefined;
  const gaps = new Set<string>();
  let email = true;
  const paths = new Map<string, string>();
  const recipients: unknown[] = [];
  const { values, ends_at } = settleSteps(recipe, stores);
  stores.step = values;
  const skipped = new Set(stepsLeftOut(recipe, stores));
  for (const [stepId, step] of steps) {
    if (stepId === ends_at) break;
    if (skipped.has(stepId) || step.foreach !== undefined || typeof step.ingredient !== 'string' || !object(step.input)) continue;
    const message = read(step.ingredient, stepId);
    if (!message) continue;
    const args = resolveDeep(step.input, stores, { deferVault: true }) as Record<string, unknown>;
    const found = message(args);
    if (!found.length) continue;
    if (!kernelOpNamed(step.ingredient)?.op.startsWith('core.mail.')) email = false;
    recipients.push([args.to, args.cc, args.bcc, args.connection]);
    for (const { arg, gap } of found) {
      gaps.add(gap);
      for (const ref of refsIn(step.input[arg])) {
        if (ref.ns !== 'config' || walkPath(config, ref.path) !== gap) continue;
        // If the same setting also names a recipient or another argument, its refusal stands.
        const usesSetting = (part: unknown) => refsIn(part).some((other) => other.ns === 'config' && other.path === ref.path);
        const shared = Object.entries(step.input).some(([key, value]) => key !== arg && usesSetting(value))
          || [...steps.values()].some((other) => other !== step && usesSetting(other));
        if (!shared) paths.set(flat ? ref.path : 'config.' + ref.path, gap);
      }
    }
  }
  if (!gaps.size) return undefined;
  const correction = email ? unfinishedEmailAdvice([...gaps])
    : `Nobody fills in ${[...gaps].slice(0, 5).join(', ')}. Write what belongs there or leave it out.`;
  return {
    key: JSON.stringify([id, recipients]),
    advice: correction + ' The same call again will go to the owner for approval.',
    placeholderAt: (path, value) => paths.get(path) === value,
  };
};
