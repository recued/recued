/** Shared Run | Schedule modal — render (state → HTML string).
 *
 *  Pure: `renderRunModal(state, recipe, caps)` returns the overlay markup.
 *  The wire layer sets it as the overlay's innerHTML and re-attaches.
 *  Markup + class names mirror the recipes-route run/automation modal so
 *  the existing CSS language carries over (the styles here re-scope the
 *  `.var-*` widget rules under the modal host).
 */

import { formatClientDateTime } from '../date-time.js';
import { describePickedInstantOnServer } from '../two-clock.js';
import {
  CRON_PRESETS,
  describeCron,
  formatReminderWhen,
  readMonthlyWorkingDay,
  WORKING_DAY_CRON_PRESETS,
  DEFAULT_MISSED_SCHEDULE_POLICY,
  fileSettingsOf,
  MAIL_FACT_BUILTIN_TYPES,
  MISSED_SCHEDULE_POLICIES,
  MISSED_SCHEDULE_POLICY_COPY,
  type Dish,
  type MissedSchedulePolicy,
  type ServerRecipeListEntry,
  type ServerSchedule,
} from '@recued/contracts';

import { e } from '../template.js';
import { renderScheduleMailboxSyncFields } from '../schedule-mailbox-sync.js';
import { formatRecipeRunFacts } from '../run-facts.js';
import { runFailureReason } from '../run-failure-reason.js';
import { incompleteRunLabel } from '../incomplete-run-label.js';
import {
  asMailboxWidget,
  asProjectWidget,
  isInvocationVariable,
  renderVariableWidget,
  toWidgetShape,
} from '../variable-widgets.js';

import { fileSources } from './file-trigger.js';
import {
  describeMailFactTrigger,
  humanizeFactName,
  mailFactChoiceLabel,
  mailFactTypeOf,
  mailFactVocabulary,
  mailFactWhereOptions,
} from './mail-fact-trigger.js';
import { eventTriggerInWords } from '../dish-lead.js';
import { configTextAsDish, parseRunConfig, plural, recipeDisplayName, recipeMaker, runConnectionLines, runTargetGate, settingLabel, targetRequiredText } from './model.js';
import { connectionSettings } from '../connection-lines.js';
import type { RunModalNextStep, RunModalState, RunModalTab, RunModalTriggerKind } from './types.js';

/** The dialog surface: the stylesheet's hook, and the wiring's for putting focus
 *  back on the surface a repaint replaced. */
export const RUN_MODAL_PANEL_CLASS = 'run-modal-panel';

// ── Attribute namespace (own, NOT the recipes-route `RECIPES_ROUTE_*`) ──
export const RUN_MODAL_OVERLAY_ATTR = 'data-recued-run-modal';
export const RUN_MODAL_ACTION_ATTR = 'data-recued-run-modal-action';
export const RUN_MODAL_TAB_ATTR = 'data-recued-run-modal-tab';
/** D-319 — the "Run as" / "Add to" dish choice. */
export const RUN_MODAL_DISH_ATTR = 'data-recued-run-modal-dish';
export const RUN_MODAL_CONFIG_ATTR = 'data-recued-run-modal-config';
export const RUN_MODAL_ADVANCED_CONFIG_ATTR = 'data-recued-run-modal-advanced-config';
/** D-320 §4 — a Connection line's select; the value is its slot. */
export const RUN_MODAL_CONNECTION_ATTR = 'data-recued-run-modal-connection';
export const RUN_MODAL_TARGET_ATTR = 'data-recued-run-modal-target';
export const RUN_MODAL_TARGET_WARNING_ATTR = 'data-recued-run-modal-target-warning';
export const RUN_MODAL_CONTEXT_ATTR = 'data-recued-run-modal-context';
/** The list of values a run was opened with that no field shows. */
export const RUN_MODAL_ALREADY_SET_ATTR = 'data-recued-run-modal-already-set';
export const RUN_MODAL_IDENTITY_ATTR = 'data-recued-run-modal-identity';
export const RUN_MODAL_RESULT_ATTR = 'data-recued-run-modal-result';
export const RUN_MODAL_RESULT_SHORTCUT_ATTR = 'data-recued-run-modal-result-shortcut';
export const RUN_MODAL_SCHEDULE_SECONDARY_ATTR = 'data-recued-run-modal-schedule-secondary';
export const RUN_MODAL_FACTS_ATTR = 'data-recued-run-modal-facts';
/** Why a run returned errors: the first error's message and step (D-312). */
export const RUN_MODAL_REASON_ATTR = 'data-recued-run-modal-reason';
/** D-321 P2 — a link in a refused run's next step (`nextStepFor`). */
export const RUN_MODAL_NEXT_STEP_ATTR = 'data-recued-run-modal-next-step';
/** D-346 follow-up — said in place of a next step's action once it has worked. */
export const RUN_MODAL_NEXT_ACTION_DONE_ATTR = 'data-recued-run-modal-next-action-done';
/** D-321 C2 — the notice above Run: what would stop a run (`beforeRun`). */
export const RUN_MODAL_BEFORE_RUN_ATTR = 'data-recued-run-modal-before-run';
export const RUN_MODAL_PRESET_ATTR = 'data-recued-run-modal-preset';
/** D-215 slice 5 — the Repeat toggle. Off ⇒ the datetime control replaces
 *  the CRON preset picker and Add creates a ONE-SHOT. */
export const RUN_MODAL_REPEAT_ATTR = 'data-recued-run-modal-repeat';
/** D-215 slice 5 — the one-shot datetime-local input. */
export const RUN_MODAL_SERVER_TIME_ATTR = 'data-recued-run-modal-server-time';
export const RUN_MODAL_RUN_AT_ATTR = 'data-recued-run-modal-run-at';
export const RUN_MODAL_RULE_ID_ATTR = 'data-recued-run-modal-rule-id';
export const RUN_MODAL_SCHEDULE_ERROR_ATTR = 'data-recued-run-modal-schedule-error';
/** D-266 — the per-schedule missed-run policy select. Carries the
 *  schedule id in `RUN_MODAL_RULE_ID_ATTR` alongside it. */
export const RUN_MODAL_MISSED_POLICY_ATTR = 'data-recued-run-modal-missed-policy';
/** D-266 — the Add-schedule form's policy select (no schedule id yet). */
export const RUN_MODAL_NEW_MISSED_POLICY_ATTR =
  'data-recued-run-modal-new-missed-policy';
export const RUN_MODAL_PATTERN_ATTR = 'data-recued-run-modal-pattern';
export const RUN_MODAL_TRIGGER_ERROR_ATTR = 'data-recued-run-modal-trigger-error';
/** D-315 §5.1 — a control of the "A mail fact" form: `type`, `field:<name>`,
 *  `where-variable`, `where-value`, `template`. */
export const RUN_MODAL_FACT_ATTR = 'data-recued-run-modal-fact';
/** A control of the "A file that arrives" form (D-427 §3.5), by the part of the draft it sets. */
export const RUN_MODAL_FILE_ATTR = 'data-recued-run-modal-file';
/** Each "A mail fact" control's id: a choice repaints the form, and the focus
 *  returns to the control by its id — keyboard owners keep their place. */
export const factControlId = (control: string): string => `run-modal-fact-${control.replace(/[^a-z0-9_-]/gi, '-')}`;

