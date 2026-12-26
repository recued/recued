/** The Settings column can be narrow even on a wide screen (navigation
 * and side panels). Switch the roster on its available width. */
const panel = '[data-recued-settings-section="devices"]';

export const DEVICES_WORKSPACE_STYLES = `
${panel} {
  --wc-control-h: 40px;
  min-width: 0;
  max-width: 100%;
  padding-block-start: 8px;
  gap: 12px;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
${panel} :where(*, *::before, *::after) { box-sizing: border-box; min-width: 0; }
${panel} .settings-devices-header {
  display: flex;
  gap: 12px;
  justify-content: space-between;
  align-items: center;
}
${panel} .settings-devices-header h2 { margin: 0; font-size: 22px; line-height: 1.25; font-weight: 600; }
${panel}:focus-visible { outline: none; }
${panel}:focus-visible .settings-devices-header h2 { padding-inline-start: 10px; box-shadow: inset 3px 0 var(--accent); }
${panel} .settings-devices-add-hint a { text-decoration: none; }
${panel} .settings-devices-filter {
  background: var(--surface);
  color: var(--fg);
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  padding: 6px 12px;
  width: 100%;
}
${panel} .account-devices-refresh { flex-wrap: nowrap; gap: 12px; margin-bottom: 12px; }
${panel} .account-devices-refresh button { flex: none; }
${panel} :is(.rx-section-hint, .account-devices-last-checked, .account-devices-count) {
  color: var(--fg-muted);
  font-size: 12px;
  line-height: 1.5;
}
${panel} .rx-section-hint { margin: 12px 0 0; }
${panel} .account-devices-guidance { padding: 0 10px 10px; border-bottom: 1px solid var(--border); }
${panel} .account-devices-row--current .account-devices-cell { border-bottom: none; padding-bottom: 8px; }
${panel} .account-devices-guidance .rx-section-hint { margin: 0; }
${panel} .account-devices-count { margin: 0 0 8px; }
${panel} .account-devices-table-scroll {
  container-type: inline-size;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${panel} .account-devices-table { table-layout: fixed; margin: 0; font-size: 13px; line-height: 1.5; }
${panel} .account-devices-th { padding: 9px 10px; font-size: 12px; background: var(--surface-sunk); }
${panel} .account-devices-th:first-child { width: 29%; }
${panel} .account-devices-th:nth-child(2) { width: 22%; }
${panel} .account-devices-th:last-child { width: 212px; }
${panel} .account-devices-cell { padding: 12px 10px; vertical-align: middle; }
${panel} tr:last-child .account-devices-cell { border-bottom: none; }
${panel} .account-devices-name { font-weight: 600; font-size: 14px; }
${panel} .account-devices-kind { display: inline; font-size: 12px; }
${panel} .account-devices-current-badge { display: inline-block; margin: 2px 0 0 4px; padding: 1px 7px; font-size: 12px; }
${panel} .account-devices-id { font-size: 12px; font-weight: 400; color: var(--fg-muted); }
${panel} :is(.account-devices-confirm-heading, .account-devices-target) .account-devices-id { display: inline-block; max-width: 100%; }
${panel} .account-devices-id bdi { font-family: ui-monospace, monospace; }
${panel} .account-devices-cell .account-devices-id { display: block; }
${panel} .account-devices-draft { display: block; font-size: 12px; font-weight: 600; color: var(--accent); }
${panel} .account-devices-paired-label { display: none; }
${panel} .account-devices-row--connected .account-devices-cell--status::before {
  content: '';
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 6px;
  border-radius: 50%;
  background: var(--accent);
}
${panel} :is(button, input, .settings-devices-add-hint a) {
  min-width: 44px;
  min-height: var(--wc-control-h);
  max-width: 100%;
  font-size: 13px;
}
${panel} :is(button, .settings-devices-add-hint a) {
  height: auto;
  padding: 6px 10px;
  border-radius: var(--wc-radius, 9px);
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
}
${panel} .account-devices-actions button { font-size: 12px; }
${panel} :is(button, input, .settings-devices-add-hint a):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${panel} :is(.account-devices-actions, .account-devices-rename-actions, .account-devices-confirm-actions) { flex-wrap: wrap; gap: 8px; }
${panel} :is(.account-devices-rename-cell, .account-devices-confirm-cell) { padding: 10px; }
${panel} :is(.account-devices-rename, .account-devices-confirm-panel) {
  gap: 8px;
  padding: 12px;
  border-radius: var(--wc-radius, 9px);
  scroll-margin: 8px;
}
${panel} .account-devices-rename {
  border: 1px solid var(--border);
  background: var(--surface-sunk);
}
${panel} .account-devices-rename-label { font-size: 12px; line-height: 1.4; color: var(--fg); }
${panel} .account-devices-rename-input {
  width: 100%;
  min-width: 0;
  max-width: 100%;
  height: var(--wc-control-h);
  padding: 6px 10px;
  border-radius: var(--wc-radius, 9px);
  font-size: 14px;
  line-height: 1.4;
}
${panel} .account-devices-action[data-action="save-rename"] { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
${panel} .account-devices-action[data-action="save-rename"]:hover:not(:disabled):not([aria-disabled="true"]) { background: var(--accent-dim, var(--accent)); }
${panel} :is(.account-devices-confirm-heading, .account-devices-target) { font-size: 15px; line-height: 1.4; font-weight: 600; }
${panel} .account-devices-confirm-recover { font-size: 13px; color: var(--fg); }
${panel} .account-devices-confirm-actions { margin-top: 2px; }
${panel} :is(.account-devices-list-error, .account-devices-rename-error, .account-devices-confirm-error) {
  padding: 12px;
  border: 1px solid var(--danger);
  border-radius: var(--wc-radius, 9px);
  background: var(--danger-weak);
  color: var(--fg);
  font-size: 13px;
  line-height: 1.5;
}
${panel} .account-devices-list-error { flex-wrap: wrap; gap: 12px; }
${panel} .account-devices-list-error-text { flex: 1 1 16rem; }
${panel} .account-devices-revoke-success { margin-bottom: 12px; padding: 12px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface); }
${panel} .account-devices-empty { padding: 16px 12px; }

@container (max-width: 610px) {
  ${panel} :is(.account-devices-table, tbody, tr, td) { display: block; width: 100%; }
  ${panel} .account-devices-table thead { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
  ${panel} .account-devices-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    row-gap: 4px;
    padding: 12px;
    border-top: 1px solid var(--border);
  }
  ${panel} .account-devices-row:first-child { border-top: 0; }
  ${panel} .account-devices-row--current { padding-bottom: 8px; }
  ${panel} .account-devices-row--current .account-devices-cell { padding-bottom: 0; }
  ${panel} .account-devices-guidance { padding-inline: 12px; border-bottom: 0; }
  ${panel} .account-devices-cell { padding: 0; border-bottom: 0; }
  ${panel} :is(.account-devices-cell--name, .account-devices-cell--actions) { grid-column: 1 / -1; }
  ${panel} .account-devices-name { display: inline; }
  ${panel} :is(.account-devices-cell--status, .account-devices-cell--paired) { font-size: 12px; color: var(--fg-muted); }
  ${panel} .account-devices-cell--paired { text-align: right; }
  ${panel} .account-devices-paired-label { display: inline; }
  ${panel} .account-devices-actions { display: flex; margin-top: 5px; }
  ${panel} .account-devices-actions button { flex: 1; }
  ${panel} .account-devices-cell--actions:has(.account-devices-action-placeholder) { display: none; }
  ${panel} :is(.account-devices-rename-cell, .account-devices-confirm-cell) { padding: 0 8px 8px; }
  ${panel} :is(.account-devices-rename, .account-devices-confirm-panel) { padding: 10px; }
  ${panel} .account-devices-rename-actions button { flex: 1; }
}
@container (max-width: 309px) {
  ${panel} .account-devices-row:has(.account-devices-id) :is(.account-devices-cell--status, .account-devices-cell--paired) {
    grid-column: 1 / -1;
    text-align: left;
  }
  ${panel} .account-devices-confirm-actions button { width: 100%; }
}
@container (min-width: 310px) and (max-width: 610px) {
  ${panel} .account-devices-row--current { grid-template-columns: 1fr auto; }
  ${panel} .account-devices-row--current .account-devices-cell--name { grid-column: 1; }
  ${panel} .account-devices-row--current .account-devices-cell--actions { grid-area: 1 / 2 / 3 / 3; align-self: center; }
  ${panel} .account-devices-row--current .account-devices-cell--paired { text-align: left; }
}
@media (max-width: 640px) {
  ${panel} { --wc-control-h: 44px; }
  ${panel} :is(.account-devices-rename-input, .settings-devices-filter) { font-size: 16px; }
}
`;
