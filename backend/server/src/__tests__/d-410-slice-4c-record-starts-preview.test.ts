/** D-410 part 4c's second step (ruling 17, §6.1) — what a change would let an AI automation's records start, worked out
 *  before the change is made (`record-starts-preview.ts`): the change made on a copy as its own handler makes it
 *  (`simulateRecordStartChange`), and what that adds for each automation (`recordStartsGained`): a recipe its records
 *  would start and do not now, or one they start now that would act without asking. Here the worlds are written out;
 *  that the copy matches what the server then does is the composed test's (`d-410-slice-3-automation-composed.test.ts`),
 *  the warning's words are the contracts' (`d-410-slice-4c-record-starts-warning.test.ts`), and its dialog is the
 *  webclient's (`apps/webclient/src/__tests__/d-410-slice-4c-record-starts-warning.test.ts`). */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_RECORD_START_STEPS, newDishAiAutomation,
  readTriggerPreapprovalOffer, type AiAutomationRecordStartChange, type Dish,
  type EventTrigger, type GridCell, type GridRow, type RecipeDefinition, type TriggerPreapprovalView, type WorkEntityKind,
} from '@recued/contracts';
import { parseRecipe } from '@recued/recipes';

import {
  NEW_DISH_ID, NEW_TRIGGER_ID, askAlwaysAllowsRulesOf, automationsIn, preapprovalsAsWritten, previewShorthand, recipeAsSaved,
  recordStartsGained, recordStartsPreviewOf, ruleIsOn, simulateRecordStartChange, type RecordStartsPreviewDeps,
  type RecordStartsWorld, type WrittenRecipe,
} from '../ai-automation/record-starts-preview.js';
import { triggerPreapprovalRecipeSha256 } from '../trigger-preapproval-rpc.js';

const TASKS = 'data.work.task.item.created';
const NOTES = 'data.work.note.item.created';
const PROJECTS = 'data.work.project.item.created';
const COMMITMENTS = 'data.work.commitment.item.created';

const dish = (dish_id: string, recipe_id: string, over: Partial<Dish> = {}): Dish => ({
  dish_id, recipe_id, publisher_id: 'local', name: '', is_default: true, config_overlay: {}, enabled: true, created_at: 1,
  ...over,
});
const trigger = (trigger_id: string, recipe_id: string, pattern: string, over: Partial<EventTrigger> = {}): EventTrigger => ({
  trigger_id, recipe_id, publisher_id: 'local', pattern, enabled: true, created_at: 1, last_fired_at: null, last_error: null,
  origin: 'user', ...over,
});

/** Where an automation's AI runs, chosen (ruling 14): one with none hands nothing, so it makes no record. */
const CHOSEN = { model_source_id: 'free_pool' } as const;
/** A declaring recipe's dish as an AI automation: switched over, its grid balanced, its model chosen. */
const AUTOMATION = { ...newDishAiAutomation(), ...CHOSEN };

/** A grid that makes only tasks: the AI may create only what reaches the owner alone (column 2), as a task ranks. */
const X: GridCell = 'not_allowed', A: GridCell = 'auto';
const TASKS_ONLY_ROW: GridRow = [A, A, A, X, X];
const TASKS_ONLY = {
  switched_over: true, ...CHOSEN, grid: {
    preset: 'custom' as const,
    cells: { routine: TASKS_ONLY_ROW, normal: TASKS_ONLY_ROW, important: TASKS_ONLY_ROW, critical: TASKS_ONLY_ROW },
  },
};

/** The owner's recipes, installed: what each declares and what its steps make. `front-desk` declares an AI automation;
 *  `follow-up` declares a trigger on new tasks; `notes-maker` makes notes; `plan` makes projects; `review` makes tasks;
 *  `commit` makes commitments; `log-it` and `mail-sorter` make nothing and declare no trigger. */
const RECIPES: Readonly<Record<string, { readonly name: string; readonly event_triggers?: ReadonlyArray<{ event: string }>;
  readonly makes?: readonly WorkEntityKind[]; readonly ai?: boolean }>> = {
  'front-desk': { name: 'Front desk', event_triggers: [{ event: 'data.mail.**.created' }], ai: true },
  'reply-desk': { name: 'Reply desk', ai: true },
  'follow-up': { name: 'Follow up', event_triggers: [{ event: TASKS }] },
  'notes-maker': { name: 'Notes maker', makes: ['note'] },
  'log-it': { name: 'Log it' },
  plan: { name: 'Plan', makes: ['project'] },
  review: { name: 'Review', makes: ['task'] },
  commit: { name: 'Commit', makes: ['commitment'] },
  'mail-sorter': { name: 'Mail sorter' },
};

const deps = (over: Partial<RecordStartsPreviewDeps> = {}): RecordStartsPreviewDeps => ({
  installed: (recipe_id) => recipe_id in RECIPES,
  stored: () => Object.entries(RECIPES).map(([recipe_id, recipe]) => ({
    recipe_id, publisher_id: 'local',
    recipe_json: JSON.stringify({ id: recipe_id, metadata: { name: recipe.name }, event_triggers: recipe.event_triggers ?? [] }),
  })),
  vendorEntities: () => [],
  groupOverlay: () => undefined,
  recipeAiAutomation: (recipe_id) => RECIPES[recipe_id]?.ai === true,
  shorthand: () => null,
  now: () => 100,
  dishes: () => [],
  triggers: () => [],
  preapprovals: async () => [],
  makes: (recipe_id) => RECIPES[recipe_id]?.makes ?? [],
  recipes: { get: (recipe_id) => recipe_id in RECIPES ? { metadata: { name: RECIPES[recipe_id]!.name } } : null },
  ...over,
});

const world = (dishes: readonly Dish[], triggers: readonly EventTrigger[], acting: readonly string[] = []): RecordStartsWorld =>
  ({ dishes, triggers, acting: new Set(acting) });

/** The front desk: an AI automation, its grid balanced (tasks, notes, commitments, projects and assets), its own rule
 *  taking its mail and, here, tasks too. */
const DESK = dish('dsh_desk', 'front-desk', { name: 'Desk', ai_automation: AUTOMATION });
const DESK_RULE = trigger('trg_desk', 'front-desk', 'data.mail.**.created', { dish_id: 'dsh_desk', origin: 'recipe' });

/** What a change adds, by automation and rule: `<automation> <rule> <gained>[ through <rule>]`, and `<automation> deeper`. */
const gainsOf = (before: RecordStartsWorld, method: AiAutomationRecordStartChange, request: Record<string, unknown>,
  over: Partial<RecordStartsPreviewDeps> = {}): string[] | null => {
  const d = deps(over);
  const after = simulateRecordStartChange(d, before, method, request);
  if (after === null) return null;
  return recordStartsGained({ before, after, installed: d.installed, makes: d.makes }).flatMap((gain) => [
    ...gain.gained.map((each) => `${gain.dish.dish_id} ${each.rule.trigger_id} ${each.gained}`
      + `${each.through !== undefined ? ` through ${each.through.trigger_id}` : ''}`),
    ...(gain.deeper ? [`${gain.dish.dish_id} deeper`] : []),
  ]);
};

describe('D-410 ruling 17 — a rule that is on, as a fire finds it, for the list and the warning alike', () => {
  it('is on when the owner has it on, its recipe is installed, and its dish (when it names one) is there and on', () => {
    const dishes = new Map([['dsh_on', { enabled: true }], ['dsh_off', { enabled: false }]]);
    const on = (over: Partial<EventTrigger>): boolean =>
      ruleIsOn({ ...trigger('t', 'follow-up', TASKS), ...over }, (id) => dishes.get(id), (id) => id in RECIPES);
    expect([
      on({}), on({ dish_id: 'dsh_on' }), on({ enabled: false }), on({ recipe_id: 'gone' }), on({ dish_id: 'dsh_off' }),
      on({ dish_id: 'dsh_gone' }), on({ dish_id: null as unknown as string }),
    ]).toEqual([true, true, false, false, false, false, true]);
  });
});