/** What's wired — drives the "not available" degradations. */
export interface RunModalCaps {
  desktopFieldGrid?: boolean;
  prefillSource?: string;
  submitLabel?: string;
  canExecute: boolean;
  canSchedule: boolean;
  canPreapprove?: boolean;
  /** R21 — the Trigger tab (list wired; create may still be absent). */
  canTrigger: boolean;
  /** D-200 — whether `file_ref` variables can use an owner-file picker. */
  canPickFiles?: boolean;
  /** Whether `record_ref` variables can use their pack-owned inventory. */
  canPickRecords?: boolean;
  /** Whether a setting naming a mailbox or calendar can list the owner's. */
  canPickMailboxes?: boolean;
  /** Whether a setting that holds a project, or several, can list the owner's. */
  canPickProjects?: boolean;
  /** The page behind the window shows the whole result, and "View result" leads there. */
  resultBehind?: boolean;
}

/** Render one widget per value a run asks for, pre-filled from the config
 *  shown (a dish's settings under the owner's changes — D-319). Returns ''
 *  when the recipe asks for none. A schedule or trigger has no settings of
 *  its own (they are its dish's), so only the Run tab asks. */
const renderVariableRows = (
  recipe: ServerRecipeListEntry,
  config_text: string,
  caps: Pick<RunModalCaps, 'canPickFiles' | 'canPickRecords' | 'canPickMailboxes' | 'canPickProjects' | 'desktopFieldGrid'>,
  /** D-320 — the settings a Connection line stands in for: not asked here. */
  hidden: ReadonlySet<string> = new Set(),
): { html: string; asJson: string[] } => {
  const variables = recipe.recipe.variables ?? {};
  const varKeys = Object.keys(variables)
    .filter((key) => !hidden.has(key) && isInvocationVariable(variables[key]!));
  // The settings that have no field and are changed in the JSON alone.
  const asJson: string[] = [];
  let overrides: Record<string, unknown> = {};
  try {
    overrides = parseRunConfig(config_text);
  } catch {
    overrides = {};
  }
  const html = varKeys
    .map((key) => {
      const def = variables[key];
      if (def === undefined) return '';
      const widget = asProjectWidget(asMailboxWidget(toWidgetShape(key, def, overrides[key]), recipe.mailbox_settings),
        recipe.project_settings);
      const declaredType = def !== null && typeof def === 'object' && !Array.isArray(def)
        ? (def as { type?: unknown }).type : undefined;
      // JSON that is no table normally falls back to text. The existing JSON
      // editor preserves lists and scalar JSON types through edits.
      if (widget.type !== 'table' && (declaredType === 'json'
        || (widget.type === 'text' && widget.list === undefined
          && widget.value !== undefined && widget.value !== null && typeof widget.value !== 'string'))) {
        asJson.push(key);
        return `<p class="run-modal-meta">${e(widget.label)}: change it under “Edit as JSON” below, as <code>${e(key)}</code>.</p>`;
      }
      const row = renderVariableWidget(widget, {
        fileRefPicker: caps.canPickFiles === true,
        recordRefPicker: caps.canPickRecords === true,
        mailboxPicker: caps.canPickMailboxes === true,
        projectPicker: caps.canPickProjects === true,
        tableEditor: true,
        idPrefix: 'run-modal-var',
      });
      if (caps.desktopFieldGrid && widget.list === undefined
        && (['text', 'number', 'select', 'secret', 'date', 'datetime'].includes(widget.type)
          // A yes or no without a preset is a list of answers, not a check box.
          || (widget.type === 'boolean' && widget.noPreset === true))) {
        return `<div class="run-modal-compact-field">${row}</div>`;
      }
      return row;
    })
    .join('');
  return { html, asJson };
};

/** What a run was opened with and no field of the form shows, in words, so that it is seen before Run (D-195). */
const renderAlreadySet = (
  values: Readonly<Record<string, unknown>>,
  variables: Readonly<Record<string, unknown>>,
): string => {
  const inWords = (value: unknown, depth = 0): string => {
    if (typeof value === 'boolean') return value ? 'yes' : 'no';
    if (typeof value === 'string') return value === '' ? 'empty' : value.length > 200 ? `${value.slice(0, 200)}…` : value;
    if (typeof value !== 'object') return String(value ?? 'empty');
    const parts = value === null ? [] : Array.isArray(value) ? value.map((item) => inWords(item, depth + 1))
      : Object.entries(value).map(([key, item]) => `${settingLabel(key)}: ${inWords(item, depth + 1)}`);
    if (parts.length === 0) return 'empty';
    return depth > 3 ? '…' : parts.join(Array.isArray(value) ? ', ' : '; ');
  };
  const rows = Object.entries(values).map(([key, value]) => {
    const secret = (variables[key] as { type?: unknown } | null | undefined)?.type === 'secret';
    return `<li>${e(settingLabel(key, variables))}: ${secret ? 'set, not shown' : `<span>${e(inWords(value))}</span>`}</li>`;
  });
  return rows.length === 0 ? '' : `
      <div class="run-modal-set" ${RUN_MODAL_ALREADY_SET_ATTR}>
        <p class="run-modal-copy">Already set for this run</p>
        <ul>${rows.join('')}</ul>
      </div>`;
};

/** D-319 — which dish: "Run as" on the Run tab, "Add to" on the others. With
 *  one dish there is nothing to choose, so nothing shows. */
const dishChoiceLabel = (dish: Pick<Dish, 'name' | 'is_default'>): string =>
  dish.name.trim() !== '' ? `${dish.name}${dish.is_default ? ' (main)' : ''}` : dish.is_default ? 'Main' : 'Unnamed';

const renderDishChoice = (
  state: RunModalState,
  dishes: readonly Dish[],
  label: string,
): string => {
  if (dishes.length < 2) return '';
  return `
      <label class="run-modal-copy" for="run-modal-dish">${e(label)}</label>
      <select id="run-modal-dish" class="run-modal-select" ${RUN_MODAL_DISH_ATTR}>${dishes.map((dish) =>
        `<option value="${e(dish.dish_id)}"${dish.dish_id === state.dish_id ? ' selected' : ''}>${e(dishChoiceLabel(dish))}</option>`,
      ).join('')}</select>`;
};

/** A row's dish, said on the row once there is more than one. */
const dishOfRow = (dishes: readonly Dish[], dish_id: string | undefined): string =>
  dishes.length < 2 || dish_id === undefined
    ? ''
    : ` · for ${e(dishChoiceLabel(dishes.find((dish) => dish.dish_id === dish_id)
      ?? { name: '', is_default: false }))}`;

const runResultStatusLabel = (result: NonNullable<RunModalState['result']>): string => {
  if (result.awaiting_approval === true) return 'Awaiting approval';
  if (result.run_terminated !== undefined) return 'Run terminated';
  return result.success ? incompleteRunLabel(result) ?? 'Run completed' : 'Run returned errors';
};

/** One body owns scrolling; actions stay outside it, including on short screens. */
const renderTabFrame = (state: RunModalState, body: string, primary = ''): string =>
  `<div class="run-modal-scroll" data-run-modal-scroll-tab="${state.tab}">${body}</div><footer class="run-modal-footer run-modal-actions">
    <button type="button" class="run-modal-button" ${RUN_MODAL_ACTION_ATTR}="cancel"${state.executing || state.mutating || state.trigger_mutating ? ' aria-disabled="true"' : ''}>Cancel</button>${primary}</footer>`;

