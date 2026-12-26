/** Only the open Timezone tab compacts Server navigation. The clock and
 * draft are independently updated so the picker keeps its native editor. */
const panel = '[data-recued-server-timezone-panel]';
const tab = '[data-recued-settings-subtab-panel="timezone"]';
const server = `[data-recued-settings-section="server"]:has(${tab}[data-active="true"])`;

export const TIMEZONE_WORKSPACE_STYLES = `
[data-recued-settings-route]:has([data-recued-settings-section="server"][data-active="true"] ${tab}[data-active="true"]) {
  max-width: var(--wc-content-max, 1160px);
  grid-template-columns: minmax(0, 1fr);
}
${tab}[data-active="true"] { min-width: 0; min-height: calc(100dvh - 96px); }
${server} { gap: 12px; min-width: 0; }
${server} > h2 { margin: 0; font-size: 20px; }
${server} .settings-subtabs {
  flex-wrap: nowrap;
  overflow-x: auto;
  min-width: 0;
  max-width: 100%;
  scrollbar-width: thin;
}
${server} .settings-subtab { flex: none; min-height: 44px; scroll-margin-top: 6px; }
${server} .settings-subtab:focus-visible { outline-offset: -3px; }
${panel}, ${panel} * { box-sizing: border-box; }
${panel} {
  --wc-control-h: 44px;
  --tz-note: color-mix(in srgb, var(--fg-muted) 78%, var(--fg));
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  align-self: start;
  gap: 14px;
  width: 100%;
  max-width: 700px;
  min-width: 0;
  padding: 20px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
  color: var(--fg);
  font-size: 14px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
${panel} :is(p, h3, fieldset, legend) { margin: 0; padding: 0; }
${panel} h3 { font-size: 19px; font-weight: 600; line-height: 1.2; }
${panel} .server-timezone-current {
  padding: 11px 14px;
  border-inline-start: 3px solid var(--accent);
  border-radius: var(--wc-radius, 9px);
  background: var(--accent-weak);
  color: var(--tz-note);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
${panel} [data-recued-server-timezone-clock-role="authoritative"] { color: var(--fg); font-size: 15px; }
${panel} [data-recued-server-timezone-clock-role="authoritative"] > span:last-child {
  display: block;
  font-size: 13px;
  margin-bottom: 3px;
}
${panel} fieldset {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  border: 0;
  min-inline-size: 0;
}
${panel} legend { margin-bottom: 7px; font-weight: 600; }
${panel} fieldset label {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 9px;
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  font-size: 13px;
  cursor: pointer;
}
${panel} fieldset label:has(input:checked) { border-color: var(--accent); background: var(--accent-weak); }
${panel} input[type="radio"] { flex: none; width: 17px; height: 17px; margin: 0; accent-color: var(--accent); }
${panel} .server-timezone-field { display: flex; flex-direction: column; gap: 5px; }
${panel} .server-timezone-field > span { font-size: 13px; font-weight: 600; }
${panel} input[type="text"] {
  width: 100%;
  min-width: 0;
  height: var(--wc-control-h);
  padding: 6px 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  color: var(--fg);
  background: var(--surface);
  font: inherit;
}
${panel} .server-timezone-help { margin-top: 4px; color: var(--tz-note); font-size: 12px; }
${panel} .server-timezone-proposal {
  padding: 9px 12px;
  border-radius: var(--wc-radius, 9px);
  background: var(--surface-sunk);
  font-size: 13px;
}
${panel} [hidden] { display: none; }
${panel} .server-timezone-feedback { display: grid; gap: 8px; font-size: 13px; color: var(--tz-note); }
${panel} :is(.server-timezone-feedback, .server-timezone-proposal):empty { display: none; }
${panel} [role="alert"] { color: var(--fg); border-inline-start: 3px solid var(--danger); padding: 4px 10px; }
${panel} button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  justify-self: start;
  min-width: 96px;
  min-height: var(--wc-control-h);
  max-width: 100%;
  height: auto;
  padding: 6px 14px;
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-weight: 600;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
}
${panel} [data-recued-server-timezone-save]:enabled {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
${panel} button:disabled { color: var(--tz-note); border-color: var(--border); background: var(--surface-sunk); cursor: not-allowed; }
${panel} :is(button, input):focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
@media (max-width: 640px), (max-height: 660px) {
  ${server} { gap: 8px; }
  ${panel} { padding: 12px; gap: 10px; }
  ${panel} .server-timezone-current { padding: 8px 10px; font-size: 12px; }
  ${panel} [data-recued-server-timezone-clock-role="authoritative"] { font-size: 14px; }
  ${panel} input[type="text"] { font-size: 16px; }
  ${panel} fieldset label { line-height: 1.35; padding: 7px; font-size: 12px; }
}
@media (max-width: 640px) {
  ${panel} button { width: 100%; }
}
@media (max-height: 500px) and (min-width: 351px) {
  ${panel} { padding: 8px; gap: 6px; }
  ${panel} .server-timezone-current { padding: 4px 8px; line-height: 1.3; }
  ${panel} .server-timezone-field { gap: 2px; }
  ${panel} .server-timezone-help { margin-top: 2px; }
  ${panel} legend { margin-bottom: 3px; }
}
@media (max-width: 350px) {
  ${panel} fieldset { grid-template-columns: minmax(0, 1fr); gap: 5px; }
}
`;