describe('D-410 ruling 17 — what a change adds: a recipe the records would start, or one that would act without asking', () => {
  const FOLLOW = dish('dsh_follow', 'follow-up');
  const followRule = (over: Partial<EventTrigger> = {}) => trigger('trg_follow', 'follow-up', TASKS, { dish_id: 'dsh_follow', ...over });

  it('a rule switched on whose trigger takes a kind the automation may make: its records would start it', () => {
    const before = world([DESK, FOLLOW], [DESK_RULE, followRule({ enabled: false })]);
    expect(gainsOf(before, 'triggers.update', { trigger_id: 'trg_follow', enabled: true })).toEqual(['dsh_desk trg_follow starts']);
    // Switched off, or on already: nothing to warn of.
    expect(gainsOf(before, 'triggers.update', { trigger_id: 'trg_follow', enabled: false })).toEqual([]);
    expect(gainsOf(world([DESK, FOLLOW], [DESK_RULE, followRule()]), 'triggers.update', { trigger_id: 'trg_follow', enabled: true }))
      .toEqual([]);
  });

  it('the automation\'s own rules take its mail, never its records; an automation off makes none', () => {
    const own = trigger('trg_own', 'front-desk', TASKS, { dish_id: 'dsh_desk', enabled: false });
    expect(gainsOf(world([DESK], [DESK_RULE, own]), 'triggers.update', { trigger_id: 'trg_own', enabled: true })).toEqual([]);
    const off = { ...DESK, enabled: false };
    expect(gainsOf(world([off, FOLLOW], [DESK_RULE, followRule({ enabled: false })]), 'triggers.update',
      { trigger_id: 'trg_follow', enabled: true })).toEqual([]);
    // Nor one not switched over: it keeps today's rules, and makes no records of its own.
    const back = { ...DESK, ai_automation: { ...AUTOMATION, switched_over: false } };
    expect(gainsOf(world([back, FOLLOW], [DESK_RULE, followRule({ enabled: false })]), 'triggers.update',
      { trigger_id: 'trg_follow', enabled: true })).toEqual([]);
  });

  it('an Always allow turned on, on a rule its records start: it would act on them without asking', () => {
    const grant = { trigger: { kind: 'event_trigger', trigger_id: 'trg_follow' }, recipe_id: 'follow-up', writes: [] };
    expect(gainsOf(world([DESK, FOLLOW], [DESK_RULE, followRule()]), 'collection.contract.grantTriggerPreapproval', grant))
      .toEqual(['dsh_desk trg_follow acts']);
    // On already, or on a rule its records do not start, or on another kind of trigger: nothing new.
    expect(gainsOf(world([DESK, FOLLOW], [DESK_RULE, followRule()], ['trg_follow']), 'collection.contract.grantTriggerPreapproval',
      grant)).toEqual([]);
    expect(gainsOf(world([DESK, FOLLOW], [DESK_RULE, followRule({ enabled: false })]), 'collection.contract.grantTriggerPreapproval',
      grant)).toEqual([]);
    expect(gainsOf(world([DESK, FOLLOW], [DESK_RULE, followRule()]), 'collection.contract.grantTriggerPreapproval',
      { ...grant, trigger: { kind: 'schedule', schedule_id: 'trg_follow' } })).toBeNull();
  });

  it('a recipe reached through another is named with it; one further than Recued follows is said to exist', () => {
    const desk = { ...DESK, ai_automation: TASKS_ONLY };
    const chain = [
      trigger('trg_notes', 'notes-maker', TASKS, { enabled: false }),
      trigger('trg_log', 'log-it', NOTES),
    ];
    expect(gainsOf(world([desk], [DESK_RULE, ...chain]), 'triggers.update', { trigger_id: 'trg_notes', enabled: true }))
      .toEqual(['dsh_desk trg_notes starts', 'dsh_desk trg_log starts through trg_notes']);
    // A recipe its records start already, now reached through another too, is not new: only the rule switched on is.
    const both = [
      trigger('trg_plan', 'plan', TASKS, { enabled: false }),
      trigger('trg_plan_2', 'plan', TASKS),
      trigger('trg_review', 'review', PROJECTS),
    ];
    expect(gainsOf(world([desk], [DESK_RULE, ...both]), 'triggers.update', { trigger_id: 'trg_plan', enabled: true }))
      .toEqual(['dsh_desk trg_plan starts']);
  });

  it('a change that lets the records reach further than Recued follows: said so, and only when it is new', () => {
    expect(AI_AUTOMATION_RECORD_START_STEPS).toBe(3);
    const desk = { ...DESK, ai_automation: TASKS_ONLY };
    // Tasks start Notes maker, its notes start Plan, Plan's projects start Commit: three recipes deep. Commit's
    // commitments would start Log it, a fourth, which Recued does not follow and does not name.
    const chain = [
      trigger('trg_1', 'notes-maker', TASKS),
      trigger('trg_2', 'plan', NOTES),
      trigger('trg_3', 'commit', PROJECTS),
      trigger('trg_4', 'log-it', COMMITMENTS, { enabled: false }),
    ];
    expect(gainsOf(world([desk], [DESK_RULE, ...chain]), 'triggers.update', { trigger_id: 'trg_4', enabled: true }))
      .toEqual(['dsh_desk deeper']);
    // The third recipe switched on: named, and the fourth beyond it said to exist, both new.
    const third = chain.map((row) => row.trigger_id === 'trg_3' ? { ...row, enabled: false }
      : row.trigger_id === 'trg_4' ? { ...row, enabled: true } : row);
    expect(gainsOf(world([desk], [DESK_RULE, ...third]), 'triggers.update', { trigger_id: 'trg_3', enabled: true }))
      .toEqual(['dsh_desk trg_3 starts through trg_2', 'dsh_desk deeper']);
    // Reaching further already: nothing new to say.
    const on = chain.map((row) => ({ ...row, enabled: true }));
    expect(gainsOf(world([desk], [DESK_RULE, ...on, trigger('trg_5', 'log-it', COMMITMENTS, { enabled: false })]),
      'triggers.update', { trigger_id: 'trg_5', enabled: true })).toEqual([]);
  });

  it('a grid widened to a kind a rule takes: its records would start it', () => {
    const notesRule = trigger('trg_log', 'log-it', NOTES);
    const desk = { ...DESK, ai_automation: TASKS_ONLY };
    expect(gainsOf(world([desk], [DESK_RULE, notesRule]), 'dishes.update', { dish_id: 'dsh_desk', ai_automation: AUTOMATION }))
      .toEqual(['dsh_desk trg_log starts']);
    // Narrowed, nothing; and a recipe that does not declare one is refused its settings, so nothing changes.
    expect(gainsOf(world([DESK], [DESK_RULE, notesRule]), 'dishes.update', { dish_id: 'dsh_desk', ai_automation: TASKS_ONLY }))
      .toEqual([]);
    const sorter = dish('dsh_sorter', 'mail-sorter');
    expect(gainsOf(world([sorter], [notesRule]), 'dishes.update', { dish_id: 'dsh_sorter', ai_automation: AUTOMATION }))
      .toBeNull();
  });

  it('an automation switched over, or its dish switched on: its records would start every rule that takes them', () => {
    const notesRule = trigger('trg_log', 'log-it', NOTES);
    const back = { ...DESK, ai_automation: { ...AUTOMATION, switched_over: false } };
    expect(gainsOf(world([back], [DESK_RULE, notesRule]), 'dishes.update', { dish_id: 'dsh_desk', ai_automation: AUTOMATION }))
      .toEqual(['dsh_desk trg_log starts']);
    expect(gainsOf(world([{ ...DESK, enabled: false }], [DESK_RULE, notesRule]), 'dishes.update', { dish_id: 'dsh_desk', enabled: true }))
      .toEqual(['dsh_desk trg_log starts']);
  });
});

