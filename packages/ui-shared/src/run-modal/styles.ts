/** Shared Run | Schedule modal — CSS.
 *
 *  Injected once by the host (same pattern as `REF_PICKER_STYLES`). The
 *  overlay carries `data-recued-run-modal`; everything else is scoped
 *  under `.run-modal-*`. The `.var-*` block re-declares the variable-widget
 *  rules (the widgets render generic `var-row`/`var-help`/… class names)
 *  scoped to the modal panel, so the modal is self-contained — it does not
 *  depend on the recipes-route stylesheet being present.
 */

import {
  RUN_MODAL_ACTION_ATTR,
  RUN_MODAL_CONFIG_ATTR,
  RUN_MODAL_CONTEXT_ATTR,
  RUN_MODAL_FACTS_ATTR,
  RUN_MODAL_MISSED_POLICY_ATTR,
  RUN_MODAL_NEW_MISSED_POLICY_ATTR,
  RUN_MODAL_OVERLAY_ATTR,
  RUN_MODAL_PATTERN_ATTR,
  RUN_MODAL_REPEAT_ATTR,
  RUN_MODAL_RESULT_ATTR,
  RUN_MODAL_RESULT_SHORTCUT_ATTR,
  RUN_MODAL_SCHEDULE_SECONDARY_ATTR,
  RUN_MODAL_SERVER_TIME_ATTR,
  RUN_MODAL_TAB_ATTR,
} from './render.js';

const PAIRED_RUN_FIELDS = '.run-modal-fields:has(> .run-modal-compact-field + .run-modal-compact-field)';
const TABBED_RUN_MODAL = '.run-modal-panel:has(> .run-modal-tabs)';
const RULE_TABBED_RUN_MODAL = `.run-modal-panel:has(> .run-modal-tabs > :is([${RUN_MODAL_TAB_ATTR}="schedule"], [${RUN_MODAL_TAB_ATTR}="trigger"]))`;
const RULE_SCROLL = '.run-modal-scroll:has(> .run-modal-rule-editor)';
const SAVED_MISSED_POLICY = `[${RUN_MODAL_MISSED_POLICY_ATTR}]`;
const RECURRING_SCHEDULE_ROW = `.run-modal-rule-row:has(${SAVED_MISSED_POLICY})`;
const TRIGGER_RULE_LIST = '.run-modal-scroll[data-run-modal-scroll-tab="trigger"] > .run-modal-rule-list';
const TRIGGER_ROW_ACTIONS = `${TRIGGER_RULE_LIST} > .run-modal-rule-row > .run-modal-actions`;
const CONFIRM_RUN = `[${RUN_MODAL_ACTION_ATTR}="confirm-run"]`;
const VISIBLE_RESULT_SHORTCUT = `[${RUN_MODAL_RESULT_SHORTCUT_ATTR}]:not([hidden])`;
const VISIBLE_WARNING_SHORTCUT = `[${RUN_MODAL_ACTION_ATTR}="view-before-run"]:not([hidden])`;
const VISIBLE_RUN_SHORTCUT = `:is(${VISIBLE_RESULT_SHORTCUT}, ${VISIBLE_WARNING_SHORTCUT})`;
const VISIBLE_RULE_ERROR_SHORTCUT = `[${RUN_MODAL_ACTION_ATTR}="view-error"]:not([hidden])`;
const SCHEDULE_SECONDARY = `[${RUN_MODAL_SCHEDULE_SECONDARY_ATTR}]`;
const SCHEDULE_TIMING = '.run-modal-schedule-timing';
const SHORT_DESKTOP_RUN_MODAL_MEDIA = '(width > 1100px) and (180px <= height < 560px) and (hover: hover) and (pointer: fine)';
export const DESKTOP_RULE_EDITOR_MEDIA = '(width > 1100px) and (hover: hover) and (pointer: fine)';

