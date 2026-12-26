/** Recipe pairing and its adjacent, independently mounted pre-approval panel. */
export const RECEPTION_INTAKE_RECIPE_PAIR_SECTION_STYLES = `
[data-reception-pairing] { container: pairing / inline-size; }
.reception-page.reception-intake-recipe-pair-section,
.reception-page.reception-pair-preapprovals-host {
  padding: 0; margin: 0; gap: 14px; font-size: 14px; line-height: 1.48;
  color: var(--fg); overflow-wrap: anywhere;
}
.reception-intake-recipe-pair-section :is(p,h2,h3,h4,ul,dl,dd) { margin: 0; }
.reception-intake-recipe-pair-section :is(p,dt) { color: var(--fg-muted); }
.reception-intake-recipe-pair-section :is(a,summary) {
  color: var(--accent); font-weight: 600; text-decoration: none; cursor: pointer;
}
.reception-intake-recipe-pair-section a { display: inline-flex; align-items: center; min-height: 38px; }
.reception-intake-recipe-pair-section :is(a,summary):hover { text-decoration: underline; }
.reception-intake-recipe-pair-section :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.reception-intake-recipe-pair-section :is(button,a,select,input,summary,[tabindex]) { scroll-margin-block: 14px 84px; }
.reception-intake-recipe-pair-section .rx-btn {
  min-height: var(--wc-control-h, 40px); white-space: normal; max-width: 100%; line-height: 1.25; padding-inline: 13px;
}
.rp-line, .rp-actions, .reception-pair-title-row {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; min-width: 0;
}
.rp-line { justify-content: space-between; }
.rp-nav { font-size: 13px; }
.reception-pair-head { display: grid; gap: 5px; margin-bottom: 5px; }
.reception-pair-endpoint { color: var(--fg-muted); font-size: 13px; font-weight: 600; }
.reception-pair-title { font-size: clamp(22px, 2.3vw, 30px); letter-spacing: -.03em; line-height: 1.17; }
.rp-workspace, .rp-fields {
  display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 14px; align-items: start;
}
.rp-card, .rp-clear, .rp-compare {
  display: grid; min-width: 0; gap: 12px; padding: clamp(14px,1.65vw,22px);
  border: 1px solid var(--border); background: var(--surface); border-radius: 12px;
}
.rp-card > * { min-width: 0; }
.rp-card h3[tabindex="-1"]:focus:not(:focus-visible) { outline: none; }
.rp-card h3 { font-size: 17px; font-weight: 670; line-height: 1.35; letter-spacing: -.015em; }
.rp-card strong { color: var(--fg); }
.rp-card label { font-weight: 600; font-size: 13px; }
.rp-recipe > label { margin-bottom: -6px; }
.reception-pair-input, .reception-pair-select {
  box-sizing: border-box; font: inherit; font-size: 14px; font-weight: 450;
  display: block; width: 100%; min-width: 0; min-height: 42px; padding: 9px 10px;
  color: var(--fg); background: var(--surface); border: 1px solid var(--border);
  border-radius: 8px; text-overflow: ellipsis;
}
/* WebKit can extend the scrollable page to the intrinsic width of
   the selected option, even when the select itself fits the column. */
.reception-pair-select { overflow: hidden; }
.rp-recipe > .rx-btn { justify-self: start; margin-inline-start: -12px; }
.rp-card summary { padding-block: 9px; font-size: 13px; }
.rp-card details { border-top: 1px solid var(--border); }
.reception-pair-binding { display: grid; gap: 8px; font-size: 13px; padding-bottom: 5px; }
.rp-card code { overflow-wrap: anywhere; font-size: 13px; color: var(--fg); }
.rp-decision { border-top: 3px solid var(--accent); }
.rp-scope { display: grid; gap: 4px; list-style: none; padding: 0; }
.rp-scope li { padding: 6px 10px; background: var(--surface-sunk); border-radius: 6px; }
.rp-standing { display: flex; align-items: center; gap: 10px; min-height: 40px; cursor: pointer; }
.rp-standing input { margin: 0; flex: none; width: 19px; height: 19px; accent-color: var(--accent); }
.rp-standing + p { font-size: 13px; margin-top: -10px; }
.reception-door-consent { scroll-margin-block: 12px; }
.reception-intake-recipe-pair-section [data-pair-focus="feedback"] { scroll-margin-block-start: 56px; }
.rp-commit { position: sticky; bottom: 0; background: var(--surface); padding-block: 10px; border-top: 1px solid var(--border); margin-bottom: -10px; }
.rp-fields label, .rp-compare > div:not(.rp-actions) { display: grid; gap: 5px; min-width: 0; }
.rp-compare, .rp-clear { background: var(--surface-sunk); padding: 12px; }
.rp-blockers { padding-inline-start: 18px; }
.reception-pair-feedback { padding: 12px 16px; border-radius: 8px; background: var(--accent-weak); color: var(--accent); font-weight: 600; }
.reception-pair-feedback[role=alert], .rp-card [role=alert], .rp-blockers { color: var(--danger); }
.reception-pair-input[aria-invalid] { border-color: var(--danger); }
#rp-field-error { padding: 0; background: none; }
.reception-page.reception-pair-preapprovals-host { margin-top: 14px; }
.reception-pair-preapprovals { padding: 12px 20px; min-width: 0; box-shadow: none; }
.reception-pair-preapprovals > summary { font-weight: 600; cursor: pointer; padding-block: 9px; }
.reception-pair-preapprovals [data-recued-trigger-preapproval-panel] { min-width: 0; }
.reception-pair-preapprovals :is(.tpa-primary,.tpa-secondary,.tpa-danger,.tpa-input) {
  min-height: var(--wc-control-h,40px); border-radius: 8px; white-space: normal; box-sizing: border-box;
}
@container pairing (max-width: 700px) {
  .rp-workspace, .rp-fields { grid-template-columns: minmax(0,1fr); gap: 12px; }
  .rp-card { gap: 10px; }
  .rp-workspace:has(.reception-door-consent, [data-action="reception-pair-review"]:enabled) .rp-recipe { grid-row: 2; }
  .rp-workspace:has(.reception-door-consent, [data-action="reception-pair-review"]:enabled) .rp-decision { grid-row: 1; }
  .reception-pair-input, .reception-pair-select { font-size: 16px; }
  .reception-page.reception-intake-recipe-pair-section { gap: 10px; }
  .rp-actions { gap: 6px; }
  .reception-door-consent { gap: 7px; }
  .reception-door-consent .rp-standing + p { margin-top: -4px; }
  .rp-actions .rx-btn { padding-inline: 10px; }
}
@container pairing (max-width: 335px) {
  .rp-actions .rx-btn { flex: 1 1 90px; }
  .rp-actions .rx-btn:first-child { flex-grow: 2; }
  .reception-pair-preapprovals { padding: 10px; }
}
`;