describe('D-410 ruling 17 — each change made on a copy as its own handler makes it', () => {
  const FOLLOW_OFF = dish('dsh_follow', 'follow-up', { enabled: false });

  it('a dish switched on sets every rule of it on, its recipe\'s and the owner\'s own, as `switchRows` does', () => {
    const before = world([DESK, FOLLOW_OFF], [
      DESK_RULE,
      trigger('trg_declared', 'follow-up', TASKS, { dish_id: 'dsh_follow', origin: 'recipe', enabled: false }),
      trigger('trg_mine', 'follow-up', NOTES, { dish_id: 'dsh_follow', enabled: false }),
    ]);
    const after = simulateRecordStartChange(deps(), before, 'dishes.update', { dish_id: 'dsh_follow', enabled: true })!;
    expect(after.triggers.filter((row) => row.dish_id === 'dsh_follow').map((row) => [row.trigger_id, row.enabled]))
      .toEqual([['trg_declared', true], ['trg_mine', true]]);
    expect(gainsOf(before, 'dishes.update', { dish_id: 'dsh_follow', enabled: true }))
      .toEqual(['dsh_desk trg_declared starts', 'dsh_desk trg_mine starts']);
    // The real world is never touched.
    expect(before.triggers.map((row) => row.enabled)).toEqual([true, false, false]);
    expect(before.dishes[1]!.enabled).toBe(false);
  });

  it('a dish switched on whose recipe\'s rule is not made yet: made first, as `switched` reconciles, then on', () => {
    // A recipe updated to declare a trigger leaves each dish of it without that rule until the next reconcile.
    const before = world([DESK, FOLLOW_OFF], [DESK_RULE]);
    const after = simulateRecordStartChange(deps(), before, 'dishes.update', { dish_id: 'dsh_follow', enabled: true })!;
    const made = after.triggers.filter((row) => row.dish_id === 'dsh_follow');
    expect(made.map((row) => [row.recipe_id, row.pattern, row.origin, row.enabled]))
      .toEqual([['follow-up', TASKS, 'recipe', true]]);
    const d = deps();
    expect(recordStartsGained({ before, after, installed: d.installed, makes: d.makes })
      .flatMap((gain) => gain.gained.map((each) => [gain.dish.dish_id, each.rule.trigger_id, each.gained])))
      .toEqual([['dsh_desk', made[0]!.trigger_id, 'starts']]);
    // Switched off, it is made too, and stays off: nothing starts.
    const off = simulateRecordStartChange(deps(), before, 'dishes.update', { dish_id: 'dsh_follow', enabled: false })!;
    expect(off.triggers.filter((row) => row.dish_id === 'dsh_follow').map((row) => row.enabled)).toEqual([false]);
  });

  it('a dish renamed, or given a model, moves no rule: no reconcile runs, as `updateDish` runs none', () => {
    // A rule the reconcile would make (Follow up declares one) is made only when the handler reconciles.
    const before = world([DESK, dish('dsh_follow', 'follow-up')], [DESK_RULE]);
    expect(simulateRecordStartChange(deps(), before, 'dishes.update', { dish_id: 'dsh_follow', name: 'Chase' })!.triggers)
      .toEqual([DESK_RULE]);
    // Its settings saved: the handler reconciles, and the rule it owes is made, off until the dish is switched.
    const saved = simulateRecordStartChange(deps(), before, 'dishes.update', { dish_id: 'dsh_follow', config_overlay: {} })!;
    expect(saved.triggers.map((row) => [row.recipe_id, row.dish_id, row.pattern, row.enabled])).toEqual([
      ['front-desk', 'dsh_desk', 'data.mail.**.created', true], ['follow-up', 'dsh_follow', TASKS, false],
    ]);
  });

  it('a dish made: its recipe\'s rules made and switched on with it; made off, or of a recipe not installed, nothing', () => {
    const before = world([DESK], [DESK_RULE]);
    const gains = gainsOf(before, 'dishes.create', { recipe_id: 'follow-up', publisher_id: 'local' });
    expect(gains).toHaveLength(1);
    expect(gains![0]).toMatch(/^dsh_desk \S+ starts$/u);
    const after = simulateRecordStartChange(deps(), before, 'dishes.create', { recipe_id: 'follow-up', publisher_id: 'local' })!;
    expect(after.dishes.map((each) => [each.dish_id, each.recipe_id, each.is_default, each.enabled]))
      .toEqual([['dsh_desk', 'front-desk', true, true], [NEW_DISH_ID, 'follow-up', true, true]]);
    expect(after.triggers.filter((row) => row.dish_id === NEW_DISH_ID).map((row) => [row.pattern, row.enabled]))
      .toEqual([[TASKS, true]]);
    expect(gainsOf(before, 'dishes.create', { recipe_id: 'follow-up', publisher_id: 'local', enabled: false })).toEqual([]);
    expect(gainsOf(before, 'dishes.create', { recipe_id: 'not-installed' })).toBeNull();
    // The handler's own refusals change nothing.
    for (const bad of [{ recipe_id: 'follow-up', enabled: 'yes' }, { recipe_id: 'follow-up', name: 3 },
      { recipe_id: 'follow-up', group_id: 7 }, { recipe_id: 'follow-up', ai_automation: newDishAiAutomation() }]) {
      expect(gainsOf(before, 'dishes.create', bad)).toBeNull();
    }
  });

  it('a dish made of a recipe that declares an AI automation is one, switched over, once told where its AI runs: every '
    + 'rule its records take', () => {
    const before = world([], [trigger('trg_log', 'log-it', NOTES), trigger('trg_follow', 'follow-up', TASKS, { enabled: false })]);
    expect(gainsOf(before, 'dishes.create', { recipe_id: 'reply-desk', publisher_id: 'local', ai_automation: AUTOMATION }))
      .toEqual([`${NEW_DISH_ID} trg_log starts`]);
    // Made with its grid set: as the request sets it.
    expect(gainsOf(before, 'dishes.create', { recipe_id: 'reply-desk', publisher_id: 'local', ai_automation: TASKS_ONLY }))
      .toEqual([]);
    expect(gainsOf(before, 'dishes.create', { recipe_id: 'reply-desk', ai_automation: { switched_over: 'yes' } })).toBeNull();
    // Made as a new one starts, switched over with no model chosen: it hands nothing, so its records start nothing yet.
    const made = simulateRecordStartChange(deps(), before, 'dishes.create', { recipe_id: 'reply-desk', publisher_id: 'local' })!;
    expect(made.dishes.map((each) => [each.dish_id, each.ai_automation])).toEqual([[NEW_DISH_ID, newDishAiAutomation()]]);
    expect(gainsOf(before, 'dishes.create', { recipe_id: 'reply-desk', publisher_id: 'local' })).toEqual([]);
    // Told where its AI runs: then, what its records would start.
    expect(gainsOf(made, 'dishes.update', { dish_id: NEW_DISH_ID, ai_automation: AUTOMATION }))
      .toEqual([`${NEW_DISH_ID} trg_log starts`]);
  });

  it('an automation\'s model chosen is where the warning stands, whichever door made its dish; one paused counts', () => {
    const notesRule = trigger('trg_log', 'log-it', NOTES);
    // A rule, a schedule or a timer made a declaring recipe's main dish: switched over, with no model chosen.
    const unset = { ...DESK, ai_automation: newDishAiAutomation() };
    expect(automationsIn(world([unset], []))).toEqual([]);
    // Any choice counts: the free pool, or either of the owner's own keys.
    for (const model_source_id of ['free_pool', 'slot_1', 'slot_2'] as const) {
      expect(automationsIn(world([{ ...DESK, ai_automation: { ...AUTOMATION, model_source_id } }], []))
        .map((each) => each.dish.dish_id)).toEqual(['dsh_desk']);
    }
    // A change while it hands nothing adds nothing for it.
    expect(gainsOf(world([unset], [DESK_RULE, { ...notesRule, enabled: false }]), 'triggers.update',
      { trigger_id: 'trg_log', enabled: true })).toEqual([]);
    // Its model chosen: every rule its records take, the one switched on since among them.
    expect(gainsOf(world([unset], [DESK_RULE, notesRule]), 'dishes.update', { dish_id: 'dsh_desk', ai_automation: AUTOMATION }))
      .toEqual(['dsh_desk trg_log starts']);
    // A model changed: one it had already, nothing new. Taken away: nothing new either.
    expect(gainsOf(world([DESK], [DESK_RULE, notesRule]), 'dishes.update',
      { dish_id: 'dsh_desk', ai_automation: { ...AUTOMATION, model_source_id: 'slot_1' } })).toEqual([]);
    expect(gainsOf(world([DESK], [DESK_RULE, notesRule]), 'dishes.update',
      { dish_id: 'dsh_desk', ai_automation: newDishAiAutomation() })).toEqual([]);
    // Paused, it counts: a pause ends, and nothing warns when it does.
    const paused = { ...DESK, ai_automation: { ...AUTOMATION, paused: true } };
    expect(automationsIn(world([paused], [])).map((each) => each.dish.dish_id)).toEqual(['dsh_desk']);
    expect(gainsOf(world([paused], [DESK_RULE, { ...notesRule, enabled: false }]), 'triggers.update',
      { trigger_id: 'trg_log', enabled: true })).toEqual(['dsh_desk trg_log starts']);
  });

  it('a rule made with no dish takes its recipe\'s main dish, made on with its own rules off when there is none', () => {
    const logMain = dish('dsh_log', 'log-it');
    const made = { recipe_id: 'log-it', publisher_id: 'local', pattern: TASKS };
    expect(gainsOf(world([DESK, logMain], [DESK_RULE]), 'triggers.create', made)).toEqual([`dsh_desk ${NEW_TRIGGER_ID} starts`]);
    const after = simulateRecordStartChange(deps(), world([DESK], [DESK_RULE]), 'triggers.create',
      { recipe_id: 'follow-up', publisher_id: 'local', pattern: NOTES })!;
    expect(after.dishes.map((each) => [each.dish_id, each.enabled])).toEqual([['dsh_desk', true], [NEW_DISH_ID, true]]);
    // Its recipe's own rule made off, as `mainDishFor` makes it (`switchOn: false`); the new rule on.
    expect(after.triggers.filter((row) => row.dish_id === NEW_DISH_ID)
      .map((row) => [row.pattern, row.enabled, row.trigger_id === NEW_TRIGGER_ID])).toEqual([[TASKS, false, false], [NOTES, true, true]]);
    expect(gainsOf(world([DESK], [DESK_RULE]), 'triggers.create', { recipe_id: 'follow-up', publisher_id: 'local', pattern: NOTES }))
      .toEqual([`dsh_desk ${NEW_TRIGGER_ID} starts`]);
    // Made off: nothing. Made on a dish of another recipe, given settings and a dish, or with no publisher: refused.
    expect(gainsOf(world([DESK, logMain], [DESK_RULE]), 'triggers.create', { ...made, enabled: false })).toEqual([]);
    for (const bad of [{ ...made, dish_id: 'dsh_desk' }, { ...made, dish_id: 'dsh_log', config_overlay: { a: 1 } },
      { recipe_id: 'log-it', pattern: TASKS }, { recipe_id: 'log-it', publisher_id: 'local' }]) {
      expect(gainsOf(world([DESK, logMain], [DESK_RULE]), 'triggers.create', bad)).toBeNull();
    }
  });

  it('a rule\'s `on` compiled as the handlers compile it; one they refuse, or given with a pattern, changes nothing', () => {
    const compiled = { shorthand: (args: Readonly<Record<string, unknown>>) => args.on === 'task.created' ? { pattern: TASKS }
      : args.on === undefined ? null : 'refused' as const };
    const logMain = dish('dsh_log', 'log-it');
    const made = { recipe_id: 'log-it', publisher_id: 'local' };
    expect(gainsOf(world([DESK, logMain], [DESK_RULE]), 'triggers.create', { ...made, on: 'task.created' }, compiled))
      .toEqual([`dsh_desk ${NEW_TRIGGER_ID} starts`]);
    expect(gainsOf(world([DESK, logMain], [DESK_RULE]), 'triggers.create', { ...made, on: 'nonsense' }, compiled)).toBeNull();
    expect(gainsOf(world([DESK, logMain], [DESK_RULE]), 'triggers.create', { ...made, on: 'task.created', pattern: TASKS },
      compiled)).toBeNull();
    // The real compiler: no `on` is none, an `on` it cannot read is refused.
    expect(previewShorthand({})({})).toBeNull();
    expect(previewShorthand({})({ on: 'not.an.event.at.all' })).toBe('refused');
    expect(previewShorthand({})({ fields: ['x'] })).toBe('refused');
  });

  it('a rule changed: switched, re-pointed or moved to a dish of its recipe; what its handler refuses changes nothing', () => {
    const logOff = dish('dsh_log_off', 'log-it', { enabled: false, is_default: true });
    const logOn = dish('dsh_log_on', 'log-it', { is_default: false });
    const mine = trigger('trg_mine', 'log-it', NOTES, { dish_id: 'dsh_log_off' });
    const before = world([DESK, logOff, logOn], [DESK_RULE, mine]);
    expect(gainsOf(before, 'triggers.update', { trigger_id: 'trg_mine', dish_id: 'dsh_log_on' })).toEqual(['dsh_desk trg_mine starts']);
    const elsewhere = trigger('trg_else', 'log-it', 'data.mail.**.created', { dish_id: 'dsh_log_on' });
    expect(gainsOf(world([DESK, logOn], [DESK_RULE, elsewhere]), 'triggers.update', { trigger_id: 'trg_else', pattern: NOTES }))
      .toEqual(['dsh_desk trg_else starts']);
    const declared = trigger('trg_declared', 'log-it', 'data.mail.**.created', { dish_id: 'dsh_log_off', origin: 'recipe' });
    for (const [rows, request] of [
      [[mine], { trigger_id: 'trg_mine', dish_id: 'dsh_desk' }],
      [[mine], { trigger_id: 'trg_mine', config_overlay: {} }],
      [[mine], { trigger_id: 'trg_gone', enabled: true }],
      [[mine], { trigger_id: 'trg_mine', pattern: '' }],
      [[declared], { trigger_id: 'trg_declared', dish_id: 'dsh_log_on' }],
    ] as const) {
      expect(gainsOf(world([DESK, logOff, logOn], [DESK_RULE, ...rows]), 'triggers.update', request)).toBeNull();
    }
    const compiled = { shorthand: () => ({ pattern: NOTES }) };
    expect(gainsOf(world([DESK, logOn], [DESK_RULE, { ...declared, dish_id: 'dsh_log_on' }]), 'triggers.update',
      { trigger_id: 'trg_declared', on: 'note.created' }, compiled)).toBeNull();
  });
});

