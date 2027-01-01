/** D-319 §5.2 — the switch-on form, one for every place a dish is made or
 *  set: the recipe page's "Running as" and Automation's "Not switched on" and
 *  dish Settings.
 *
 *  The same form serves Switch on, Save settings, + Add another and a dish's
 *  Settings: a name from the second dish, every setting of the recipe (a mail
 *  template too — it is the dish's), one sentence of what will start it, and
 *  "Also on a schedule". It will not confirm while a setting the recipe asks
 *  for is empty: the dish would run without it.
 *
 *  The host owns what is around it: its busy and error state, where the
 *  fields start (a first dish from `dishes.defaults`, which the host reads),
 *  and re-reading its lists afterwards (`onSaved`).
 *
 *  D-320 §4 — with the recipe's slots (`packs.connections.recipe`, read by the
 *  host), a Connection line per slot that offers a choice, saved on the dish
 *  (`connection-lines.ts`); the connection settings are left out of the form. */

import {
  AI_AUTOMATION_PLAYBOOK_PICKS,
  aiAutomationCanBeSales,
  CRON_PRESETS,
  describeCron,
  fileSettingsOf,
  isChatModelSourceId,
  newDishAiAutomation,
  aiAutomationUsesModel, recipeAiAutomationWorks,
  SALES_REQUIRED_DEFAULT,
  startsOnItsOwn,
  type Dish,
  type DishListRow,
  type ServerRecipeListEntry,
} from '@recued/contracts';
import {
  connectionLines,
  connectionSettings,
  dishChoiceFromLines,
  whatStartsIt,
  wireConfigEditorOverlay,
  type ConnectionLineSlot,
  type ConfigEditorOverlayHandle,
  type MailboxVariableCallers,
  type BrowserVariableCallers,
  type ProjectVariableCallers,
  type MailTemplateVariableCallers,
  type RecordRefVariableSearch,
  RefPicker,
} from '@recued/ui-shared';
// D-410 slice 4a — where an AI automation's AI runs, asked as it is switched on; part 5a, and what it answers; part
// 5b, and where its leads go and the largest discount it offers.
import {
  AI_AUTOMATION_ALIAS_NOTE, aiAutomationCommentModelNote,
  AI_AUTOMATION_LEAD_NEED_CHOICES,
  AI_AUTOMATION_LEAD_NOTE,
  AI_AUTOMATION_PLAYBOOK_CHOICES,
  aiAutomationFormSales,
  aiAutomationPlaybookSettings,
  type AiAutomationModelChoice,
} from '../automation/ai-automation-line.js';

export type DishFormMode = 'switch-on' | 'save-settings' | 'add' | 'settings';

/** "Also on a schedule": a few cadences, said as the presets say them. */
export const SWITCH_ON_SCHEDULES: ReadonlyArray<{ readonly label: string; readonly cron: string }> =
  ['0 * * * *', '0 8 * * *', '0 9 * * *', '0 9 * * 1-5', '0 9 * * 1', '0 9 1 * *'].map((cron) => ({
    cron,
    label: CRON_PRESETS.find((preset) => preset.expression === cron)?.label ?? describeCron(cron),
  }));

export interface DishFormCallers {
  readonly create?: (args: {
    recipe_id: string;
    publisher_id: string;
    name?: string;
    config_overlay?: Record<string, unknown>;
    /** D-320 — the dish's choice of connection, by slot. */
    connections?: Record<string, string>;
    /** D-410 slice 4a — a dish of a recipe that declares support, switched on where its AI runs. */
    ai_automation?: Record<string, unknown>;
  }) => Promise<{ dish: Dish }>;
  readonly update?: (args: {
    dish_id: string;
    name?: string;
    config_overlay?: Record<string, unknown>;
    /** D-320 — replaces the dish's choice; `null` clears it. */
    connections?: Record<string, string> | null;
  }) => Promise<{ dish: Dish }>;
  readonly schedulesCreate?: (args: {
    recipe_id: string;
    publisher_id?: string;
    cron_expression?: string;
    dish_id?: string;
  }) => Promise<unknown>;
}

