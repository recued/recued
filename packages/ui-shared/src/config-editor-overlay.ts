/** Shared config-editor overlay — one modal for editing a config overlay
 *  (a recipe's variable widgets, pre-filled). Used by the automation
 *  route's auto-run Config editor, the run modal's per-row Schedule/Trigger
 *  Config editor, and the recipe-detail install-config editor.
 *
 *  D-319 — it is also the switch-on form: a dish is a recipe switched on
 *  with its settings, so the same editor can ask for the dish's NAME, say in
 *  one sentence what will start it, offer "also on a schedule", and refuse to
 *  confirm while a required setting is empty (`name`, `lead`, `schedules`,
 *  `requireSettings`). Each is optional; a host that passes none gets the
 *  editor it had.
 *
 *  Self-contained: injects its own styles, owns a focus trap + Escape, and
 *  reads widget values into a config object (touched widgets only, so an
 *  untouched field never churns a redundant key). The overlay renders ONCE
 *  — no repaint / caret dance. The host wires `onConfirm` (which persists)
 *  and `onClose` (cleanup, e.g. re-arming a parent modal's trap).
 */

import type { MailboxSetting, ProjectSetting, VariableDefault } from '@recued/contracts';

import {
  asMailboxWidget,
  asBrowserWidget,
  asProjectWidget,
  FILE_REF_VARIABLE_ATTR,
  fileRefDisplayLabel,
  fileRefVariablePickerId,
  readWidgetValue,
  renderVariableWidget,
  settingsToSend,
  toFileRefIds,
  isValidValueHint,
  toWidgetShape,
  unansweredSetting,
  validateWidgetValue,
} from './variable-widgets.js';
import {
  FILE_REF_ARRAY_STYLES,
  wireFileRefArray,
  type FileRefArrayHandle,
} from './file-ref-array.js';
import {
  REF_PICKER_STYLES,
  wireRefPicker,
  type RefPickerHandle,
  asRefPickerSearchPage,
  type RefPickerSearchCaller,
} from './ref-picker/index.js';
import {
  wireRecordRefVariables,
  type RecordRefVariableSearch,
} from './record-ref-variable.js';
import { wireFocusTrap, type FocusTrapHandle } from './focus-trap.js';
import type { ConnectionLine } from './connection-lines.js';
import {
  wireMailTemplateVariables,
  type MailTemplateVariableCallers,
  type MailTemplateVariablesHandle,
} from './mail-template-variable.js';
import {
  wireMailboxVariables,
  type MailboxVariableCallers,
  type MailboxVariablesHandle,
} from './mailbox-variable.js';
import { wireBrowserVariables, type BrowserVariableCallers, type BrowserVariablesHandle } from './browser-variable.js';
import {
  PROJECT_LIST_STYLES, wireProjectVariables, type ProjectVariableCallers, type ProjectVariablesHandle,
} from './project-variable.js';
import { TABLE_SETTING_STYLES, wireTableSettings } from './table-setting-view.js';

const STYLES_MARKER = 'data-recued-config-editor-styles';
const ACTION_ATTR = 'data-recued-config-editor-action';
/** D-319 — the dish's name box, when the form asks for one. */
export const CONFIG_EDITOR_NAME_ATTR = 'data-recued-config-editor-name';
/** D-319 — the "Also on a schedule" choice, when the form offers one. */
export const CONFIG_EDITOR_SCHEDULE_ATTR = 'data-recued-config-editor-schedule';
/** D-320 §4 — a Connection line's select; the value is its slot. */
export const CONFIG_EDITOR_CONNECTION_ATTR = 'data-recued-config-editor-connection';
/** D-410 slice 4a — "Where its AI runs", when the form asks it. */
export const CONFIG_EDITOR_AI_MODEL_ATTR = 'data-recued-config-editor-ai-model';
/** D-410 slice 4a — the note under it, saying where the chosen model sends customers' emails. */
export const CONFIG_EDITOR_AI_MODEL_NOTE_ATTR = 'data-recued-config-editor-ai-model-note';
/** D-410 part 5a — "What it answers", when the form asks it, and the note under it, saying what the pick does. */
export const CONFIG_EDITOR_AI_PLAYBOOK_ATTR = 'data-recued-config-editor-ai-playbook';
export const CONFIG_EDITOR_AI_PLAYBOOK_NOTE_ATTR = 'data-recued-config-editor-ai-playbook-note';
/** D-410 part 5a — what a lead needs: the group, shown once the pick lets a case be sales, and each box (value = the
 *  reading). */
export const CONFIG_EDITOR_LEAD_NEEDS_ATTR = 'data-recued-config-editor-lead-needs';
export const CONFIG_EDITOR_LEAD_NEED_ATTR = 'data-recued-config-editor-lead-need';
/** D-410 part 5b — shown with what a lead needs: where its leads go (the list, and the note saying what Create the lead
 *  does there), a CRM's question (the group, its legend, its two answers, value `yes` or `no`, and its note), and the
 *  largest discount it offers (the field, and its note). */
export const CONFIG_EDITOR_SALES_ATTR = 'data-recued-config-editor-sales';
export const CONFIG_EDITOR_LEAD_CRM_ATTR = 'data-recued-config-editor-lead-crm';
export const CONFIG_EDITOR_LEAD_CRM_NOTE_ATTR = 'data-recued-config-editor-lead-crm-note';
export const CONFIG_EDITOR_LEAD_EMAILS_ATTR = 'data-recued-config-editor-lead-emails';
export const CONFIG_EDITOR_LEAD_EMAILS_QUESTION_ATTR = 'data-recued-config-editor-lead-emails-question';
export const CONFIG_EDITOR_LEAD_EMAILS_ANSWER_ATTR = 'data-recued-config-editor-lead-emails-answer';
export const CONFIG_EDITOR_LEAD_EMAILS_NOTE_ATTR = 'data-recued-config-editor-lead-emails-note';
export const CONFIG_EDITOR_DISCOUNT_ATTR = 'data-recued-config-editor-discount';
export const CONFIG_EDITOR_DISCOUNT_NOTE_ATTR = 'data-recued-config-editor-discount-note';

const e = (v: unknown): string =>
  String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const COMPACT_DESKTOP_MEDIA = '(width > 1100px) and (height >= 180px) and (hover: hover) and (pointer: fine)';
const SINGLE_VALUE_CONTROL = ':is(input[type="text"], input[type="number"], input[type="password"], select:not([multiple]))';

