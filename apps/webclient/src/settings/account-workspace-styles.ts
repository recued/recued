/** Layout follows the available Settings column, including when the rail is visible. */
const panel = '[data-recued-account-binding-panel]';

export const ACCOUNT_BINDING_PANEL_STYLES = `
[data-recued-settings-section="account"] { scroll-margin-block-start: 12px; outline-offset: 4px; }
${panel} {
  --wc-control-h: 40px;
  --account-pad: 16px;
  container: account / inline-size;
  display: grid;
  gap: 14px;
  min-width: 0;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
${panel} :where(*) { box-sizing: border-box; min-width: 0; }
${panel} :is(h2, h3, h4, p) { margin: 0; }
${panel} :is(h2, h3, h4) { font-weight: 600; letter-spacing: -0.01em; line-height: 1.35; }
${panel} h2 { font-size: 20px; }
${panel} h3 { font-size: 16px; }
${panel} h4 { font-size: 15px; }
${panel} .account-heading, ${panel} .account-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
${panel} .account-heading { justify-content: space-between; }
${panel} .account-card {
  display: grid;
  gap: 10px;
  padding: var(--account-pad);
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${panel} .account-identity { gap: 0; padding: 0; }
${panel} .account-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px 12px;
  align-items: center;
  padding: 14px var(--account-pad);
}
${panel} .account-row + .account-row { border-top: 1px solid var(--border); }
${panel} .account-identity-info { display: grid; gap: 4px; }
${panel} .account-identity-info .account-heading { justify-content: start; }
${panel} .account-identity-info > span { color: var(--fg-muted); }
${panel} .account-row > :is(p, .account-review, details, .rx-btn-primary) { grid-column: 1 / -1; }
${panel} .account-row:has(.account-details) { padding-bottom: 4px; }
${panel} .account-row:has(.account-details) > :is(p, .account-review, .rx-btn-primary):last-child { margin-bottom: 10px; }
${panel} .account-details summary {
  width: fit-content;
  max-width: 100%;
  cursor: pointer;
  color: var(--accent);
  font-weight: 600;
  padding-block: 10px;
  min-height: var(--wc-control-h);
}
${panel} .account-details[open] { padding-bottom: 10px; }
${panel} .account-bind-kv {
  display: grid;
  grid-template-columns: minmax(100px, 25%) 1fr;
  gap: 4px 12px;
  padding-block: 3px;
}
${panel} .account-bind-k, ${panel} .account-note { color: var(--fg-muted); }
${panel} .account-bind-v { font-weight: 600; }
${panel} .account-details button { margin-top: 8px; }
${panel} .account-public { gap: 12px; }
${panel} .account-services { display: grid; }
${panel} .account-service {
  display: grid;
  grid-template-columns: minmax(125px, 24%) minmax(0, 1fr) auto;
  gap: 4px 10px;
  align-items: center;
  padding-block: 8px;
}
${panel} .account-service + .account-service { border-top: 1px solid var(--border); }
${panel} .account-service-label { grid-column: 1; font-weight: 600; }
${panel} .account-service-value { grid-column: 2; grid-row: 1; }
${panel} .account-service-value:empty { display: none; }
${panel} .account-service-value strong { color: var(--fg); font-weight: 500; }
${panel} .account-service .account-status { grid-column: 3; justify-self: end; }
${panel} .account-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--fg-muted);
  background: var(--surface-sunk);
  border-radius: 12px;
  padding: 3px 9px;
  font-size: 12px;
  font-weight: 600;
}
${panel} .account-status[data-tone="active"] { background: var(--accent-weak); color: var(--accent); }
${panel} .account-status[data-tone="active"]::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
${panel} .account-status[data-tone="error"] { background: var(--danger-weak); color: var(--danger); }
${panel} :is(.account-result, .account-bind-error, .account-review) {
  padding: 12px;
  border-radius: var(--wc-radius, 9px);
  background: var(--accent-weak);
  scroll-margin-block: 12px;
}
${panel} .account-bind-error { background: var(--danger-weak); border-inline-start: 3px solid var(--danger); }
${panel} .account-review { display: grid; gap: 10px; }
${panel} .account-review[data-recued-account-binding-unbind-confirmation] { background: var(--surface-sunk); }
${panel} .account-extras { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
${panel} .account-extras .account-card { grid-template-rows: auto auto 1fr auto; align-items: start; }
${panel} :is(button, .account-bind-dashboard-link) {
  min-height: var(--wc-control-h);
  max-width: 100%;
  min-width: 44px;
  height: auto;
  justify-self: start;
  white-space: normal;
  padding: 8px 13px;
  border-radius: var(--wc-radius, 9px);
  font-size: 13px;
  line-height: 1.4;
  scroll-margin-block: 12px;
  overflow-wrap: anywhere;
}
${panel} :is(button, a) > svg { flex-shrink: 0; }
${panel} .account-bind-dashboard-link { color: var(--accent); text-decoration: none; }
${panel} :is(button, a, summary):focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
@media (max-width: 640px), (pointer: coarse) {
  ${panel} { --wc-control-h: 44px; --account-pad: 12px; gap: 12px; }
}
@container account (max-width: 555px) {
  ${panel} .account-extras { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  ${panel} .account-service { grid-template-columns: minmax(0, 1fr) auto; }
  ${panel} .account-service .account-status { grid-column: 2; max-width: 148px; }
  ${panel} .account-service-value { grid-column: 1 / -1; grid-row: 2; }
  ${panel} .account-identity-info .account-heading { gap: 4px 8px; }
  ${panel} .account-identity-info h3 { font-size: 14px; }
  ${panel} .account-row { gap: 6px; padding-top: 12px; }
  ${panel} :is(button, .account-bind-dashboard-link) { padding-inline: 10px; }
  ${panel} :is(.rx-btn-primary, .account-extras a) { width: 100%; }
  ${panel} .account-actions { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
  ${panel} .account-actions .rx-btn-danger { width: 100%; }
}
@container account (max-width: 308px) {
  ${panel} :is(.account-actions, .account-row, .account-bind-kv, .account-service) { grid-template-columns: minmax(0, 1fr); }
  ${panel} .account-service .account-status { grid-column: 1; justify-self: start; max-width: 100%; }
  ${panel} :is(button, .account-bind-dashboard-link) { width: 100%; }
}
`;
