/** Layout shared by the Kitchen route and imported packs. */
const root = '[data-recued-ingredient-builder-route]';
export const packWorkspaceStyles = `
${root} [hidden] { display: none !important; }
${root} .ingredient-builder-topbar {
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  grid-template-areas: "name status chooser save" "tabs tabs tabs tabs";
  gap: 10px 18px;
  align-items: center;
  margin-bottom: 16px;
  padding: 14px 16px 0;
  box-shadow: 0 2px 6px rgb(0 0 0 / .04);
}
${root} .ingredient-builder-header { grid-area: name; gap: 4px; }
${root} .ingredient-builder-header :is(h1, .pack-destination) {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
${root} .pack-destination {
  font-size: 12px;
  line-height: 1.3;
  color: var(--fg-muted);
}
${root} .ingredient-builder-status-line, ${root} .ingredient-builder-dirty-dot {
  grid-area: status;
  padding: 0;
  max-width: 24ch;
  font-size: 12px;
}
${root} .ingredient-builder-status-line [data-recued-ingredient-builder-review-status] { display: none; }
${root} .ingredient-builder-status-line:has([data-state="valid"]) [data-recued-ingredient-builder-status] {
  color: var(--accent);
  font-weight: 600;
}
${root} .ingredient-builder-dirty-dot:not(:empty) ~ .ingredient-builder-status-line:not(:has([data-state="error"])) { display: none; }
${root} .ingredient-builder-topbar:has(.ingredient-builder-status-line [data-state="error"]) .ingredient-builder-dirty-dot { display: none; }
${root} .pack-recheck { grid-column: 1 / -1; margin: 0; font-size: 13px; color: var(--fg-muted); }
${root} [data-recued-ingredient-draft-save] { grid-area: save; min-width: 76px; }
${root} .ingredient-builder-draft-picker {
  grid-area: chooser;
  display: flex;
  gap: 6px;
  align-items: center;
  min-width: 0;
}
${root} .ingredient-builder-draft-actions { gap: 6px; }
${root} .ingredient-builder-draft-error { flex-basis: 100%; overflow-wrap: anywhere; }
${root} .pack-chooser {
  position: relative;
  min-width: 78px;
  display: grid;
  place-items: center;
  min-height: 40px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-sunk);
}
${root} .pack-chooser label { font-size: 12px; color: var(--fg); font-weight: 600; }
${root} .pack-chooser label::after, ${root} .ingredient-builder-op-card-summary::before {
  content: "";
  display: inline-block;
  width: 5px;
  height: 5px;
  margin: 0 3px 2px 9px;
  border: solid currentColor;
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
}
${root} .pack-chooser select {
  position: absolute;
  inset: 0;
  height: 100%;
  width: 100%;
  cursor: pointer;
  opacity: 0;
}
${root} .pack-chooser:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
${root} .ingredient-builder-topbar .ingredient-builder-nav {
  grid-area: tabs;
  margin: 0 -16px;
  padding: 0 10px;
}
${root} .ingredient-builder-section-view { gap: 12px; }
${root} :is(#ingredient-builder-panel-operations, #ingredient-builder-panel-data) > .ingredient-builder-section-intro {
  display: none;
}
${root} .ingredient-builder-operation { position: relative; min-width: 0; }
${root} .ingredient-builder-operation > button.rx-btn {
  position: absolute;
  right: 5px;
  top: 6px;
  min-height: 40px;
  color: var(--fg-muted);
  font-size: 12px;
}
${root} .ingredient-builder-operation > button.rx-btn:hover { color: var(--danger); }
${root} .ingredient-builder-op-card { box-shadow: none; }
${root} .ingredient-builder-op-card-summary {
  min-height: 52px;
  padding: 8px 86px 8px 14px;
}
${root} .ingredient-builder-op-card-summary::before {
  flex: none;
  margin: 0 6px 0 0;
  color: var(--fg-muted);
  transform: rotate(-45deg);
}
${root} .ingredient-builder-op-card[open] > summary::before { transform: rotate(45deg); }
${root} .ingredient-builder-op-card[open] { border-color: var(--accent); }
${root} .ingredient-builder-op-card-summary:hover { background: var(--surface-sunk); }
${root} .ingredient-builder-op-card-verb {
  color: var(--fg-muted);
  max-width: 36%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-family: ui-monospace, monospace;
}
@media (max-width: 900px) {
  ${root} .ingredient-builder-op-card-verb { display: none; }
}
${root} .pack-undo, ${root} .pack-recovery > div,
${root} [data-recued-ingredient-builder-review-issue] {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
${root} .pack-undo {
  grid-column: 1 / -1;
  padding-bottom: 8px;
  font-size: 13px;
  justify-content: space-between;
}
${root} .pack-recovery, ${root} .pack-install-brief, ${root} .pack-receipt {
  display: grid;
  gap: 8px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-inline-start: 3px solid var(--accent);
  padding: 16px;
  margin-bottom: 12px;
  border-radius: 10px;
  font-size: 13px;
  overflow-wrap: anywhere;
  min-width: 0;
}
${root} .pack-recovery :is(h2, p) { margin: 0; }
${root} .pack-recovery h2 { font-size: 16px; }
${root} .pack-recovery a { color: var(--accent); padding: 10px; }
${root} .pack-recovery code { white-space: pre-wrap; font-size: 12px; }
${root} .pack-suggestions { grid-column: 1 / -1; font-size: 13px; }
${root} .pack-suggestions summary { cursor: pointer; color: var(--fg-muted); }
${root} .pack-install-brief {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 20px;
  padding: 10px 12px;
  background: var(--surface-sunk);
  margin: 0;
}
${root} .pack-install-brief span { color: var(--fg-muted); }
@media (max-width: 1100px) {
  ${root} .ingredient-builder-topbar { gap: 8px 12px; }
  ${root} .ingredient-builder-editor-section { gap: 12px; }
  ${root} .ingredient-builder-search { padding: 0; background: transparent; }
  ${root} .ingredient-builder-list-toolbar .ingredient-builder-section-header { gap: 6px; }
  ${root} .ingredient-builder-list-toolbar .ingredient-builder-section-header button { margin-inline-start: auto; }
  ${root} .ingredient-builder-list-toolbar[data-counts-match] input:placeholder-shown ~ p { display: none; }
  ${root} .ingredient-builder-list-toolbar .ingredient-builder-search input { max-width: none; flex: 1 1 120px; }
}
@media (max-width: 760px) {
  ${root} { padding: 10px 12px 24px; }
  ${root} .ingredient-builder-topbar {
    padding: 12px 12px 0;
    margin-bottom: 12px;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: "name save" "status save" "chooser chooser" "tabs tabs";
    gap: 4px 8px;
  }
  ${root} .ingredient-builder-header h1 { font-size: 18px; }
  ${root} .ingredient-builder-status-line, ${root} .ingredient-builder-dirty-dot { max-width: none; }
  ${root} .ingredient-builder-draft-picker { margin: 4px 0; }
  ${root} .pack-chooser { flex: 1 1 78px; min-height: 44px; }
  ${root} .ingredient-builder-draft-actions { flex: 2 1 auto; }
  ${root} .ingredient-builder-topbar .ingredient-builder-nav { margin: 0 -12px; padding: 0 3px; gap: 0; }
  ${root} .ingredient-builder-topbar .ingredient-builder-nav-tab.rx-btn {
    flex: 1 0 auto;
    padding: 10px 5px;
    justify-content: center;
    font-size: 12px;
  }
  ${root} .ingredient-builder-editor-section.ingredient-builder-card { padding: 12px; }
  ${root} .ingredient-builder-op-card-summary {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr);
    gap: 4px 6px;
    padding: 9px 72px 9px 10px;
  }
  ${root} .ingredient-builder-op-card-summary::before { grid-row: span 2; margin-inline-end: 3px; }
  ${root} .ingredient-builder-op-card-title { grid-row: 1; grid-column: 3; }
  ${root} .ingredient-builder-op-card-summary .ingredient-builder-pill { justify-self: start; }
  ${root} .ingredient-builder-operation > button.rx-btn { top: 10px; padding: 6px; }
}
@media (max-width: 375px) {
  ${root} .ingredient-builder-topbar .ingredient-builder-nav-tab.rx-btn { flex-basis: 33.333%; }
  ${root} .ingredient-builder-list-toolbar .ingredient-builder-section-meta { display: none; }
  ${root} .ingredient-builder-op-card-summary { grid-template-columns: auto minmax(0, 1fr); }
  ${root} .ingredient-builder-op-card-title { grid-column: 2; }
  ${root} .ingredient-builder-op-card-summary .ingredient-builder-kind-pill { display: none; }
  ${root} .ingredient-builder-op-card-summary .ingredient-builder-pill { grid-column: 2; }
}
`;