const renderRuleErrorShortcut = (errorId: string): string =>
  `<button type="button" class="run-modal-button" ${RUN_MODAL_ACTION_ATTR}="view-error"
    aria-controls="${errorId}" hidden>View error</button>`;

const renderRunTab = (
  state: RunModalState,
  recipe: ServerRecipeListEntry,
  caps: RunModalCaps,
  dishes: readonly Dish[],
): string => {
  const variables = recipe.recipe.variables ?? {};
  // D-319 — the fields show the dish's settings; what the owner changes
  // applies to this run alone.
  const shownConfig = configTextAsDish(
    state.config_text,
    dishes.find((dish) => dish.dish_id === state.dish_id),
  );
  // D-320 — the Connection lines, preselected from the dish it runs as; the
  // settings they stand in for are not asked.
  const lines = runConnectionLines(state, dishes);
  const slotSettings = connectionSettings(state.connection_slots ?? []);
  const { html: widgetRows, asJson } = renderVariableRows(recipe, shownConfig, caps, slotSettings);
  const connectionRows = lines.map((line) => `
      <label class="run-modal-copy" for="run-modal-connection-${e(line.slot)}">${e(line.label)}</label>
      <select id="run-modal-connection-${e(line.slot)}" class="run-modal-select" ${RUN_MODAL_CONNECTION_ATTR}="${e(line.slot)}">${line.options.map((option) => {
        const selected = (state.connection_choice[line.slot] ?? line.selected) === option.value;
        return `<option value="${e(option.value)}"${selected ? ' selected' : ''}>${e(option.label)}</option>`;
      }).join('')}</select>`);
  const dishChoice = renderDishChoice(state, dishes, 'Run as');
  const choices = dishChoice === '' ? connectionRows : [dishChoice, ...connectionRows];
  const runChoices = caps.desktopFieldGrid && choices.length > 1
    ? `<div class="run-modal-run-choices">${choices.map((choice) => `<div>${choice}</div>`).join('')}</div>`
    : choices.join('');
  // The settings as JSON stay folded. The fold starts open only where the JSON is the one place that holds a value (a
  // setting with no field) or holds what must be repaired; any other value the run came with is said in words.
  let given: Record<string, unknown> = {};
  let jsonOpen = false;
  try {
    given = parseRunConfig(state.config_text);
    jsonOpen = caps.submitLabel === undefined && asJson.some((key) => Object.hasOwn(given, key));
  } catch {
    jsonOpen = true;
  }
  const hasField = (key: string): boolean => slotSettings.has(key) || asJson.includes(key)
    || (Object.hasOwn(variables, key) && isInvocationVariable(variables[key]!));

  // Targeting guard (design § 8) — warn + disable Run until the target is
  // supplied. Context targets get dedicated inputs; config targets ride
  // the variable widgets; a page target the webclient can't satisfy keeps
  // the routing guidance visible and Run disabled.
  const gate = runTargetGate(
    recipe.recipe,
    shownConfig,
    state.target_values,
    state.context_values,
  );
  const contextTargets = gate.targeting.targets.filter((t) => t.kind === 'context');
  const targetRows = contextTargets
    .map((t) => {
      const hasTypedPrefill =
        !Object.prototype.hasOwnProperty.call(state.target_values, t.key)
        && Object.prototype.hasOwnProperty.call(state.context_values, t.key);
      if (hasTypedPrefill) {
        let value = '';
        try {
          value = JSON.stringify(state.context_values[t.key]) ?? '';
        } catch {
          value = String(state.context_values[t.key]);
        }
        return `
        <div class="run-modal-context-target">
          <span class="run-modal-copy">${e(settingLabel(t.key, variables))}</span>
          <code>${e(value)}</code>
          <span class="run-modal-meta">Filled in for you</span>
        </div>`;
      }
      return `
        <label class="run-modal-copy" for="run-modal-target-${e(t.key)}">${e(settingLabel(t.key, variables))}</label>
        <input id="run-modal-target-${e(t.key)}" type="text"
          ${RUN_MODAL_TARGET_ATTR}="${e(t.key)}" data-target-key="${e(t.key)}"
          value="${e(state.target_values[t.key] ?? '')}"
          placeholder="The record's id (e.g. a deal id)" />`;
    })
    .join('');
  const targetWarning = gate.assessment.ok
    ? ''
    : `
        <div ${RUN_MODAL_TARGET_WARNING_ATTR} role="alert" class="run-modal-target-warning">
          ${e(targetRequiredText(gate.assessment.missing, variables))}
        </div>`;
  const targetBody = targetRows.length > 0 || targetWarning.length > 0
    ? `${targetWarning}${targetRows.length > 0 ? `<div class="run-modal-fields">${targetRows}</div>` : ''}`
    : '';

  let contextJson = '';
  if (Object.keys(state.context_values).length > 0) {
    try {
      contextJson = JSON.stringify(state.context_values, null, 2) ?? '{}';
    } catch {
      contextJson = '[Context could not be serialized]';
    }
  }
  const contextReview = contextJson === ''
    ? ''
    : `
      <details class="run-modal-context-review">
        <summary>What it was opened with, as JSON</summary>
        <pre ${RUN_MODAL_CONTEXT_ATTR}>${e(contextJson)}</pre>
      </details>`;
  // A host with a button of its own ("Create WordPress draft") has shown the owner what it sends.
  const alreadySet = caps.submitLabel !== undefined ? '' : renderAlreadySet({
    ...Object.fromEntries(Object.entries(given).filter(([key]) => !hasField(key))),
    ...Object.fromEntries(Object.entries(state.context_values).filter(([key]) => !contextTargets.some((t) => t.key === key))),
  }, variables);
  // Whoever writes the JSON needs the names of the settings that have no field, and what they are now (D-222 §2.3).
  let shownValues: Record<string, unknown> = {};
  try { shownValues = parseRunConfig(shownConfig); } catch { /* the JSON is being repaired */ }
  const bare = Object.keys(variables).filter((key) => !hasField(key)).map((key) => {
    const now = JSON.stringify(Object.hasOwn(shownValues, key) ? shownValues[key] : variables[key]) ?? '';
    return `<code>${e(key)}</code> (now ${e(now.length > 40 ? `${now.slice(0, 40)}…` : now)})`;
  });
  const nothingToFill = widgetRows === '' && targetBody === '' && runChoices === '' && alreadySet === ''
    ? '<p class="run-modal-meta">There is nothing to fill in.</p>'
    : '';
  const configBody = `
        ${widgetRows === '' ? '' : `<div class="run-modal-fields">${widgetRows}</div>`}${nothingToFill}${alreadySet}
        <details class="run-modal-advanced" ${RUN_MODAL_ADVANCED_CONFIG_ATTR}${jsonOpen ? ' open' : ''}>
          <summary>Edit as JSON</summary>${bare.length === 0 ? '' : `
          <p class="run-modal-meta">Settings that have no field here: ${bare.join(', ')}.</p>`}
          <label class="run-modal-copy" for="run-modal-config">Settings of this run, as JSON${
            widgetRows === '' ? '' : '. They win over the fields above.'
          }</label>
          <textarea id="run-modal-config" ${RUN_MODAL_CONFIG_ATTR}>${e(state.config_text)}</textarea>
        </details>`;

  const runFacts = state.result === null
    ? null
    : formatRecipeRunFacts(state.result.run_facts);
  const resultStatus = state.result === null ? '' : runResultStatusLabel(state.result);
  // Only where the status says "Run returned errors": a hold and a terminated
  // run say what they are already.
  const failureReason = state.result !== null && resultStatus === 'Run returned errors'
    ? runFailureReason(state.result.errors)
    : null;
  // D-321 P2 / C2 — what the failed step needed, or items it went on past, read from this very result.
  const resultStep = state.result !== null && state.result_next_step?.result === state.result
    ? state.result_next_step.step
    : null;
  // D-321 P2 — what to do about a refusal, while it is still the error shown.
  const nextStep = state.run_error !== null && state.run_next_step?.error === state.run_error
    ? state.run_next_step.step
    : null;
  // Whom a run wrote to and what it found stand on the page behind: here is only the line that it ended (2026-12-24).
  const wholeResult = caps.resultBehind === true && state.result !== null && state.result.awaiting_approval !== true
    && state.result.run_terminated === undefined
    ? `<div class="run-modal-next-links"><button type="button" class="run-modal-button" ${RUN_MODAL_ACTION_ATTR}="whole-result">View result</button></div>`
    : '';
  // What the form still asks for is no result, since nothing ran: it stands beside Run, in view however long the form is.
  const ask = state.run_error === state.run_ask ? state.run_error : null;
  const result = ask !== null ? '' : state.run_error !== null
    ? `<div id="run-modal-result" ${RUN_MODAL_RESULT_ATTR} tabindex="-1" role="alert">${nextStep === null ? e(state.run_error) : renderNextStep(nextStep, state)}</div>`
    : state.result !== null
      ? `<div id="run-modal-result" ${RUN_MODAL_RESULT_ATTR} tabindex="-1" role="status" aria-live="polite" aria-atomic="true">
          <span>${e(resultStatus)}</span>
          ${runFacts === null
            ? `<span> · ${e(String(state.result.duration_ms))} ms · ${e(plural(state.result.steps.length, 'step'))}</span>`
            : `<span class="run-modal-facts" ${RUN_MODAL_FACTS_ATTR}>${e(runFacts)}</span>`}
          ${failureReason === null
            ? ''
            : `<p class="run-modal-reason" ${RUN_MODAL_REASON_ATTR}>${e(failureReason)}</p>`}
          ${resultStep === null ? '' : `<div class="run-modal-next">${renderNextStep(resultStep, state)}</div>`}
          ${wholeResult}
        </div>`
      : '';
  const outcome = state.run_error !== null ? 'Run error' : resultStatus;
  const resultShortcut = ask !== null
    ? `<p ${RUN_MODAL_RESULT_SHORTCUT_ATTR} class="run-modal-ask" role="alert">${e(ask)}</p>`
    : !state.executing && outcome !== ''
      ? `<div ${RUN_MODAL_RESULT_SHORTCUT_ATTR} hidden>
        <span id="run-modal-outcome" class="run-modal-copy">${e(outcome)}</span>
        <button type="button" class="run-modal-button" ${RUN_MODAL_ACTION_ATTR}="view-result"
          aria-controls="run-modal-result" aria-describedby="run-modal-outcome">View result</button>
      </div>`
      : '';
  const beforeRunId = 'run-modal-before-run';
  const beforeRunNotice = state.before_run === null ? '' : `
      <div id="${beforeRunId}" class="run-modal-before" ${RUN_MODAL_BEFORE_RUN_ATTR} tabindex="-1" role="status">
        ${renderNextStep(state.before_run, state)}
      </div>`;
  const warningShortcut = beforeRunNotice !== '' && state.next_action_status !== 'done'
    && !state.executing && outcome === ''
    ? `<button type="button" class="run-modal-button" ${RUN_MODAL_ACTION_ATTR}="view-before-run"
        aria-controls="${beforeRunId}" hidden>Review setup warning</button>`
    : '';
  const feedbackShortcut = resultShortcut || warningShortcut;

  const notWired = caps.canExecute
    ? ''
    : '<p class="run-modal-meta">Running is not available on this server yet.</p>';

  const runButton = `
        <button type="button" class="run-modal-button run-modal-button--primary"
          ${RUN_MODAL_ACTION_ATTR}="confirm-run"
          ${!caps.canExecute || !gate.assessment.ok ? 'disabled' : ''}
          ${state.executing ? 'aria-disabled="true" aria-busy="true"' : ''}>
          ${state.executing ? 'Running...' : e(caps.submitLabel ?? 'Run')}
        </button>`;
  const footer = caps.canSchedule || caps.canTrigger
    ? feedbackShortcut + runButton
    : runButton + feedbackShortcut;
  return renderTabFrame(state, `
      ${runChoices}
      ${targetBody}
      ${configBody}
      ${contextReview}
      ${notWired}
      ${beforeRunNotice}
      ${result}`, footer);
};

