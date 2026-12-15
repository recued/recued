export const CONTRACTS_DETAIL_STYLES = `
[data-recued-contracts-route]:has([data-recued-contracts-detail]) > .contracts-header { display: none; }
[data-recued-contracts-detail].contracts-workspace {
  --wc-control-h: 44px;
  display: grid;
  gap: 12px;
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  color: var(--fg);
  font-size: 14px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
[data-recued-contracts-detail].contracts-workspace :where(*) { box-sizing: border-box; min-width: 0; max-width: 100%; }
[data-recued-contracts-detail].contracts-workspace [hidden] { display: none !important; }
[data-recued-contracts-detail].contracts-workspace > [data-recued-contracts-back] { display: inline-flex; align-items: center; justify-self: start; margin: 0; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-head { display: grid; gap: 8px; padding: 0; border: 0; }
[data-recued-contracts-detail].contracts-workspace :is(.contracts-detail-content, .contracts-detail-access-body, .contracts-detail-actions-body),
[data-recued-contracts-detail].contracts-workspace > .contracts-permission-tests {
  padding: clamp(14px, 2vw, 20px);
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 10px);
  background: var(--surface);
}
[data-recued-contracts-detail].contracts-workspace .contracts-detail-identity { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-name { flex: 0 1 auto; margin: 0; font-size: clamp(22px, 2.5vw, 28px); line-height: 1.25; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
[data-recued-contracts-detail].contracts-workspace [data-recued-contracts-pill][data-state="active"] { color: var(--ok, var(--accent)); background: color-mix(in srgb, var(--ok, var(--accent)) 12%, transparent); }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-meta { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 8px; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-facts { display: flex; flex-wrap: wrap; align-self: center; column-gap: 8px; grid-column: 1 / -1; margin: 0; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-facts dt { color: var(--muted); font-size: 12px; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-limits { margin: 0; color: var(--fg); font-size: 13px; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-meta > details[open] { grid-column: 1 / -1; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-disclosure {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 8px;
  align-items: center;
  align-content: center;
  column-gap: 8px;
  min-height: 50px;
  padding: 5px 10px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
  background: var(--surface);
  font-size: 13px;
  font-weight: 600;
  list-style: none;
  cursor: pointer;
}
[data-recued-contracts-detail].contracts-workspace .contracts-detail-disclosure::-webkit-details-marker { display: none; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-disclosure::after {
  content: '';
  grid-column: 2;
  grid-row: 1 / span 2;
  width: 6px;
  height: 6px;
  border-inline-end: 1px solid currentColor;
  border-block-end: 1px solid currentColor;
  transform: translateY(-1px) rotate(45deg);
}
[data-recued-contracts-detail].contracts-workspace details[open] > .contracts-detail-disclosure::after { transform: translateY(2px) rotate(225deg); }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-access-scope { grid-column: 1; color: var(--muted); font-size: 12px; font-weight: 400; }
[data-recued-contracts-detail].contracts-workspace :is(.contracts-detail-access-body, .contracts-detail-actions-body) { margin-block-start: 6px; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-access-body { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr)); gap: 16px; align-items: start; }
[data-recued-contracts-detail].contracts-workspace .contracts-scope-group { display: grid; gap: 10px; }
[data-recued-contracts-detail].contracts-workspace .contracts-scope-group:empty { display: none; }
[data-recued-contracts-detail].contracts-workspace .contracts-sphere-access { display: grid; gap: 6px; color: var(--muted); font-size: 12px; }
[data-recued-contracts-detail].contracts-workspace .contracts-sphere-access select { width: 100%; height: 44px; }
[data-recued-contracts-detail].contracts-workspace .contracts-sphere-hint { max-width: 70ch; color: var(--muted); font-size: 12px; line-height: 1.5; }
[data-recued-contracts-detail].contracts-workspace .contracts-door { display: flex; gap: 6px; }
[data-recued-contracts-detail].contracts-workspace .contracts-door-label { flex-basis: 100%; }
[data-recued-contracts-detail].contracts-workspace [data-recued-contracts-door-toggle] { min-height: 44px; gap: 8px; padding: 6px; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-actions-body { display: grid; gap: 12px; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-action-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
[data-recued-contracts-detail].contracts-workspace .contracts-revoke-wrap { display: flex; gap: 8px; }
[data-recued-contracts-detail].contracts-workspace .contracts-revoke-prompt { flex-basis: 100%; font-size: 13px; }
[data-recued-contracts-detail].contracts-workspace [data-recued-contracts-head-error] { margin: 0; padding: 10px 12px; border-left: 3px solid var(--danger); background: var(--surface-subtle); }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-content { padding: 0; overflow: visible; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-toolbar { display: contents; }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-action {
  display: none;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
[data-recued-contracts-detail].contracts-workspace :is(.contracts-detail-action, .contracts-detail-disclosure):hover { border-color: var(--border-strong); }
[data-recued-contracts-detail].contracts-workspace .contracts-permission-action { display: inline-flex; align-items: center; justify-content: center; }
[data-recued-contracts-detail].contracts-workspace .contracts-tabs { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 4px; margin: 0; padding: 4px; border-bottom: 1px solid var(--border); border-radius: var(--wc-radius-lg, 10px) var(--wc-radius-lg, 10px) 0 0; background: var(--surface-subtle); }
[data-recued-contracts-detail].contracts-workspace [data-recued-contracts-tab] { min-height: 44px; padding: 8px 10px; border: 1px solid transparent; border-radius: var(--wc-radius, 6px); white-space: normal; }
[data-recued-contracts-detail].contracts-workspace [data-recued-contracts-tab][aria-selected="true"] { border-color: var(--border); background: var(--surface); color: var(--fg); }
[data-recued-contracts-detail].contracts-workspace .contracts-detail-toolbar:has(> .contracts-permission-action) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-bottom: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 10px) var(--wc-radius-lg, 10px) 0 0;
  background: var(--surface-subtle);
}
[data-recued-contracts-detail].contracts-workspace .contracts-detail-toolbar:has(> .contracts-permission-action) > .contracts-tabs {
  flex: 1 1 170px;
  padding: 0;
  border: 0;
}
[data-recued-contracts-detail].contracts-workspace[data-recued-contracts-detail-panel="permissions"]
  > .contracts-detail-content > [data-recued-contracts-tab-body] { display: none; }
[data-recued-contracts-detail].contracts-workspace[data-recued-contracts-detail-panel="permissions"] > .contracts-detail-content { position: sticky; inset-block-start: 0; z-index: 2; }
[data-recued-contracts-detail].contracts-workspace > .contracts-permission-tests {
  min-block-size: calc(100dvh - var(--wc-header-height, 64px) - 64px);
  scroll-margin-block-start: 64px;
}
[data-recued-contracts-detail].contracts-workspace [data-recued-contracts-tab-body] { padding: clamp(14px, 2vw, 20px); color: var(--fg); }
[data-recued-contracts-detail].contracts-workspace :is(button, a) { min-height: 44px; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
[data-recued-contracts-detail].contracts-workspace :is(button[class], a[class]) { white-space: normal; overflow-wrap: anywhere; }
[data-recued-contracts-detail].contracts-workspace :is(button, a, select, input, textarea, summary, [tabindex]):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
[data-recued-contracts-detail].contracts-workspace :is(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]), select, textarea) { min-height: 44px; }
[data-recued-contracts-detail].contracts-workspace select { height: 44px; overflow: hidden; text-overflow: ellipsis; }
[data-recued-contracts-detail].contracts-workspace .contracts-snippet-grid { grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 14px; }
[data-recued-contracts-detail].contracts-workspace [data-recued-contracts-snippet] { padding: 14px; border-radius: var(--wc-radius, 6px); }
[data-recued-contracts-detail].contracts-workspace [data-recued-contracts-snippet] pre { font-size: 12px; line-height: 1.6; }
[data-recued-contracts-connect] .contracts-connect-picker { display: none; }
[data-recued-contracts-detail].contracts-workspace [data-recued-permissions-create] { padding: 14px; border-radius: var(--wc-radius, 6px); background: var(--surface-subtle); }
[data-recued-contracts-detail].contracts-workspace label:has(> [data-recued-permissions-create-denied]) { min-height: 44px; }
[data-recued-contracts-detail].contracts-workspace [data-recued-contract-grants-cell] { min-height: 44px; padding-top: 8px; padding-bottom: 8px; }
[data-recued-contracts-detail].contracts-workspace .cg-kind { margin-top: 18px; padding: 14px; border: 1px solid var(--border); border-radius: var(--wc-radius, 6px); background: var(--surface-subtle); }
[data-recued-contracts-detail].contracts-workspace .cg-axis-note { max-width: 70ch; font-size: 12px; line-height: 1.5; }
[data-recued-contracts-detail].contracts-workspace .cg-filter-bar { gap: 10px; padding: 0 0 12px; }
[data-recued-contracts-detail].contracts-workspace .cg-summary { margin-top: 4px; }
[data-recued-contract-grants] :is(.cg-grant-sidebar, .cg-grant-overview),
[data-recued-contract-grants][data-grant-view="recipes"] .cg-filter-results { display: contents; }
[data-recued-contract-grants][data-grant-view="ops"] .cg-ops-navigation,
[data-recued-contract-grants][data-grant-view="recipes"] .cg-filter-bar { display: none; }
[data-recued-contracts-detail].contracts-workspace .cg-ops-toolbar {
  grid-column: 1 / -1;
  position: sticky;
  inset-block-start: 0;
  z-index: 2;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding-block: 4px 8px;
  background: var(--surface);
}
[data-recued-contracts-detail].contracts-workspace .cg-ops-toolbar .cg-filter-bar {
  flex: 1;
  position: static;
  width: auto;
  padding: 0;
}
[data-recued-contracts-detail].contracts-workspace .cg-ops-toolbar .cg-filter-status { margin: 0; }
[data-recued-contracts-detail].contracts-workspace [data-grant-view="ops"] .cg-grant-overview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 12px;
}
[data-recued-contracts-detail].contracts-workspace [data-grant-view="ops"] .cg-grant-overview .cg-summary { margin: 0; }
[data-recued-contracts-detail].contracts-workspace [data-grant-view="ops"] .cg-ops-status:has(.cg-error, [data-recued-contract-grants-job-tools-note]) { flex-basis: 100%; }
[data-recued-contracts-detail].contracts-workspace .cg-ops-guide { flex: 1 1 135px; }
[data-recued-contracts-detail].contracts-workspace .cg-ops-guide > summary {
  min-height: 44px;
  padding-block: 12px;
  color: var(--accent);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
[data-recued-contracts-detail].contracts-workspace .cg-ops-guide[open] { flex-basis: 100%; }
[data-recued-contracts-detail].contracts-workspace [data-grant-view="ops"] .cg-filter-results > .cg-kind:first-child { margin-block-start: 8px; }
@media (min-width: 760px) {
  [data-recued-contracts-detail].contracts-workspace .contracts-detail-meta { grid-template-columns: minmax(0, 1fr) auto auto; }
  [data-recued-contracts-detail].contracts-workspace .contracts-detail-facts { grid-column: auto; }
  [data-recued-contracts-detail].contracts-workspace .cg-ops-toolbar .cg-filter-input { flex: 0 1 30rem; }
}
@media (max-width: 600px) {
  [data-recued-contracts-detail].contracts-workspace .contracts-detail-disclosure { padding-inline: 6px; column-gap: 4px; }
  [data-recued-contracts-detail].contracts-workspace [data-recued-contracts-tab-body]:has([data-grant-view="ops"]),
  [data-recued-contracts-detail].contracts-workspace [data-grant-view="ops"] .cg-kind { padding: 10px; }
  [data-recued-contracts-detail].contracts-workspace .cg-ops-guide { flex-basis: max-content; }
  [data-recued-contracts-detail].contracts-workspace .cg-ops-toolbar .cg-filter-bar { display: grid; gap: 3px; }
  [data-recued-contracts-detail].contracts-workspace .cg-ops-toolbar .cg-filter-input { width: 100%; }
  [data-recued-contracts-detail].contracts-workspace [data-grant-view="ops"] .cg-filter-results { scroll-margin-block-start: 78px; }
}
@media (min-width: 1280px) and (hover: hover) and (pointer: fine) {
  [data-recued-contracts-detail].contracts-workspace .contracts-detail-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-auto-flow: column;
    grid-auto-columns: max-content;
    align-items: center;
    gap: 8px;
    padding: 4px;
    border-bottom: 1px solid var(--border);
    border-radius: var(--wc-radius-lg, 10px) var(--wc-radius-lg, 10px) 0 0;
    background: var(--surface-subtle);
  }
  [data-recued-contracts-detail].contracts-workspace .contracts-detail-toolbar > .contracts-tabs {
    padding: 0;
    border: 0;
    background: transparent;
  }
  [data-recued-contracts-detail].contracts-workspace .contracts-detail-action {
    display: block;
    min-width: 148px;
  }
  [data-recued-contracts-detail].contracts-workspace:not([data-recued-contracts-detail-panel="approvals"])
    > [data-recued-contracts-app-preapprovals],
  [data-recued-contracts-detail].contracts-workspace[data-recued-contracts-detail-panel]
    > .contracts-detail-content > [data-recued-contracts-tab-body] { display: none; }
  [data-recued-contracts-detail].contracts-workspace[data-recued-contracts-detail-panel] > .contracts-detail-content {
    position: sticky;
    inset-block-start: 0;
    z-index: 2;
  }
  [data-recued-contracts-detail].contracts-workspace[data-recued-contracts-detail-panel] .contracts-detail-toolbar {
    border-bottom: 0;
    border-radius: var(--wc-radius-lg, 10px);
  }
  [data-recued-contracts-detail].contracts-workspace[data-recued-contracts-detail-panel]
    > [data-recued-contracts-app-preapprovals] {
    /* Keep the panel in view after scrolling to it, even with a short list. */
    min-block-size: calc(100dvh - var(--wc-header-height, 64px) - 64px);
  }
  [data-recued-contracts-detail].contracts-workspace[data-recued-contracts-detail-panel="approvals"]
    > [data-recued-contracts-app-preapprovals] {
    padding: 20px;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius-lg, 10px);
    background: var(--surface);
  }
  [data-recued-contracts-detail].contracts-workspace .contracts-permission-tests,
  [data-recued-contracts-detail].contracts-workspace .contracts-permission-tests [data-permission-focus],
  [data-recued-contracts-detail].contracts-workspace [data-recued-contracts-app-preapprovals] {
    scroll-margin-block-start: 64px;
  }
  [data-recued-contracts-detail].contracts-workspace [data-recued-contracts-tab-body]:has(> [data-recued-contracts-connect]) {
    padding-block-start: 12px;
  }
  [data-recued-contracts-connect]:has(> .contracts-connect-key) {
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: 8px 24px;
    align-items: start;
  }
  [data-recued-contracts-connect] > .contracts-section-copy { grid-column: 1 / -1; }
  [data-recued-contracts-connect] [data-recued-contract-key] {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px 12px;
    margin-bottom: 0;
  }
  [data-recued-contracts-connect] [data-recued-contract-key] > * { grid-column: 1 / -1; }
  [data-recued-contracts-connect] [data-recued-contract-key] > h3 {
    grid-column: 1;
    grid-row: 1;
    align-self: center;
  }
  [data-recued-contracts-connect] [data-recued-contract-key]:not(:has(.contract-key-value-row))
    > .contract-key-actions:has(> :is([data-recued-contract-key-create], [data-recued-contract-key-turn-off])) {
    grid-column: 2;
    grid-row: 1;
  }
  [data-recued-contracts-connect] .contracts-connect-setup { display: grid; gap: 12px; }
  [data-recued-contracts-connect] .contracts-connect-picker {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    font-weight: 600;
  }
  [data-recued-contracts-connect] .contracts-connect-picker select {
    padding-inline: 10px;
    font: inherit;
    font-weight: 400;
    border: 1px solid var(--border-strong, var(--border));
    border-radius: var(--wc-radius, 6px);
    background: var(--surface);
    color: var(--fg);
  }
  [data-recued-contracts-detail].contracts-workspace [data-recued-contracts-connect] .contracts-snippet-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  [data-recued-contracts-connect] [data-recued-contracts-snippet]:not([data-selected="true"]) { display: none; }
  [data-recued-contract-grants]:is([data-grant-view="ops"], [data-grant-view="recipes"]) {
    display: grid;
    grid-template-columns: minmax(0, 248px) minmax(0, 1fr);
    align-items: start;
    gap: 20px;
  }
  [data-recued-contract-grants] .cg-grant-sidebar {
    display: grid;
    gap: 12px;
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius-lg, 10px);
    background: var(--surface-subtle);
  }
  [data-recued-contracts-detail].contracts-workspace .cg-grant-sidebar .cg-filter-bar {
    position: static;
    display: grid;
    gap: 4px;
    padding: 0;
    background: transparent;
  }
  [data-recued-contract-grants] .cg-grant-sidebar .cg-filter-status { margin-inline-start: 0; }
  [data-recued-contract-grants][data-grant-view="ops"] .cg-ops-navigation { display: grid; gap: 6px; }
  [data-recued-contract-grants][data-grant-view="ops"] .cg-ops-navigation button {
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius, 6px);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-weight: 600;
    text-align: start;
    cursor: pointer;
  }
  [data-recued-contract-grants][data-grant-view="ops"] .cg-ops-navigation button:hover {
    border-color: var(--border-strong);
    background: var(--surface-sunk);
  }
  [data-recued-contract-grants] .cg-grant-overview { display: grid; gap: 8px; }
  [data-recued-contracts-detail].contracts-workspace [data-grant-view="ops"] .cg-grant-overview { display: grid; }
  [data-recued-contracts-detail].contracts-workspace .cg-grant-overview > :is(.cg-summary, .cg-axis-note) { margin: 0; }
  [data-recued-contract-grants][data-grant-view="recipes"] .cg-filter-results { display: block; }
  [data-recued-contracts-detail].contracts-workspace .cg-filter-results > .cg-kind:first-child { margin-top: 0; }
  [data-recued-contract-grants] :is(.cg-filter-results, .cg-kind-name[tabindex], .cg-op-ingredient-name[tabindex]) {
    scroll-margin-block-start: 12px;
  }
  [data-recued-contract-grants] .cg-recipe-publisher > h3 {
    margin: 0 0 6px;
    font-size: 13px;
    font-weight: 650;
    overflow-wrap: anywhere;
  }
  [data-recued-contract-grants] .cg-recipe-publisher .cg-cell-name { font-family: inherit; }
  [data-recued-contract-grants][data-grant-view="ops"] :is(.cg-filter-results, .cg-kind-name[tabindex], .cg-op-ingredient-name[tabindex]) {
    scroll-margin-block-start: calc(var(--wc-control-h) + 16px);
  }
}
@media (min-width: 1280px) and (min-height: 560px) and (hover: hover) and (pointer: fine) {
  [data-recued-contract-grants] .cg-grant-sidebar:not(:has(.cg-error)) {
    position: sticky;
    inset-block-start: 12px;
  }
  [data-recued-contract-grants][data-grant-view="ops"] .cg-grant-sidebar:not(:has(.cg-error)) {
    inset-block-start: calc(var(--wc-control-h) + 20px);
  }
}
`;
