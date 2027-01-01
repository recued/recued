import { eventPath, isValidPattern, matchesPattern } from './glob.js';

interface Node { recipe_id: string; dish_id: string }
interface Listener { dish_id?: string | null; recipe_id: string; pattern: string; enabled: boolean }
export type RunLinkOutcome = 'completed' | 'failed';
export type FlowOutcome = RunLinkOutcome | { readonly milestone: string };
export const caseLinkPattern = (dish: string, milestone: string): string =>
  eventPath('case', dish, milestone, 'state_changed');

/** Only a literal event can connect two individual automations. No wildcards from the caller. */
export const runLinkPattern = (source: Node, outcome: FlowOutcome): string =>
  typeof outcome !== 'string' ? caseLinkPattern(source.dish_id, outcome.milestone) : eventPath('run', source.recipe_id, source.dish_id, outcome);

export interface RuleStart { pattern: string; filter?: Record<string, unknown> | null; fields?: readonly string[] | null }
/** D-444 — whether `rule` starts on every event `other` starts on. Two such rules of one automation start it twice for
 *  one event: each rule starts its own run. */
export const coversStart = (rule: RuleStart, other: RuleStart): boolean => matchesPattern(rule.pattern, other.pattern)
  && Object.entries(rule.filter ?? {}).every(([path, value]) => other.filter?.[path] === value)
  && (!rule.fields?.length || (!!other.fields?.length && other.fields.every(field => rule.fields!.includes(field))));

/** Check the graph at preview time and again inside trigger creation. Existing rules can have wildcards.
 * Include paused links in the cycle check, as switching one back on must not close a loop. */
export const runLinkIssue = (source: Node, target: Node, outcome: FlowOutcome, rules: readonly Listener[]): string | undefined => {
  if (source.recipe_id === target.recipe_id) return 'Choose a different recipe. A run cannot start the same recipe again here.';
  const pattern = runLinkPattern(source, outcome);
  if (!isValidPattern(pattern) || ![source.dish_id, source.recipe_id].every(id => /^[a-zA-Z0-9_-]+$/.test(id))) {
    return 'This automation cannot be identified by an individual run rule.';
  }
  const listeners = rules.filter(rule => rule.dish_id && (rule.pattern.startsWith('case.') || rule.pattern.startsWith('run.') || rule.pattern.startsWith('*')));
  const existing = listeners.find(rule => rule.dish_id === target.dish_id &&
    (typeof outcome === 'string' ? matchesPattern(rule.pattern, pattern) : rule.pattern === pattern));
  if (existing) return existing.enabled ? 'A rule already connects these automations for this result.'
    : 'This connection is paused. Review its rule instead of adding a second one.';
  const seen = new Set<string>();
  const queue = [target];
  while (queue.length) {
    const current = queue.pop()!;
    if (seen.has(current.dish_id)) continue;
    seen.add(current.dish_id);
    const success = runLinkPattern(current, 'completed');
    const failure = runLinkPattern(current, 'failed');
    for (const rule of listeners) {
      if (!rule.dish_id || seen.has(rule.dish_id)) continue;
      if (!rule.pattern.startsWith(`case.${current.dish_id}.`) &&
        !matchesPattern(rule.pattern, success) && !matchesPattern(rule.pattern, failure)) continue;
      if (rule.dish_id === source.dish_id) return 'This would create a loop back to the starting automation.';
      queue.push({ dish_id: rule.dish_id, recipe_id: rule.recipe_id });
    }
  }
  return undefined;
};
