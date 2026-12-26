/** Key Health presentation. The panel retains its protection/read contract,
 * rotation gates, control references and focus ownership. */
const panel = '[data-recued-key-health-panel]';
const tab = '[data-recued-settings-subtab-panel="key-health"]';
const server = `[data-recued-settings-section="server"]:has(${tab}[data-active="true"])`;

export const KEY_HEALTH_WORKSPACE_STYLES = `
[data-recued-settings-route]:has([data-recued-settings-section="server"][data-active="true"] ${tab}[data-active="true"]) {
  max-width: var(--wc-content-max, 1160px);
  grid-template-columns: minmax(0, 1fr);
}
${server} { gap: 12px; font-size: 13px; line-height: 1.5; }
${server} > h2 { margin: 0; font-size: 20px; line-height: 1.3; font-weight: 600; }
${tab}[data-active="true"] { min-height: calc(100dvh - 96px); }
${tab},
${panel} { min-width: 0; max-width: 100%; }
${panel} {
  --wc-control-h: 40px;
  container: key-health / inline-size;
  gap: 12px;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
${panel} :where(*, *::before, *::after) { box-sizing: border-box; min-width: 0; }
${panel}:not([data-recued-key-health-panel-state="idle"]) {
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${server} [data-recued-settings-subtab="key-health"] { scroll-margin-block-start: 6px; }
${panel} .key-health-title {
  font-size: 16px;
  line-height: 1.4;
  font-weight: 600;
}
${panel} .key-health-help { max-width: 76ch; line-height: 1.5; }
${panel} .key-health-overview {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
  gap: 12px;
}
${panel} .key-health-overview:empty { display: none; }
${panel} .key-health-group-title {
  margin: 6px 0 -4px;
  font-size: 14px;
  line-height: 1.4;
  font-weight: 600;
}
${panel} .key-health-list {
  gap: 0;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${panel} .key-health-card {
  gap: 8px;
  padding: 14px 16px;
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${panel} .key-health-list .key-health-card {
  border: 0;
  border-radius: 0;
  background: transparent;
}
${panel} .key-health-list .key-health-card + .key-health-card { border-top: 1px solid var(--border); }
${panel} .key-health-overview [data-recued-key-health-card] { border-left: 3px solid var(--danger); }
${panel} .key-health-card-title { font-size: 14px; line-height: 1.4; font-weight: 600; }
${panel} .key-health-card-desc { font-size: 13px; line-height: 1.45; }
${panel} .key-health-card-meta { gap: 6px 10px; font-size: 12px; }
${panel} .key-health-card-note { font-style: normal; }
${panel} :is(.key-health-chip, .keyfile-posture-chip) {
  max-width: 100%;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
  background: var(--surface-sunk);
  color: var(--fg);
}
${panel} :is(.key-health-chip-reported, .key-health-chip-overdue, .keyfile-posture-chip-unsealed) {
  background: var(--danger-weak);
  color: color-mix(in srgb, var(--danger) 84%, var(--fg));
  font-weight: 600;
}
${panel} .keyfile-posture-header {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  align-items: center;
}
${panel} .keyfile-posture-consequence {
  color: var(--fg);
  padding: 10px 12px;
  border-radius: var(--wc-radius, 9px);
  font-weight: 500;
}
${panel} .keyfile-posture-remediation { padding-top: 6px; }
${panel} .keyfile-posture-card summary {
  cursor: pointer;
  min-height: var(--wc-control-h);
  padding: 11px 0;
  font-weight: 600;
}
${panel} .key-health-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--wc-control-h);
  padding: 6px 12px;
  border-radius: var(--wc-radius, 9px);
  border: 1px solid var(--border-strong);
  color: var(--fg);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
}
${panel} .key-health-link:hover { background: var(--surface-sunk); }
@container key-health (min-width: 42rem) {
  ${panel} .key-health-list .key-health-card {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px 16px;
    align-items: center;
  }
  ${panel} .key-health-list .key-health-card-desc { grid-row: 2; }
  ${panel} .key-health-list .key-health-card-meta {
    grid-row: 1 / 3;
    grid-column: 2;
    justify-content: flex-end;
  }
  ${panel} .key-health-list .key-health-card:has(.key-health-card-actions) .key-health-card-meta {
    grid-row: 3;
    grid-column: 1;
    justify-content: flex-start;
    margin-top: 4px;
  }
  ${panel} .key-health-list .key-health-card-actions {
    grid-column: 2;
    grid-row: 1 / 4;
    justify-content: flex-end;
  }
}
${panel} .key-health-depair-warning {
  padding: 12px;
  border-left: 3px solid var(--danger);
  color: var(--fg);
  border-radius: 0 var(--wc-radius, 9px) var(--wc-radius, 9px) 0;
  background: var(--danger-weak);
}
${panel} :is(.key-health-card-actions, .key-health-actions) { gap: 8px; align-items: stretch; }
${panel} button.key-health-btn {
  min-width: 44px;
  min-height: var(--wc-control-h, 40px);
  max-width: 100%;
  height: auto;
  padding: 6px 12px;
  border-radius: var(--wc-radius, 9px);
  font-size: 12px;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
}
${panel} :is(button.key-health-btn, .key-health-link, summary, [tabindex="-1"]):focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
${panel} .key-health-result {
  grid-template-columns: minmax(0, 12rem) minmax(0, 1fr);
  gap: 8px 16px;
  padding: 12px;
  border-radius: var(--wc-radius, 9px);
  background: var(--surface-sunk);
  font-size: 13px;
  line-height: 1.5;
}
${panel} .key-health-result-label { font-size: 12px; line-height: 1.5; }
${panel} .key-health-result-value { overflow-wrap: anywhere; }
${panel} .key-health-error { padding: 12px; border-radius: var(--wc-radius, 9px); font-size: 13px; }
@media (max-width: 640px) {
  ${panel} { --wc-control-h: 44px; }
  ${panel}:not([data-recued-key-health-panel-state="idle"]),
  ${panel} .key-health-card { padding: 12px; }
  ${panel} :is(button.key-health-btn, .key-health-link) { flex: 1 1 10rem; }
  ${panel} .key-health-overview .key-health-card { gap: 6px; }
  ${panel} .keyfile-posture-consequence { padding: 0; background: transparent; }
  ${panel} .key-health-result { grid-template-columns: minmax(0, 1fr); gap: 6px; }
  ${panel} .key-health-result-value:not(:last-child) { margin-bottom: 6px; }
}
`;
