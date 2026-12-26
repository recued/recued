/** Backup status and navigation stay independent of the active form. */
const page = '[data-recued-webclient-content] [data-backup-workspace]';

export const BACKUP_WORKSPACE_STYLES = `
${page} {
  container: backups / inline-size;
  min-height: calc(100dvh - 60px);
  gap: 8px;
  max-width: 940px;
  min-width: 0;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  --wc-control-h: 40px;
}
${page} :where(*, *::before, *::after) { box-sizing: border-box; min-width: 0; }
${page} [hidden], ${page} p:empty { display: none !important; }
${page} > h2 { margin: 0; font-size: 20px; line-height: 1.3; font-weight: 600; }
${page} h3 { font-size: 16px; line-height: 1.35; margin: 0 0 8px; }
${page} p { margin: 8px 0; }
${page} :is(button, input:not([type=checkbox]), select, summary), ${page} a { min-height: var(--wc-control-h); }
${page} a { display: inline-flex; align-items: center; color: var(--accent); max-width: 100%; }
${page} button { max-width: 100%; white-space: normal; }
${page} :is(button, summary, a, input, select, textarea):focus-visible, ${page} [tabindex="-1"]:focus, ${page}:focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px; border-radius: var(--wc-radius, 8px);
}
${page} .backup-overview {
  display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center;
  gap: 6px 12px; margin-bottom: 2px; font-variant-numeric: tabular-nums;
}
${page} .backup-overview p { margin: 0; }
${page} .backup-monitoring { color: var(--fg-muted); }
${page} [data-remote-backups-refresh] { margin: 0; }
${page} [data-remote-backups-refresh][aria-busy=true] { color: var(--fg-muted); }
${page} [data-backup-tools-attention] {
  grid-column: 1 / -1; border-inline-start: 3px solid var(--accent);
  border-radius: 5px; background: var(--accent-weak); padding-inline: 12px 4px;
}
${page} [data-backup-warning] {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; font-weight: 600;
}
${page} [data-backup-warning] + [data-backup-warning] { border-top: 1px solid var(--border); }
${page} [data-backup-warning] button, ${page} [data-backup-checks] nav button {
  width: auto; border: 0; padding: 6px 10px; background: none; margin: 0; color: var(--accent); cursor: pointer; font: inherit;
}
${page} [data-backup-warning] button:hover, ${page} [data-backup-checks] nav button:hover { text-decoration: underline; }
${page} .settings-subtabs { margin: 0; border: 0; gap: 6px; }
${page} .settings-subtabs .settings-subtab {
  flex: 1 1 0; min-width: 0; min-height: 44px; margin: 0; padding: 6px 8px;
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  font-weight: 600; line-height: 1.35; color: var(--fg);
}
${page} .settings-subtabs .settings-subtab:hover { border-color: var(--border-strong); }
${page} .settings-subtabs .settings-subtab[aria-selected=true] {
  background: var(--accent-weak); border-color: var(--accent);
}
${page} :is([data-backup-card],[data-unattended-backups],[data-backup-history-card],[data-backup-checks] > div,[data-restore-readiness]) {
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 14px);
  margin: 0; padding: 16px;
}
${page} [data-recued-archive-backup-panel] { margin: 0; border: 0; padding: 0; background: transparent; }
${page} .archive-backup-block { max-width: none; gap: 10px; }
${page} .archive-backup-field { margin: 0; gap: 6px; }
${page} .rx-btn-primary { color: var(--on-accent); }
${page} :is(.archive-backup-manifest, textarea, .archive-backup-field input[type="text"]) { border-radius: var(--wc-radius, 9px); }
${page} label:has(> :is(select, input:not([type="checkbox"],[type="file"]))) {
  display: grid; grid-template-columns: 200px minmax(0,1fr); align-items: center; gap: 6px 12px;
  margin-block: 10px; font-size: 13px;
}
${page} :is(select,input:not([type="checkbox"],[type="file"])) {
  width: 100%; max-width: 100%; padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  font: inherit; background: var(--surface); color: var(--fg);
}
${page} :is(input[type="number"],input[type="time"]) { max-width: 12rem; }
${page} label:has(> input[type="checkbox"]) {
  display: grid; grid-template-columns: 18px minmax(0,1fr); align-items: center;
  gap: 8px; margin: 0; min-height: var(--wc-control-h); font-size: 13px;
}
${page} input[type="checkbox"] { grid-area: 1 / 1; width: 18px; height: 18px; margin: 0; }
${page} :is([data-backup-checks], [data-unattended-backups], [data-remote-backup-history], aside) button { margin: 4px 8px 4px 0; }
${page} :is([data-remote-backup-history],[data-drill-history]) { padding: 0; list-style: none; }
${page} .archive-backup-body { color: var(--fg-muted); max-width: 77ch; }
${page} .archive-backup-actions { gap: 8px; flex-wrap: wrap; }
${page} .archive-backup-actions button { margin: 0; }
${page} .archive-backup-toggle { display: flex; gap: 8px; min-height: var(--wc-control-h); align-items: center; }
${page} [data-backup-disclosure] { border: 1px solid var(--border); border-radius: 9px; }
${page} [data-backup-disclosure] > summary {
  cursor: pointer; padding: 10px 12px; min-height: 44px; font-weight: 600; align-content: center;
}
${page} [data-backup-disclosure-body] { padding: 0 12px 12px; }
${page} [data-backup-disclosure="manual-storage"] { background: var(--surface-sunk); }
${page} :is([data-backup-checks] > div,[data-restore-readiness]) { margin-top: 10px; }
${page} [data-backup-checks] p:focus, ${page} [data-unattended-status]:focus { background: var(--accent-weak); }
${page} [data-backup-disclosure="schedule"] { margin: 12px 0; }
${page} [data-backup-checks] > nav { display: flex; flex-wrap: wrap; padding-top: 6px; }
${page} [data-backup-checks] > nav button { flex-grow: 1; font-weight: 600; }
${page} [data-backup-checks] h3 { scroll-margin-block: 16px; }
${page} [data-remote-backup-history] { margin: 0; }
${page} [data-remote-backup-history] > li { border-top: 1px solid var(--border); padding-block: 12px; }
${page} [data-remote-backup-history] > li > p:first-child { margin-top: 0; font-weight: 600; }
${page} [data-remote-backup-history] summary { cursor: pointer; min-height: 44px; align-content: center; }
${page} :is([data-remote-backup-history], [data-drill-history]) li:last-child { padding-bottom: 0; }
${page} [data-restore-readiness] ul { list-style: none; padding: 0; }
${page} [data-restore-readiness] li { border-top: 1px solid var(--border); padding-top: 12px; }
${page} [data-restore-readiness] li:last-child { margin-bottom: 0; }
@container backups (min-width: 620px) {
  ${page} [data-remote-backup-history] > li {
    display: grid; grid-template-columns: 1fr auto; gap: 4px 16px; align-items: center;
  }
  ${page} [data-remote-backup-history] li > * { grid-column: 1 / -1; }
  ${page} [data-remote-backup-history] li > p:first-child { grid-column: 1; margin: 0; }
  ${page} [data-remote-backup-history] li > [data-remote-backup-restore] { grid-area: 1 / 2; margin: 0; }
  ${page} [data-backup-checks] > div > p { max-width: 82ch; }
  ${page} [data-restore-readiness] li { display: grid; grid-template-columns: 1fr auto; column-gap: 14px; }
  ${page} [data-restore-readiness] li button { grid-area: 1 / 2 / 3 / 3; align-self: center; }
}
@container backups (max-width: 600px) {
  ${page} .settings-subtabs .settings-subtab { flex-basis: calc(50% - 3px); }
  ${page} :is([data-backup-card],[data-unattended-backups],[data-backup-history-card],[data-backup-checks] > div,[data-restore-readiness]) {
    padding: 12px;
  }
  ${page} [data-backup-checks] nav button { flex-basis: 50%; padding-inline: 4px; }
  ${page} .archive-backup-actions button { flex: 1 1 140px; }
  ${page} [data-backup-disclosure] > summary { padding-inline: 9px; }
  ${page} :is([data-remote-backup-history],[data-restore-readiness], [data-backup-checks] > div,[data-unattended-backups]) button { width: 100%; margin: 4px 0; }
  ${page} label:has(> :is(select, input:not([type="checkbox"],[type="file"]))) { grid-template-columns: minmax(0, 1fr); }
  ${page} :is(input[type="number"],input[type="time"]) { max-width: 100%; }
}
@media (max-width: 720px), (pointer: coarse) {
  ${page} { --wc-control-h: 44px; }
}
`;
