/** Styles for Server → Connect a device, including narrow Settings panes. */
const panel = '[data-recued-connect-device-panel]';
const tab = '[data-recued-settings-subtab-panel="connect-device"]';
const server = `[data-recued-settings-section="server"]:has(${tab}[data-active="true"])`;

export const CONNECT_DEVICE_WORKSPACE_STYLES = `
${server} { gap: 12px; font-size: 13px; line-height: 1.5; }
${server} > h2 { margin: 0; font-size: 20px; line-height: 1.3; font-weight: 600; }
${tab}, ${panel} { min-width: 0; max-width: 100%; }
${panel} {
  --wc-control-h: 40px;
  scroll-margin-block-start: 10px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--fg);
  overflow-wrap: anywhere;
}
${panel} :where(*, *::before, *::after) { box-sizing: border-box; min-width: 0; }
${panel} :where(p, h3, ol, ul, pre) { margin: 0; }
${panel} [role=tabpanel]:not([hidden]) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
/* Keep the device switch in place when the shorter view is selected. */
${panel} [data-recued-connect-device-view="this_computer"] {
  min-height: calc(100dvh - 146px);
  align-content: start;
}
${panel} [role=tabpanel][hidden] { display: none; }
${panel} :is(button, summary, .connect-device-url) {
  min-width: 44px;
  min-height: var(--wc-control-h);
  height: auto;
  max-width: 100%;
  padding: 8px 12px;
  border-radius: var(--wc-radius, 9px);
  font: inherit;
  font-weight: 600;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
}
${panel} :is(button, a, summary, pre, [tabindex="-1"]):focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
${panel} .connect-device-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface-sunk);
  padding: 4px;
}
${panel} .connect-device-tabs button {
  appearance: none;
  color: var(--fg-muted);
  background: transparent;
  border: 1px solid transparent;
  padding: 6px;
}
${panel} .connect-device-tabs button:hover { color: var(--fg); border-color: var(--border-strong); }
${panel} .connect-device-tabs [aria-selected=true] {
  color: var(--fg);
  background: var(--surface);
  border-color: var(--accent);
}
${panel} .connect-device-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  border-radius: var(--wc-radius-lg, 14px);
  padding: 16px;
  background: var(--surface);
  border: 1px solid var(--border);
}
${panel} .connect-device-card-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
  font-size: 16px;
  line-height: 1.4;
  font-weight: 600;
}
${panel} .connect-device-chip {
  padding: 4px 9px;
  font-size: 12px;
  line-height: 1.4;
  border-radius: 999px;
  background: var(--surface-sunk);
  color: var(--fg);
}
${panel} .connect-device-chip-ok { background: var(--accent-weak); }
${panel} .connect-device-url {
  display: flex;
  align-items: center;
  border: 1px solid var(--border-strong);
  background: var(--surface-subtle);
  font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--fg);
  text-underline-offset: 3px;
}
${panel} .connect-device-url:hover { border-color: var(--accent); }
${panel} .connect-device-pairing-steps {
  display: grid;
  gap: 9px;
  list-style: none;
  padding: 0;
  counter-reset: pair-step;
}
${panel} .connect-device-pairing-steps li {
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr);
  align-items: baseline;
  gap: 10px;
  counter-increment: pair-step;
}
${panel} .connect-device-pairing-steps code {
  display: inline-block;
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--surface-sunk);
  color: var(--fg);
  font: 600 12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace;
}
${panel} .connect-device-card > button { justify-self: start; }
${panel} .connect-device-pairing-steps li::before {
  content: counter(pair-step);
  display: grid;
  place-items: center;
  background: var(--accent-weak);
  color: var(--fg);
  border-radius: 50%;
  font-size: 12px;
  font-weight: 600;
  width: 22px;
  height: 22px;
}
${panel} :is(.connect-device-note, .connect-device-port-note, .connect-device-hosted-note) {
  font-size: 12px;
  line-height: 1.5;
  color: var(--fg-muted);
}
${panel} summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 3px 12px;
  border: 1px solid var(--border);
  background: var(--surface-subtle);
  list-style: none;
}
${panel} summary::-webkit-details-marker { display: none; }
${panel} summary::after {
  content: "";
  grid-area: 1 / 2;
  width: 8px;
  height: 8px;
  border: solid currentColor;
  border-width: 0 2px 2px 0;
  transform: translateY(-2px) rotate(45deg);
}
${panel} details[open] > summary::after { transform: translateY(2px) rotate(225deg); }
${panel} summary:hover, ${panel} details[open] > summary { border-color: var(--accent); }
${panel} .connect-device-routes { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; padding: 12px 0 4px; }
${panel} .connect-device-routes > p:first-child { font-weight: 600; }
${panel} .connect-device-routes summary span { grid-column: 1; font-size: 12px; font-weight: 400; color: var(--fg-muted); }
${panel} .connect-device-routes details p { margin-top: 10px; }
${panel} .connect-device-command {
  max-width: 100%;
  margin-top: 8px;
  padding: 12px;
  border-radius: var(--wc-radius, 9px);
  background: var(--surface-sunk);
  overflow-x: auto;
  overscroll-behavior-x: contain;
  white-space: pre;
  tab-size: 2;
}
${panel} .connect-device-command code { font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
${panel} .connect-device-check-block {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 12px;
}
${panel} .connect-device-check-block > .connect-device-note { flex: 1 1 220px; }
${panel} :is(.connect-device-check-status, .connect-device-check-error) { scroll-margin-block: 12px; }
${panel} .connect-device-check-status { flex: 1 1 270px; font-weight: 500; }
${panel} .connect-device-probe-detail { flex-basis: 100%; padding-left: 20px; font-size: 12px; color: var(--fg-muted); }
${panel} .connect-device-probe-detail li + li { margin-top: 6px; }
${panel} .connect-device-steps { display: grid; gap: 14px; list-style: none; padding: 14px 0 0; border-top: 1px solid var(--border); }
${panel} .connect-device-steps li { display: grid; grid-template-columns: 20px minmax(0, 1fr); align-items: baseline; gap: 8px 10px; }
${panel} .connect-device-step-text { color: var(--fg-muted); }
${panel} .connect-device-step-text strong { display: block; color: var(--fg); }
${panel} .connect-device-step-text a {
  display: flex;
  align-items: center;
  min-height: var(--wc-control-h);
  text-underline-offset: 3px;
  color: var(--accent);
  font-weight: 600;
}
${panel} .connect-device-step-mark {
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1px solid var(--border-strong);
  font-size: 12px;
  font-weight: 600;
}
${panel} [data-recued-connect-device-step-done=true] .connect-device-step-mark {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
${panel} [data-recued-connect-device-step-done=unknown] .connect-device-step-mark { border-style: dashed; }
${panel} .connect-device-step-action {
  grid-column: 2;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 12px;
  font-size: 12px;
  color: var(--fg-muted);
}
${panel} .connect-device-step-action-note { flex: 1 1 220px; }
${panel} .connect-device-step-action-status { flex-basis: 100%; font-size: 13px; color: var(--fg); }
${panel} :is(.connect-device-check-error, .connect-device-step-action-error) {
  flex-basis: 100%;
  padding: 12px;
  border: 1px solid var(--danger);
  border-radius: var(--wc-radius, 9px);
  background: var(--danger-weak);
  color: var(--fg);
  font-size: 13px;
}
@media (max-width: 640px) {
  ${panel} { --wc-control-h: 44px; gap: 10px; }
  ${panel} .connect-device-card { padding: 12px; gap: 10px; }
  ${panel} button { width: 100%; }
}
@media (max-width: 340px) {
  ${panel} .connect-device-card { gap: 8px; padding: 10px; }
  ${panel} [role=tabpanel]:not([hidden]) { gap: 10px; }
  ${panel} .connect-device-pairing-steps { gap: 6px; }
}
`;