/** D-215 slice 5 — a schedule's cadence line, MODE-FIRST.
 *
 *  ⛔ Never pass a one-shot's `cron_expression` to `describeCron`. The
 *  server SYNTHESIZES that expression from `run_at`
 *  (`${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth()+1} *`),
 *  which is a VALID ANNUAL cron — `describeCron` matches no preset and no
 *  pattern branch, and returns the raw string. A one-shot would render as
 *  `30 14 3 8 *`, which reads as a recurring rule that does not exist.
 *  The expression is an internal artifact and is never shown. */
const cadenceLine = (s: ServerSchedule): string =>
  s.mode === 'one_shot'
    ? `Once — ${e(
        typeof s.run_at === 'number'
          ? formatClientDateTime(s.run_at)
          : 'time not set',
      )}`
    : readMonthlyWorkingDay(s.cron_expression.trim().split(/\s+/)) ? e(describeCron(s.cron_expression))
      : `${e(describeCron(s.cron_expression))} <code>${e(s.cron_expression)}</code>`;

const scheduleActionName = (
  action: string,
  schedule: ServerSchedule,
): string => {
  const cadence = schedule.mode === 'one_shot'
    ? `Once — ${typeof schedule.run_at === 'number'
      ? formatClientDateTime(schedule.run_at)
      : 'time not set'}`
    : describeCron(schedule.cron_expression);
  return e(`${action} schedule ${cadence} (${schedule.schedule_id})`);
};

/** A stable element id per schedule, so the modal's existing
 *  focus-by-id restore survives the repaint that follows a policy
 *  change — no new focus kind needed. */
export const missedPolicySelectId = (scheduleId: string): string =>
  `run-modal-missed-policy-${scheduleId}`;

/** D-266 — the owner's answer to "what if this does not run?".
 *
 *  Rendered ON the schedule, not on the recipe: the same recipe answers
 *  differently on two schedules, and it is the owner who knows whether a
 *  late run is worth having. One-shots are excluded — there is no
 *  "missed cycle" for a schedule with exactly one occurrence; D-215
 *  already retains a one-shot that did not run as the owner's retry
 *  handle, which is the same decision made a different way. */
const missedPolicyOptions = (current: MissedSchedulePolicy): string =>
  MISSED_SCHEDULE_POLICIES.map((policy) => {
    const copy = MISSED_SCHEDULE_POLICY_COPY[policy];
    return `<option value="${e(policy)}"${policy === current ? ' selected' : ''}`
      + ` title="${e(copy.description)}">${e(copy.label)}</option>`;
  }).join('');