export interface OpenDishFormArgs {
  readonly document: Document;
  readonly mode: DishFormMode;
  readonly entry: ServerRecipeListEntry;
  /** This recipe's dishes. */
  readonly dishes: readonly Dish[];
  /** The dish whose Settings open (`settings`). */
  readonly dish?: DishListRow;
  /** Where the fields start (`dishFormStart`). */
  readonly start: Record<string, unknown>;
  readonly callers: DishFormCallers;
  readonly fileRefSearch?: RefPicker.RefPickerSearchCaller;
  readonly recordRefSearch?: RecordRefVariableSearch;
  readonly mailTemplates?: MailTemplateVariableCallers;
  /** The owner's mailboxes and calendars: a setting the server says names one
   *  (`entry.mailbox_settings`) is a list of them, and one that must be set
   *  starts on the only one that fits. Absent ⇒ a text box. */
  readonly mailboxes?: MailboxVariableCallers;
  /** D-402 slice H2b — the owner's paired browsers: a setting the server says names one
   *  (`entry.browser_settings`) is a list of them by name. Absent ⇒ a text box. */
  readonly browsers?: BrowserVariableCallers;
  /** The owner's projects: a setting the server says holds one, or several (`entry.project_settings`), is
   *  chosen by title. Absent ⇒ a text box. */
  readonly projects?: ProjectVariableCallers;
  /** D-320 — the recipe's slots, as `packs.connections.recipe` lists them. Absent
   *  (an older server, or the read failed) ⇒ no lines, and the dish's choice is
   *  left as it is. */
  readonly connectionSlots?: ReadonlyArray<ConnectionLineSlot>;
  /** D-410 slice 4a — where an AI automation's AI may run, read by the host (`aiAutomationModelChoices`). For a recipe
   *  that declares support, a dish being made asks it, and nothing is chosen for the owner (ruling 14). Absent (an
   *  older server, or the read failed) ⇒ not asked: the dish starts with none and hands no email to an AI until the
   *  owner chooses on the Automation page. */
  readonly aiModels?: ReadonlyArray<AiAutomationModelChoice>;
  /** A dish was made; `scheduleError` when its schedule could not be added
   *  (the dish stands — saving again would make a second one). */
  readonly onCreated?: (dish: Dish, scheduleError: unknown) => void;
  /** Anything saved: the host re-reads its lists. */
  readonly onSaved?: () => void;
  readonly onClose: () => void;
}

/** Where a form's fields start, when the host needs no read for it: a dish's
 *  Settings from its own settings, + Add another from the main dish's.
 *  `null` for a first dish: the host reads `dishes.defaults`. */
export const dishFormStart = (
  mode: DishFormMode,
  dishes: readonly Dish[],
  dish?: Dish,
): Record<string, unknown> | null => {
  if (mode === 'settings') return dish === undefined ? null : { ...dish.config_overlay };
  if (mode === 'add') {
    const main = dishes.find((candidate) => candidate.is_default) ?? dishes[0];
    return { ...(main?.config_overlay ?? {}) };
  }
  return null;
};

const recipeNameOf = (entry: ServerRecipeListEntry): string =>
  entry.recipe.metadata?.name?.trim() || entry.recipe_id;

