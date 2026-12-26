/** Maintenance owns these rules; the shared Housekeeping renderers retain
 * their defaults everywhere else. Table roles and headers survive the narrow
 * layout, while visual cell labels stay out of the accessibility tree. */
const host = '[data-recued-maintenance-panel-host]';
const tab = '[data-recued-settings-subtab-panel="maintenance"]';
const server = `[data-recued-settings-section="server"]:has(${tab}[data-active="true"])`;

export const MAINTENANCE_WORKSPACE_STYLES = `
[data-recued-settings-route]:has([data-recued-settings-section="server"][data-active="true"] ${tab}[data-active="true"]) {
  max-width: var(--wc-content-max, 1160px);
  grid-template-columns: minmax(0, 1fr);
}
${tab}[data-active="true"] { min-height: calc(100dvh - 96px); }
${server} [data-recued-settings-subtab="maintenance"] { scroll-margin-top: 6px; }
${server} { gap: 12px; font-size: 13px; line-height: 1.5; }
${server} > h2 { margin: 0; font-size: 20px; line-height: 1.3; font-weight: 600; }
${host} {
  --wc-control-h: 40px;
  --maintenance-alert: color-mix(in srgb, var(--danger) 76%, var(--fg));
  --maintenance-muted: color-mix(in srgb, var(--fg-muted) 85%, var(--fg));
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
${host} :where(*, *::before, *::after) { box-sizing: border-box; }
${host} .housekeeping-panel {
  min-width: 0;
  gap: 12px;
  font-size: 13px;
  line-height: 1.5;
}
${host} .housekeeping-header, ${host} .maintenance-storage-warning {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
}
${host} .housekeeping-header > div { min-width: 0; }
${host} .maintenance-shortcuts { display: flex; flex-wrap: wrap; gap: 8px; }
${host} .maintenance-storage-warning { color: var(--maintenance-alert); }
${host} .maintenance-storage-warning p { margin: 0; flex: 1 1 15rem; }
${host} .maintenance-storage-warning + p { margin-top: 8px; }
${host} .housekeeping-maintenance:focus-visible, ${host} [data-recued-maintenance-check]:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
${host} .housekeeping-header h2 {
  margin: 0;
  font-size: 18px;
  line-height: 1.4;
  font-weight: 600;
}
${host} .housekeeping-summary {
  max-width: 76ch;
  color: var(--maintenance-muted);
  font-size: 13px;
  line-height: 1.5;
}
${host} .housekeeping-maintenance {
  container: maintenance-section / inline-size;
  scroll-margin-block-start: 16px;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${host} .maintenance-attention {
  border-color: color-mix(in srgb, var(--danger) 36%, var(--border));
  background: color-mix(in srgb, var(--danger) 3%, var(--surface));
}
${host} .maintenance-attention > h3, ${host} .maintenance-storage-row--attention :is(th[scope="row"], .maintenance-storage-state, .maintenance-storage-size) {
  color: var(--maintenance-alert);
}
${host} .housekeeping-maintenance > h3 {
  margin: 0 0 8px;
  font-size: 16px;
  line-height: 1.4;
  font-weight: 600;
}
${host} .housekeeping-maintenance > .housekeeping-summary { margin-bottom: 10px; }
${host} .housekeeping-task-table {
  width: 100%;
  table-layout: fixed;
  font-size: 13px;
}
${host} .housekeeping-task-table thead th {
  padding: 6px 8px;
  color: var(--maintenance-muted);
  font-size: 12px;
}
${host} .housekeeping-task-table :is(td, th[scope="row"]) {
  padding: 10px 8px;
  vertical-align: middle;
  border-bottom: 1px solid var(--border);
  overflow-wrap: anywhere;
}
${host} .housekeeping-task-table thead th:first-child { width: 35%; }
${host} .housekeeping-task-table :is(th, td):first-child { padding-left: 0; }
${host} .housekeeping-task-table :is(th, td):last-child { padding-right: 0; }
${host} [data-recued-maintenance-storage] .housekeeping-task-table thead th:first-child { width: 16%; }
${host} .housekeeping-task-table thead th:has(.sr-only) { width: 132px; }
${host} .housekeeping-task-table tbody tr:last-child > * { border-bottom: 0; padding-bottom: 0; }
${host} :is(.housekeeping-task-action, .maintenance-storage-action) { text-align: end; }
${host} .housekeeping-task-id { margin-top: 2px; color: var(--maintenance-muted); font-size: 12px; font-weight: 400; }
${host} .housekeeping-task-desc { color: var(--fg); font-size: 14px; font-weight: 600; line-height: 1.4; }
${host} .housekeeping-task-error {
  color: var(--fg);
  font-weight: 400;
  margin-top: 3px;
  white-space: pre-wrap;
}
${host} .housekeeping-task-row[data-task-status="error"] .housekeeping-task-status {
  color: var(--maintenance-alert);
  font-weight: 600;
}
${host} .maintenance-storage-size { white-space: normal; }
${host} .maintenance-storage-row:not(.maintenance-storage-row--attention) th[scope="row"] { color: var(--fg); }
${host} .maintenance-storage-size meter {
  display: block;
  margin-top: 6px;
  height: 5px;
  width: 100%;
  max-width: 270px;
  border: 0;
  border-radius: 4px;
  background: var(--border);
  appearance: none;
  --fill: var(--accent);
}
${host} .maintenance-storage-row--attention meter { --fill: var(--maintenance-alert); }
${host} meter::-webkit-meter-bar { background: var(--border); border: 0; }
${host} meter::-webkit-meter-optimum-value { background: var(--fill); }
${host} meter::-moz-meter-bar { background: var(--fill); }
${host} .maintenance-storage-receipt { color: var(--maintenance-muted); font-size: 12px; line-height: 1.5; }
${host} .housekeeping-cell-label { display: none; }
${host} .housekeeping-task-empty { margin: 0; color: var(--fg-muted); font-size: 12px; }
${host} .maintenance-reclaim-progress { display: block; margin-top: 6px; scroll-margin-block: 8px; font-size: 12px; line-height: 1.5; }
${host} .maintenance-reclaim-progress:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: var(--wc-radius, 9px); }
${host} > .housekeeping-loading,
${host} > .housekeeping-panel:has(> .housekeeping-error) { margin: 0; padding: 16px; border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 14px); background: var(--surface); font-size: 13px; line-height: 1.5; }
${host} :is(button, a) {
  height: auto;
  scroll-margin-block: 8px;
  border-radius: var(--wc-radius, 9px);
  min-width: 44px;
  min-height: var(--wc-control-h, 40px);
  max-width: 100%;
  padding: 6px 12px;
  font-size: 12px;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
}
${host} :is(button, a):focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
${host} .housekeeping-runnow-dialog { padding: 16px; }
${host} .housekeeping-runnow-dialog-card {
  gap: 12px;
  width: min(480px, 100%);
  max-width: 100%;
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  padding: 20px;
  border-radius: var(--wc-radius-lg, 14px);
  font-size: 13px;
}
${host} .housekeeping-runnow-dialog-title { flex-shrink: 0; font-size: 16px; line-height: 1.4; font-weight: 600; }
${host} .housekeeping-runnow-dialog-body { min-height: 0; overflow-y: auto; }
${host} .housekeeping-runnow-dialog-actions { flex-shrink: 0; flex-wrap: wrap; align-items: stretch; gap: 8px; }
@container maintenance-section (max-width: 680px) {
  ${host} .housekeeping-task-table { display: block; table-layout: auto; }
  ${host} .housekeeping-task-table thead {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  ${host} .housekeeping-task-table tbody { display: grid; }
  ${host} .housekeeping-task-table tbody tr {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 12px;
    padding-block: 12px;
    border-bottom: 1px solid var(--border);
  }
  ${host} .housekeeping-task-table tbody tr:first-child { padding-top: 2px; }
  ${host} .housekeeping-task-table tbody tr:last-child { padding-bottom: 0; border-bottom: 0; }
  ${host} .housekeeping-task-table tbody :is(td, th[scope="row"]) {
    display: block;
    min-width: 0;
    padding: 0;
    border: 0;
  }
  ${host} .housekeeping-task-name,
  ${host} .housekeeping-task-status,
  ${host} .housekeeping-task-action,
  ${host} .maintenance-storage-row th[scope="row"],
  ${host} .maintenance-storage-size,
  ${host} .maintenance-storage-state,
  ${host} .maintenance-storage-receipt,
  ${host} .maintenance-storage-action { grid-column: 1 / -1; }
  ${host} .maintenance-storage-row th[scope="row"] { font-size: 14px; }
  ${host} .housekeeping-task-last:not(:has(+ .housekeeping-task-cost)) { grid-column: 1 / -1; }
  ${host} :is(.housekeeping-task-action, .maintenance-storage-action) { text-align: start; }
  ${host} .housekeeping-task-table .housekeeping-cell-label {
    display: inline-block;
    margin-right: 6px;
    color: var(--maintenance-muted);
    font-size: 12px;
    font-weight: 600;
  }
  ${host} :is(.housekeeping-task-action, .maintenance-storage-action) > button { width: 100%; }
}
@media (max-width: 640px) {
  ${host} { --wc-control-h: 44px; }
  ${host} .maintenance-shortcuts { width: 100%; }
  ${host} .maintenance-shortcuts button { flex: 1 1 auto; padding-inline: 6px; }
  ${host} .housekeeping-runnow-dialog-card { padding: 16px; }
  ${host} .housekeeping-runnow-dialog-actions > button { flex: 1 1 10rem; }
  ${host} > .housekeeping-panel:has(> .housekeeping-error) > div > button { width: 100%; }
  ${host} .housekeeping-maintenance { padding: 12px; }
}
`;