const renderMissedPolicy = (
  schedule: ServerSchedule,
  mutating: boolean,
): string => {
  if (schedule.mode === 'one_shot') return '';
  const options = missedPolicyOptions(
    schedule.missed_policy ?? DEFAULT_MISSED_SCHEDULE_POLICY,
  );
  return `
      <label class="run-modal-meta" for="${e(missedPolicySelectId(schedule.schedule_id))}">
        If it is missed:
        <select class="run-modal-select"
          id="${e(missedPolicySelectId(schedule.schedule_id))}"
          ${RUN_MODAL_MISSED_POLICY_ATTR}
          ${RUN_MODAL_RULE_ID_ATTR}="${e(schedule.schedule_id)}"
          aria-label="${scheduleActionName('Missed-run policy for', schedule)}"${
            mutating ? ' aria-disabled="true"' : ''
          }>${options}</select>
      </label>`;
};

const renderScheduleRow = (
  schedule: ServerSchedule,
  enabled: boolean,
  nextRunAt: number | null,
  lastError: string | null,
  mutating: boolean,
  dishLabel: string,
  canEditWorkingDay: boolean,
): string => {
  const scheduleId = schedule.schedule_id;
  const busyAttrs = mutating
    ? ' aria-disabled="true" aria-busy="true"'
    : '';
  const zone = schedule.time_zone;
  const workingDay = schedule.mode !== 'one_shot' && readMonthlyWorkingDay(schedule.cron_expression.trim().split(/\s+/));
  const nextRun = (at: number): string => workingDay && zone
    ? `${formatReminderWhen(at, zone, Date.now())} · ${zone}` : formatClientDateTime(at);
  return `
  <li class="run-modal-rule-row">
    <div>
      <div>${cadenceLine(schedule)}${enabled ? '' : ' — paused'}${dishLabel}</div>
      <div class="run-modal-meta">next ${
        enabled && nextRunAt !== null ? e(nextRun(nextRunAt)) : '—'
      }${lastError ? ` · ${e(lastError)}` : ''}</div>
      ${schedule.working_day_closed_dates?.length ? `<div class="run-modal-meta">Closed dates · ${e(schedule.working_day_closed_dates.join(', '))}</div>` : ''}
      ${renderMissedPolicy(schedule, mutating)}
    </div>
    <div class="run-modal-actions">
      ${canEditWorkingDay && readMonthlyWorkingDay(schedule.cron_expression.trim().split(/\s+/))
        ? `<button type="button" class="run-modal-button" ${RUN_MODAL_ACTION_ATTR}="edit-working-day"
          ${RUN_MODAL_RULE_ID_ATTR}="${e(scheduleId)}"${busyAttrs}>Edit timing</button>` : ''}
      <button type="button" class="run-modal-button"
        aria-label="${scheduleActionName(enabled ? 'Pause' : 'Resume', schedule)}"
        ${RUN_MODAL_ACTION_ATTR}="toggle-schedule:${enabled ? 'off' : 'on'}"
        ${RUN_MODAL_RULE_ID_ATTR}="${e(scheduleId)}"${busyAttrs}>${
          enabled ? 'Pause' : 'Resume'
        }</button>
      <button type="button" class="run-modal-button"
        aria-label="${scheduleActionName('Remove', schedule)}"
        ${RUN_MODAL_ACTION_ATTR}="remove-schedule"
        ${RUN_MODAL_RULE_ID_ATTR}="${e(scheduleId)}"${busyAttrs}>Remove</button>
    </div>
  </li>`;
};

export const renderWorkingDayPreview = (value: RunModalState['working_day_preview']): string => {
  if (value === undefined) return '';
  if (value === 'loading') return 'Checking the next three runs…';
  if ('error' in value) return `<p>${e(value.error)}</p><button type="button" class="run-modal-button"
    ${RUN_MODAL_ACTION_ATTR}="preview-working-day">Retry dates</button>`;
  return `<p class="run-modal-copy">Next runs · ${e(value.time_zone)}</p>`
    + (value.next_runs.length ? `<ul>${value.next_runs.map(at => `<li>${e(formatReminderWhen(at, value.time_zone, Date.now()))}</li>`).join('')}</ul>`
      : '<p>No upcoming run could be calculated.</p>');
};