describe('D-410 ruling 17 — the preview: each automation and recipe named as What it does names them', () => {
  const view = (id: string, trigger_id: string, state: TriggerPreapprovalView['state'] = 'live', kind = 'event_trigger') => ({
    id, state, description: `Always allow ${id}.`, trigger: { kind, trigger_id },
  }) as unknown as TriggerPreapprovalView;

  it('names the recipe by its dish, else its recipe; carries each Always allow that is on; a new automation has no id', async () => {
    const follow = dish('dsh_follow', 'follow-up', { name: 'Chase up' });
    const d = deps({
      dishes: () => [DESK, follow],
      triggers: () => [DESK_RULE, trigger('trg_follow', 'follow-up', TASKS, { dish_id: 'dsh_follow', enabled: false }),
        trigger('trg_log', 'log-it', NOTES, { enabled: false })],
      preapprovals: async () => [view('pa_1', 'trg_follow'), view('pa_2', 'trg_follow'), view('pa_3', 'trg_follow', 'revoked'),
        view('pa_4', 'trg_log', 'live', 'schedule')],
    });
    expect(await recordStartsPreviewOf(d, 'triggers.update', { trigger_id: 'trg_follow', enabled: true })).toEqual({
      automations: [{
        automation_id: 'dsh_desk', name: 'Desk', kinds: ['task', 'note', 'commitment', 'project', 'asset'], deeper: false,
        recipes: [{
          trigger_id: 'trg_follow', name: 'Chase up', kinds: ['task'], gained: 'starts',
          preapprovals: [{ id: 'pa_1', description: 'Always allow pa_1.' }, { id: 'pa_2', description: 'Always allow pa_2.' }],
        }],
      }],
    });
    expect(await recordStartsPreviewOf(d, 'triggers.update', { trigger_id: 'trg_log', enabled: true })).toEqual({
      automations: [{
        automation_id: 'dsh_desk', name: 'Desk', kinds: ['task', 'note', 'commitment', 'project', 'asset'], deeper: false,
        recipes: [{ trigger_id: 'trg_log', name: 'Log it', kinds: ['note'], gained: 'starts', preapprovals: [] }],
      }],
    });
    // A new automation, unnamed, told where its AI runs: under its recipe's name, with no id to link. (Log it on, which
    // its notes would start.)
    const logOn = deps({ ...d, triggers: () => [DESK_RULE, trigger('trg_log', 'log-it', NOTES)] });
    const made = await recordStartsPreviewOf(logOn, 'dishes.create',
      { recipe_id: 'reply-desk', publisher_id: 'local', ai_automation: AUTOMATION });
    expect(made.automations.map((each) => [each.automation_id, each.name])).toEqual([[undefined, 'Reply desk']]);
    expect('automation_id' in made.automations[0]!).toBe(false);
    // A change its handler refuses adds nothing.
    expect(await recordStartsPreviewOf(d, 'triggers.update', { trigger_id: 'trg_gone', enabled: true })).toEqual({ automations: [] });
  });

  it('a recipe reached through another is named with the one it is reached through, as What it does names it', async () => {
    const d = deps({
      dishes: () => [{ ...DESK, ai_automation: TASKS_ONLY }],
      triggers: () => [DESK_RULE, trigger('trg_notes', 'notes-maker', TASKS, { enabled: false }),
        trigger('trg_log', 'log-it', NOTES)],
    });
    const preview = await recordStartsPreviewOf(d, 'triggers.update', { trigger_id: 'trg_notes', enabled: true });
    expect(preview.automations.flatMap((each) => each.recipes.map((recipe) => [recipe.name, recipe.through])))
      .toEqual([['Notes maker', undefined], ['Log it', 'Notes maker']]);
  });

  it('a list Recued cannot read fails the preview, never answered as nothing to warn of', async () => {
    const d = deps({ preapprovals: async () => { throw new Error('The vault is locked.'); } });
    await expect(recordStartsPreviewOf(d, 'triggers.update', { trigger_id: 'trg_follow', enabled: true }))
      .rejects.toThrow('The vault is locked.');
  });
});