const CONFIG_EDITOR_STYLES = `
.config-editor-overlay {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(24, 33, 36, 0.32);
}
.config-editor-panel {
  box-sizing: border-box;
  width: min(460px, 100%);
  max-height: 85vh;
  overflow-y: auto;
  display: grid;
  gap: 12px;
  padding: 18px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  color: var(--fg);
}
.config-editor-panel:has(.var-table) { width: min(600px, 100%); }
.config-editor-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  min-width: 0;
  gap: 12px;
}
.config-editor-title {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
  font-size: 15px;
  font-weight: 600;
}
.config-editor-copy { margin: 0; overflow-wrap: anywhere; font-size: 12px; color: var(--muted); }
.config-editor-error {
  margin: 0;
  font-size: 12px;
  color: var(--danger, #b42318);
}
.config-editor-error[hidden] { display: none; }
.config-editor-fields { display: grid; min-width: 0; gap: 12px; }
.config-editor-actions { display: flex; justify-content: flex-end; }
.config-editor-header .config-editor-button { flex: 0 0 auto; }
.config-editor-button {
  box-sizing: border-box;
  min-width: 36px;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font: inherit;
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
}
.config-editor-button--primary {
  background: var(--accent);
  color: var(--on-accent, #fff);
  border-color: var(--accent);
}
.config-editor-button[aria-disabled="true"] {
  cursor: wait;
  opacity: 0.72;
}
.config-editor-panel .var-row { display: grid; gap: 4px; }
.config-editor-panel .var-row-inline { display: block; }
.config-editor-panel .var-row > label,
.config-editor-panel .var-multi-label {
  font-size: 12px; font-weight: 600; color: var(--fg);
}
.config-editor-panel .var-row-inline > label {
  display: flex; align-items: center; min-height: 36px; gap: 7px; font-weight: 500;
}
.config-editor-panel .var-help { margin: 0; font-size: 11px; line-height: 1.4; color: var(--muted); }
.config-editor-panel .var-optional {
  margin-left: 6px; font-size: 10px; font-weight: 500; color: var(--muted);
  text-transform: uppercase; letter-spacing: 0.04em;
}
.config-editor-panel .var-row input[type="text"],
.config-editor-panel .var-row input[type="number"],
.config-editor-panel .var-row input[type="password"],
.config-editor-panel .var-row input[type="date"],
.config-editor-panel .var-row input[type="datetime-local"],
.config-editor-panel .var-row select,
.config-editor-panel .var-row > textarea {
  box-sizing: border-box; width: 100%; min-height: 36px; border: 1px solid var(--border);
  border-radius: 6px; padding: 7px 9px; background: var(--surface); color: var(--fg); font: inherit;
}
.config-editor-panel .var-row > textarea { resize: vertical; }
.config-editor-panel .var-row input:focus,
.config-editor-panel .var-row select:focus,
.config-editor-panel .var-row > textarea:focus { outline: none; border-color: var(--accent); }
.config-editor-panel .var-multi-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 6px;
}
/* D-314 — short choices (weekdays) take narrow columns: a week is one or two rows. */
.config-editor-panel .var-multi-grid--compact { grid-template-columns: repeat(auto-fill, minmax(64px, 1fr)); }
.config-editor-panel .var-multi-opt { display: flex; align-items: center; min-height: 36px; gap: 6px; font-size: 12px; color: var(--fg); }
.config-editor-panel .ref-picker-input {
  min-height: 36px;
  padding-right: 40px;
}
.config-editor-panel .ref-picker-clear {
  right: 0;
  width: 36px;
  height: 36px;
}
.config-editor-panel .ref-picker-option {
  box-sizing: border-box;
  min-height: 36px;
  justify-content: center;
}
.config-editor-panel .var-file-refs-btn {
  width: 36px;
  height: 36px;
}
/* D-315 — a template setting's own actions: open it, duplicate it to edit. */
.config-editor-panel .var-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.config-editor-panel .var-actions [hidden] { display: none; }
/* D-319 — the switch-on form: the dish's name, what starts it, a schedule.
   D-320 — and which connection the dish uses. */
/* D-410 slice 4a — where an AI automation's AI runs, and where that sends customers' emails. */
.config-editor-panel .config-editor-ai-model-note { margin: 0; overflow-wrap: anywhere; font-size: 12px; color: var(--fg-muted); }
.config-editor-panel .config-editor-name,
.config-editor-panel .config-editor-ai-model,
.config-editor-panel .config-editor-connection,
.config-editor-panel .config-editor-schedule { display: grid; gap: 4px; font-size: 12px; font-weight: 600; color: var(--fg); }
.config-editor-panel .config-editor-name input,
.config-editor-panel .config-editor-ai-model select,
.config-editor-panel .config-editor-connection select,
.config-editor-panel .config-editor-schedule select {
  box-sizing: border-box; width: 100%; min-height: 36px; border: 1px solid var(--border);
  border-radius: 6px; padding: 7px 9px; background: var(--surface); color: var(--fg); font: inherit; font-weight: 400;
}
.config-editor-panel .config-editor-name input:focus,
.config-editor-panel .config-editor-ai-model select:focus,
.config-editor-panel .config-editor-connection select:focus,
.config-editor-panel .config-editor-schedule select:focus { outline: none; border-color: var(--accent); }
/* D-410 part 5a — what a lead needs: the form's own boxes, under the pick that lets a case be sales. */
.config-editor-panel .config-editor-lead-needs { margin: 0; padding: 0; border: 0; min-width: 0; display: grid; gap: 4px; }
.config-editor-panel .config-editor-lead-needs[hidden] { display: none; }
.config-editor-panel .config-editor-lead-needs legend { padding: 0; margin-bottom: 4px; font-size: 12px; font-weight: 600; color: var(--fg); }
/* D-410 part 5b — with it: where its leads go, a CRM's question, and the largest discount it offers, spaced as the
   form's other rows are. */
.config-editor-panel .config-editor-sales { display: grid; gap: 12px; min-width: 0; }
.config-editor-panel .config-editor-sales[hidden] { display: none; }
.config-editor-panel .config-editor-discount { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font-weight: 400; }
.config-editor-panel .config-editor-discount input {
  box-sizing: border-box; width: 6rem; max-width: 100%; min-height: 36px; border: 1px solid var(--border);
  border-radius: 6px; padding: 7px 9px; background: var(--surface); color: var(--fg); font: inherit;
}
.config-editor-panel .config-editor-discount input:focus { outline: none; border-color: var(--accent); }
.config-editor-panel .config-editor-discount input[aria-invalid="true"] { border-color: var(--danger); }
/* Native WebKit menus need height rather than min-height. */
.config-editor-panel select:not([multiple]) { height: 44px; }
.config-editor-panel .config-editor-lead { margin: 0; overflow-wrap: anywhere; font-size: 13px; color: var(--fg); }
.config-editor-body { display: contents; }
@media ${COMPACT_DESKTOP_MEDIA} {
  .config-editor-panel--compact {
    width: min(600px, 100%);
    grid-template-rows: auto minmax(0, 1fr) auto;
    overflow: hidden;
  }
  .config-editor-panel--compact > .config-editor-header { align-items: center; }
  .config-editor-panel--compact > .config-editor-body {
    display: grid;
    align-content: start;
    gap: 12px;
    min-width: 0;
    min-height: 0;
    overflow: auto;
    overscroll-behavior-y: contain;
  }
  .config-editor-panel--compact .config-editor-fields {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
  .config-editor-panel--compact .config-editor-fields > :not(.var-row:has(> ${SINGLE_VALUE_CONTROL})),
  .config-editor-panel--compact .config-editor-fields > :only-child {
    grid-column: 1 / -1;
  }
  .config-editor-panel--compact .var-row {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .config-editor-panel--compact .var-row > ${SINGLE_VALUE_CONTROL} {
    box-sizing: border-box;
    min-width: 0;
    min-height: 44px;
  }
}
@media ${COMPACT_DESKTOP_MEDIA} and (height < 560px) {
  .config-editor-panel--compact { padding: 8px 14px; gap: 6px; }
  .config-editor-panel--compact > .config-editor-body { gap: 6px; }
  .config-editor-panel--compact .config-editor-sales { gap: 6px; }
  .config-editor-panel--compact .config-editor-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
${FILE_REF_ARRAY_STYLES}
${TABLE_SETTING_STYLES}
${PROJECT_LIST_STYLES}`;

