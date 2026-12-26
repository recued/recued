import { createHash } from 'node:crypto';
import { RpcError, type Dish, type DishReview, type DishReviewRequest } from '@recued/contracts';
import { canonicalJsonString } from '@recued/recipes';
import { listAutoRun, type AutoRunRpcDeps } from './auto-run-handler.js';
import { listSchedules, previewScheduleResume, type ScheduleHandlerDeps } from './schedule-handler.js';
import { listTriggers, type TriggersRpcDeps } from './triggers/handler.js';
import type { DishHandlerDeps } from './dish-handler.js';

export const nextMain = (dish: Dish, siblings: readonly Dish[]): Dish | undefined =>
  dish.is_default ? siblings.filter(d => d.dish_id !== dish.dish_id)
    .sort((a, b) => a.created_at - b.created_at || (a.dish_id < b.dish_id ? -1 : 1))[0] : undefined;

// Use the same owner-visible switches as the review. Scan each source once
// even for a pack that brings many recipes. Missing sources mean unknown.
export const readDishStartCounts = (
  scheduleDeps: ScheduleHandlerDeps,
  triggerDeps: TriggersRpcDeps,
  autoRunDeps: AutoRunRpcDeps,
) => {
  const counts = new Map<string, { enabled: number; total: number }>();
  const record = (id: string | undefined | null, enabled: boolean) => {
    if (!id) return;
    const count = counts.get(id) ?? { enabled: 0, total: 0 };
    count.total++;
    if (enabled) count.enabled++;
    counts.set(id, count);
  };
  for (const s of listSchedules(scheduleDeps, {}).schedules) {
    if (s.mode !== 'one_shot' || s.last_run_at === null) record(s.dish_id, s.enabled && !s.timed_pause?.pending);
  }
  for (const t of listTriggers(triggerDeps)) record(t.dish_id, t.enabled);
  for (const t of listAutoRun(autoRunDeps).entries) record(t.dish_id, t.enabled && !t.auto_disabled);
  return counts;
};

/** Only requested while reviewing one dish. Read owner-visible switches
 * (including parked approvals) and calculate early restarts on the server. */
export const readDishStarts = (
  request: DishReviewRequest,
  scheduleDeps?: ScheduleHandlerDeps,
  triggerDeps?: TriggersRpcDeps,
  autoRunDeps?: AutoRunRpcDeps,
) => {
  const { dish_id, action } = request;
  const schedules = scheduleDeps ? listSchedules(scheduleDeps, {}).schedules.filter(s => s.dish_id === dish_id) : [];
  const triggers = triggerDeps ? listTriggers(triggerDeps).filter(t => t.dish_id === dish_id) : [];
  const timer = autoRunDeps && listAutoRun(autoRunDeps).entries.find(t => t.dish_id === dish_id);
  const resume_at: DishReview['resume_at'] = {};
  if (scheduleDeps && action === 'resume') {
    for (const s of schedules) {
      if (s.enabled || (s.mode === 'one_shot' && s.last_run_at !== null)) continue;
      resume_at[s.schedule_id] = previewScheduleResume(scheduleDeps, s.schedule_id);
    }
  }
  return { schedules, triggers, ...(timer && { timer }), resume_at };
};

export const reviewDish = (deps: DishHandlerDeps, dish: Dish, action: DishReviewRequest['action']): DishReview => {
  if (!deps.readStarts) throw new RpcError('unavailable', 'Cannot verify the starts for this dish.', 503);
  const request = { dish_id: dish.dish_id, action };
  const starts = deps.readStarts(request);
  const successor = action === 'remove' && dish.is_default ? nextMain(dish, deps.store.listByRecipe(dish.recipe_id)) : undefined;
  const group = dish.group_id ? deps.groupStore?.get(dish.group_id) : undefined;
  const revision = createHash('sha256').update(canonicalJsonString({ action, dish, group, starts, successor })).digest('hex');
  return { ...request, ...starts, revision, ...(successor && { next_main: successor.dish_id }) };
};

/** Check synchronously in the same turn as the write, including when a
 * rule-change event never reached the page. Older callers omit the guard. */
export const checkDishReview = (
  deps: DishHandlerDeps, dish: Dish, action: DishReviewRequest['action'], expected: unknown,
): void => {
  if (expected === undefined) return;
  if (typeof expected !== 'string' || !/^[0-9a-f]{64}$/.test(expected)) {
    throw new RpcError('bad_request', 'Invalid dish review revision.', 400);
  }
  const check = () => {
    if (reviewDish(deps, dish, action).revision !== expected) {
      throw new RpcError('conflict', 'The dish or its starts changed. Review the current rules before continuing.', 409);
    }
  };
  check();
  // Do not reconcile a known-stale request. If reconciliation discovers
  // new triggers, require a fresh review before switching any of them.
  if (action !== 'remove' && deps.automation?.prepareSwitch?.()) check();
};