/** Open the form. `null` when the host has no caller for what it would do. */
export const openDishForm = (args: OpenDishFormArgs): ConfigEditorOverlayHandle | null => {
  const { mode, entry, dishes, dish, callers } = args;
  const update = callers.update;
  const create = callers.create;
  if (mode === 'settings' ? dish === undefined || update === undefined : create === undefined) return null;
  const recipeName = recipeNameOf(entry);
  const inherited = mode === 'settings' ? dish?.inherited_config : undefined;
  const settings = inherited === undefined ? args.start : { ...inherited, ...args.start };
  // D-320 — a dish's Settings start from its choice; + Add another from the
  // main dish's, as its settings do.
  const slots = args.connectionSlots;
  const chosen = mode === 'settings'
    ? dish?.connections
    : mode === 'add'
      ? (dishes.find((candidate) => candidate.is_default) ?? dishes[0])?.connections
      : undefined;
  const lines = slots === undefined ? [] : connectionLines(slots, { chosen, settings });
  // D-410 slice 4a — a dish being made of a recipe that declares an AI automation asks where its AI runs.
  const works = recipeAiAutomationWorks(entry.recipe);
  const comments = works === 'comments' || works === 'discord';
  const aiModel = mode !== 'settings' && args.aiModels !== undefined && aiAutomationUsesModel(works)
    ? {
      choices: args.aiModels.map((choice) => ({
        value: choice.id, label: choice.label, goesTo: comments ? choice.commentsGoTo ?? choice.label : choice.goesTo,
      })),
      note: works === 'discord' ? `Use Automation to confirm the channel before background checks start. You review every reply. ${aiAutomationCommentModelNote(true)}`
        : comments ? `You approve each public reply before it posts. ${aiAutomationCommentModelNote(false)}` : AI_AUTOMATION_ALIAS_NOTE,
      empty: comments ? 'Set up a model in AI models and choose it on the Automation page. New comments wait until then.'
        : 'No model is set up. You can switch it on now: it hands no email to an AI until you set one up in AI models and choose it on the Automation page.',
    }
    : undefined;
  // D-410 part 5a — and what it answers: Support to start with, as every automation made before, the recommended
  // readings ticked for a lead. Part 5b — and, once a case can be sales, where its leads go (a task in Recued to start
  // with) and the largest discount it offers (none), as the Automation page asks them.
  const aiPlaybook = aiModel === undefined || comments ? undefined : {
    picks: AI_AUTOMATION_PLAYBOOK_CHOICES,
    start: 'support',
    // Part 5c — the picks that let a case be sales, as the Automation page reads them: never Booking.
    leadPicks: AI_AUTOMATION_PLAYBOOK_PICKS.filter(aiAutomationCanBeSales),
    leadNeeds: AI_AUTOMATION_LEAD_NEED_CHOICES.map((choice) => ({ ...choice, ticked: SALES_REQUIRED_DEFAULT.includes(choice.value) })),
    leadNote: AI_AUTOMATION_LEAD_NOTE,
    ...aiAutomationFormSales(),
  };
  const name = mode === 'add'
    ? { value: '', required: true }
    : mode === 'settings' && (dishes.length > 1 || dish!.name !== '')
      ? { value: dish!.name, required: dishes.length > 1 }
      : undefined;
  // D-427 §3.5 — a recipe the owner starts, by hand or from a file that arrives, needs no file saved here.
  const filesLater = !startsOnItsOwn(entry.recipe);
  const files = filesLater
    ? fileSettingsOf(entry.recipe).filter(({ key }) => (entry.recipe.variables![key] as { optional?: unknown }).optional !== true)
    : [];
  const copy = [
    mode === 'settings'
      ? inherited === undefined
        ? 'Every run of this dish uses these settings, from its next run. Each run keeps the settings it ran with.'
        : 'Group values are prefilled. Edit one here to override it for this dish.'
      : mode === 'save-settings'
        ? 'Every run and schedule of this recipe uses these settings. You can still change them for one run.'
        : '',
    files.length === 0 ? ''
      : `You can leave ${files.map(({ label }) => `“${label}”`).join(' and ')} empty: ${files.length === 1
        ? 'pick a file for each run, or let one that arrives start it. A schedule needs one saved here.'
        : 'pick the files for each run. One that arrives fills in only one of them, so save the rest here for it. A schedule needs them all.'}`,
  ].filter((said) => said !== '').join(' ');
  return wireConfigEditorOverlay({
    document: args.document,
    title: mode === 'switch-on' ? `Switch on “${recipeName}”`
      : mode === 'save-settings' ? `Settings for “${recipeName}”`
        : mode === 'add' ? `Add another “${recipeName}”`
          : `Settings of “${dish!.name !== '' ? dish!.name : recipeName}”`,
    ...(copy !== '' ? { copy } : {}),
    confirmLabel: mode === 'switch-on' ? 'Switch on' : mode === 'add' ? 'Add' : 'Save',
    compactDesktop: mode === 'save-settings',
    confirmingLabel: mode === 'switch-on' ? 'Switching on…' : 'Saving…',
    confirmFailureCopy: 'Recued could not save that. What you typed is still here. Try again.',
    variables: entry.recipe.variables ?? {},
    currentOverlay: settings,
    ...(name !== undefined ? { name } : {}),
    ...(mode === 'settings' ? {} : { lead: whatStartsIt(entry.recipe) }),
    // A recipe on its own timer already runs every so often.
    ...(mode === 'settings' || entry.recipe.auto_run !== undefined || callers.schedulesCreate === undefined
      ? {}
      : { schedules: SWITCH_ON_SCHEDULES }),
    requireSettings: true,
    filesLater,
    ...(slots !== undefined && slots.length > 0
      ? { connections: { lines, hidden: connectionSettings(slots) } }
      : {}),
    ...(aiModel !== undefined ? { aiModel } : {}),
    ...(aiPlaybook !== undefined ? { aiPlaybook } : {}),
    ...(args.fileRefSearch !== undefined ? { fileRefSearch: args.fileRefSearch } : {}),
    ...(args.recordRefSearch !== undefined ? { recordRefSearch: args.recordRefSearch } : {}),
    ...(args.mailTemplates !== undefined ? { mailTemplates: args.mailTemplates } : {}),
    ...(args.mailboxes !== undefined && (entry.mailbox_settings?.length ?? 0) > 0
      ? { mailboxes: { settings: entry.mailbox_settings!, callers: args.mailboxes } }
      : {}),
    ...(args.browsers !== undefined && (entry.browser_settings?.length ?? 0) > 0
      ? { browsers: { settings: entry.browser_settings!, callers: args.browsers } }
      : {}),
    ...(args.projects !== undefined && (entry.project_settings?.length ?? 0) > 0
      ? { projects: { settings: entry.project_settings!, callers: args.projects } }
      : {}),
    onConfirm: async (rawConfig, extras) => {
      // D-320 — the lines' choice, and the settings it now stands in for. A slot
      // the form did not show keeps the choice it had.
      const fromLines = dishChoiceFromLines(lines, extras.connections ?? {});
      const config = Object.fromEntries(Object.entries(rawConfig)
        .filter(([key, value]) => !fromLines.dropSettings.includes(key)
          && (inherited === undefined || !Object.hasOwn(inherited, key) || !Object.is(inherited[key], value))));
      const shown = new Set(lines.map((line) => line.slot));
      const connections = {
        ...Object.fromEntries(Object.entries(chosen ?? {}).filter(([slot]) => !shown.has(slot))),
        ...fromLines.connections,
      };
      const hasChoice = Object.keys(connections).length > 0;
      if (mode === 'settings') {
        await update!({
          dish_id: dish!.dish_id,
          config_overlay: config,
          ...(extras.name !== undefined && extras.name !== dish!.name ? { name: extras.name } : {}),
          ...(slots !== undefined ? { connections: hasChoice ? connections : null } : {}),
        });
      } else {
        // D-410 part 5a — only what is not the default: a dish left on Support sends no playbook. Part 5b — nor one
        // whose leads go to a task in Recued, with no discount, any CRM or limit.
        const playbook = aiPlaybook !== undefined
          ? aiAutomationPlaybookSettings(extras.playbook, extras.lead_needs, {
            crm: extras.lead_crm, discount_limit: extras.discount_limit,
          })
          : {};
        const model = aiModel !== undefined && isChatModelSourceId(extras.ai_model) ? extras.ai_model : undefined;
        const { dish: made } = await create!({
          recipe_id: entry.recipe_id,
          publisher_id: entry.publisher_id,
          config_overlay: config,
          ...(extras.name !== undefined && extras.name !== '' ? { name: extras.name } : {}),
          ...(slots !== undefined && hasChoice ? { connections } : {}),
          // D-410 slice 4a — where its AI runs, as the owner chose; with none chosen and nothing else, the server starts
          // it with none.
          ...(model !== undefined || Object.keys(playbook).length > 0
            ? { ai_automation: { ...newDishAiAutomation(), ...(works === 'discord' ? { switched_over: false } : {}), ...(model !== undefined ? { model_source_id: model } : {}), ...playbook } }
            : {}),
        });
        // The dish exists now. A schedule that fails must not fail the
        // form: saving again would switch on a second dish.
        let scheduleError: unknown = null;
        const schedule = callers.schedulesCreate;
        if (extras.cron !== undefined && extras.cron !== '' && schedule !== undefined) {
          try {
            await schedule({
              recipe_id: entry.recipe_id,
              publisher_id: entry.publisher_id,
              cron_expression: extras.cron,
              dish_id: made.dish_id,
            });
          } catch (error) {
            scheduleError = error;
          }
        }
        args.onCreated?.(made, scheduleError);
      }
      args.onSaved?.();
    },
    onClose: args.onClose,
  });
};