/** D-410 slice 4a — "Where its AI runs": nothing chosen to start with; with no choice to make, only the words. */
const aiModelRows = (aiModel: ConfigEditorOverlayOptions['aiModel']): string => {
  if (aiModel === undefined) return '';
  if (aiModel.choices.length === 0) {
    return `<p class="config-editor-ai-model-note" ${CONFIG_EDITOR_AI_MODEL_NOTE_ATTR}>${e(aiModel.empty)}</p>`;
  }
  return `<label class="config-editor-ai-model">Where its AI runs
      <select ${CONFIG_EDITOR_AI_MODEL_ATTR} required aria-required="true">
        <option value="" selected>Choose…</option>
        ${aiModel.choices.map((choice) => `<option value="${e(choice.value)}">${e(choice.label)}</option>`).join('')}
      </select></label>
    <p class="config-editor-ai-model-note" ${CONFIG_EDITOR_AI_MODEL_NOTE_ATTR}>${e(aiModel.note)}</p>`;
};

/** D-410 part 5a — "What it answers": the pick it starts on, saying what it does; under a pick that lets a case be
 *  sales, what a lead needs, at least one box always ticked. */
const aiPlaybookRows = (aiPlaybook: ConfigEditorOverlayOptions['aiPlaybook']): string => {
  if (aiPlaybook === undefined || aiPlaybook.picks.length === 0) return '';
  const start = aiPlaybook.picks.find((pick) => pick.value === aiPlaybook.start) ?? aiPlaybook.picks[0]!;
  const ticked = aiPlaybook.leadNeeds.filter((need) => need.ticked).length;
  return `<label class="config-editor-ai-model">What it answers
      <select ${CONFIG_EDITOR_AI_PLAYBOOK_ATTR}>
        ${aiPlaybook.picks.map((pick) => `<option value="${e(pick.value)}"${pick === start ? ' selected' : ''}>${e(pick.label)}</option>`).join('')}
      </select></label>
    <p class="config-editor-ai-model-note" ${CONFIG_EDITOR_AI_PLAYBOOK_NOTE_ATTR}>${e(start.does)}</p>
    <fieldset class="config-editor-lead-needs" ${CONFIG_EDITOR_LEAD_NEEDS_ATTR}${aiPlaybook.leadPicks.includes(start.value) ? '' : ' hidden'}>
      <legend>A lead needs</legend>
      <div class="var-multi-grid">
        ${aiPlaybook.leadNeeds.map((need) => `<label class="var-multi-opt"><input type="checkbox" ${CONFIG_EDITOR_LEAD_NEED_ATTR}="${e(need.value)}"${need.ticked ? ' checked' : ''}${need.ticked && ticked === 1 ? ' disabled' : ''}>
          <span>${e(need.label)}</span></label>`).join('')}
      </div>
      <p class="config-editor-ai-model-note">${e(aiPlaybook.leadNote)}</p>
    </fieldset>
    ${aiSalesRows(aiPlaybook, aiPlaybook.leadPicks.includes(start.value))}`;
};

/** D-410 part 5b — with what a lead needs, as the Automation page asks them: where its leads go, starting on the first
 *  (a task in Recued), a CRM asking whether it emails new leads, unanswered; and the largest discount it offers, none to
 *  start. */
const aiSalesRows = (aiPlaybook: NonNullable<ConfigEditorOverlayOptions['aiPlaybook']>, shown: boolean): string => {
  const places = aiPlaybook.leadCrm ?? [];
  const discount = aiPlaybook.discount;
  const first = places[0];
  if (first === undefined && discount === undefined) return '';
  const leadCrm = first === undefined ? '' : `<label class="config-editor-ai-model">Where its leads go
        <select ${CONFIG_EDITOR_LEAD_CRM_ATTR}>
          ${places.map((place) => `<option value="${e(place.value)}"${place === first ? ' selected' : ''}>${e(place.label)}</option>`).join('')}
        </select></label>
      <p class="config-editor-ai-model-note" ${CONFIG_EDITOR_LEAD_CRM_NOTE_ATTR}>${e(first.note)}</p>
      <fieldset class="config-editor-lead-needs" ${CONFIG_EDITOR_LEAD_EMAILS_ATTR}${first.emails === undefined ? ' hidden' : ''}>
        <legend ${CONFIG_EDITOR_LEAD_EMAILS_QUESTION_ATTR}>${e(first.emails?.question ?? '')}</legend>
        <div class="var-multi-grid">
          ${(['yes', 'no'] as const).map((answer) => `<label class="var-multi-opt"><input type="radio" name="config-editor-lead-emails" ${CONFIG_EDITOR_LEAD_EMAILS_ANSWER_ATTR} value="${answer}">
            <span>${answer === 'yes' ? 'Yes' : 'No'}</span></label>`).join('')}
        </div>
        <p class="config-editor-ai-model-note" ${CONFIG_EDITOR_LEAD_EMAILS_NOTE_ATTR}>${e(first.emails?.note ?? '')}</p>
      </fieldset>`;
  const limit = discount === undefined ? '' : `<label class="config-editor-ai-model">Largest discount it offers
        <span class="config-editor-discount"><input type="text" inputmode="decimal" autocomplete="off" ${CONFIG_EDITOR_DISCOUNT_ATTR}
          placeholder="None" aria-label="The largest discount it offers, in percent of your listed prices"
          aria-describedby="config-editor-discount-note">
          <span aria-hidden="true">% off your listed prices</span></span></label>
      <p class="config-editor-ai-model-note" id="config-editor-discount-note" ${CONFIG_EDITOR_DISCOUNT_NOTE_ATTR}>${e(discount.note(undefined))}</p>`;
  return `<div class="config-editor-sales" ${CONFIG_EDITOR_SALES_ATTR}${shown ? '' : ' hidden'}>
      ${leadCrm}
      ${limit}
    </div>`;
};

const injectStyles = (doc: Document): void => {
  if (doc.head.querySelector(`style[${STYLES_MARKER}]`) !== null) return;
  const style = doc.createElement('style');
  style.setAttribute(STYLES_MARKER, '');
  style.textContent = `${CONFIG_EDITOR_STYLES}\n${REF_PICKER_STYLES}`;
  doc.head.appendChild(style);
};

/** D-319 — the first required setting left empty, said as the owner would
 *  fix it; `null` when every one is filled. Required is what the recipe
 *  DECLARES as asked for: a labelled setting not marked optional (a
 *  connection, a mail template), or one declared with no value (`null`). A
 *  plain default — `''`, `0` — is the recipe's own value and never blocks. A
 *  value not in the form's config is its declared default, as a run would
 *  take it. `filesLater`: a file may be left out (`ConfigEditorOverlayOptions`). */
export const requiredSettingProblem = (
  variables: Record<string, VariableDefault>,
  config: Record<string, unknown>,
  filesLater = false,
): string | null => {
  for (const [key, def] of Object.entries(variables)) {
    const asked = def === null || (isValidValueHint(def) && def.optional !== true);
    if (!asked || (filesLater && def !== null && (def as { type?: unknown }).type === 'file_ref')) continue;
    const shape = toWidgetShape(key, def ?? { label: key, type: 'text' } as VariableDefault, config[key]);
    const value = Object.prototype.hasOwnProperty.call(config, key)
      ? config[key]
      : def !== null ? (def as { default?: unknown }).default : undefined;
    const problem = validateWidgetValue(shape, value ?? '');
    if (problem !== null) return `${shape.label}: ${problem}`;
  }
  return null;
};