describe('D-410 ruling 17, slice 2b — a rehearsal\'s reviewed activation, and an ask answered "Always allow"', () => {
  const ACTIVATE = { target: { kind: 'trigger', id: 'trg_follow' }, expected_revision: 3, review_id: 'rv_1', request_id: 'rq_1' };
  /** What a preview adds, as `<rule> <gained>`. */
  const added = async (d: RecordStartsPreviewDeps, method: AiAutomationRecordStartChange, request: Record<string, unknown>) =>
    (await recordStartsPreviewOf(d, method, request)).automations
      .flatMap((automation) => automation.recipes.map((recipe) => `${recipe.trigger_id} ${recipe.gained}`));

  it('an activation applies its trigger as reviewed: switched on, or pointed at what the records are, it would start', async () => {
    const asked: unknown[] = [];
    const at = (rule: EventTrigger, reviewed: { enabled: boolean; pattern: string } | undefined) => deps({
      dishes: () => [{ ...DESK, ai_automation: TASKS_ONLY }], triggers: () => [DESK_RULE, rule],
      rehearsalReviewed: async (target, review_id) => { asked.push([target, review_id]); return reviewed; },
    });
    const off = trigger('trg_follow', 'follow-up', TASKS, { enabled: false });
    expect(await added(at(off, { enabled: true, pattern: TASKS }), 'automation.rehearsal.activate', ACTIVATE))
      .toEqual(['trg_follow starts']);
    // The review read is the one the activation names, for the trigger it names.
    expect(asked).toEqual([[{ kind: 'trigger', id: 'trg_follow' }, 'rv_1']]);
    // On notes, which this automation does not make: pointed at tasks it would start; left on notes, it would not.
    const onNotes = trigger('trg_follow', 'follow-up', NOTES);
    expect(await added(at(onNotes, { enabled: true, pattern: TASKS }), 'automation.rehearsal.activate', ACTIVATE))
      .toEqual(['trg_follow starts']);
    expect(await added(at(onNotes, { enabled: true, pattern: NOTES }), 'automation.rehearsal.activate', ACTIVATE)).toEqual([]);
    // Reviewed off, or a review the activation would not apply: nothing.
    expect(await added(at(off, { enabled: false, pattern: TASKS }), 'automation.rehearsal.activate', ACTIVATE)).toEqual([]);
    expect(await added(at(off, undefined), 'automation.rehearsal.activate', ACTIVATE)).toEqual([]);
    // A rule gone: the activation fails, so nothing.
    expect(await added(at(trigger('trg_other', 'follow-up', NOTES), { enabled: true, pattern: TASKS }),
      'automation.rehearsal.activate', ACTIVATE)).toEqual([]);
  });

  it('a schedule\'s or a timer\'s activation runs on the clock: nothing to read, nothing added', async () => {
    const asked: unknown[] = [];
    const d = deps({
      dishes: () => [DESK], triggers: () => [DESK_RULE],
      rehearsalReviewed: async (target) => { asked.push(target); return { enabled: true, pattern: TASKS }; },
    });
    for (const kind of ['schedule', 'timer']) {
      expect(await added(d, 'automation.rehearsal.activate', { ...ACTIVATE, target: { kind, id: 'trg_follow' } })).toEqual([]);
    }
    expect(asked).toEqual([]);
  });

  it('an ask answered "Always allow for this trigger": the rule its offer names would act without asking', async () => {
    const asked: string[] = [];
    const at = (rules: readonly string[], over: Partial<RecordStartsPreviewDeps> = {}) => deps({
      dishes: () => [DESK], triggers: () => [DESK_RULE, trigger('trg_follow', 'follow-up', TASKS), trigger('trg_log', 'log-it', NOTES,
        { enabled: false })],
      askAlwaysAllowsRules: async (ask_id) => { asked.push(ask_id); return rules; },
      ...over,
    });
    const always = { ask_id: 'ask-1', option_id: 'allow_trigger' };
    expect(await added(at(['trg_follow']), 'notification.submitAnswer', always)).toEqual(['trg_follow acts']);
    expect(asked).toEqual(['ask-1']);
    // Approved once, or denied: nothing turned on, and nothing to read.
    for (const option_id of ['approve', 'deny', 'allow_session']) {
      expect(await added(at(['trg_follow']), 'notification.submitAnswer', { ask_id: 'ask-1', option_id })).toEqual([]);
    }
    expect(asked).toEqual(['ask-1']);
    // An offer on no rule, on a rule the records do not reach, or on one already acting: nothing.
    expect(await added(at([]), 'notification.submitAnswer', always)).toEqual([]);
    expect(await added(at(['trg_log']), 'notification.submitAnswer', always)).toEqual([]);
    const live = { id: 'pa_1', state: 'live', description: 'Always allow.', trigger: { kind: 'event_trigger', trigger_id: 'trg_follow' } };
    expect(await added(at(['trg_follow'], { preapprovals: async () => [live as unknown as TriggerPreapprovalView] }),
      'notification.submitAnswer', always)).toEqual([]);
  });

  it('a server without either reader cannot tell what the change adds, and says so: never that it adds nothing', async () => {
    await expect(recordStartsPreviewOf(deps({ dishes: () => [DESK], triggers: () => [DESK_RULE] }),
      'automation.rehearsal.activate', ACTIVATE)).rejects.toThrow('This server cannot read what an activation would let its AI'
      + ' automations start.');
    await expect(recordStartsPreviewOf(deps({ dishes: () => [DESK], triggers: () => [DESK_RULE] }),
      'notification.submitAnswer', { ask_id: 'ask-1', option_id: 'allow_trigger' })).rejects.toThrow('This server cannot read what'
      + ' an answer would let its AI automations start.');
    // A reader that fails fails the preview too.
    await expect(recordStartsPreviewOf(deps({ askAlwaysAllowsRules: async () => { throw new Error('The vault is locked.'); } }),
      'notification.submitAnswer', { ask_id: 'ask-1', option_id: 'allow_trigger' })).rejects.toThrow('The vault is locked.');
  });

  it('the rules an ask would always allow: its held run\'s offer, on an event trigger, while the ask is open', async () => {
    const SHA = 'a'.repeat(64);
    const offer = (trigger: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ preflight_context: {
      trigger_preapproval: { trigger, recipe_id: 'follow-up', recipe_sha256: SHA, op: 'core.work-entity.note.create', ...more },
    } });
    const checkpoints: Record<string, unknown> = {
      cp_rule: offer({ kind: 'event_trigger', trigger_id: 'trg_follow' }),
      cp_rule_2: offer({ kind: 'event_trigger', trigger_id: 'trg_follow' }),
      cp_other: offer({ kind: 'event_trigger', trigger_id: 'trg_log' }),
      cp_schedule: offer({ kind: 'schedule', schedule_id: 'sch_1' }),
      cp_prompt: offer({ kind: 'prompt_schedule', schedule_id: 'sch_2' }),
      cp_bad: offer({ kind: 'event_trigger', trigger_id: 'trg_follow' }, { recipe_sha256: 'not-a-sha' }),
      cp_none: { preflight_context: {} },
    };
    const ASK = { status: 'open', options: [{ id: 'approve' }, { id: 'allow_trigger' }, { id: 'deny' }] };
    const asks: Record<string, unknown> = {
      one: { ...ASK, handler_payload: { checkpoint_id: 'cp_rule', run_id: 'run_1' } },
      gathered: { ...ASK, handler_payload: { checkpoint_ids: ['cp_rule', 'cp_rule_2', 'cp_other', 'cp_gone'] } },
      schedule: { ...ASK, handler_payload: { checkpoint_id: 'cp_schedule' } },
      prompt: { ...ASK, handler_payload: { checkpoint_id: 'cp_prompt' } },
      bad: { ...ASK, handler_payload: { checkpoint_id: 'cp_bad' } },
      none: { ...ASK, handler_payload: { checkpoint_id: 'cp_none' } },
      gone: { ...ASK, handler_payload: { checkpoint_id: 'cp_gone' } },
      answered: { ...ASK, status: 'answered', handler_payload: { checkpoint_id: 'cp_rule' } },
      once: { status: 'open', options: [{ id: 'approve' }, { id: 'deny' }], handler_payload: { checkpoint_id: 'cp_rule' } },
    };
    const rulesOf = askAlwaysAllowsRulesOf({
      getAsk: async (ask_id) => (asks[ask_id] ?? null) as never,
      getCheckpoint: async (checkpoint_id) => (checkpoints[checkpoint_id] ?? null) as never,
    });
    // Every offer here reads but the malformed one: a schedule's and a scheduled prompt's give no rule for their kind.
    expect(Object.entries(checkpoints).map(([id, checkpoint]) => [id, readTriggerPreapprovalOffer(
      (checkpoint as { preflight_context: { trigger_preapproval?: unknown } }).preflight_context.trigger_preapproval)?.trigger.kind]))
      .toEqual([['cp_rule', 'event_trigger'], ['cp_rule_2', 'event_trigger'], ['cp_other', 'event_trigger'],
        ['cp_schedule', 'schedule'], ['cp_prompt', 'prompt_schedule'], ['cp_bad', undefined], ['cp_none', undefined]]);
    expect(await rulesOf('one')).toEqual(['trg_follow']);
    // A gathered round's members, each read; one rule named once.
    expect(await rulesOf('gathered')).toEqual(['trg_follow', 'trg_log']);
    // A schedule's or a scheduled prompt's offer, one that does not read, or none: no rule.
    for (const ask_id of ['schedule', 'prompt', 'bad', 'none', 'gone']) expect(await rulesOf(ask_id)).toEqual([]);
    // An ask answered already, one that offers no Always allow, or none at all: nothing to turn on.
    for (const ask_id of ['answered', 'once', 'missing']) expect(await rulesOf(ask_id)).toEqual([]);
  });
});

