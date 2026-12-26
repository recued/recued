/** Scoped to individual run reviews. The inbox, run history and atomic
 * change sets share the base review components. */
export const RUN_REVIEW_STYLES = `
[data-recued-approval-review].run-review .approval-review-header { margin-bottom: 10px; }
[data-recued-approval-review].run-review .approval-review-summary {
  gap: 8px; background: var(--surface-subtle); padding: 12px 16px;
}
[data-recued-approval-review].run-review .approval-review-summary > [data-review-status] {
  padding: 3px 9px; justify-self: start; background: var(--surface);
  border-radius: 4px; font-size: 12px;
}
.run-undo-send:not([hidden]) {
  position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px;
  margin-bottom: 10px; padding: 8px 12px; border: 1px solid var(--accent);
  border-radius: var(--wc-radius-lg, 14px); background: var(--surface);
}
.run-undo-send [data-review-status] { font-size: 15px; font-weight: 650; font-variant-numeric: tabular-nums; }
.run-undo-send:not([hidden]) ~ * :is(input, button, summary, [tabindex], a) { scroll-margin-block-start: 84px; }
.run-review-facts {
  display: grid; gap: 8px 18px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 206px), 1fr));
  margin: 0; font-variant-numeric: tabular-nums;
}
.run-review-facts dt, .run-operation dt { color: var(--muted); font-size: 12px; font-weight: 550; }
.run-review-facts dd, .run-operation dd { margin: 0; min-width: 0; }
.run-review-facts dd + dd { font-size: 12px; color: var(--muted); }
.run-review-body { display: grid; align-items: start; grid-template-columns: minmax(0, 1fr); gap: 12px; }
.run-review-body > * { min-width: 0; }
.run-review-body .approval-review-content { margin-bottom: 0; grid-template-columns: minmax(0, 1fr); }
.run-review-body .approval-review-actions {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: stretch;
  gap: 10px 8px; padding: 16px; scroll-margin-block: 12px;
}
.run-review-body .approval-review-actions > * { min-width: 0; grid-column: 1 / -1; }
.run-review-body .approval-review-actions > .run-secondary { grid-column: auto; }
.run-review-body .approval-review-actions > p { color: var(--muted); }
.run-review-body .approval-review-actions > [data-selection-saved] { color: var(--accent); font-weight: 600; }
.run-selection { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.run-selection strong { font-size: 15px; letter-spacing: -.01em; }
.run-selection span { color: var(--muted); }
.run-selection .run-warning { flex: 1 0 100%; color: var(--danger); font-weight: 600; }
.run-feedback { display: grid; gap: 8px; grid-template-columns: minmax(0, 1fr); }
.run-feedback > button { justify-self: start; }
.run-feedback [role=status] { font-weight: 600; }
.run-feedback:has(button) { padding-bottom: 12px; border-bottom: 1px solid var(--border); }
.run-review-body .run-feedback button { justify-self: stretch; }
.run-review-shortcut { display: none; }
.run-action { border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 14px); background: var(--surface); min-width: 0; }
.run-operation {
  display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) auto;
  gap: 7px 12px; padding: 8px 16px 4px;
}
.run-operation > * { grid-column: 1 / -1; min-width: 0; }
.run-operation + .run-operation {
  border-top: 1px solid var(--border); padding-left: 44px;
  background: var(--surface-subtle); border-end-start-radius: inherit; border-end-end-radius: inherit;
}
.run-operation label {
  display: flex; align-items: center; min-height: var(--wc-control-h, 40px);
  gap: 10px; grid-column: 1; font-size: 15px; font-weight: 650;
}
.run-operation label:has(input:enabled) { cursor: pointer; }
.run-operation label span { min-width: 0; }
.run-operation [data-preapproval-risk] {
  grid-area: 1 / 2; font-size: 12px; color: var(--muted); font-weight: 550;
}
.run-operation :is([data-preapproval-risk=destructive], [data-preapproval-risk=admin]) { color: var(--danger); font-weight: 650; }
.run-inclusion { font-weight: 600; color: var(--accent); }
.run-operation dl {
  display: grid; grid-template-columns: minmax(80px, 22%) minmax(0, 1fr); gap: 4px 12px;
  margin: 3px 0; padding-top: 8px; border-top: 1px solid var(--border);
}
.run-operation dd { white-space: pre-wrap; unicode-bidi: plaintext; }
.run-operation [data-preapproval-resource-review], .run-operation details pre {
  max-height: min(24rem, 50vh); overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere;
}
:is(.run-operation, .run-uncovered, .run-technical) summary {
  width: fit-content; max-width: 100%; cursor: pointer; padding: 10px 0;
  font-weight: 550; color: var(--muted); box-sizing: border-box; min-height: var(--wc-control-h, 40px);
}
.run-operation details[open] > * { margin-bottom: 8px; }
.run-technical { overflow-wrap: anywhere; font-size: 12px; }
.run-review-body :is(summary, [tabindex="-1"]):focus-visible, .run-feedback :focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
@container approval-review (min-width: 800px) {
  .run-review-body:has(.approval-review-actions:not(:empty)) { grid-template-columns: minmax(0, 1fr) minmax(296px, 30%); gap: 24px; }
  .run-review-body .approval-review-actions { position: sticky; top: 12px; background: var(--surface-subtle); }
}
@container approval-review (max-width: 799.98px) {
  .run-review-shortcut:not([hidden]) {
    position: sticky; top: 0; z-index: 1; display: flex; gap: 6px; align-items: center;
    justify-content: space-between; border-bottom: 1px solid var(--border); background: var(--surface); padding: 4px 0;
  }
  .run-review-shortcut > div { min-width: 0; }
  .run-review-shortcut span { display: block; font-size: 12px; font-weight: 550; color: var(--danger); }
  .run-review-shortcut[hidden] ~ .approval-review-actions { grid-row: 1; }
  .run-review-shortcut button { flex: none; }
  .run-review-shortcut button::after { content: ' ↓'; }
  .run-review-shortcut:not([hidden]) ~ * :is(input, button, summary, [tabindex], a),
  .run-review-shortcut:not([hidden]) ~ .approval-review-actions, .run-feedback { scroll-margin-block-start: 84px; }
  .run-review-body .approval-review-actions { padding: 12px; }
  [data-recued-approval-review].run-review .approval-review-summary { padding: 10px 12px; margin-bottom: 8px; }
}
@container approval-review (max-width: 620px) {
  .run-undo-send:not([hidden]) { justify-content: space-between; }
  .run-review-facts { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .run-review-facts > div:not(:first-child) { display: grid; grid-template-columns: 94px minmax(0, 1fr); align-items: baseline; gap: 6px; }
  .run-review-facts dd + dd { display: inline; }
  .run-review-facts > div:first-child dd:first-of-type { display: inline; }
  .run-review-facts dd + dd::before { content: ' · '; }
  .run-operation { grid-template-columns: minmax(0, 1fr); padding: 6px 12px 2px; gap: 5px; }
  .run-operation + .run-operation { padding-left: 22px; }
  .run-operation [data-preapproval-risk] { grid-area: auto; }
  .run-operation dl { gap: 5px 10px; }
}
@container approval-review (max-width: 320px) {
  .run-review-facts > div:not(:first-child) { display: block; }
  .run-operation dl { grid-template-columns: minmax(0, 1fr); }
  .run-operation dl { gap: 1px; }
  .run-operation dd { margin-bottom: 4px; }
  .run-review-body .approval-review-actions > .run-secondary { grid-column: 1 / -1; }
}
`;
