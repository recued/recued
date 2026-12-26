export const DISH_START_STYLES = `
.dish-start-label { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 10px; }
.dish-starts { margin: 0; padding: 0; list-style: none; font-size: 13px; }
.dish-starts > li { display: grid; gap: 3px; padding: 5px 0 12px; overflow-wrap: anywhere; }
.dish-starts > li + li { border-top: 1px solid var(--border); }
.dish-starts b { font-weight: 600; color: var(--accent); }
.dish-start-label { font-weight: 600; }
.dish-start-label a { display: inline-flex; align-items: center; min-height: 40px; gap: 4px; color: var(--accent); text-decoration: none; }
.dish-start-label a:hover { text-decoration: underline; }
`;

export const DISH_PAGE_STYLES = `
[data-recued-automation-route] .dish-row {
  padding: 0;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  opacity: 1;
}
[data-recued-automation-route] .dish-open {
  display: grid;
  gap: 4px;
  background: transparent;
  padding: 9px 12px 8px;
  min-height: 44px;
  align-content: center;
  border: 0;
  border-radius: inherit;
  text-align: start;
  font: inherit;
  color: var(--fg);
  cursor: pointer;
  overflow-wrap: anywhere;
}
.dish-open:hover { background: var(--surface-subtle); }
.dish-open:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.dish-heading, .dish-meta, .dish-rename {
  display: flex; align-items: center; justify-content: space-between; gap: 4px 10px; flex-wrap: wrap;
}
.dish-heading strong { font-size: 15px; }
.dish-recipe, .dish-meta, .dish-start-label, .dish-review-name { font-size: 12px; color: var(--muted); }
.dish-meta { justify-content: flex-start; gap: 3px 7px; }
.dish-next { margin-top: 3px; font-size: 13px; font-weight: 600; }
.dish-disclosure { display: inline-flex; align-items: center; gap: 4px; color: var(--accent); font-weight: 600; font-size: 13px; padding-block: 3px; }
.dish-meta > :last-child, .dish-attention, .dish-meta .automation-row-error { flex-basis: 100%; }
.dish-attention { color: var(--fg); font-weight: 550; }
[data-recued-automation-route] .dish-controls, .dish-rename {
  display: flex; flex-wrap: wrap; justify-content: flex-start; gap: 6px; align-items: center;
}
.dish-row > :is(.dish-controls, .dish-rename) { padding: 0 12px 12px; }
.dish-row .dish-controls > details { margin-inline-start: auto; }
[data-recued-automation-route] :is(.dish-controls, .dish-rename) :is(button, summary, input) {
  min-height: 44px; min-width: 44px; box-sizing: border-box;
}
.dish-rename input { width: 100%; flex: 1 1 12rem; max-width: 100%; }
#dish-rename-error { flex-basis: 100%; color: var(--danger); font-size: 13px; }
[data-recued-automation-route] .dish-controls .automation-button--danger { color: var(--danger); }
[data-recued-dish-workspace] .automation-rule-index-meta span { overflow-wrap: anywhere; }
[data-recued-dish-workspace] .automation-rule-index-meta > span:last-child { flex-basis: 100%; }
[data-recued-dish-workspace] .automation-rule-select .automation-rule-summary { white-space: normal; color: var(--fg); font-weight: 600; }
[data-recued-dish-workspace] .automation-rule-index-heading strong { white-space: normal; overflow-wrap: anywhere; }
[data-recued-automation-route] .automation-detail:has(.dish-actions) .automation-section-title a { font-size: inherit; justify-content: start; }
${DISH_START_STYLES}
.dish-review {
  padding: 0; width: min(32rem, calc(100vw - 24px)); max-height: min(44rem, calc(100dvh - 32px));
  color: var(--fg); background: var(--surface); border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px);
  box-shadow: var(--wc-shadow-panel, 0 16px 60px #0003); font-size: 14px; overflow: hidden; line-height: 1.45;
}
.dish-review::backdrop { background: rgb(9 21 35 / .45); }
.dish-review[open] { display: flex; flex-direction: column; }
.dish-review-body { padding: 18px 20px 6px; overflow: auto; overflow-wrap: anywhere; overscroll-behavior: contain; }
.dish-review h2 { font-size: 20px; line-height: 1.2; margin: 0 0 6px; outline: none; }
.dish-review h3 { font-size: 14px; margin: 16px 0 0; padding-bottom: 8px; border-bottom: 1px solid var(--border); }
.dish-review-name { font-size: 14px; font-weight: 600; }
.dish-review-alert, .dish-review .automation-row-error { color: var(--danger); }
.dish-review footer {
  display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px;
  border-top: 1px solid var(--border); padding: 10px 16px;
}
.dish-review button[aria-disabled="true"] { opacity: .65; cursor: wait; }
.dish-review button {
  padding: 7px 12px; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
  border: 1px solid var(--border); border-radius: 7px; background: var(--surface); color: var(--fg); min-height: 44px;
}
.dish-review .automation-button--primary { color: var(--on-accent); background: var(--accent); border-color: var(--accent); }
.dish-review .automation-button--danger { color: var(--danger); border-color: currentColor; }
.dish-review :is(a, button):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (min-width: 700px) {
  [data-recued-automation-route] .dish-row { grid-template-columns: minmax(0,1fr) auto; align-items: center; }
  .dish-row > :is(.dish-controls, .dish-rename) { padding-block: 12px; max-width: 18rem; }
}
@media (max-width: 360px) {
  .dish-review-body { padding: 14px 12px 4px; }
  .dish-review footer { padding: 8px; }
  .dish-review button { padding-inline: 9px; }
  [data-recued-automation-route] :is([data-recued-automation-section="dish"], [data-recued-automation-section="auto_run"]) .automation-schedule-filter {
    grid-template-columns: minmax(0,1fr) minmax(0,6.5rem);
  }
}

[data-recued-automation-route] .dish-overview { padding: 0; }
.dish-overview h3 { margin: 0 0 6px; font-size: 15px; }
.dish-overview ul { margin: 0; padding: 0; list-style: none; }
.dish-overview li + li { border-top: 1px solid var(--border); }
.dish-overview button {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px 16px;
  width: 100%; padding: 10px 2px; text-align: start; font: inherit; border: 0;
  background: transparent; color: var(--fg); cursor: pointer; overflow-wrap: anywhere;
}
.dish-overview button:hover { background: var(--surface-subtle); }
.dish-overview button strong { font-size: 14px; font-weight: 600; }
.dish-overview button span { font-size: 13px; color: var(--muted); }
.dish-overview button b { grid-area: 1 / 2 / 3; color: var(--accent); font-size: 13px; }
.dish-overview button .dish-problem { color: var(--danger); }
.dish-meta [data-dish-origin], [data-recued-dish-workspace] [data-dish-origin] {
  border-radius: 4px; padding: 0 5px; border: 1px solid var(--border); font-weight: 550;
}
[data-recued-automation-route] .automation-rule-workspace[data-recued-dish-workspace] {
  --automation-pane-height: clamp(16rem, calc(100dvh - var(--wc-header-height, 64px) - var(--wc-connection-banner-h, 0px) - 7rem), 54rem);
}
[data-recued-automation-route] [data-recued-dish-workspace] [data-recued-automation-section] > .automation-list {
  max-height: calc(var(--automation-pane-height) - 7.5rem);
}
[data-recued-automation-route] [data-recued-dish-workspace] .automation-schedule-filter { margin: 0; }
.dish-row > .dish-description { padding: 0 12px 9px; display: grid; gap: 5px; overflow-wrap: anywhere; }
.dish-heading { flex-wrap: nowrap; }
.dish-heading > strong { min-width: 0; }
.dish-heading > .dish-disclosure { margin-inline-start: auto; flex-shrink: 0; }
@media (min-width:700px) {
  .dish-row > .dish-description { grid-column: 1; }
  .dish-row > :is(.dish-controls, .dish-rename) { grid-area: 1 / 2 / span 2; }
}
`;
