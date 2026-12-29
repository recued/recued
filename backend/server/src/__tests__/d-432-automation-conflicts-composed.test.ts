/** D-432 — the conflicts as `recued serve` composes them (`compose-automation-conflicts.ts`), over a server's own dishes,
 *  rules, schedules, timers and mailbox: what each automation's page says, that a change says beforehand what it then
 *  does, and the owner's other automations an AI automation's page names. What counts as a conflict, and its words, are
 *  `automation-conflicts/__tests__`'s. */
import { newDishAiAutomation, type RecipeDefinition, type RehearsalConfiguration, type RehearsalTarget } from '@recued/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import type { AutoRunRpcDeps } from '../auto-run-handler.js';
import { createAutoRunSettingsStore } from '../auto-run-scheduler.js';
import { createCircuitBreakerStore } from '../auto-run-scheduler.js';
import { createDish, updateDish } from '../dish-handler.js';
import { createSchedule, updateSchedule, type ScheduleHandlerDeps } from '../schedule-handler.js';
import { createScheduleStore } from '../schedule-store.js';
import { automationConflictsOnServer } from '../serve/compose-automation-conflicts.js';
import { bootMailFactsServer, OWNER } from './helpers/mail-facts-live-server.js';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const recipe = (recipe_id: string, name: string, more: Record<string, unknown>): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 60, metadata: { name, description: name, author: 'recued-core', supported_platforms: [], ...more.metadata as object }, variables: {},
  prefetch_steps: [], output: { render: [], sidebar: [] }, ...Object.fromEntries(Object.entries(more).filter(([key]) => key !== 'metadata')),
}) as unknown as RecipeDefinition;
const onMail = [{ event: 'data.mail.work.message.created' }];
const makesTask = [{ id: 'make', op: 'core.work-entity.task.create', args: { title: '{{context.event.payload.record.subject}}' } }];
const counts = [{ id: 'keep', op: 'core.storage.shared.write', args: { key: 'data.shared.d432.count', value: 1 } }];

const DESK = recipe('d432-desk', 'Front desk', { metadata: { ai_automation: { version: 1 } }, event_triggers: onMail,
  steps: [{ id: 'hand', op: 'core.mail.hand-to-ai-automation', args: { slug: '{{context.event.payload.slug}}', record_id: '{{context.event.payload.record_id}}' } }] });
const TASKS = recipe('d432-tasks', 'Emails to tasks', { event_triggers: onMail, steps: makesTask });
const REQUESTS = recipe('d432-requests', 'Track requests', { event_triggers: onMail, steps: makesTask });
const HOURLY = recipe('d432-hourly', 'Hourly count', { auto_run: { interval: 3600 }, steps: counts });
const DAILY = recipe('d432-daily', 'Daily count', { steps: counts });

