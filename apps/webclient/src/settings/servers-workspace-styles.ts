/** Settings → Servers. Fit the roster to the Settings content column, which
 * can be narrow even on a desktop with the rail open. */
const section = '[data-recued-settings-section="servers"]';
const panel = `${section} [data-server-address-panel]`;
const row = `${panel} [data-server-address-row]`;
const status = '[data-server-address-status]';
const closed = `${row}:is([data-server-address-row-state="idle"], [data-server-address-row-state="saved"])`;

export const SERVERS_WORKSPACE_STYLES = `
${section} {
  --wc-control-h: 40px;
  gap: 16px;
  min-width: 0;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
${section} :where(*) { box-sizing: border-box; min-width: 0; }
${section} > h2 { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.3; }
${section} > p { margin: -10px 0 0; color: var(--fg-muted); }
${panel} { display: grid; container: servers / inline-size; gap: 12px; }
${panel} [data-server-address-roster] {
  display: grid;
  justify-items: start;
  gap: 10px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${panel} [data-server-address-roster][hidden], ${panel} .server-address-rows:empty { display: none; }
${panel} p { margin: 0; }
${panel}[data-server-address-roster-state="error"] [data-server-address-roster] { border-color: var(--danger); }
${panel} button {
  min-width: 44px;
  min-height: var(--wc-control-h);
  max-width: 100%;
  height: auto;
  padding: 8px 13px;
  border-radius: var(--wc-radius, 9px);
  font-size: 13px;
  line-height: 1.4;
  white-space: normal;
}
${panel} :is(button, input, ${status}):focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
${panel} .server-address-rows {
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${row} {
  display: grid;
  gap: 12px;
  padding: 18px;
  scroll-margin-block: 8px;
}
${row}:first-child { border-start-start-radius: inherit; border-start-end-radius: inherit; }
${row}:last-child { border-end-start-radius: inherit; border-end-end-radius: inherit; }
${row} + [data-server-address-row] { border-top: 1px solid var(--border); }
${row}[data-server-address-connected] {
  background: color-mix(in srgb, var(--accent) 5%, var(--surface));
}
${row} .server-address-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 10px; }
${row} h3 { margin: 0; font-size: 16px; line-height: 1.4; font-weight: 600; letter-spacing: -0.01em; }
${row} .server-address-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--accent-weak);
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}
${row} .server-address-badge::before {
  content: "";
  width: 6px;
  height: 6px;
  background: currentColor;
  border-radius: 50%;
}
${row} code { display: block; font-size: 13px; font-variant-ligatures: none; overflow-wrap: anywhere; }
${row} .server-address-current { display: grid; gap: 4px; color: var(--fg-muted); }
${row} .server-address-review { display: grid; gap: 12px; scroll-margin-block: 10px; }
${row} .server-address-field { display: grid; gap: 6px; font-weight: 600; }
${row} input {
  width: 100%;
  height: 44px;
  padding: 8px 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-weight: 400;
  font-size: 14px;
}
${row} ${status} {
  padding: 10px 12px;
  border-radius: var(--wc-radius, 9px);
  background: var(--surface-sunk);
  color: var(--fg);
}
${row} ${status}:empty { display: none; }
${row} ${status} code { margin-top: 5px; font-weight: 600; }
${row}[data-server-address-row-state="refused"] ${status} {
  background: var(--danger-weak);
  border-inline-start: 3px solid var(--danger);
}
${row}:is([data-server-address-row-state="verified"], [data-server-address-row-state="saved"]) ${status} {
  background: var(--accent-weak);
  border-inline-start: 3px solid var(--accent);
}
${row} .server-address-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
${closed} { grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 14px; }
${closed} .server-address-current { grid-column: 1; }
${closed} .server-address-review { display: contents; }
${closed} .server-address-actions { grid-column: 2; grid-row: 1 / 3; }
${closed} ${status} { grid-column: 1 / -1; margin-top: 8px; }
@container servers (max-width: 510px) {
  ${row} { padding: 12px; }
  ${row} .server-address-actions > button { flex: 1 1 auto; min-height: 44px; }
  ${row} input { font-size: 16px; }
  ${closed} { grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }
  ${closed} .server-address-actions { grid-row: 1; }
  ${closed} .server-address-current { grid-column: 1 / -1; }
  ${closed} button { padding-inline: 10px; font-size: 12px; }
}
@container servers (max-width: 310px) {
  ${closed} { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  ${closed} .server-address-actions { grid-column: 1; grid-row: auto; }
}
`;