/** What a failed confirm says. D-319 amendment (owner, 2026-10-11) — a dish the
 *  server will not arm without a setting, or a connection it can settle, is refused
 *  with what to fill or choose named (`dish_settings_missing`,
 *  `dish_connection_missing`); the form's generic copy would hide which. */
export const confirmFailureText = (cause: unknown, copy: string | undefined): string => {
  if (cause !== null && typeof cause === 'object'
    && ['dish_settings_missing', 'dish_connection_missing'].includes(String((cause as { code?: unknown }).code))
    && typeof (cause as { message?: unknown }).message === 'string') {
    return (cause as { message: string }).message;
  }
  return copy ?? 'Recued could not save that. What you typed is still here. Try again.';
};

// D-215 § 9e — `MISSING_FILE_PREFIX` / `fileRefDisplayLabel` moved to
// `variable-widgets.js`. The rule gained a second consumer
// (`file-ref-array.ts`, which this module imports), so a home here would be
// a cycle. NOT re-exported: the root barrel `export *`s both modules, and
// two stars offering one name is a trap worth not laying.

export interface ConfigEditorOverlayOptions {
  document: Document;
  /** Dialog heading (e.g. the recipe name). */
  title: string;
  /** Sub-heading line describing where the config applies. */
  copy?: string;
  /** Confirm-button label ("Save" / "Resume" / …). */
  confirmLabel: string;
  /** Pair simple fields on desktop and keep the actions outside the settings scroll area. */
  compactDesktop?: boolean;
  /** Busy label while an async confirmation is settling. */
  confirmingLabel?: string;
  /** Safe inline copy when an async confirmation rejects. */
  confirmFailureCopy?: string;
  /** The recipe's variable DEFINITIONS (drives the widgets). */
  variables: Record<string, VariableDefault>;
  /** Current overlay to pre-fill from + the base the edits accumulate onto. */
  currentOverlay: Record<string, unknown>;
  /** Optional owner-file inventory. Present upgrades `type:'file_ref'`
   * variables from a pasteable ref box to the shared name→id picker. */
  fileRefSearch?: RefPickerSearchCaller;
  /** Optional stored-record inventory, per ENTITY. Present upgrades
   *  `type:'record_ref'` variables from a raw-id text box to the shared
   *  name→id picker — the same two-step `fileRefSearch` uses.
   *
   *  ⚠ Keyed by entity because one form can reference more than one kind (a
   *  tenancy names a customer AND a unit), so a single caller would have to
   *  guess which inventory the box means. */
  recordRefSearch?: RecordRefVariableSearch;
  /** D-315 — the owner's mail templates. Present, a `mail_template` setting is
   *  a list of them with "Open it" and "Duplicate to edit"; absent, a text box.
   *  Opening one closes the editor: it leads away from it. */
  mailTemplates?: MailTemplateVariableCallers;
  /** The settings that name one of the owner's mailboxes or calendars
   *  (`ServerRecipeListEntry.mailbox_settings`), and their lists. Present, each
   *  is a list of the owner's mailboxes (or calendars), and one that must be
   *  set, set to nothing, starts on the only one that fits; absent, a text
   *  box. */
  mailboxes?: {
    readonly settings: ReadonlyArray<MailboxSetting>;
    readonly callers: MailboxVariableCallers;
  };
  /** D-402 slice H2b — the settings that name one of the owner's browsers
   *  (`ServerRecipeListEntry.browser_settings`), and the list of their paired browsers. Present, each
   *  is that list by name; absent, a text box. */
  browsers?: {
    readonly settings: ReadonlyArray<{ readonly key: string }>;
    readonly callers: BrowserVariableCallers;
  };
  /** The settings that hold one of the owner's projects, or several
   *  (`ServerRecipeListEntry.project_settings`), and the list of them. Present,
   *  each is chosen by title; absent, a text box for their ids. */
  projects?: {
    readonly settings: ReadonlyArray<ProjectSetting>;
    readonly callers: ProjectVariableCallers;
  };
  /** D-319 — ask for the dish's name. `required` refuses an empty one (a
   *  second dish of a recipe needs one to be told apart); otherwise an empty
   *  name is `''`. Absent ⇒ no name box. */
  name?: { readonly value: string; readonly required: boolean };
  /** D-319 — one sentence under the settings saying what will start it
   *  ("It starts when a parcel's state changes."). */
  lead?: string;
  /** D-319 — "Also on a schedule": the cadences offered, `No schedule` first.
   *  Absent or empty ⇒ not offered. */
  schedules?: ReadonlyArray<{ readonly label: string; readonly cron: string }>;
  /** D-319 — refuse to confirm while a required setting is empty (a
   *  connection, a mail template) — the dish would run without it. */
  requireSettings?: boolean;
  /** D-427 §3.5 — but a file may be left out, with no schedule chosen here: it is picked at each run, or arrives with what
   *  starts it. */
  filesLater?: boolean;
  /** D-320 §4 — the Connection lines (`connectionLines`): a choice per slot that
   *  offers one, and the settings the slots stand in for, which the form leaves
   *  out and never asks for (the pack holds the connection). Absent ⇒ no lines,
   *  every setting as before. */
  connections?: {
    readonly lines: ReadonlyArray<ConnectionLine>;
    readonly hidden: ReadonlySet<string>;
  };
  /** D-410 slice 4a — "Where its AI runs" for a dish of a recipe that declares an AI automation (ruling 14): a list
   *  the owner must choose from, with nothing chosen for them, and a note under it saying where the chosen one sends
   *  customers' emails (its `goesTo`) and then `note`. With no choices (no model set up), only `empty` shows and
   *  nothing is asked. Absent ⇒ not asked. */
  aiModel?: {
    readonly choices: ReadonlyArray<{ readonly value: string; readonly label: string; readonly goesTo: string }>;
    readonly note: string;
    readonly empty: string;
  };
  /** D-410 part 5a — "What it answers", asked after where its AI runs (§7.4): the playbook its cases follow, starting
   *  on `start`, each pick saying what it does; under a pick in `leadPicks` (a case can be sales), the readings a lead
   *  needs, those `ticked` ticked to start, the last one ticked kept ticked. Absent ⇒ not asked. */
  aiPlaybook?: {
    readonly picks: ReadonlyArray<{ readonly value: string; readonly label: string; readonly does: string }>;
    readonly start: string;
    readonly leadPicks: readonly string[];
    readonly leadNeeds: ReadonlyArray<{ readonly value: string; readonly label: string; readonly ticked: boolean }>;
    /** Under the boxes. */
    readonly leadNote: string;
    /** D-410 part 5b — where its leads go, asked under what a lead needs, starting on the first. Each says what Create
     *  the lead does there. One with `emails` is a CRM: its question needs a yes or a no before the form is done
     *  (`missing` says so), and it is sent as `lead_crm`; one without is where leads go when nothing is set, and sends
     *  nothing. Absent ⇒ not asked. */
    readonly leadCrm?: ReadonlyArray<{
      readonly value: string;
      readonly label: string;
      readonly note: string;
      readonly emails?: { readonly question: string; readonly note: string; readonly missing: string };
    }>;
    /** …and the largest discount it offers, blank for none: `read` takes what was typed (null: not a limit, which
     *  `invalid` says), and `note` says what a limit does. Absent ⇒ not asked. */
    readonly discount?: {
      readonly read: (typed: string) => { readonly limit: number | undefined } | null;
      readonly note: (limit: number | undefined) => string;
      readonly invalid: string;
    };
  };
  /** Fired on confirm with a snapshot of the collected config — and, for the
   *  D-319 switch-on form, the name given and the schedule chosen. A returned
   *  promise keeps the editor open, locked, and focus-owned until it settles. */
  onConfirm: (
    config: Record<string, unknown>,
    extras: {
      readonly name?: string;
      readonly cron?: string;
      /** D-320 — each Connection line's selection, by slot. */
      readonly connections?: Readonly<Record<string, string>>;
      /** D-410 slice 4a — where its AI runs, when the form asked and the owner chose. */
      readonly ai_model?: string;
      /** D-410 part 5a — what it answers, when the form asked; and what a lead needs, when that pick lets a case be
       *  sales. */
      readonly playbook?: string;
      readonly lead_needs?: readonly string[];
      /** D-410 part 5b — and, when that pick lets a case be sales: the CRM its leads go to, when one was picked, with
       *  the owner's answer to its question; and the largest discount it offers, when one was given. */
      readonly lead_crm?: { readonly create: string; readonly emails_new_leads: boolean };
      readonly discount_limit?: number;
    },
  ) => void | Promise<void>;
  /** Fired after the overlay detaches (any path) — host cleanup. */
  onClose?: () => void;
}