it('says what stands in the way, and beforehand what a change will put there', async () => {
  const f = await bootMailFactsServer([TASKS, REQUESTS, DESK], { aiAutomation: { [DESK.recipe_id]: { ...newDishAiAutomation(), model_source_id: 'free_pool' } } });
  try {
    await f.firstSync([], []);
    for (const each of [HOURLY, DAILY]) f.storage.recipeStore.save(each, 'recued-core', 'inline');
    const schedules: ScheduleHandlerDeps = { store: createScheduleStore(f.storage.db!), dishStore: f.dishDeps.store, instanceId: 'i-1', serverTimeZone: () => 'UTC' };
    const timerRows = createAutoRunSettingsStore(f.storage.db!);
    const timers = { recipeStore: f.storage.recipeStore, settingsStore: timerRows, circuitStore: createCircuitBreakerStore(f.storage.db!), dishStore: f.dishDeps.store, getHandle: () => null } as unknown as AutoRunRpcDeps;
    /** One rehearsal the owner reviewed: the daily schedule back on. */
    const rehearsal = { reviewed: async ({ kind, id }: RehearsalTarget, review_id: string): Promise<RehearsalConfiguration | undefined> => (
      kind === 'schedule' && id === schedules.store.list().find(({ recipe_id }) => recipe_id === DAILY.recipe_id)?.schedule_id && review_id === 'r-1'
        ? { kind, enabled: true, cron_expression: '0 9 * * *', missed_policy: 'auto' } as unknown as RehearsalConfiguration : undefined) };
    const conflicts = automationConflictsOnServer({ execution: f.execution, collection: f.collection, dishes: f.dishDeps.store, triggers: f.triggers, schedules, timers, rehearsal });
    const dishOf = (recipe_id: string): string => f.dishDeps.store.getDefault(recipe_id)!.dish_id;
    const lines = (recipe_id: string): string[] => conflicts.of(dishOf(recipe_id))!.conflicts.map(({ step_id, text }) => `${step_id ?? 'start'}: ${text}`);

    // The mailbox by its address, the other automations by their names.
    const taken = `start: “Front desk” takes new emails to ${OWNER} first. One it takes does not start this automation. One it leaves, like an email sent automatically, still does.`;
    const twice = (name: string): string => `make: “${name}” also makes a task from the same email, with the same title. You can end up with two.`;
    expect(lines(TASKS.recipe_id)).toEqual([taken, twice('Track requests')]);
    expect(lines(REQUESTS.recipe_id)).toEqual([taken, twice('Emails to tasks')]);

    // The AI automation's own page names those it holds back, and no longer one that is off.
    const heldBack = async () => (await f.automation!.service.whatItDoes(dishOf(DESK.recipe_id)))!.sections.flatMap(({ lines: all }) => all)
      .filter(({ key }) => key.startsWith('held_back')).map(({ text, where }) => [text, where?.automation_id]);
    const held = (name: string) => `“${name}” starts on new emails to ${OWNER} too. One this automation takes does not start it.`;
    expect(await heldBack()).toEqual([[held('Emails to tasks'), dishOf(TASKS.recipe_id)], [held('Track requests'), dishOf(REQUESTS.recipe_id)]]);
    updateDish(f.dishDeps, dishOf(REQUESTS.recipe_id), { enabled: false });
    expect(await heldBack()).toEqual([[held('Emails to tasks'), dishOf(TASKS.recipe_id)]]);
    expect(lines(TASKS.recipe_id)).toEqual([taken]);

    // Beforehand, on a copy; then done, and its page says the same.
    const said = await conflicts.ofChange('dishes.update', { dish_id: dishOf(REQUESTS.recipe_id), enabled: true });
    expect(f.dishDeps.store.getDefault(REQUESTS.recipe_id)!.enabled).toBe(false);
    updateDish(f.dishDeps, dishOf(REQUESTS.recipe_id), { enabled: true });
    expect(said).toEqual([conflicts.of(dishOf(REQUESTS.recipe_id))]);

    // What the clock starts: a schedule and a timer, each while it is on.
    createDish(f.dishDeps, { recipe_id: HOURLY.recipe_id });
    const daily = createDish(f.dishDeps, { recipe_id: DAILY.recipe_id }).dish.dish_id;
    const { schedule } = createSchedule(schedules, { recipe_id: DAILY.recipe_id, dish_id: daily, cron_expression: '0 9 * * *' });
    const shared = (name: string): string => `keep: “${name}” keeps a value under the same name. The last one to run decides what it says.`;
    expect(lines(DAILY.recipe_id)).toEqual([]);
    timerRows.setEnabled(dishOf(HOURLY.recipe_id), HOURLY.recipe_id, true);
    expect(lines(DAILY.recipe_id)).toEqual([shared('Hourly count')]);
    expect(lines(HOURLY.recipe_id)).toEqual([shared('Daily count')]);
    updateSchedule(schedules, schedule.schedule_id, { enabled: false });
    expect(lines(HOURLY.recipe_id)).toEqual([]);
    const backOn = [{ dish_id: daily, conflicts: [{ text: shared('Hourly count').slice(6) }] }];
    expect(await conflicts.ofChange('schedules.update', { schedule_id: schedule.schedule_id, enabled: true })).toMatchObject(backOn);
    const activate = (review_id: string) => conflicts.ofChange('automation.rehearsal.activate', { target: { kind: 'schedule', id: schedule.schedule_id }, expected_revision: 1, review_id, request_id: 'q-1' });
    expect(await activate('r-1')).toMatchObject(backOn);
    expect(await activate('r-2')).toEqual([]);

    // A timer that its failures stopped starts nothing until the owner starts it again.
    timers.circuitStore.set({ dish_id: dishOf(HOURLY.recipe_id), recipe_id: HOURLY.recipe_id, consecutive_failures: 5, auto_disabled: true });
    expect(lines(DAILY.recipe_id)).toEqual([]);
    timers.circuitStore.clear(dishOf(HOURLY.recipe_id));
    expect(lines(DAILY.recipe_id)).toEqual([shared('Hourly count')]);
  } finally {
    await f.close();
  }
});