const renderScheduleTab = (
  state: RunModalState,
  recipe: ServerRecipeListEntry,
  caps: RunModalCaps,
  dishes: readonly Dish[],
): string => {
  if (!caps.canSchedule) {
    return renderTabFrame(state, '<p class="run-modal-meta">Scheduling is not available on this server yet.</p>');
  }
  if (state.schedules === null) {
    return renderTabFrame(state, '<p class="run-modal-meta">Loading schedules…</p>');
  }
  // D-319 — a schedule runs as its dish, with the dish's settings.
  const rows = state.schedules
    .map((s) =>
      renderScheduleRow(
        s,
        s.enabled,
        s.next_run_at,
        s.last_error,
        state.mutating,
        dishOfRow(dishes, s.dish_id),
        state.working_day_available === true && state.can_edit_working_day === true,
      ),
    )
    .join('');
  const list = state.schedules.length === 0
    ? '<p class="run-modal-meta">No schedules for this recipe yet.</p>'
    : `<ul class="run-modal-rule-list" role="list">${rows}</ul>`;
  const errorId = 'run-modal-schedule-error';
  const error = state.schedule_error !== null
    ? `<div id="${errorId}" ${RUN_MODAL_SCHEDULE_ERROR_ATTR} tabindex="-1" role="alert" class="run-modal-target-warning">${e(state.schedule_error)}</div>`
    : '';
  const editTiming = state.editing_working_day !== undefined;
  const workingDay = state.repeat && state.working_day_available
    ? readMonthlyWorkingDay(state.preset_expression.trim().split(/\s+/)) : null;
  const canSaveTiming = !workingDay || (typeof state.working_day_preview === 'object'
    && 'next_runs' in state.working_day_preview && state.working_day_preview.next_runs.length > 0);
  const workingDayOptions = state.working_day_available ? `<optgroup label="Monthly working days">
    ${WORKING_DAY_CRON_PRESETS.map(p => `<option value="${p.expression}"${p.expression === state.preset_expression ? ' selected' : ''}>${p.label}</option>`).join('')}
    </optgroup>` : '';
  const timing = `
      <label class="run-modal-copy" for="run-modal-preset">Run on a schedule</label>
      <div class="run-modal-actions">
        ${editTiming ? '' : `<label class="run-modal-copy">
          <input type="checkbox" id="run-modal-repeat" ${RUN_MODAL_REPEAT_ATTR}
            ${state.repeat ? 'checked' : ''} />
          Repeat
        </label>`}
        ${state.repeat
          ? `<select id="run-modal-preset" class="run-modal-select" ${RUN_MODAL_PRESET_ATTR}>
          ${editTiming ? '' : CRON_PRESETS.map((p) => `<option value="${e(p.expression)}"${p.expression === state.preset_expression ? ' selected' : ''}>${e(p.label)}</option>`).join('')}
          ${workingDayOptions}
        </select>`
          : `<input type="datetime-local" id="run-modal-preset" class="run-modal-select"
             ${RUN_MODAL_RUN_AT_ATTR} value="${e(state.run_at_local)}"
             aria-label="Run once at" />${((): string => {
               // D-269 — a `datetime-local` is read in the BROWSER's zone, and
               // the schedule runs on a machine that may keep another. The
               // instant is right; the sentence saying which clock was missing.
               // ⚠ Silent when the two agree — a line telling you 09:00 means
               // 09:00 is the line that teaches people to stop reading them.
               const picked = Date.parse(state.run_at_local);
               if (!Number.isFinite(picked)) return '';
               const note = describePickedInstantOnServer(picked, state.server_time_zone);
               return note === null ? '' : `<p class="run-modal-copy" ${RUN_MODAL_SERVER_TIME_ATTR}>${e(note)}</p>`;
             })()}`}
        ${state.repeat && !editTiming ? `<label class="run-modal-copy" for="run-modal-new-missed-policy">
          If it is missed:
          <select id="run-modal-new-missed-policy" class="run-modal-select"
            ${RUN_MODAL_NEW_MISSED_POLICY_ATTR}>${
              missedPolicyOptions(state.missed_policy)
            }</select>
        </label>` : ''}
      </div>`;
  const editor = `
      ${editTiming ? '<h3 class="run-modal-copy">Edit working-day timing</h3>' : renderDishChoice(state, dishes, 'Add to')}
      ${editTiming ? timing : `<div class="run-modal-schedule-timing">${timing}</div>`}
      ${workingDay ? `<div class="run-modal-actions run-modal-working-day-fields">
        <div>
          <label class="run-modal-copy" for="run-modal-working-day-time">Run at</label>
          <input type="time" class="run-modal-select" id="run-modal-working-day-time" data-working-day-time
            value="${e(state.working_day_time ?? workingDay.time)}"${state.mutating ? ' disabled' : ''}>
        </div>
        <div>
          <label class="run-modal-copy" for="run-modal-working-day-dates">Closed dates (optional)</label>
          <textarea class="run-modal-select" id="run-modal-working-day-dates" data-working-day-dates
            placeholder="YYYY-MM-DD, YYYY-MM-DD" rows="2" maxlength="4026"${state.mutating ? ' disabled' : ''}>${e(state.working_day_dates ?? '')}</textarea>
        </div>
        ${state.working_day_calendars?.length ? `<div class="run-modal-working-day-calendar">
          <label class="run-modal-copy" for="run-modal-closure-calendar">Closure calendar</label>
          <select class="run-modal-select" id="run-modal-closure-calendar" data-working-day-calendar${state.mutating ? ' disabled' : ''}>
            <option value="">None</option>
            ${state.working_day_calendars.map(calendar => `<option value="${e(calendar.calendar_id)}"${calendar.calendar_id === state.working_day_calendar_id
              ? ' selected' : ''}>${e(calendar.name)}</option>`).join('')}
          </select>
        </div>` : ''}
      </div><div data-working-day-preview role="status" class="run-modal-meta">${renderWorkingDayPreview(state.working_day_preview)}</div>` : ''}
      ${state.repeat && !editTiming && state.schedule_mailboxes && state.schedule_mailboxes.length > 0
        ? `<div class="run-modal-actions">${renderScheduleMailboxSyncFields(
            state.schedule_mailboxes, state.schedule_mailbox ?? '', state.schedule_mailbox_age ?? '30',
            'run-modal-select', undefined, state.mutating,
          )}</div>` : ''}`;
  const cancelEdit = editTiming ? `<button type="button" class="run-modal-button"
    ${RUN_MODAL_ACTION_ATTR}="cancel-working-day"${state.mutating ? ' disabled' : ''}>Cancel edit</button>` : '';
  const review = caps.canPreapprove && !state.repeat ? `<button type="button" class="run-modal-button"
    ${RUN_MODAL_ACTION_ATTR}="review-schedule"${state.mutating ? ' aria-disabled="true" aria-busy="true"' : ''}>
    Review and pre-approve
  </button>` : '';
  const secondary = cancelEdit + review;
  return renderTabFrame(state, `
      ${error}
      ${list}
      <div class="run-modal-rule-editor">${editor}</div>`, `
        ${error ? renderRuleErrorShortcut(errorId) : ''}
        <button type="button" class="run-modal-button run-modal-button--primary"
          ${RUN_MODAL_ACTION_ATTR}="add-schedule"${state.mutating ? ' aria-disabled="true" aria-busy="true"' : canSaveTiming ? '' : ' aria-disabled="true"'}>
          ${editTiming ? 'Save timing' : state.repeat ? 'Add schedule' : 'Schedule once'}
        </button>
        ${secondary ? `<div ${RUN_MODAL_SCHEDULE_SECONDARY_ATTR}>${secondary}</div>` : ''}
`);
};

/** R21 — the Trigger tab: this recipe's warehouse event-trigger rows +
 *  an Add form (free-text bus pattern; the server validates on create —
 *  `TRIGGER_PATTERN_INVALID` surfaces as the tab error). Recipe-origin
 *  rows are reconciler-managed: no Remove (a delete would be undone on
 *  the next reconcile); Pause is the durable gesture. */
