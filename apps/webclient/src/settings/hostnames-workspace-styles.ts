/** Hostname inventory and editor presentation. The renderer keeps its
 * field/control ownership, verification gates and caller contract. */
const panel = '[data-recued-hostnames-panel]';
const tab = '[data-recued-settings-subtab-panel="hostnames"]';
const server = `[data-recued-settings-section="server"]:has(${tab}[data-active="true"])`;
const domains = `${tab} [data-recued-custom-domains]`;

export const HOSTNAMES_WORKSPACE_STYLES = `
[data-recued-settings-route]:has([data-recued-settings-section="server"][data-active="true"] ${tab}[data-active="true"]) {
  max-width: var(--wc-content-max, 1160px);
  grid-template-columns: minmax(0, 1fr);
}
${tab}[data-active="true"] { min-height: calc(100dvh - 96px); }
${server} { gap: 12px; font-size: 13px; line-height: 1.5; }
${server} > h2 { margin: 0; font-size: 20px; line-height: 1.3; font-weight: 600; }
${tab},
${panel} { min-width: 0; max-width: 100%; }
${panel} {
  --wc-control-h: 40px;
  container: hostname-workspace / inline-size;
  gap: 12px;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
${panel} :where(*, *::before, *::after),
${domains} :where(*, *::before, *::after) { box-sizing: border-box; min-width: 0; }
${panel} .hostnames-panel-header,
${panel} .hostnames-registry-header {
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 4px 10px;
}
${panel} .hostnames-registry-header h4 { margin-right: auto; }
${panel} .hostnames-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--wc-control-h);
  align-self: center;
  padding: 6px 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  background: var(--surface);
  color: var(--fg);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
}
${panel} .hostnames-link:hover { background: var(--surface-sunk); }
${panel} .hostnames-panel-title { font-size: 16px; line-height: 1.4; font-weight: 600; }
${panel} .hostnames-panel-list { gap: 8px; }
${panel} .hostnames-row-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  color: var(--fg-muted);
  font-size: 12px;
}
${panel} .hostnames-row-summary strong { color: var(--fg); font-weight: 500; }
${panel} :is(.hostnames-row, .hostnames-form, .hostnames-verify-form, .hostnames-detail-panel) {
  padding: 16px;
  gap: 12px;
  border-radius: var(--wc-radius-lg, 14px);
}
${panel} :is(.hostnames-form-title, .hostnames-detail-title, .hostnames-local-urls-title) {
  margin: 0;
  font-size: 16px;
  line-height: 1.4;
  font-weight: 600;
}
${panel} .hostnames-row-main { flex-flow: row wrap; align-items: center; justify-content: flex-start; gap: 6px 8px; }
${panel} .hostnames-row-name {
  flex: 1 1 12rem;
  max-width: 100%;
  font-size: 14px;
  line-height: 1.4;
  font-weight: 600;
}
${panel} :is(.hostnames-pill, .hostnames-cert-chip, .hostnames-delegation-chip) {
  flex: 0 0 auto;
  align-self: center;
  max-width: 100%;
  padding: 4px 10px;
  font-size: 12px;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
}
${panel} :is(.hostnames-row-meta, .hostnames-form-grid) { gap: 12px 16px; }
${panel} .hostnames-meta-label { margin-bottom: 4px; font-size: 12px; line-height: 1.4; }
${panel} .hostnames-meta-value { font-size: 13px; line-height: 1.5; }
${panel} .hostnames-field-label {
  margin-bottom: 6px;
  color: var(--fg);
  font-size: 12px;
  line-height: 1.4;
  font-weight: 600;
}
${panel} :is(button, input:not([type="checkbox"], [type="radio"]), select),
${domains} :is(button, input) {
  min-width: 44px;
  min-height: var(--wc-control-h, 40px);
  max-width: 100%;
  font-size: 13px;
}
${panel} button,
${domains} button {
  height: auto;
  padding: 6px 12px;
  border-radius: var(--wc-radius, 9px);
  font-size: 12px;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
}
${panel} :is(button, input, select, a, summary, [tabindex="-1"]):focus-visible,
${domains} :is(button, input):focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
${panel} :is(.hostnames-input, .hostnames-select) { height: var(--wc-control-h, 40px); padding: 6px 10px; border: 1px solid var(--border-strong); border-radius: var(--wc-radius, 9px); background: var(--surface); color: var(--fg); line-height: 1.4; }
${panel} label.hostnames-checkbox-label {
  min-width: 44px;
  min-height: 44px;
  max-width: 100%;
  gap: 10px;
  padding: 8px 0;
  font-size: 13px;
  line-height: 1.5;
}
${panel} .hostnames-checkbox-label input:is([type="checkbox"], [type="radio"]) {
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  margin: 0;
}
${panel} .hostnames-ports { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
${panel} .hostnames-ports .hostnames-checkbox-label {
  justify-content: center;
  gap: 8px;
  padding: 8px 6px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
  background: var(--surface);
}
${panel} .hostnames-ports-hint { margin-top: 6px; font-size: 12px; line-height: 1.5; }
${panel} [data-recued-hostnames-program-form] > p { margin: 0; }
${panel} .hostnames-actions { gap: 10px; }
${panel} .hostnames-row > .hostnames-actions { justify-content: flex-start; gap: 8px; }
${panel} .hostnames-panel-list .hostnames-row { padding: 12px 14px; gap: 8px; }
${panel} .hostnames-error { padding: 12px; border-radius: var(--wc-radius, 9px); color: color-mix(in srgb, var(--danger) 80%, var(--fg)); }
${panel} [data-recued-hostnames-address-confirm] { scroll-margin-block: 12px; }
${panel} [data-recued-hostnames-address-confirm] > p { margin: 0; }
${panel} [data-recued-hostnames-remove-confirm-panel] { padding: 12px; border-radius: var(--wc-radius, 9px); background: var(--surface-sunk); }
${panel} .hostnames-mono { font-size: 12px; overflow-wrap: anywhere; }
${panel} :is(.hostnames-local-urls, .hostnames-ddns, .hostnames-addresses) {
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${panel} .hostnames-ddns > p { margin: 0; }
/* WebKit counts native menu text beyond fitted address selects. Card padding
   contains that overflow and keeps the controls' focus rings visible. */
${panel} .hostnames-addresses { overflow: clip; }
/* D-426 § 6 — a path's address stays legible even beside a long host name. */
${panel} .hostnames-group { display: contents; }
${panel} [data-recued-hostnames-path-add] { align-self: flex-start; }
${panel} [data-recued-hostnames-paths] :is([hidden], .hostnames-path-list:empty, .hostnames-path-warning:empty, [role="alert"]:empty) { display: none; }
${panel} [data-recued-hostnames-path-form] > p { margin: 0; }
${panel} .hostnames-path-warning {
  padding: 10px 12px;
  background: var(--warn-bg);
  border-radius: var(--wc-radius, 9px);
}
${panel} .hostnames-path-link { color: var(--accent); text-underline-offset: 3px; }
${panel} .hostnames-path {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding-block: 12px;
  border-top: 1px solid var(--border);
}
${panel} .hostnames-path:last-child { border-bottom: 1px solid var(--border); }
${panel} .hostnames-path > div:first-child { flex: 1 1 18rem; }
${panel} .hostnames-path .hostnames-mono { font-size: 13px; font-weight: 600; }
${panel} .hostnames-path .hostnames-muted { margin-top: 4px; }
${panel} .hostnames-path-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding-inline: 4px;
  border: 0;
  background: transparent;
  color: var(--fg);
  font-weight: 600;
  cursor: pointer;
}
${panel} .hostnames-path-switch::before {
  content: '';
  width: 34px;
  height: 20px;
  border-radius: 12px;
  background: radial-gradient(circle at 10px 50%, var(--surface) 7px, transparent 8px) var(--fg-muted);
}
${panel} .hostnames-path-switch[aria-checked="true"]::before {
  background: radial-gradient(circle at 24px 50%, var(--on-accent) 7px, transparent 8px) var(--accent);
}
${panel} .hostnames-path-input { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
${panel} .hostnames-path-input > input { flex: 1 1 6rem; }
${panel} [data-recued-hostnames-path-form] .hostnames-form-grid > label {
  grid-template-rows: auto auto auto;
  grid-row: auto;
  align-content: start;
}
${panel} [data-recued-hostnames-paths][aria-busy="true"] button { cursor: progress; opacity: .65; }
@container hostname-workspace (max-width: 42rem) {
  ${panel} .hostnames-path .hostnames-actions { width: 100%; gap: 6px; justify-content: flex-start; }
  ${panel} .hostnames-path .hostnames-actions button { width: auto; padding-inline: 6px; }
  ${panel} .hostnames-path .hostnames-path-switch { margin-right: auto; }
}
${panel} .hostnames-local-url-row { flex-wrap: wrap; gap: 10px; padding: 12px; }
${panel} .hostnames-local-url-value { flex: 1 1 15rem; max-width: 100%; }
${panel} :is(.hostnames-address-grid, .hostnames-attention) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  gap: 12px;
}
${panel} :is(.hostnames-address-grid, .hostnames-attention):empty { display: none; }
${panel} .hostnames-address-row {
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 6px;
  scroll-margin-block: 8px;
}
${panel} .hostnames-address-row > p { grid-column: 1; font-size: 12px; line-height: 1.5; }
${panel} .hostnames-address-row > .hostnames-field-label { margin: 0; font-size: 13px; }
${panel} .hostnames-address-row select { width: 100%; text-overflow: ellipsis; }
${panel} :is(.hostnames-attention > *, .hostnames-expiry-notice) {
  padding: 12px;
  border-radius: var(--wc-radius, 9px);
}
${panel} .hostnames-expiry-notice {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  background: var(--warn-bg);
}
${panel} .hostnames-expiry-notice strong { color: var(--warn); }
${panel} .hostnames-attention .hostnames-address-row,
${panel} [data-recued-hostnames-expiry="expired"] { background: var(--danger-weak); }
${panel} .hostnames-attention .hostnames-field-label,
${panel} [data-recued-hostnames-expiry="expired"] strong,
${panel} .rx-btn-danger,
${panel} .hostnames-address-problem { color: color-mix(in srgb, var(--danger) 80%, var(--fg)); }
${panel} .hostnames-expiry-notice .hostnames-link { align-self: flex-start; margin-top: auto; }
${panel} .hostnames-expiry-notice summary { padding: 10px 0; min-height: var(--wc-control-h); cursor: pointer; }
${panel} .hostnames-address-row:has([data-recued-hostnames-address-confirm]) { grid-column: 1 / -1; }
${panel} [data-recued-hostnames-address-links] {
  padding-top: 10px;
  border-top: 1px solid var(--border);
  font-size: 12px;
}
${panel} [data-recued-hostnames-address-retry] { align-self: flex-start; }
${panel} [data-recued-hostnames-impact-error] { margin: 0 0 8px; }
@container hostname-workspace (min-width: 52rem) {
  ${panel} .hostnames-panel-list .hostnames-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: 16px;
  }
  ${panel} .hostnames-row > .hostnames-actions { grid-area: 1 / 2 / 3 / 3; align-self: center; }
  ${panel} .hostnames-row > :is(p, .hostnames-form, .hostnames-detail-panel, .hostnames-verify-form) { grid-column: 1 / -1; }
}
@container hostname-workspace (max-width: 30rem) {
  ${panel} .hostnames-registry-header h4 { flex-basis: 100%; }
  ${panel} .hostnames-registry-header .hostnames-link { flex: 1 1 8rem; }
  ${panel} .hostnames-row > .hostnames-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  ${panel} .hostnames-row > .hostnames-actions button { padding-inline: 4px; }
  ${panel} :is(.hostnames-address-grid, .hostnames-attention) { gap: 10px; }
  ${panel} .hostnames-address-grid > * + * { padding-top: 10px; border-top: 1px solid var(--border); }
}
${domains} {
  --wc-control-h: 40px;
  min-width: 0;
  max-width: 100%;
  padding: 16px;
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
${domains} .custom-domains-field-label { font-size: 12px; line-height: 1.4; font-weight: 600; color: var(--fg); }
${domains} .custom-domains-input { height: var(--wc-control-h, 40px); padding: 6px 10px; border-color: var(--border-strong); border-radius: var(--wc-radius, 9px); background: var(--surface); color: var(--fg); font-size: 13px; line-height: 1.4; }
/* Shared intrinsic caption rows keep paired fields aligned when labels wrap. */
${panel} :is(.hostnames-form, .hostnames-verify-form) { container: hostname-editor / inline-size; }
${panel} :is(.hostnames-row, .hostnames-detail-panel) { container: hostname-card / inline-size; }
${panel} .hostnames-form-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
${panel} .hostnames-form-grid > label:has(> .hostnames-field-label) {
  display: grid;
  grid-template-rows: subgrid;
  grid-row: span 2;
  row-gap: 6px;
}
${panel} .hostnames-form-grid > label > .hostnames-field-label { margin: 0; }
${panel} .hostnames-form-grid > .hostnames-checkbox-label { grid-row: span 2; align-self: end; }
${panel} .hostnames-verify-form:has(.hostnames-checkbox-label) .hostnames-form-grid { grid-template-columns: minmax(0, 1fr); }
${panel} .hostnames-row-meta > div { display: grid; grid-template-rows: subgrid; grid-row: span 2; row-gap: 4px; }
${panel} .hostnames-row-meta .hostnames-meta-label { margin: 0; }
${panel} .hostnames-status-progress { margin: 0; font-size: 12px; line-height: 1.5; }
${domains} :is(.custom-domains-intro, .custom-domains-status, .custom-domains-record-hint, .custom-domains-check-detail) { color: var(--fg-muted); }
${domains} .custom-domains-record { gap: 8px; padding: 12px; border-radius: var(--wc-radius, 9px); background: var(--surface-sunk); }
${domains} .custom-domains-record-label { font-size: 12px; text-transform: none; letter-spacing: 0; }
${domains} .custom-domains-record-row { display: grid; grid-template-columns: 3.5rem minmax(0, 1fr); align-items: start; gap: 8px; }
${domains} .custom-domains-record-hint { font-size: 12px; line-height: 1.5; }
${domains} .custom-domains-delegation { margin-left: 0; padding-left: 12px; gap: 8px; }
${domains} .custom-domains-apex { padding: 12px; border-radius: var(--wc-radius, 9px); color: var(--fg); }
${domains} .custom-domains-error { padding: 12px; border: 1px solid var(--danger); border-radius: var(--wc-radius, 9px); background: var(--danger-weak); color: var(--fg); font-size: 13px; line-height: 1.5; }
@container hostname-editor (max-width: 440px) {
  ${panel} .hostnames-form-grid { grid-template-columns: minmax(0, 1fr); }
  ${panel} .hostnames-ports { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container hostname-card (max-width: 440px) {
  ${panel} .hostnames-row-meta { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 640px) {
  ${panel}, ${domains} { --wc-control-h: 44px; }
  ${panel} :is(.hostnames-row, .hostnames-form, .hostnames-verify-form, .hostnames-detail-panel,
    .hostnames-local-urls, .hostnames-ddns, .hostnames-addresses),
  ${domains} { padding: 12px; }
  ${panel} .hostnames-actions button,
  ${panel} :is(.hostnames-ddns, .hostnames-local-url-row) > button,
  ${domains} button { width: 100%; justify-content: center; }
}
`;