export interface ConfigEditorOverlayHandle {
  element: HTMLElement;
  /** True while an async confirmation has no terminal result yet. */
  hasInFlightWork(): boolean;
  /** Detach the overlay + release its trap. Idempotent. Fires `onClose`. */
  destroy: () => void;
}

/** Mount the editor over the current document. The host is responsible for
 *  any parent-modal trap juggling via `onClose`. */
export const wireConfigEditorOverlay = (
  opts: ConfigEditorOverlayOptions,
): ConfigEditorOverlayHandle => {
  const doc = opts.document;
  injectStyles(doc);

  // Pre-fill from the current overlay; edits accumulate here (touched
  // widgets only, read on input). Namespace widget `id`/`for` so they never
  // collide with a background copy of the same widgets (e.g. an Add form).
  const config: Record<string, unknown> = { ...opts.currentOverlay };
  // D-320 — the settings a Connection line stands in for are not the form's.
  const hidden = opts.connections?.hidden ?? new Set<string>();
  const asked: Record<string, VariableDefault> = Object.fromEntries(
    Object.entries(opts.variables).filter(([key]) => !hidden.has(key)),
  );
  const connectionRows = (opts.connections?.lines ?? []).map((line) => `<label class="config-editor-connection">${e(line.label)}
          <select ${CONFIG_EDITOR_CONNECTION_ATTR}="${e(line.slot)}">${line.options.map((option) =>
            `<option value="${e(option.value)}"${option.value === line.selected ? ' selected' : ''}>${e(option.label)}</option>`,
          ).join('')}</select></label>`).join('');
  const widgetRows = Object.keys(asked)
    .map((key) => {
      const def = asked[key];
      return def === undefined
        ? ''
        : renderVariableWidget(asProjectWidget(asBrowserWidget(
          asMailboxWidget(toWidgetShape(key, def, config[key]), opts.mailboxes?.settings), opts.browsers?.settings),
        opts.projects?.settings), {
            fileRefPicker: opts.fileRefSearch !== undefined,
            recordRefPicker: opts.recordRefSearch !== undefined,
            mailTemplatePicker: opts.mailTemplates !== undefined,
            mailboxPicker: opts.mailboxes !== undefined,
            browserPicker: opts.browsers !== undefined,
            projectPicker: opts.projects !== undefined,
            tableEditor: true,
            idPrefix: 'cfg-edit-var',
          });
    })
    .join('');

  const overlay = doc.createElement('div');
  overlay.className = 'config-editor-overlay';
  const body = `
      ${opts.copy !== undefined ? `<p class="config-editor-copy">${e(opts.copy)}</p>` : ''}
      ${opts.name !== undefined ? `<label class="config-editor-name">Name
        <input type="text" ${CONFIG_EDITOR_NAME_ATTR} value="${e(opts.name.value)}" maxlength="120"
          autocomplete="off"${opts.name.required ? ' required aria-required="true"' : ''}></label>` : ''}
      <div class="config-editor-fields">${widgetRows}${connectionRows}</div>
      ${opts.lead !== undefined ? `<p class="config-editor-lead">${e(opts.lead)}</p>` : ''}
      ${aiModelRows(opts.aiModel)}
      ${aiPlaybookRows(opts.aiPlaybook)}
      ${opts.schedules !== undefined && opts.schedules.length > 0 ? `<label class="config-editor-schedule">Also on a schedule
        <select ${CONFIG_EDITOR_SCHEDULE_ATTR}>
          <option value="" selected>No schedule</option>
          ${opts.schedules.map((option) => `<option value="${e(option.cron)}">${e(option.label)}</option>`).join('')}
        </select></label>` : ''}
      <p class="config-editor-error" role="alert" hidden></p>`;
  overlay.innerHTML = `
    <section class="config-editor-panel${opts.compactDesktop ? ' config-editor-panel--compact' : ''}"
      role="dialog" aria-modal="true" tabindex="-1" aria-label="Edit config">
      <header class="config-editor-header">
        <h2 class="config-editor-title">${e(opts.title)}</h2>
        <button type="button" class="config-editor-button" ${ACTION_ATTR}="cancel">Close</button>
      </header>
      ${opts.compactDesktop ? `<div class="config-editor-body">${body}</div>` : body}
      <div class="config-editor-actions">
        <button type="button" class="config-editor-button config-editor-button--primary"
          ${ACTION_ATTR}="confirm">${e(opts.confirmLabel)}</button>
      </div>
    </section>`;

  let trap: FocusTrapHandle | null = null;
  const refPickers: RefPickerHandle[] = [];
  const fileRefArrays: FileRefArrayHandle[] = [];
  let mailTemplates: MailTemplateVariablesHandle | null = null;
  let mailboxes: MailboxVariablesHandle | null = null;
  let browsers: BrowserVariablesHandle | null = null;
  let projects: ProjectVariablesHandle | null = null;
  let destroyed = false;
  let confirming = false;

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    for (const picker of refPickers) picker.destroy();
    refPickers.length = 0;
    for (const list of fileRefArrays) list.destroy();
    fileRefArrays.length = 0;
    mailTemplates?.destroy();
    mailTemplates = null;
    mailboxes?.destroy();
    mailboxes = null;
    browsers?.destroy();
    browsers = null;
    projects?.destroy();
    projects = null;
    trap?.release();
    trap = null;
    overlay.remove();
    opts.onClose?.();
  };

  const onInput = (ev: Event): void => {
    if (confirming) return;
    const t = ev.target as HTMLElement | null;
    const key = t?.dataset.varKey;
    if (t !== null && key !== undefined && key.length > 0) {
      config[key] = readWidgetValue(t);
    }
  };
  overlay.addEventListener('input', onInput);
  overlay.addEventListener('change', onInput);
  // D-410 slice 4a — the note says where the chosen model sends customers' emails.
  overlay.addEventListener('change', (ev) => {
    const target = ev.target as (HTMLSelectElement & { hasAttribute?: (name: string) => boolean }) | null;
    if (opts.aiModel === undefined || target?.hasAttribute?.(CONFIG_EDITOR_AI_MODEL_ATTR) !== true) return;
    const note = queryOverlay<HTMLElement>(`[${CONFIG_EDITOR_AI_MODEL_NOTE_ATTR}]`);
    const choice = opts.aiModel.choices.find((candidate) => candidate.value === target.value);
    if (note !== null) note.textContent = choice !== undefined ? `${choice.goesTo} ${opts.aiModel.note}` : opts.aiModel.note;
  });
  // D-410 part 5a — the note says what the pick does, what a lead needs shows once a case can be sales, and the last
  // box ticked stays ticked.
  const leadNeedBoxes = (): HTMLInputElement[] => typeof overlay.querySelectorAll === 'function'
    ? Array.from(overlay.querySelectorAll<HTMLInputElement>(`[${CONFIG_EDITOR_LEAD_NEED_ATTR}]`))
    : [];
  // D-410 part 5b — a CRM's two answers.
  const leadEmailsAnswers = (): HTMLInputElement[] => typeof overlay.querySelectorAll === 'function'
    ? Array.from(overlay.querySelectorAll<HTMLInputElement>(`[${CONFIG_EDITOR_LEAD_EMAILS_ANSWER_ATTR}]`))
    : [];
  // …and a problem the owner has just put right (a CRM's question answered, or that CRM left; a limit given that is
  // one; either, by a pick that makes no lead) goes at once: kept until the next Switch on, it said the limit was wrong
  // under a note saying what that limit does.
  const clearProblem = (problems: ReadonlyArray<string | undefined>): void => {
    if (error === null || error.hidden || !problems.includes(error.textContent ?? '')) return;
    error.hidden = true;
    error.textContent = '';
  };
  const leadEmailsProblems = (): Array<string | undefined> =>
    (opts.aiPlaybook?.leadCrm ?? []).map((place) => place.emails?.missing);
  overlay.addEventListener('change', (ev) => {
    const aiPlaybook = opts.aiPlaybook;
    const target = ev.target as (HTMLInputElement & {
      hasAttribute?: (name: string) => boolean;
      setAttribute?: (name: string, value: string) => void;
      removeAttribute?: (name: string) => void;
    }) | null;
    if (aiPlaybook === undefined || target === null) return;
    if (target.hasAttribute?.(CONFIG_EDITOR_AI_PLAYBOOK_ATTR) === true) {
      const note = queryOverlay<HTMLElement>(`[${CONFIG_EDITOR_AI_PLAYBOOK_NOTE_ATTR}]`);
      if (note !== null) note.textContent = aiPlaybook.picks.find((pick) => pick.value === target.value)?.does ?? '';
      const needs = queryOverlay<HTMLElement>(`[${CONFIG_EDITOR_LEAD_NEEDS_ATTR}]`);
      if (needs !== null) needs.hidden = !aiPlaybook.leadPicks.includes(target.value);
      const sales = queryOverlay<HTMLElement>(`[${CONFIG_EDITOR_SALES_ATTR}]`);
      if (sales !== null) sales.hidden = !aiPlaybook.leadPicks.includes(target.value);
      if (!aiPlaybook.leadPicks.includes(target.value)) clearProblem([...leadEmailsProblems(), aiPlaybook.discount?.invalid]);
      return;
    }
    // D-410 part 5b — the note says what Create the lead does where its leads go, and a CRM asks its question,
    // unanswered again: an answer is about one CRM.
    if (target.hasAttribute?.(CONFIG_EDITOR_LEAD_CRM_ATTR) === true) {
      const place = aiPlaybook.leadCrm?.find((candidate) => candidate.value === target.value);
      const note = queryOverlay<HTMLElement>(`[${CONFIG_EDITOR_LEAD_CRM_NOTE_ATTR}]`);
      if (note !== null) note.textContent = place?.note ?? '';
      const question = queryOverlay<HTMLElement>(`[${CONFIG_EDITOR_LEAD_EMAILS_ATTR}]`);
      if (question !== null) question.hidden = place?.emails === undefined;
      const legend = queryOverlay<HTMLElement>(`[${CONFIG_EDITOR_LEAD_EMAILS_QUESTION_ATTR}]`);
      if (legend !== null) legend.textContent = place?.emails?.question ?? '';
      const emailsNote = queryOverlay<HTMLElement>(`[${CONFIG_EDITOR_LEAD_EMAILS_NOTE_ATTR}]`);
      if (emailsNote !== null) emailsNote.textContent = place?.emails?.note ?? '';
      for (const answer of leadEmailsAnswers()) answer.checked = false;
      clearProblem(leadEmailsProblems());
      return;
    }
    if (target.hasAttribute?.(CONFIG_EDITOR_LEAD_EMAILS_ANSWER_ATTR) === true) {
      clearProblem(leadEmailsProblems());
      return;
    }
    // …and the discount's note says what the limit given does, or, for one that is not a limit, what a limit is.
    if (target.hasAttribute?.(CONFIG_EDITOR_DISCOUNT_ATTR) === true) {
      const discount = aiPlaybook.discount;
      if (discount === undefined) return;
      const read = discount.read(target.value);
      const note = queryOverlay<HTMLElement>(`[${CONFIG_EDITOR_DISCOUNT_NOTE_ATTR}]`);
      if (note !== null) note.textContent = read === null ? discount.invalid : discount.note(read.limit);
      if (read === null) {
        target.setAttribute?.('aria-invalid', 'true');
      } else {
        target.removeAttribute?.('aria-invalid');
        clearProblem([discount.invalid]);
      }
      return;
    }
    if (target.hasAttribute?.(CONFIG_EDITOR_LEAD_NEED_ATTR) !== true) return;
    const boxes = leadNeedBoxes();
    const ticked = boxes.filter((box) => box.checked).length;
    for (const box of boxes) box.disabled = ticked === 1 && box.checked;
  });

  // Some route unit rigs deliberately provide a minimal DOM without selector
  // APIs. Synchronous confirms still work there; ownership controls activate
  // in real DOM hosts where the rendered elements can be addressed.
  const queryOverlay = <T extends Element>(selector: string): T | null =>
    typeof overlay.querySelector === 'function'
      ? overlay.querySelector<T>(selector)
      : null;
  const panel = queryOverlay<HTMLElement>('.config-editor-panel');
  const fields = queryOverlay<HTMLElement>('.config-editor-fields');
  const confirmButton = queryOverlay<HTMLButtonElement>(
    `[${ACTION_ATTR}="confirm"]`,
  );
  const closeButton = queryOverlay<HTMLButtonElement>(
    `[${ACTION_ATTR}="cancel"]`,
  );
  const error = queryOverlay<HTMLElement>('.config-editor-error');
  type LockableControl =
    | HTMLButtonElement
    | HTMLInputElement
    | HTMLSelectElement
    | HTMLTextAreaElement;
  const priorDisabled = new Map<LockableControl, boolean>();

  const setConfirming = (next: boolean): void => {
    confirming = next;
    if (next) {
      panel?.setAttribute('aria-busy', 'true');
      for (const control of Array.from(
        fields?.querySelectorAll<LockableControl>(
          'button, input, select, textarea',
        ) ?? [],
      )) {
        priorDisabled.set(control, control.disabled);
        control.disabled = true;
      }
      confirmButton?.setAttribute('aria-disabled', 'true');
      confirmButton?.setAttribute('aria-busy', 'true');
      closeButton?.setAttribute('aria-disabled', 'true');
      if (confirmButton !== null) {
        confirmButton.textContent =
          opts.confirmingLabel ?? `${opts.confirmLabel}…`;
      }
      return;
    }
    panel?.removeAttribute('aria-busy');
    for (const [control, disabled] of priorDisabled) {
      control.disabled = disabled;
    }
    priorDisabled.clear();
    confirmButton?.removeAttribute('aria-disabled');
    confirmButton?.removeAttribute('aria-busy');
    closeButton?.removeAttribute('aria-disabled');
    if (confirmButton !== null) confirmButton.textContent = opts.confirmLabel;
  };

  const showError = (message: string): void => {
    if (error === null) return;
    error.hidden = false;
    error.textContent = message;
    if (opts.compactDesktop && doc.defaultView?.matchMedia?.(COMPACT_DESKTOP_MEDIA).matches) {
      error.scrollIntoView({ block: 'nearest' });
    }
  };

  const showConfirmFailure = (cause?: unknown): void => {
    if (destroyed) return;
    const active = doc.activeElement;
    setConfirming(false);
    // D-410 ruling 17 — a save the owner cancelled (the warning before a change an AI automation's records would start
    // a recipe through): nothing failed and nothing was saved, so the form stays as it was, with nothing to say.
    if (cause === null || typeof cause !== 'object' || (cause as { code?: unknown }).code !== 'aborted') {
      showError(confirmFailureText(cause, opts.confirmFailureCopy));
    }
    if (active === confirmButton) {
      confirmButton?.focus({ preventScroll: true });
    }
  };

  const confirm = async (): Promise<void> => {
    if (confirming) return;
    if (error !== null) {
      error.hidden = true;
      error.textContent = '';
    }
    // D-314 — a required list with every box unticked is not saved: dropped, its
    // default would come back ticked; kept, the recipe would get no days. Nor is a
    // needed number whose box is empty.
    const emptyProblem = unansweredSetting(asked, config, overlay)?.text;
    const tableProblem = tables.problem();
    // D-319 — a dish without a required setting would run without it.
    const cron = queryOverlay<HTMLSelectElement>(`[${CONFIG_EDITOR_SCHEDULE_ATTR}]`)?.value ?? '';
    const settingProblem = opts.requireSettings === true
      ? requiredSettingProblem(asked, config, opts.filesLater === true && cron === '') : null;
    const nameBox = queryOverlay<HTMLInputElement>(`[${CONFIG_EDITOR_NAME_ATTR}]`);
    const name = nameBox?.value.trim() ?? opts.name?.value.trim() ?? '';
    const nameProblem = opts.name?.required === true && name === '' ? 'Give it a name to tell it apart.' : null;
    // D-410 slice 4a — nothing is chosen for the owner: with a choice to make, it must be made (ruling 14). A host
    // with no DOM to read has nothing chosen either.
    const aiModel = opts.aiModel !== undefined && opts.aiModel.choices.length > 0
      ? queryOverlay<HTMLSelectElement>(`[${CONFIG_EDITOR_AI_MODEL_ATTR}]`)?.value ?? ''
      : undefined;
    const aiModelProblem = aiModel === '' ? "Choose where its AI runs: customers' emails go to it." : null;
    // D-410 part 5a — what it answers, and, when a case can be sales, what a lead needs. A host with no DOM to read
    // keeps what the form started on.
    const aiPlaybook = opts.aiPlaybook !== undefined && opts.aiPlaybook.picks.length > 0 ? opts.aiPlaybook : undefined;
    const playbook = aiPlaybook === undefined
      ? undefined
      : queryOverlay<HTMLSelectElement>(`[${CONFIG_EDITOR_AI_PLAYBOOK_ATTR}]`)?.value ?? aiPlaybook.start;
    const boxes = leadNeedBoxes();
    const leadNeeds = aiPlaybook === undefined || playbook === undefined || !aiPlaybook.leadPicks.includes(playbook)
      ? undefined
      : boxes.length > 0
        ? boxes.filter((box) => box.checked).map((box) => box.getAttribute(CONFIG_EDITOR_LEAD_NEED_ATTR) ?? '')
        : aiPlaybook.leadNeeds.filter((need) => need.ticked).map((need) => need.value);
    const leadProblem = leadNeeds?.length === 0 ? 'Tick at least one thing a lead needs.' : null;
    // D-410 part 5b — and then where its leads go, a CRM's answer, and the largest discount it offers: only what is not
    // where the form started (the first place, no discount). A host with no DOM to read keeps that.
    const sales = aiPlaybook !== undefined && playbook !== undefined && aiPlaybook.leadPicks.includes(playbook)
      ? aiPlaybook
      : undefined;
    const places = sales?.leadCrm ?? [];
    const placeValue = places.length === 0
      ? undefined
      : queryOverlay<HTMLSelectElement>(`[${CONFIG_EDITOR_LEAD_CRM_ATTR}]`)?.value ?? places[0]!.value;
    const place = places.find((candidate) => candidate.value === placeValue);
    const emailsAnswer = place?.emails === undefined
      ? undefined
      : leadEmailsAnswers().find((answer) => answer.checked)?.value;
    const leadCrmProblem = place?.emails !== undefined && emailsAnswer !== 'yes' && emailsAnswer !== 'no'
      ? place.emails.missing
      : null;
    const discountRead = sales?.discount === undefined
      ? { limit: undefined }
      : sales.discount.read(queryOverlay<HTMLInputElement>(`[${CONFIG_EDITOR_DISCOUNT_ATTR}]`)?.value ?? '');
    const discountProblem = discountRead === null ? sales?.discount?.invalid ?? null : null;
    const problem = emptyProblem ?? tableProblem ?? nameProblem ?? aiModelProblem ?? leadProblem ?? leadCrmProblem
      ?? discountProblem ?? settingProblem;
    if (problem !== null) {
      showError(problem);
      return;
    }
    let outcome: void | Promise<void>;
    try {
      // D-320 — each line's selection; a host with no DOM to read keeps its start.
      const connections = opts.connections === undefined
        ? undefined
        : Object.fromEntries(opts.connections.lines.map((line) => [
          line.slot,
          queryOverlay<HTMLSelectElement>(`[${CONFIG_EDITOR_CONNECTION_ATTR}="${line.slot}"]`)?.value ?? line.selected,
        ]));
      outcome = opts.onConfirm(settingsToSend(asked, config), {
        ...(opts.name !== undefined ? { name } : {}),
        ...(cron !== '' ? { cron } : {}),
        ...(connections !== undefined ? { connections } : {}),
        ...(aiModel !== undefined && aiModel !== '' ? { ai_model: aiModel } : {}),
        ...(playbook !== undefined ? { playbook } : {}),
        ...(leadNeeds !== undefined ? { lead_needs: leadNeeds } : {}),
        ...(place?.emails !== undefined && (emailsAnswer === 'yes' || emailsAnswer === 'no')
          ? { lead_crm: { create: place.value, emails_new_leads: emailsAnswer === 'yes' } }
          : {}),
        ...(discountRead?.limit !== undefined ? { discount_limit: discountRead.limit } : {}),
      });
    } catch (cause) {
      showConfirmFailure(cause);
      return;
    }
    if (
      outcome === undefined
      || typeof (outcome as PromiseLike<void>).then !== 'function'
    ) {
      destroy();
      return;
    }
    setConfirming(true);
    try {
      await outcome;
      destroy();
    } catch (cause) {
      showConfirmFailure(cause);
    }
  };

  overlay.addEventListener('click', (ev) => {
    const actor = (ev.target as (Element & {
      closest?: (s: string) => Element | null;
    }) | null)?.closest?.(`[${ACTION_ATTR}]`);
    const action = actor?.getAttribute(ACTION_ATTR);
    if (action === 'cancel') {
      if (confirming) return;
      destroy();
      return;
    }
    if (action === 'confirm') {
      void confirm();
    }
  });
  // Escape closes only this overlay — stop it before it reaches a parent
  // modal's document-level keydown.
  overlay.addEventListener('keydown', (ev) => {
    const event = ev as KeyboardEvent;
    if (event.key !== 'Escape') return;
    ev.stopPropagation();
    if (event.isComposing) return;
    if (!confirming) destroy();
  });

  doc.body.appendChild(overlay);

  const tables = wireTableSettings(overlay, {
    variables: asked,
    values: config,
    idPrefix: 'cfg-edit-var',
    onChange: (key, value) => { config[key] = value; },
  });

  if (opts.mailTemplates !== undefined) {
    const callers = opts.mailTemplates;
    mailTemplates = wireMailTemplateVariables(overlay, {
      callers: {
        ...callers,
        ...(callers.open !== undefined
          ? { open: (template_id: string) => { destroy(); callers.open!(template_id); } }
          : {}),
      },
      onChange: (key, value) => { config[key] = value; },
    });
  }

  // A mailbox setting starts on the only mailbox that fits, and that is saved
  // with the form like a choice the owner made (`mailbox-variable.ts`).
  if (opts.mailboxes !== undefined) {
    mailboxes = wireMailboxVariables(overlay, {
      callers: opts.mailboxes.callers,
      onChange: (key, value) => { config[key] = value; },
    });
  }
  // D-402 slice H2b — a browser setting starts on the only paired browser, saved with the form.
  if (opts.browsers !== undefined) {
    browsers = wireBrowserVariables(overlay, {
      callers: opts.browsers.callers,
      onChange: (key, value) => { config[key] = value; },
    });
  }
  // A setting that must hold a project starts on the only one there is, saved with the form.
  if (opts.projects !== undefined) {
    projects = wireProjectVariables(overlay, {
      callers: opts.projects.callers,
      onChange: (key, value) => { config[key] = value; },
    });
  }

  // `record_ref` is independent of the owner's file inventory. Keep its one
  // upgrade path in the shared helper so a record-only host still gets a live
  // picker (and every host applies entity_filter + label hydration alike).
  if (opts.recordRefSearch !== undefined) {
    refPickers.push(...wireRecordRefVariables(overlay, {
      variables: opts.variables,
      values: config,
      idPrefix: 'cfg-edit-var',
      search: opts.recordRefSearch,
      onChange: (key, value) => { config[key] = value; },
    }));
  }

  // Upgrade file-ref rows only when the host can search the owner's file
  // inventory. The hidden `data-var-*` input remains the committed authority;
  // labels typed into the combobox never leak into config as fake refs.
  if (opts.fileRefSearch !== undefined && typeof overlay.querySelector === 'function') {
    const fileRefSearch = opts.fileRefSearch;
    for (const [key, def] of Object.entries(opts.variables)) {
      if (
        def === null
        || typeof def !== 'object'
        || Array.isArray(def)
        || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)
      ) continue;
      const hintType = (def as { type?: unknown }).type;

      // D-215 slice 5 residual — the ORDERED list row. Its own wire module:
      // the value is a sequence, so an append box plus reorder controls, not
      // one combobox. Dispatched on the DECLARED type, per § 4.6's rule that
      // the control follows the type and never the recipe.
      if (hintType === 'file_ref[]') {
        const list = wireFileRefArray(overlay, {
          key,
          label: String((def as { label?: unknown }).label ?? key),
          idPrefix: 'cfg-edit-var',
          search: fileRefSearch,
          initialIds: toFileRefIds(
            Object.prototype.hasOwnProperty.call(config, key)
              ? config[key]
              : (def as { default?: unknown }).default,
          ),
          onChange: (ids) => { config[key] = ids; },
        });
        if (list !== null) fileRefArrays.push(list);
        continue;
      }

      if (hintType !== 'file_ref') continue;
      const pickerId = fileRefVariablePickerId(key, 'cfg-edit-var');
      if (overlay.querySelector(`[data-ref-picker="${pickerId}"]`) === null) continue;
      const raw = Object.prototype.hasOwnProperty.call(config, key)
        ? config[key]
        : (def as { default?: unknown }).default;
      const initialValue = typeof raw === 'string' && raw.length > 0
        ? { id: raw, label: raw }
        : null;
      const hidden = overlay.querySelector(
        `[${FILE_REF_VARIABLE_ATTR}="${key}"] [data-var-key="${key}"][data-var-type="file_ref"]`,
      ) as HTMLInputElement | null;
      const picker = wireRefPicker(overlay, {
        search: opts.fileRefSearch,
        config: {
          pickerId,
          placeholder: 'Search files',
          ariaLabel: `Choose ${(def as { label?: unknown }).label ?? key}`,
          emptyText: 'No matching files.',
        },
        minChars: 0,
        initialValue,
        onChange: (selection) => {
          const value = selection?.id ?? '';
          config[key] = value;
          if (hidden !== null) hidden.value = value;
        },
      });
      refPickers.push(picker);

      // D-215 § 9e — a dish (or an auto-run row) can hold a `file_ref` whose
      // underlying `data.file` was deleted. Nothing refcounts that: the
      // eviction cascade's keepsets are `cache ∪ collection refs` and
      // `shared ∪ annotation refs` — a config overlay is NOT a reference
      // root. Until this, the stale id rendered as its own label, i.e. as an
      // ordinary (if ugly) value, so a broken argument looked fine right up
      // until the run failed.
      //
      // Resolve the current id against the owner's inventory and RELABEL it
      // when absent. `setValue` deliberately does not fire `onChange`, so
      // this never rewrites the committed value — a broken ref stays exactly
      // as stored and is merely SHOWN as broken. Best-effort: a failing
      // search leaves the raw id, which is the pre-existing rendering.
      if (initialValue !== null) {
        const storedId = initialValue.id;
        void Promise.resolve(opts.fileRefSearch(storedId))
          .then((result) => {
            picker.setValue({
              id: storedId,
              label: fileRefDisplayLabel(storedId, asRefPickerSearchPage(result).options),
            });
          })
          .catch(() => { /* leave the raw id — no worse than before */ });
      }
    }
  }

  trap = wireFocusTrap({
    document: doc,
    getContainer: () => overlay,
    initialFocus: false,
  });
  trap.focusInitial();

  return {
    element: overlay,
    hasInFlightWork: () => !destroyed && confirming,
    destroy,
  };
};
