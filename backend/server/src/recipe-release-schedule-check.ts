import type Database from 'better-sqlite3';
import { regressionBytes, workingDayClosedDates, type RecipeDefinition, type RecipeReleaseScheduleImpact,
  type RecipeReleaseScheduleIssue } from '@recued/contracts';
import { missingUnattendedSettings } from '@recued/recipes';
import type { Schedule } from '@recued/scheduler';
import type { DishStore } from './dish-store.js';
import type { DishGroupStore } from './dish-group-store.js';
import { mergeRecipeConfigLayers } from './recipe-effective-config.js';
import type { ScheduleStore } from './schedule-store.js';
import { preapprovalLogicalEnabled } from './storage/preapproval-lifecycle.js';

const SCHEDULE_REPORT_BYTES = 64_000;

const timingOf = (schedule: Schedule): RecipeReleaseScheduleIssue['timing'] | null => {
  if (schedule.mode === 'one_shot') {
    const runAt = schedule.run_at ?? schedule.next_run_at;
    return schedule.last_run_at === null && typeof runAt === 'number' && Number.isFinite(runAt)
      ? { kind: 'once', run_at: runAt } : null;
  }
  const dates = workingDayClosedDates(schedule);
  return { kind: 'recurring', cron_expression: schedule.cron_expression,
    ...(dates ? { working_day_closed_dates: [...dates].sort() } : {}),
    ...(schedule.time_zone ? { time_zone: schedule.time_zone } : {}) };
};

export const createRecipeReleaseScheduleCheck = (deps: {
  db: Database.Database;
  schedules: Pick<ScheduleStore, 'listByRecipe'>;
  dishes?: Pick<DishStore, 'get' | 'getDefault'>;
  groups?: Pick<DishGroupStore, 'get'>;
}) => (active: RecipeDefinition, draft: RecipeDefinition): RecipeReleaseScheduleImpact => {
  const report: RecipeReleaseScheduleImpact = { checked_count: 0, affected_count: 0, affected: [] };
  let bytes = 0;
  for (const schedule of deps.schedules.listByRecipe(active.recipe_id)) {
    // An enabled recurring schedule can be parked while its next run is
    // reviewed. Later occurrences still follow the active release.
    if (!schedule.enabled && (schedule.mode === 'one_shot'
      || !preapprovalLogicalEnabled(deps.db, 'next_schedule', schedule.schedule_id, false))) continue;
    const timing = timingOf(schedule);
    if (!timing) continue;

    const bound = schedule.dish_id === undefined ? null : deps.dishes?.get(schedule.dish_id) ?? null;
    if (schedule.dish_id !== undefined && (!bound?.enabled || bound.recipe_id !== active.recipe_id)) continue;
    const source = bound ?? deps.dishes?.getDefault(active.recipe_id) ?? null;
    const config = bound
      ? mergeRecipeConfigLayers({ bound_dish: {
        config_overlay: bound.config_overlay,
        group_overlay: bound.group_id ? deps.groups?.get(bound.group_id)?.config_overlay ?? {} : {},
      } })
      : mergeRecipeConfigLayers({ install: source?.config_overlay ?? {} });
    report.checked_count++;
    const previouslyMissing = new Set(missingUnattendedSettings(active, config).map(setting => setting.key));
    const newlyMissing = missingUnattendedSettings(draft, config).filter(setting => !previouslyMissing.has(setting.key));
    if (newlyMissing.length === 0) continue;
    report.affected_count++;
    const issue = { schedule_id: schedule.schedule_id, dish_name: source?.name.trim() || null, timing,
      missing_settings: newlyMissing.map(setting => setting.label) };
    const issueBytes = regressionBytes(issue);
    if (bytes + issueBytes <= SCHEDULE_REPORT_BYTES) {
      report.affected.push(issue);
      bytes += issueBytes;
    }
  }
  return report;
};