const renderTriggerTab = (
  state: RunModalState,
  recipe: ServerRecipeListEntry,
  caps: RunModalCaps,
  dishes: readonly Dish[],
): string => {
  if (!caps.canTrigger) {
    return renderTabFrame(state, '<p class="run-modal-meta">This server cannot set things off from events yet.</p>');
  }
  if (state.triggers === null) {
    return renderTabFrame(state, '<p class="run-modal-meta">Loading triggers…</p>');
  }
  const busyAttrs = state.trigger_mutating
    ? ' aria-disabled="true" aria-busy="true"'
    : '';
  const files = fileSettingsOf(recipe.recipe);
  const rows = state.triggers
    .map((t) => {
      const fact = describeMailFactTrigger(t, state.mail_fact_templates, state.mail_fact_types);
      const words = fact === null ? eventTriggerInWords(t) : null;
      const actionName = (action: string): string =>
        e(`${action} trigger ${fact ?? `when ${words}`} (${t.trigger_id})`);
      // Said in words, with the raw pattern kept on the meta line: this tab's
      // Add form takes patterns, so the one a row matches stays readable here.
      return `
  <li class="run-modal-rule-row">
    <div>
      <div>${fact !== null ? `on ${e(fact)}` : `when ${e(words!)}`}${t.enabled ? '' : ' — paused'}${t.origin === 'recipe' ? ' · from recipe' : ''}${dishOfRow(dishes, t.dish_id)}</div>
      <div class="run-modal-meta">${t.fills !== undefined ? `used as “${e(files.find(({ key }) => key === t.fills)?.label ?? t.fills)}” · ` : ''}${fact === null ? `<code>${e(t.pattern)}</code> · ` : ''}last fired ${
        t.last_fired_at !== null ? e(formatClientDateTime(t.last_fired_at)) : 'never'
      }${t.last_error ? ` · ${e(t.last_error)}` : ''}</div>
    </div>
    <div class="run-modal-actions">
      <button type="button" class="run-modal-button"
        aria-label="${actionName(t.enabled ? 'Pause' : 'Resume')}"
        ${RUN_MODAL_ACTION_ATTR}="toggle-trigger:${t.enabled ? 'off' : 'on'}"
        ${RUN_MODAL_RULE_ID_ATTR}="${e(t.trigger_id)}"${busyAttrs}>${
          t.enabled ? 'Pause' : 'Resume'
        }</button>
      ${t.origin === 'recipe'
        ? ''
        : `<button type="button" class="run-modal-button"
        aria-label="${actionName('Remove')}"
        ${RUN_MODAL_ACTION_ATTR}="remove-trigger"
        ${RUN_MODAL_RULE_ID_ATTR}="${e(t.trigger_id)}"${busyAttrs}>Remove</button>`}
    </div>
  </li>`;
    })
    .join('');
  const list = state.triggers.length === 0
    ? '<p class="run-modal-meta">No event triggers for this recipe yet.</p>'
    : `<ul class="run-modal-rule-list" role="list">${rows}</ul>`;
  const errorId = 'run-modal-trigger-error';
  const error = state.trigger_error !== null
    ? `<div id="${errorId}" ${RUN_MODAL_TRIGGER_ERROR_ATTR} tabindex="-1" role="alert" class="run-modal-target-warning">${e(state.trigger_error)}</div>`
    : '';
  const kindButton = (kind: RunModalTriggerKind, label: string): string => `
        <button type="button" class="run-modal-button"
          ${RUN_MODAL_ACTION_ATTR}="trigger-kind:${kind}"
          aria-pressed="${state.trigger_kind === kind ? 'true' : 'false'}">${label}</button>`;
  const form = state.trigger_kind === 'mail_fact'
    ? renderMailFactForm(state, busyAttrs)
    : state.trigger_kind === 'file' ? renderFileForm(state, files)
    : `
      <label class="run-modal-copy" for="run-modal-pattern">Fire when warehouse data matching this pattern changes</label>
      <div class="run-modal-actions">
        <input id="run-modal-pattern" type="text" class="run-modal-select"
          ${RUN_MODAL_PATTERN_ATTR} value="${e(state.pattern_text)}"
          placeholder="e.g. data.mail.*" />
      </div>`;
  return renderTabFrame(state, `
      ${error}
      ${list}
      <div class="run-modal-rule-editor">
        ${renderDishChoice(state, dishes, 'Add to')}
        <div class="run-modal-actions" role="group" aria-label="What sets it off">
          ${files.length > 0 ? kindButton('file', 'A file that arrives') : ''}
          ${kindButton('pattern', 'An event pattern')}
          ${kindButton('mail_fact', 'A mail fact')}
        </div>
        ${form}
      </div>`, `${error ? renderRuleErrorShortcut(errorId) : ''}
      <button type="button" class="run-modal-button run-modal-button--primary"
        ${RUN_MODAL_ACTION_ATTR}="add-trigger"${state.trigger_kind === 'pattern' && state.pattern_text.trim().length === 0 ? ' disabled' : busyAttrs}>Add trigger</button>`);
};

const option = (value: string, label: string, selected: boolean): string =>
  `<option value="${e(value)}"${selected ? ' selected' : ''}>${e(label)}</option>`;

/** D-427 §3.5 — "A file that arrives": where, named like which file, and the setting that takes it. */
const renderFileForm = (state: RunModalState, settings: ReadonlyArray<{ readonly key: string; readonly label: string }>): string => {
  const { from, named, setting } = state.file_start;
  const control = (part: string): string => `class="run-modal-select" ${RUN_MODAL_FILE_ATTR}="${part}" id="run-modal-file-${part}"`;
  return `
      <div class="run-modal-fact-form">
        <label class="run-modal-copy">Where the file arrives
          <select ${control('from')}>
            ${[{ value: '', label: 'choose…' }, ...fileSources(state.file_folders ?? [])]
              .map(({ value, label }) => option(value, label, value === from)).join('')}
          </select>
        </label>
        ${state.file_folders?.length === 0 ? '<p class="run-modal-meta">To choose a folder here, add it on the Connections page first.</p>' : ''}
        <label class="run-modal-copy">Only files named like this one (optional)
          <input type="text" ${control('named')} value="${e(named)}" placeholder="e.g. Statement 2026-12.csv" />
        </label>
        <p class="run-modal-meta">Numbers and months in the name may differ. Leave it empty for every file that arrives there.</p>
        ${settings.length > 1
          ? `<label class="run-modal-copy">Used as
          <select ${control('setting')}>
            ${[{ key: '', label: 'choose…' }, ...settings].map(({ key, label }) => option(key, label, key === setting)).join('')}
          </select>
        </label>`
          : `<p class="run-modal-meta">Each run uses the file that arrived as “${e(settings[0]?.label ?? '')}”.</p>`}
      </div>`;
};

/** D-315 §5.1 — "A mail fact": the kind of email (or any kind), the values
 *  whose change wakes it (none: every change), one "only when", and the
 *  template. On any kind, each value is labelled with the kinds that have it,
 *  and a fact of any of them starts it (ruling 42); on one kind, only its own
 *  values are offered (ruling 43). */
const renderMailFactForm = (state: RunModalState, busyAttrs: string): string => {
  const draft = state.mail_fact;
  const owned = state.mail_fact_types;
  const type = draft.type === '' ? null : draft.type;
  const spec = type === null ? undefined : mailFactTypeOf(type, owned);
  const vocabulary = mailFactVocabulary(owned, type);
  const labelOf = (name: string): string => {
    const choice = vocabulary.find((candidate) => candidate.name === name);
    return choice === undefined ? humanizeFactName(name) : mailFactChoiceLabel(choice, owned, type);
  };
  const whereOptions = mailFactWhereOptions(owned, type);
  const chosen = whereOptions.find((candidate) => candidate.name === draft.where_variable);
  const valueControl = chosen === undefined
    ? ''
    : `<label class="run-modal-copy">Must be
        ${chosen.values !== undefined
          ? `<select class="run-modal-select" ${RUN_MODAL_FACT_ATTR}="where-value" id="${factControlId('where-value')}">
          ${option('', 'choose…', draft.where_value === '')}
          ${chosen.values.map((value) => option(value,
            chosen.kind === 'complete' || chosen.kind === 'boolean' ? (value === 'true' ? 'Yes' : 'No') : humanizeFactName(value),
            value === draft.where_value)).join('')}
        </select>`
          : `<input type="${chosen.kind === 'date' ? 'date' : 'text'}" class="run-modal-select" ${RUN_MODAL_FACT_ATTR}="where-value" id="${factControlId('where-value')}"
          value="${e(draft.where_value)}" />`}
      </label>`;
  const addable = vocabulary.filter((choice) => !draft.fields.includes(choice.name));
  const templates = (state.mail_fact_templates ?? []).filter((template) => type === null || template.type === type);
  return `
      <div class="run-modal-fact-form">
        <label class="run-modal-copy">Kind of email
          <select class="run-modal-select" ${RUN_MODAL_FACT_ATTR}="type" id="${factControlId('type')}">
            ${option('', 'Any kind that has what it watches', type === null)}
            ${MAIL_FACT_BUILTIN_TYPES.map((kind) => option(kind.id, kind.name, kind.id === type)).join('')}
            ${owned.length > 0
              ? `<optgroup label="Kinds you made">${owned.map((kind) => option(kind.id, kind.name, kind.id === type)).join('')}</optgroup>`
              : ''}
          </select>
        </label>
        <p class="run-modal-meta">${spec !== undefined
          ? e(spec.description)
          : 'It starts for a fact of any kind of email that has what it watches, including a kind you make later.'}</p>
        <fieldset class="run-modal-fact-fields">
          <legend class="run-modal-copy">Wake when one of these changes — none chosen: on every change</legend>
          ${draft.fields.map((name) => `
            <label><input type="checkbox" ${RUN_MODAL_FACT_ATTR}="field:${e(name)}" id="${factControlId(`field-${name}`)}" checked />
              ${e(labelOf(name))}</label>`).join('')}
        </fieldset>
        <label class="run-modal-copy">${draft.fields.length > 0 ? 'Also watch' : 'Watch'}
          <select class="run-modal-select" ${RUN_MODAL_FACT_ATTR}="field-add" id="${factControlId('field-add')}">
            ${option('', 'choose a value…', true)}
            ${addable.map((choice) => option(choice.name, mailFactChoiceLabel(choice, owned, type), false)).join('')}
          </select>
        </label>
        <div class="run-modal-fact-when">
          <label class="run-modal-copy">Only when
            <select class="run-modal-select" ${RUN_MODAL_FACT_ATTR}="where-variable" id="${factControlId('where-variable')}">
              ${option('', 'Always', draft.where_variable === '')}
              ${whereOptions.map((candidate) => option(candidate.name,
                candidate.kind === 'complete' ? 'Every required value was read' : labelOf(candidate.name),
                candidate.name === draft.where_variable)).join('')}
            </select>
          </label>
          ${valueControl}
        </div>
        ${state.mail_fact_templates !== null && templates.length > 0
          ? `<label class="run-modal-copy">Read by
              <select class="run-modal-select" ${RUN_MODAL_FACT_ATTR}="template" id="${factControlId('template')}">
                ${option('', 'any template, or the standard markup', draft.template_id === '')}
                ${templates.map((template) => option(
                  template.template_id,
                  type !== null
                    ? `${template.name}${template.active === false ? ' (off)' : ''}`
                    : `${template.name} (${(mailFactTypeOf(template.type, owned)?.name ?? humanizeFactName(template.type)).toLowerCase()}${template.active === false ? ', off' : ''})`,
                  template.template_id === draft.template_id,
                )).join('')}
              </select>
            </label>`
          : ''}

      </div>`;
};