describe('D-410 ruling 17, slices 2c and 2d — a recipe written: saved in the Kitchen, a reviewed release activated, '
  + 'installed from Discover, a reviewed dependency update applied, or a pack installed', () => {
  /** Follow up as the Kitchen saved it (under `kitchen`, as a save stamps it): on new notes, which a desk that makes
   *  only tasks does not make. Its rule is its recipe's own, on its dish. */
  const FOLLOW = dish('dsh_follow', 'follow-up', { publisher_id: 'kitchen', name: 'Chase up' });
  const followRule = (pattern: string, over: Partial<EventTrigger> = {}) => trigger('trg_follow', 'follow-up', pattern,
    { publisher_id: 'kitchen', dish_id: 'dsh_follow', origin: 'recipe', ...over });
  /** Follow up as a save sends it, on the events given. */
  const followUp = (events: readonly string[], over: Partial<RecipeDefinition> = {}): RecipeDefinition => ({
    recipe_id: 'follow-up', version: 2, ttl: 60,
    metadata: { name: 'Follow up', description: 'Follows up each one.', author: 'owner', supported_platforms: [] },
    variables: {}, event_triggers: events.map((event) => ({ event })), prefetch_steps: [],
    steps: [{ id: 'note', ingredient: 'shared-write', input: { key: 'data.shared.follow.last', value: '{{context.event.payload.record_id}}' } }],
    output: { render: [{ type: 'summary', source: 'step.note' }], sidebar: [] },
    ...over,
  }) as RecipeDefinition;
  /** A step that makes a note, as Triage's does. */
  const MAKES_NOTE = { id: 'make_note', op: 'core.work-entity.note.create', input: { body: 'About {{context.event.payload.record_id}}' } };
  /** The desk makes only tasks; Follow up is held as `saved` declares it, under `publisher`, with its dish. */
  const at = (rules: readonly EventTrigger[], over: Partial<RecordStartsPreviewDeps> = {},
    saved: readonly string[] = [NOTES], publisher = 'kitchen'): RecordStartsPreviewDeps => deps({
    dishes: () => [{ ...DESK, ai_automation: TASKS_ONLY }, FOLLOW], triggers: () => [DESK_RULE, ...rules],
    stored: () => deps().stored().map((row) => row.recipe_id !== 'follow-up' ? row
      : { recipe_id: 'follow-up', publisher_id: publisher, recipe_json: JSON.stringify(followUp(saved)) }),
    recipeMakes: (recipe) => recipe.steps.some((step) => step.id === MAKES_NOTE.id) ? ['note'] : [],
    ...over,
  });
  /** What a preview adds, as `<rule> <gained>[ through <name>]`. */
  const added = async (d: RecordStartsPreviewDeps, method: AiAutomationRecordStartChange, request: Record<string, unknown>) =>
    (await recordStartsPreviewOf(d, method, request)).automations.flatMap((automation) => automation.recipes.map((recipe) =>
      `${recipe.trigger_id} ${recipe.gained}${recipe.through !== undefined ? ` through ${recipe.through}` : ''}`));
  const ACTIVATE = { recipe_id: 'follow-up', expected_revision: 4, review_id: 'rv_9', request_id: 'rq_9' };
  /** An Always allow on Follow up's rule, given for `recipe` as the store would hold it. */
  const always = (id: string, state: TriggerPreapprovalView['state'], recipe: RecipeDefinition) => ({
    id, state, recipe_id: 'follow-up', recipe_sha256: triggerPreapprovalRecipeSha256(recipeAsSaved(recipe)!),
    description: `Always allow ${id}.`, trigger: { kind: 'event_trigger', trigger_id: 'trg_follow' },
  }) as unknown as TriggerPreapprovalView;

  it('a save that points its rule at what the records are: the same rule, on as the owner had it, would start', async () => {
    const d = at([followRule(NOTES)]);
    expect(await added(d, 'recipe.save', { recipe: followUp([TASKS]) })).toEqual(['trg_follow starts']);
    // Kept on notes, or given a trigger beside it (a dish's rule is carried over only one for one, so the new one
    // starts off): nothing.
    expect(await added(d, 'recipe.save', { recipe: followUp([NOTES]) })).toEqual([]);
    expect(await added(d, 'recipe.save', { recipe: followUp([NOTES, TASKS]) })).toEqual([]);
    // Off, it is carried over off: nothing.
    expect(await added(at([followRule(NOTES, { enabled: false })]), 'recipe.save', { recipe: followUp([TASKS]) })).toEqual([]);
    // Reached before as well, by a desk that makes notes too: the same rule, re-pointed, adds nothing.
    expect(await added(deps({ ...d, dishes: () => [DESK, FOLLOW] }), 'recipe.save', { recipe: followUp([TASKS]) })).toEqual([]);
    // Saved under another publisher than the one it was saved with (a save stamps the one it names): its rule is made
    // again, off.
    expect(await added(d, 'recipe.save', { recipe: followUp([TASKS]), publisher_id: 'local' })).toEqual([]);
  });

  it('a rule carried over is the rule it was, re-pointed, and leaves its Always allows behind with the id it had', () => {
    const d = at([followRule(NOTES)]);
    const written: WrittenRecipe = { recipe_id: 'follow-up', publisher_id: 'kitchen', definition: followUp([TASKS]), makes: [] };
    // An Always allow still on for the version written, as it would be had nothing but the rule's id changed.
    const live = { ...always('pa_1', 'live', followUp([TASKS])) };
    const before = world([{ ...DESK, ai_automation: TASKS_ONLY }, FOLLOW], [DESK_RULE, followRule(NOTES)], ['trg_follow']);
    const after = simulateRecordStartChange(d, before, 'recipe.save', { recipe: written.definition },
      { kind: 'recipes', recipes: [written], preapprovals: [live] })!;
    expect(after.triggers.filter((row) => row.recipe_id === 'follow-up').map((row) => [row.trigger_id, row.pattern, row.enabled]))
      .toEqual([['trg_follow', TASKS, true]]);
    expect(after.acting.has('trg_follow')).toBe(false);
    expect(after.written?.get('follow-up')).toBe(written);
    // Kept on its trigger, only its words changed: the same rule, and an Always allow given for the version before
    // no longer acts.
    const edited: WrittenRecipe = { recipe_id: 'follow-up', publisher_id: 'kitchen', makes: [],
      definition: followUp([NOTES], { metadata: { ...followUp([]).metadata, description: 'Edited.' } }) };
    const kept = simulateRecordStartChange(d, before, 'recipe.save', { recipe: edited.definition }, { kind: 'recipes',
      recipes: [edited], preapprovals: preapprovalsAsWritten([always('pa_1', 'live', followUp([NOTES]))], [edited]) })!;
    expect(kept.triggers.filter((row) => row.recipe_id === 'follow-up').map((row) => row.trigger_id)).toEqual(['trg_follow']);
    expect(kept.acting.has('trg_follow')).toBe(false);
    // Nothing written, nothing simulated: the request alone says no recipe.
    expect(simulateRecordStartChange(d, before, 'recipe.save', { recipe: written.definition })).toBeNull();
  });

  it('a save whose steps now make another kind of record: each rule those start, through it', async () => {
    // Follow up on tasks, which the desk's records start; Log it on notes, which nothing it reaches makes yet.
    const d = at([followRule(TASKS), trigger('trg_log', 'log-it', NOTES)], {}, [TASKS]);
    expect(await added(d, 'recipe.save', { recipe: followUp([TASKS], { steps: [...followUp([]).steps, MAKES_NOTE] as never }) }))
      .toEqual(['trg_log starts through Chase up']);
    // Its steps as they were: nothing.
    expect(await added(d, 'recipe.save', { recipe: followUp([TASKS]) })).toEqual([]);
  });

  it('an Always allow is held to the version it was given for: a save ends it, and writing that version back brings it '
    + 'back', async () => {
    const first = followUp([TASKS], { metadata: { ...followUp([]).metadata, description: 'The first one.' } });
    const d = (views: readonly TriggerPreapprovalView[]) => at([followRule(TASKS)], { preapprovals: async () => views }, [TASKS]);
    // Follow up on tasks, which the desk's records start, its Always allow given for the first version and ended by an
    // edit since: the first version written back, it would act without asking again.
    const back = await recordStartsPreviewOf(d([always('pa_1', 'outdated', first), always('pa_2', 'revoked', first)]),
      'recipe.save', { recipe: first });
    expect(back.automations.flatMap((automation) => automation.recipes)).toEqual([{
      trigger_id: 'trg_follow', name: 'Chase up', kinds: ['task'], gained: 'acts',
      preapprovals: [{ id: 'pa_1', description: 'Always allow pa_1.' }],
    }]);
    // Another version leaves it ended, and one the owner ended stays ended.
    expect(await added(d([always('pa_1', 'outdated', first)]), 'recipe.save', { recipe: followUp([TASKS]) })).toEqual([]);
    expect(await added(d([always('pa_2', 'revoked', first)]), 'recipe.save', { recipe: first })).toEqual([]);
    // Follow up on notes, acting without asking, re-pointed at tasks: it would start, and ask.
    const repointed = at([followRule(NOTES)], { preapprovals: async () => [always('pa_3', 'live', followUp([NOTES]))] });
    expect((await recordStartsPreviewOf(repointed, 'recipe.save', { recipe: followUp([TASKS]) })).automations
      .flatMap((automation) => automation.recipes)).toEqual([
      { trigger_id: 'trg_follow', name: 'Chase up', kinds: ['task'], gained: 'starts', preapprovals: [] },
    ]);
  });

  it('every Always allow as a write leaves it: each on a recipe written held to its version; any other left as it is', () => {
    const first = followUp([TASKS]), second = followUp([NOTES]);
    const views = [always('pa_live', 'live', first), always('pa_out', 'outdated', second), always('pa_off', 'revoked', second),
      always('pa_gone', 'detached', second), { ...always('pa_sched', 'outdated', second), trigger: { kind: 'schedule', schedule_id: 's' } },
      { ...always('pa_other', 'live', first), recipe_id: 'log-it' }] as TriggerPreapprovalView[];
    expect(preapprovalsAsWritten(views, [{ recipe_id: 'follow-up', definition: second }]).map((view) => [view.id, view.state]))
      .toEqual([['pa_live', 'outdated'], ['pa_out', 'live'], ['pa_off', 'revoked'], ['pa_gone', 'detached'],
        ['pa_sched', 'outdated'], ['pa_other', 'live']]);
  });

  it('a recipe saved for the first time is installed with it: its own rule starts off, and one the owner made for it '
    + 'before starts, named as written', async () => {
    const fresh = followUp([TASKS], { recipe_id: 'brand-new', metadata: { ...followUp([]).metadata, name: 'Brand new' } });
    const preview = await recordStartsPreviewOf(at([trigger('trg_new', 'brand-new', TASKS)]), 'recipe.save', { recipe: fresh });
    expect(preview.automations.flatMap((automation) => automation.recipes)).toEqual([
      { trigger_id: 'trg_new', name: 'Brand new', kinds: ['task'], gained: 'starts', preapprovals: [] },
    ]);
    expect(await added(at([]), 'recipe.save', { recipe: fresh })).toEqual([]);
  });

  it('a recipe the save refuses is written nowhere: one its schema refuses, or whose step calls an op no handler backs',
    async () => {
    const read: string[] = [];
    const d = at([followRule(NOTES)], { recipeMakes: (recipe) => { read.push(recipe.recipe_id); return []; } });
    const refused: unknown[] = [{ ...followUp([TASKS]), steps: 'none' }, null, 'follow-up', [followUp([TASKS])]];
    // A step calling an op no handler backs: the schema takes it, and the op check refuses it.
    const unbacked = followUp([TASKS], { steps: [...followUp([]).steps, { id: 'make', op: 'core.work-entity.task.frobnicate' }] as never });
    expect(parseRecipe(structuredClone(unbacked)).ok).toBe(true);
    for (const recipe of [...refused, unbacked]) expect(await added(d, 'recipe.save', { recipe })).toEqual([]);
    expect(read).toEqual([]);
    // As the save stores one: checked, its output written down as the save writes it, on a copy of what was sent.
    const sent = followUp([TASKS]);
    const stored = recipeAsSaved(sent)!;
    expect(stored.output).toEqual({ render: [{ type: 'summary', source: 'step.note' }] });
    expect(sent.output).toEqual({ render: [{ type: 'summary', source: 'step.note' }], sidebar: [] });
  });

  it('an activation writes the draft its review was prepared for, under the publisher the recipe was saved with', async () => {
    const asked: unknown[] = [];
    // Follow up saved under `local` before: the activation changes only its body.
    const d = (draft: RecipeDefinition | undefined, over: Partial<RecordStartsPreviewDeps> = {}) => at(
      [followRule(NOTES, { publisher_id: 'local' })],
      { releaseReviewed: async (recipe_id, review_id) => { asked.push([recipe_id, review_id]); return draft; }, ...over },
      [NOTES], 'local');
    expect(await added(d(followUp([TASKS])), 'recipe.release.activate', ACTIVATE)).toEqual(['trg_follow starts']);
    expect(asked).toEqual([['follow-up', 'rv_9']]);
    // A review the activation would not apply, or a recipe not saved here: nothing.
    expect(await added(d(undefined), 'recipe.release.activate', ACTIVATE)).toEqual([]);
    expect(await added(d(followUp([TASKS]), { stored: () => deps().stored().filter((row) => row.recipe_id !== 'follow-up') }),
      'recipe.release.activate', ACTIVATE)).toEqual([]);
    // No review named: nothing read.
    asked.length = 0;
    expect(await added(d(followUp([TASKS])), 'recipe.release.activate', { ...ACTIVATE, review_id: undefined })).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('a server without a reader cannot tell what a write adds, and says so; with no AI automation there is nothing to '
    + 'tell, and nothing is read', async () => {
    const bare = deps({ dishes: () => [{ ...DESK, ai_automation: TASKS_ONLY }, FOLLOW], triggers: () => [DESK_RULE, followRule(NOTES)] });
    await expect(recordStartsPreviewOf(bare, 'recipe.save', { recipe: followUp([TASKS]) })).rejects.toThrow('This server cannot'
      + ' read what a recipe written would let its AI automations start.');
    await expect(recordStartsPreviewOf(bare, 'recipe.release.activate', ACTIVATE)).rejects.toThrow('This server cannot read'
      + ' what an activation would let its AI automations start.');
    await expect(recordStartsPreviewOf(at([followRule(NOTES)], {
      releaseReviewed: async () => { throw new Error('Unlock Recued before using reviewed recipe releases.'); },
    }), 'recipe.release.activate', ACTIVATE)).rejects.toThrow('Unlock Recued before using reviewed recipe releases.');
    // No AI automation (Follow up's dish alone): no warning, and no list or draft read, whichever readers are here.
    const read: string[] = [];
    const none = deps({
      dishes: () => [FOLLOW, { ...DESK, enabled: false }], triggers: () => [followRule(NOTES)],
      preapprovals: async () => { read.push('preapprovals'); return []; },
      releaseReviewed: async () => { read.push('draft'); return followUp([TASKS]); },
    });
    await expect(recordStartsPreviewOf(none, 'recipe.save', { recipe: followUp([TASKS]) })).resolves.toEqual({ automations: [] });
    await expect(recordStartsPreviewOf(none, 'recipe.release.activate', ACTIVATE)).resolves.toEqual({ automations: [] });
    expect(read).toEqual([]);
  });

  /** Slice 2d — Follow up installed from the marketplace before (under `recued-core`), and the install's read of it now:
   *  `read` answers each slug asked for, which `asked` keeps. */
  const INSTALL = { slug: 'follow-up' };
  type InstallRead = Awaited<ReturnType<NonNullable<RecordStartsPreviewDeps['recipeInstallBySlug']>>>;
  const served = (recipe: RecipeDefinition, publisher_id = 'recued-core', installed?: unknown): InstallRead =>
    ({ ok: true, row: { publisher_id, recipe }, installed });
  const refused = (code: string): InstallRead => ({ ok: false, failure: { code, message: `recipe.installBySlug: ${code}` } });
  const fromMarketplace = (read: InstallRead, asked: string[] = []) => at([followRule(NOTES, { publisher_id: 'recued-core' })],
    { recipeInstallBySlug: async (slug) => { asked.push(slug); return read; } }, [NOTES], 'recued-core');

  it('slice 2d — a recipe installed from Discover: the one the install would save, under the publisher the marketplace '
    + 'names, read once as the install reads it', async () => {
    const asked: string[] = [];
    // Its next version, on tasks: the same rule, on as the owner had it, would start.
    expect(await added(fromMarketplace(served(followUp([TASKS])), asked), 'recipe.installBySlug', INSTALL))
      .toEqual(['trg_follow starts']);
    expect(asked).toEqual(['follow-up']);
    // Still on notes: nothing.
    expect(await added(fromMarketplace(served(followUp([NOTES]))), 'recipe.installBySlug', INSTALL)).toEqual([]);
    // Served under another publisher than it was installed with (the install stamps the marketplace's): its rule is
    // made again, off.
    expect(await added(fromMarketplace(served(followUp([TASKS]), 'someone-else')), 'recipe.installBySlug', INSTALL))
      .toEqual([]);
  });

  it('slice 2d — a recipe the install would refuse is installed nowhere; one the marketplace did not answer is said so, '
    + 'never taken as nothing', async () => {
    for (const code of ['not_found', 'validator_rejected', 'bundle_pack_required', 'version_mismatch']) {
      await expect(added(fromMarketplace(refused(code)), 'recipe.installBySlug', INSTALL)).resolves.toEqual([]);
    }
    await expect(recordStartsPreviewOf(fromMarketplace(refused('fetch_error')), 'recipe.installBySlug', INSTALL))
      .rejects.toThrow('Recued could not read the recipe from the marketplace to check it.');
    // One an installed pack has already: the install saves nothing.
    await expect(added(fromMarketplace(served(followUp([TASKS]), 'recued-core', {})), 'recipe.installBySlug', INSTALL))
      .resolves.toEqual([]);
    // No slug, as the install refuses it: nothing read.
    const asked: string[] = [];
    expect(await added(fromMarketplace(served(followUp([TASKS])), asked), 'recipe.installBySlug', { slug: '' })).toEqual([]);
    expect(await added(fromMarketplace(served(followUp([TASKS])), asked), 'recipe.installBySlug', {})).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('slice 2d — a server without the reader says it cannot tell; with no AI automation there is nothing to tell, and '
    + 'the marketplace is not read', async () => {
    await expect(recordStartsPreviewOf(at([followRule(NOTES)]), 'recipe.installBySlug', INSTALL)).rejects.toThrow(
      'This server cannot read what a recipe installed would let its AI automations start.');
    const asked: string[] = [];
    const none = deps({
      dishes: () => [FOLLOW, { ...DESK, enabled: false }], triggers: () => [followRule(NOTES)],
      recipeInstallBySlug: async (slug) => { asked.push(slug); return served(followUp([TASKS])); },
    });
    await expect(recordStartsPreviewOf(none, 'recipe.installBySlug', INSTALL)).resolves.toEqual({ automations: [] });
    expect(asked).toEqual([]);
  });

  /** Slice 2d — a reviewed dependency update whose staged plan writes Follow up (installed under `recued-core`) and
   *  Mail sorter as they are, which `asked` keeps the request of. */
  const APPLY = { pack_slug: 'front-desk', expected_revision: 4, review_id: 'rv_7', request_id: 'rq_7' };
  type Applied = Awaited<ReturnType<NonNullable<RecordStartsPreviewDeps['packUpdateApplied']>>>;
  const SORTER = { publisher_id: 'local', recipe: { ...followUp([]), recipe_id: 'mail-sorter' } };
  const fromPlan = (plan: Applied, asked: unknown[] = []) => at([followRule(NOTES, { publisher_id: 'recued-core' })],
    { packUpdateApplied: async (request) => { asked.push(request); return plan; } }, [NOTES], 'recued-core');

  it('slice 2d — a reviewed dependency update applied: each recipe its staged plan writes, under the publisher it is '
    + 'written as, read once for the request the apply is sent', async () => {
    const asked: unknown[] = [];
    // Follow up's next version, on tasks, wherever the plan writes it: the same rule, on as the owner had it, would start.
    const next = { publisher_id: 'recued-core', recipe: followUp([TASKS]) };
    expect(await added(fromPlan([SORTER, next], asked), 'packs.update.apply', APPLY)).toEqual(['trg_follow starts']);
    expect(asked).toEqual([APPLY]);
    expect(await added(fromPlan([next, SORTER]), 'packs.update.apply', APPLY)).toEqual(['trg_follow starts']);
    // Still on notes: nothing. Written under another publisher than it was installed with: its rule is made again, off.
    expect(await added(fromPlan([SORTER, { ...next, recipe: followUp([NOTES]) }]), 'packs.update.apply', APPLY)).toEqual([]);
    expect(await added(fromPlan([{ ...next, publisher_id: 'someone-else' }]), 'packs.update.apply', APPLY)).toEqual([]);
    // A request the apply refuses, or a plan it would not apply: nothing written.
    await expect(added(fromPlan(undefined), 'packs.update.apply', APPLY)).resolves.toEqual([]);
  });

  it('slice 2d — a server without the update reader says it cannot tell; with no AI automation there is nothing to '
    + 'tell, and the plan is not read', async () => {
    await expect(recordStartsPreviewOf(at([followRule(NOTES)]), 'packs.update.apply', APPLY)).rejects.toThrow(
      'This server cannot read what a pack update would let its AI automations start.');
    const asked: unknown[] = [];
    const none = deps({
      dishes: () => [FOLLOW, { ...DESK, enabled: false }], triggers: () => [followRule(NOTES)],
      packUpdateApplied: async (request) => { asked.push(request); return [{ publisher_id: 'kitchen', recipe: followUp([TASKS]) }]; },
    });
    await expect(recordStartsPreviewOf(none, 'packs.update.apply', APPLY)).resolves.toEqual({ automations: [] });
    expect(asked).toEqual([]);
  });

  /** Slice 2d — a pack installed, by its manifest or from the marketplace: each recipe the install's own walk, run as
   *  a plan, would write, which `asked` keeps the door and request of. */
  type Installed = Awaited<ReturnType<NonNullable<RecordStartsPreviewDeps['packInstalled']>>>;
  const PACK_DOORS = [
    ['packs.install', { manifest: { slug: 'front-desk' }, granted_permissions: [] }],
    ['packs.installBySlug', { slug: 'front-desk', granted_permissions: [] }],
  ] as const;
  const fromInstall = (writes: Installed, asked: unknown[] = []) => at([followRule(NOTES, { publisher_id: 'recued-core' })],
    { packInstalled: async (method, request) => { asked.push([method, request]); return writes; } }, [NOTES], 'recued-core');

  it('slice 2d — a pack installed: each recipe the install would write, under the publisher it writes it as, read once '
    + 'for the request the install is sent, by its manifest or from the marketplace', async () => {
    // Follow up's next version, on tasks, wherever the install writes it: the same rule, on as the owner had it, would start.
    const next = { publisher_id: 'recued-core', recipe: followUp([TASKS]) };
    for (const [method, request] of PACK_DOORS) {
      const asked: unknown[] = [];
      expect(await added(fromInstall([SORTER, next], asked), method, request)).toEqual(['trg_follow starts']);
      expect(asked).toEqual([[method, request]]);
      expect(await added(fromInstall([next, SORTER]), method, request)).toEqual(['trg_follow starts']);
      // Still on notes: nothing. Written under another publisher than it was installed with: its rule is made again, off.
      expect(await added(fromInstall([SORTER, { ...next, recipe: followUp([NOTES]) }]), method, request)).toEqual([]);
      expect(await added(fromInstall([{ ...next, publisher_id: 'someone-else' }]), method, request)).toEqual([]);
      // Refused before it writes anything, or writing nothing: nothing to warn of.
      await expect(added(fromInstall(undefined), method, request)).resolves.toEqual([]);
      await expect(added(fromInstall([]), method, request)).resolves.toEqual([]);
    }
  });

  it('slice 2d — a server without the install reader says it cannot tell; with no AI automation there is nothing to '
    + 'tell, and the install is not read', async () => {
    for (const [method, request] of PACK_DOORS) {
      await expect(recordStartsPreviewOf(at([followRule(NOTES)]), method, request)).rejects.toThrow(
        'This server cannot read what a pack install would let its AI automations start.');
      const asked: unknown[] = [];
      const none = deps({
        dishes: () => [FOLLOW, { ...DESK, enabled: false }], triggers: () => [followRule(NOTES)],
        packInstalled: async (door, sent) => { asked.push([door, sent]); return [{ publisher_id: 'kitchen', recipe: followUp([TASKS]) }]; },
      });
      await expect(recordStartsPreviewOf(none, method, request)).resolves.toEqual({ automations: [] });
      expect(asked).toEqual([]);
    }
  });
});
