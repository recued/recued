import type { Dish, EventTrigger, ServerSchedule } from '@recued/contracts';

export interface RuleTarget {
  readonly label: string;
  readonly dishOff: boolean;
  readonly unresolved: boolean;
}

function duplicates<T>(rows: readonly T[], key: (row: T) => string): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const row of rows) {
    const value = key(row);
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return repeated;
}

type Rule = EventTrigger | ServerSchedule;
const ruleKey = (row: Rule) => 'trigger_id' in row
  ? JSON.stringify([row.dish_id, row.origin, row.pattern])
  : JSON.stringify([row.recipe_id, row.dish_id, row.mode === 'one_shot' ? row.run_at : row.cron_expression, row.time_zone]);

/** Resolve against the entire read, before applying filters. Changing a
 * filter must never change the identity of an otherwise identical rule. */
export const ruleTargets = (rules: readonly Rule[], dishes: readonly Dish[]): Map<string, RuleTarget> => {
  const byId = new Map(dishes.map(dish => [dish.dish_id, dish]));
  const name = (dish: Dish) => dish.name.trim() || (dish.is_default ? 'Main dish' : 'Unnamed dish');
  const nameKey = (dish: Dish) => JSON.stringify([dish.recipe_id, name(dish).toLowerCase()]);
  const names = duplicates(dishes, nameKey);
  const repeated = duplicates(rules, ruleKey);
  const result = new Map<string, RuleTarget>();
  for (const row of rules) {
    const trigger = 'trigger_id' in row;
    const id = trigger ? row.trigger_id : row.schedule_id;
    const dish = row.dish_id ? byId.get(row.dish_id) : undefined;
    // Older rules have no link. Never borrow the recipe's default dish or
    // another install's name when a read is missing or inconsistent.
    const linked = dish && dish.recipe_id === row.recipe_id && dish.publisher_id === row.publisher_id ? dish : undefined;
    const parts = linked ? [name(linked)] : row.dish_id ? ['Dish unavailable'] : trigger ? ['No linked dish'] : [];
    if (row.dish_id && (!linked || names.has(nameKey(linked)) || (!linked.is_default && !linked.name.trim()))) {
      parts.push(row.dish_id);
    }
    if ((trigger && !row.dish_id) || repeated.has(ruleKey(row))) parts.push(id);
    result.set(id, {
      label: parts.join(' · '), dishOff: linked?.enabled === false, unresolved: !!row.dish_id && !linked,
    });
  }
  return result;
};