/** Render the full overlay (backdrop + panel + Run|Schedule tabs). */
/** A refused run's next step: its sentence, and a link for each place to go.
 *  Only an address in the app is drawn (`#…`): the dialog closes as it is
 *  followed, which is right for a page of the app and wrong for anything else. */
const renderNextStep = (step: RunModalNextStep, state: Pick<RunModalState, 'next_action_status' | 'next_action_error'>): string => {
  const links = step.links.filter((link) => link.href.startsWith('#') && link.text.trim() !== '');
  // D-346 follow-up — the one-click fix: its button until it has worked, then what it did, IN
  // PLACE OF the sentence saying what was off (live, 2026-11-08: "rg is switched off for you"
  // stood above "It is on now.").
  const done = step.action !== undefined && state.next_action_status === 'done';
  const action = step.action === undefined || done
    ? ''
    : `<button type="button" class="run-modal-button run-modal-next-action" ${RUN_MODAL_ACTION_ATTR}="next-action"`
        + `${state.next_action_status === 'running' ? ' disabled' : ''}>${e(step.action.text)}</button>`
        + (state.next_action_status === 'failed' && state.next_action_error !== null
          ? `<p class="run-modal-next-error" role="alert">${e(state.next_action_error)}</p>` : '');
  return (done
    ? `<p class="run-modal-next-lead run-modal-next-done" ${RUN_MODAL_NEXT_ACTION_DONE_ATTR} role="status">${e(step.action!.done)}</p>`
    : `<p class="run-modal-next-lead">${e(step.lead)}</p>`)
    + (links.length === 0 && action === '' ? '' : `<div class="run-modal-next-links">${action}${links.map((link) =>
      `<a class="run-modal-button run-modal-next-link" href="${e(link.href)}" ${RUN_MODAL_NEXT_STEP_ATTR}>${e(link.text)}</a>`,
    ).join('')}</div>`);
};

export const renderRunModal = (
  state: RunModalState,
  recipe: ServerRecipeListEntry,
  caps: RunModalCaps,
  /** D-319 — the recipe's dishes; none ⇒ nothing to choose. */
  dishes: readonly Dish[] = [],
): string => {
  const title = recipeDisplayName(recipe);
  const commandPending =
    state.executing || state.mutating || state.trigger_mutating;
  const tabId = (tab: RunModalTab): string => `recued-run-modal-${tab}-tab`;
  const tabPanelId = 'recued-run-modal-tabpanel';
  const tabButton = (tab: 'run' | 'schedule' | 'trigger', label: string): string =>
    `<button type="button" class="run-modal-tab" role="tab"
        id="${tabId(tab)}" aria-controls="${tabPanelId}"
        aria-selected="${state.tab === tab ? 'true' : 'false'}"
        tabindex="${state.tab === tab ? '0' : '-1'}"
        data-active="${state.tab === tab ? 'true' : 'false'}"
        ${RUN_MODAL_TAB_ATTR}="${tab}"
        ${RUN_MODAL_ACTION_ATTR}="tab:${tab}">${e(label)}</button>`;
  const body = state.tab === 'schedule'
    ? renderScheduleTab(state, recipe, caps, dishes)
    : state.tab === 'trigger'
      ? renderTriggerTab(state, recipe, caps, dishes)
      : renderRunTab(state, recipe, caps, dishes);
  return `
    <div ${RUN_MODAL_OVERLAY_ATTR}="${e(recipe.recipe_id)}">
      <section class="${RUN_MODAL_PANEL_CLASS}" role="dialog" aria-modal="true" aria-label="${caps.submitLabel === undefined ? 'Run a Recipe' : e(title)}" tabindex="-1">
        <header class="run-modal-header">
          <h2 class="run-modal-title">${e(title)}</h2>
          <div class="run-modal-recipe-id" ${RUN_MODAL_IDENTITY_ATTR}>${e(recipeMaker(recipe.publisher_id))}
            <details><summary>Technical details</summary>Recipe <code>${e(recipe.recipe_id)}</code> · Publisher <code>${e(recipe.publisher_id)}</code></details></div>
          <button type="button" class="run-modal-button run-modal-close"
            ${RUN_MODAL_ACTION_ATTR}="close"${commandPending
              ? ' aria-disabled="true"'
              : ''}>Close</button>
        </header>
        ${state.tab === 'run' && caps.prefillSource
          ? `<p class="run-modal-copy" data-recued-run-prefill-source>${state.prefill_cleared ? 'Unedited page values were cleared after changing accounts.' : `Prefilled from ${e(caps.prefillSource)}.`} Review the arguments before running.</p>`
          : ''}
        <div class="run-modal-tabs" role="tablist">
          ${tabButton('run', 'Run')}
          ${
            // Hide the Schedule tab when no schedule caller is wired (a run-only
            // host like the recipes route, whose scheduling lives elsewhere) —
            // an unwired tab only leads to a dead "not available" panel. Still
            // shown if the modal was opened straight onto the Schedule tab.
            caps.canSchedule || state.tab === 'schedule'
              ? tabButton('schedule', 'Schedule')
              : ''
          }
          ${
            // R21 — same hiding idiom for the Trigger tab.
            caps.canTrigger || state.tab === 'trigger'
              ? tabButton('trigger', 'Trigger')
              : ''
          }
        </div>
        <div class="run-modal-body" id="${tabPanelId}" role="tabpanel"
          aria-labelledby="${tabId(state.tab)}">${body}</div>
      </section>
    </div>`;
};