export const RUN_MODAL_STYLES = `
[${RUN_MODAL_OVERLAY_ATTR}] {
  position: fixed;
  inset: 0;
  z-index: 140;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(24, 33, 36, .28);
}
.run-modal-panel {
  box-sizing: border-box;
  --run-modal-width: 720px;
  width: min(var(--run-modal-frame-width, var(--run-modal-width)), 100%);
  max-height: calc(100vh - 32px);
  max-height: calc(100dvh - 32px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  box-shadow: 0 24px 48px rgba(24, 33, 36, .18);
  padding: 14px;
}
.run-modal-header {
  flex-shrink: 0;
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 10px;
}
.run-modal-title {
  min-width: 0;
  max-width: 100%;
  margin: 0;
  font-size: 16px;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.run-modal-recipe-id {
  min-width: 0;
  font-size: 11px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.run-modal-recipe-id code {
  font: 11px/1.4 var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}
.run-modal-recipe-id > details {
  display: inline-block;
  margin-left: 6px;
}
.run-modal-recipe-id > details[open] {
  display: block;
  margin-left: 0;
}
.run-modal-recipe-id summary {
  width: fit-content;
  min-height: 24px;
  line-height: 24px;
  cursor: pointer;
}
@media (max-width: 520px), (pointer: coarse) {
  .run-modal-recipe-id summary {
    line-height: 44px;
  }
}
.run-modal-set {
  min-width: 0;
  font-size: 13px;
}
.run-modal-advanced > summary::before,
.run-modal-context-review > summary::before {
  content: '';
  margin-right: 8px;
  border: 4px solid transparent;
  border-left: 6px solid currentColor;
  border-right: 0;
}
.run-modal-advanced[open] > summary::before,
.run-modal-context-review[open] > summary::before {
  transform: rotate(90deg);
}
.run-modal-set ul {
  margin: 4px 0 8px;
  padding-left: 18px;
  overflow-wrap: anywhere;
}
.run-modal-close {
  flex: 0 0 auto;
  margin-left: auto;
}
.run-modal-tabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 12px;
}
.run-modal-tab {
  box-sizing: border-box;
  min-height: 36px;
  appearance: none;
  border: none;
  background: none;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
  padding: 8px 12px;
  margin-bottom: -1px;
  border-bottom: 2px solid transparent;
  cursor: pointer;
}
.run-modal-tab[data-active="true"] {
  color: var(--fg);
  border-bottom-color: var(--accent);
}
.run-modal-tab:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.run-modal-tabs { flex-shrink:0; }
.run-modal-scroll {
  --run-modal-scroll-padding: 12px;
  --run-modal-scroll-inset: 2px;
  display: grid;
  gap: 10px;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scroll-padding: var(--run-modal-scroll-padding);
  padding: var(--run-modal-scroll-inset);
  overflow-wrap: anywhere;
}
/* A list of choices hangs below its box: in a window as low as two boxes, only the first choice could be seen. */
@media (height >= 560px) {
  .run-modal-scroll:has(.ref-picker) { min-height: min(340px, 100dvh - 290px); align-content: start; }
}
.run-modal-rule-editor {
  display: grid;
  gap: 10px;
  grid-template-columns: minmax(0, 1fr);
}
${SCHEDULE_TIMING} { display: contents; }
.run-modal-footer { flex-shrink:0; padding-top:12px; border-top:1px solid var(--border); }
${SCHEDULE_SECONDARY} { display: contents; }
.run-modal-body {
  min-height:0;
  overflow:hidden;
  display:flex;
  flex-direction:column;
  min-width: 0;
  gap: 10px;
}
.run-modal-copy {
  font-size: 12px;
  font-weight: 600;
  color: var(--fg);
}
.run-modal-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
/* D-315 §5.1 — "A mail fact" on the Trigger tab. */
.run-modal-fact-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.run-modal-fact-form > label.run-modal-copy,
.run-modal-fact-when > label.run-modal-copy {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  min-width: 0;
}
.run-modal-fact-when {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: 8px;
}
/* A control inside its label would take the label's type. */
.run-modal-fact-form .run-modal-select {
  width: 100%;
  font-size: 13px;
  font-weight: 400;
}
.run-modal-fact-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin: 0;
  padding: 0;
  border: 0;
  font-size: 13px;
}
.run-modal-fact-fields legend {
  margin-bottom: 4px;
  padding: 0;
}
.run-modal-fact-fields label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.run-modal-button[aria-pressed="true"] {
  border-color: var(--accent);
  color: var(--accent);
}
.run-modal-meta {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
.run-modal-reason {
  margin: 4px 0 0;
  overflow-wrap: anywhere;
}
/* D-321 C2 — what would stop a run, said before it. */
.run-modal-before {
  margin-top: 4px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-subtle);
  padding: 9px;
  font-size: 12px;
}
/* D-321 P2 — a refused run's next step, and under a failed run's reason what
   its step needed. */
.run-modal-next {
  margin-top: 8px;
}
.run-modal-next-lead {
  margin: 0;
  color: var(--fg);
  overflow-wrap: anywhere;
}
.run-modal-next-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.run-modal-next-link {
  display: inline-flex;
  align-items: center;
  text-decoration: none;
}
.run-modal-button {
  box-sizing: border-box;
  appearance: none;
  min-width: 36px;
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.run-modal-button:disabled,
.run-modal-button[aria-disabled="true"] {
  cursor: not-allowed;
  opacity: 0.55;
}
.run-modal-button--primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
.run-modal-select {
  box-sizing: border-box;
  max-width: 100%;
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 9px;
  background: var(--surface);
  color: var(--fg);
  font: inherit;
}
/* Native WebKit menus ignore min-height; an explicit height keeps the
   existing arrow and gives every single-choice menu a usable target. */
.run-modal-panel select:not([multiple]) {
  height: 44px;
}
[${RUN_MODAL_OVERLAY_ATTR}] [${RUN_MODAL_CONFIG_ATTR}] {
  box-sizing: border-box;
  width: 100%;
  min-height: 140px;
  resize: vertical;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px;
  font: 12px/1.45 var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}
.run-modal-context-review > summary {
  box-sizing: border-box;
  min-height: 36px;
  display: flex;
  align-items: center;
  cursor: pointer;
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 6px;
}
[${RUN_MODAL_OVERLAY_ATTR}] [${RUN_MODAL_CONTEXT_ATTR}] {
  box-sizing: border-box;
  width: 100%;
  max-height: 180px;
  overflow: auto;
  margin: 0;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-subtle);
  padding: 8px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 12px/1.45 var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}
.run-modal-context-target {
  display: grid;
  gap: 3px;
}
.run-modal-context-target code {
  overflow-wrap: anywhere;
  font: 12px/1.45 var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}
.run-modal-fields {
  display: grid;
  gap: 12px;
  margin-bottom: 4px;
}
.run-modal-run-choices,
.run-modal-run-choices > div {
  display: contents;
}
.run-modal-target-warning {
  background: var(--warn-subtle);
  color: var(--warn);
  border: 1px solid var(--warn);
  border-radius: 6px;
  padding: 8px 10px;
  font-size: 13px;
}
.run-modal-advanced > summary {
  box-sizing: border-box;
  min-height: 36px;
  display: flex;
  align-items: center;
  cursor: pointer;
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 6px;
}
.run-modal-rule-list {
  list-style: none;
  min-width: 0;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
.run-modal-rule-row {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px 10px;
}
.run-modal-rule-row code {
  overflow-wrap: anywhere;
  font: 11px/1.4 var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}
.run-modal-rule-row > div {
  min-width: 0;
}
/* A long description wraps; the row's buttons stay on one line. */
.run-modal-rule-row > .run-modal-actions {
  flex: 0 0 auto;
}
.run-modal-ask {
  margin: 0;
  font-size: 12px;
  color: var(--danger, #b42318);
}
[${RUN_MODAL_OVERLAY_ATTR}] [${RUN_MODAL_RESULT_ATTR}] {
  margin-top: 4px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-subtle);
  padding: 9px;
  font-size: 12px;
  color: var(--muted);
}
[${RUN_MODAL_OVERLAY_ATTR}] [${RUN_MODAL_FACTS_ATTR}] {
  display: block;
  margin-top: 4px;
  color: var(--fg);
  font-variant-numeric: tabular-nums;
}
/* Variable-widget rules — the widgets emit generic class names; re-scope
   them to the modal panel so the modal is self-contained. */
.run-modal-panel .var-row {
  display: grid;
  gap: 4px;
}
.run-modal-panel .var-row-inline {
  display: block;
}
.run-modal-panel .var-row > label,
.run-modal-panel .var-multi-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--fg);
}
.run-modal-panel .var-row-inline > label {
  display: flex;
  align-items: center;
  min-height: 36px;
  gap: 7px;
  font-weight: 500;
}
.run-modal-panel .var-help {
  margin: 0;
  font-size: 11px;
  line-height: 1.4;
  color: var(--muted);
}
.run-modal-panel .var-optional {
  margin-left: 6px;
  font-size: 10px;
  font-weight: 500;
  color: var(--fg-subtle, var(--muted));
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.run-modal-panel .var-row input[type="text"],
.run-modal-panel .var-row input[type="number"],
.run-modal-panel .var-row input[type="password"],
.run-modal-panel .var-row input[type="date"],
.run-modal-panel .var-row input[type="datetime-local"],
.run-modal-panel .var-row select {
  box-sizing: border-box;
  width: 100%;
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 7px 9px;
  background: var(--surface);
  color: var(--fg);
  font: inherit;
}
.run-modal-panel .var-row input:focus,
.run-modal-panel .var-row select:focus {
  outline: none;
  border-color: var(--accent);
}
.run-modal-panel .var-multi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 6px;
}
/* D-314 — short choices (weekdays) take narrow columns, so a week is one or
 * two rows, not four rows of two. */
.run-modal-panel .var-multi-grid--compact {
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
}
.run-modal-panel .var-multi-opt {
  display: flex;
  align-items: center;
  min-height: 36px;
  gap: 6px;
  font-size: 12px;
  color: var(--fg);
}
.run-modal-actions > label.run-modal-copy {
  box-sizing: border-box;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
}
.run-modal-panel .ref-picker-input {
  min-height: 36px;
  padding-right: 40px;
}
.run-modal-panel .ref-picker-clear {
  right: 0;
  width: 36px;
  height: 36px;
}
.run-modal-panel .ref-picker-option {
  box-sizing: border-box;
  min-height: 36px;
  justify-content: center;
}
.run-modal-panel .var-file-refs-btn {
  width: 36px;
  height: 36px;
}
@media ${SHORT_DESKTOP_RUN_MODAL_MEDIA} {
  ${TABBED_RUN_MODAL} {
    display: grid;
    grid-template:
      "title    tabs    close"
      "identity tabs    close"
      "prefill  prefill prefill"
      "body     body    body" minmax(0, 1fr)
      / minmax(0, 1fr) max-content max-content;
    column-gap: 12px;
    padding: 10px 14px;
  }
  ${TABBED_RUN_MODAL} > .run-modal-header {
    display: contents;
  }
  ${TABBED_RUN_MODAL} .run-modal-title {
    grid-area: title;
    align-self: end;
  }
  ${TABBED_RUN_MODAL} .run-modal-recipe-id {
    grid-area: identity;
    align-self: start;
  }
  ${TABBED_RUN_MODAL} > .run-modal-tabs,
  ${TABBED_RUN_MODAL} .run-modal-close {
    align-self: center;
    margin: 0;
  }
  ${TABBED_RUN_MODAL} > .run-modal-tabs { grid-area: tabs; }
  ${TABBED_RUN_MODAL} .run-modal-close { grid-area: close; }
  ${TABBED_RUN_MODAL} > [data-recued-run-prefill-source] {
    grid-area: prefill;
    margin: 6px 0 0;
  }
  ${TABBED_RUN_MODAL} > .run-modal-body {
    grid-area: body;
    margin-top: 8px;
    gap: 6px;
  }
  ${TABBED_RUN_MODAL} .run-modal-scroll { --run-modal-scroll-padding: 6px; }
  ${TABBED_RUN_MODAL} .run-modal-footer { padding-top: 8px; }
}
@media ${DESKTOP_RULE_EDITOR_MEDIA} {
  .run-modal-panel:has(.run-modal-rule-editor) {
    --run-modal-width: 980px;
  }
  ${RULE_SCROLL} {
    grid-template-columns: minmax(0, 1.28fr) minmax(0, 1fr);
    align-items: start;
    column-gap: 24px;
  }
  ${RULE_SCROLL} > .run-modal-target-warning {
    grid-column: 1 / -1;
  }
  ${RECURRING_SCHEDULE_ROW} {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0 8px;
  }
  ${RECURRING_SCHEDULE_ROW} > div:first-child {
    display: contents;
  }
  ${RECURRING_SCHEDULE_ROW} > div:first-child > div {
    grid-column: 1 / -1;
    min-width: 0;
  }
  ${RECURRING_SCHEDULE_ROW} label:has(> ${SAVED_MISSED_POLICY}) {
    display: flex;
    grid-column: 1;
    min-width: 0;
    align-items: center;
    gap: 4px;
  }
  ${RECURRING_SCHEDULE_ROW} ${SAVED_MISSED_POLICY} {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  ${RECURRING_SCHEDULE_ROW} > .run-modal-actions {
    grid-column: 2;
    gap: 6px;
  }
  ${RECURRING_SCHEDULE_ROW} > .run-modal-actions > .run-modal-button {
    padding-inline: 8px;
  }
  ${TRIGGER_RULE_LIST}:has([${RUN_MODAL_ACTION_ATTR}="remove-trigger"]) {
    --run-modal-trigger-action-columns: 2;
  }
  ${TRIGGER_ROW_ACTIONS} {
    display: grid;
    grid-template-columns: repeat(var(--run-modal-trigger-action-columns, 1), 66px);
    gap: 6px;
  }
  ${TRIGGER_ROW_ACTIONS} > .run-modal-button {
    padding-inline: 8px;
    white-space: nowrap;
  }
  .run-modal-fact-when {
    grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
  }
  .run-modal-fact-when .run-modal-select {
    min-width: 0;
    height: 44px;
  }
  .run-modal-fact-when select {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .run-modal-rule-editor--sticky {
    position: sticky;
    inset-block-start: var(--run-modal-scroll-padding);
  }
  ${SCHEDULE_TIMING} {
    display: grid;
    min-width: 0;
    grid-template-columns: minmax(0, 1fr) auto min(45%, 176px);
    grid-template-rows: minmax(36px, auto) auto;
    align-items: center;
    gap: 4px 6px;
  }
  ${SCHEDULE_TIMING} > .run-modal-actions {
    display: contents;
  }
  ${SCHEDULE_TIMING} > label {
    grid-area: 1 / 1;
  }
  ${SCHEDULE_TIMING} label:has(> [${RUN_MODAL_REPEAT_ATTR}]) {
    grid-area: 1 / 2;
  }
  ${SCHEDULE_TIMING} > .run-modal-actions > .run-modal-select {
    grid-area: 2 / 1 / 3 / 3;
    height: 44px;
  }
  ${SCHEDULE_TIMING} label:has(> [${RUN_MODAL_NEW_MISSED_POLICY_ATTR}]) {
    grid-area: 1 / 3 / 3 / 4;
    min-width: 0;
    display: grid;
    grid-template-rows: subgrid;
    align-items: center;
  }
  ${SCHEDULE_TIMING} .run-modal-select {
    width: 100%;
    min-width: 0;
    font-size: 13px;
    font-weight: 400;
  }
  ${SCHEDULE_TIMING} select {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  ${SCHEDULE_TIMING} [${RUN_MODAL_NEW_MISSED_POLICY_ATTR}] {
    font-size: 12px;
    padding-inline: 8px;
  }
  ${SCHEDULE_TIMING} [${RUN_MODAL_SERVER_TIME_ATTR}] {
    grid-column: 1 / -1;
    margin: 0;
  }
  .run-modal-working-day-fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.7fr);
    align-items: start;
  }
  .run-modal-working-day-fields > div {
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
  .run-modal-working-day-fields .run-modal-select {
    width: 100%;
    min-width: 0;
  }
  .run-modal-working-day-calendar {
    grid-column: 1 / -1;
  }
  /* Keep long native option labels inside the calendar picker. */
  .run-modal-working-day-calendar > select {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  ${RULE_SCROLL} + .run-modal-footer > .run-modal-button--primary,
  ${RULE_SCROLL} + .run-modal-footer > ${VISIBLE_RULE_ERROR_SHORTCUT} {
    margin-inline-start: auto;
  }
  ${RULE_SCROLL} + .run-modal-footer > ${VISIBLE_RULE_ERROR_SHORTCUT} + .run-modal-button--primary {
    margin-inline-start: 0;
  }
  .run-modal-rule-editor [${RUN_MODAL_PATTERN_ATTR}] {
    width: 100%;
  }
  /* Keep the tab strip in place as the dialog content changes. */
  ${RULE_TABBED_RUN_MODAL} {
    --run-modal-frame-width: 980px;
    align-self: start;
  }
  ${RULE_TABBED_RUN_MODAL} > [data-recued-run-prefill-source] {
    order: 1;
  }
  ${RULE_TABBED_RUN_MODAL} > .run-modal-body {
    order: 2;
  }
  ${RULE_TABBED_RUN_MODAL} .run-modal-scroll[data-run-modal-scroll-tab="run"] {
    padding-inline-end: calc(var(--run-modal-scroll-inset) + var(--run-modal-frame-width) - var(--run-modal-width));
  }
  ${VISIBLE_RUN_SHORTCUT} {
    margin-inline-start: auto;
  }
  ${RULE_TABBED_RUN_MODAL} .run-modal-footer > ${CONFIRM_RUN} {
    margin-inline-start: auto;
  }
  ${RULE_TABBED_RUN_MODAL} .run-modal-footer > ${VISIBLE_RUN_SHORTCUT} + ${CONFIRM_RUN} {
    margin-inline-start: 0;
  }
  ${SCHEDULE_SECONDARY} > .run-modal-button:first-child {
    margin-inline-start: auto;
  }
  ${RULE_SCROLL} + .run-modal-footer > ${SCHEDULE_SECONDARY} ~ :is(${VISIBLE_RULE_ERROR_SHORTCUT}, .run-modal-button--primary) {
    margin-inline-start: 0;
  }
  .run-modal-run-choices,
  ${PAIRED_RUN_FIELDS} {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 16px;
  }
  .run-modal-run-choices {
    display: grid;
    align-items: end;
    row-gap: 10px;
  }
  .run-modal-run-choices > div {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    gap: 4px;
  }
  .run-modal-run-choices .run-modal-select {
    min-width: 0;
  }
  ${PAIRED_RUN_FIELDS} > * {
    grid-column: 1 / -1;
    min-width: 0;
  }
  ${PAIRED_RUN_FIELDS} > .run-modal-compact-field {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-column: auto;
  }
  ${PAIRED_RUN_FIELDS} .run-modal-compact-field > .var-row {
    display: flex;
    flex-direction: column;
  }
  /* Align paired controls even when one label or help line wraps. */
  ${PAIRED_RUN_FIELDS} .run-modal-compact-field > .var-row > :is(input, select) {
    height: 44px;
    flex: none;
    margin-top: auto;
  }
  ${PAIRED_RUN_FIELDS} .run-modal-compact-field > .var-row > :is(input, select),
  ${PAIRED_RUN_FIELDS} .var-row > textarea {
    box-sizing: border-box;
    width: 100%;
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 7px 9px;
    background: var(--surface);
    color: var(--fg);
    font: inherit;
  }
  ${PAIRED_RUN_FIELDS} .run-modal-compact-field > .var-row > :is(input, select):focus {
    border-color: var(--accent);
  }
  ${PAIRED_RUN_FIELDS} .var-row > textarea {
    height: 140px;
    resize: vertical;
  }
}
@media (min-width: 1280px) and (min-height: 560px) and (hover: hover) and (pointer: fine) {
  .run-modal-panel:has(.run-modal-fields > .run-modal-compact-field + .run-modal-compact-field) {
    --run-modal-width: 920px;
  }
}
${VISIBLE_RESULT_SHORTCUT} {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
/* The button to what stands below the form comes after its load, so it never moves Run: behind it, or above on a phone. */
@media not all and ${DESKTOP_RULE_EDITOR_MEDIA} {
  .run-modal-footer > ${VISIBLE_RUN_SHORTCUT} {
    order: 1;
  }
}
@media (max-width: 520px) {
  .run-modal-header {
    align-items: flex-start;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px 10px;
  }
  .run-modal-title,
  .run-modal-recipe-id {
    grid-column: 1;
  }
  .run-modal-close {
    grid-column: 2;
    grid-row: 1 / span 2;
    margin-left: 0;
  }
  .run-modal-actions {
    min-width: 0;
  }
  .run-modal-actions > .run-modal-select {
    flex: 1 1 100%;
    min-width: 0;
  }
  .run-modal-rule-row {
    align-items: stretch;
    flex-direction: column;
  }
  .run-modal-footer > ${VISIBLE_RUN_SHORTCUT} {
    order: -1;
    flex: 1 1 100%;
  }
}
`;
