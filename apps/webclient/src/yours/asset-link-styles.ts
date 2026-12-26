export const ASSET_LINK_STYLES = `
[data-recued-yours] form[data-yours-asset-links] {max-width:960px;container-type:inline-size;grid-template-columns:minmax(0,1fr);gap:20px;margin-top:8px;padding:0;background:transparent;border:0;scroll-margin-top:16px}
[data-recued-yours] .record-heading {display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:4px 14px}
[data-recued-yours] .record-heading h2 {font-size:clamp(22px,3vw,28px);letter-spacing:-.035em}
[data-recued-yours] .record-heading p {grid-column:2;font-size:15px}
[data-recued-yours] .record-icon {grid-row:1/3;width:48px;height:48px;display:grid;place-items:center;background:var(--accent-weak);color:var(--accent);border-radius:14px}
[data-recued-yours] .record-stage {grid-area:1/3/3/4;color:var(--accent);font-size:14px;font-weight:600}
[data-recued-yours] .record-grid {display:grid;grid-template-columns:minmax(0,4fr) minmax(0,6fr);align-items:start;gap:16px}
[data-recued-yours] :is(.record-card,.record-identity,.record-entry) {display:grid;grid-template-columns:minmax(0,1fr);gap:10px;min-width:0}
[data-recued-yours] .record-card {padding:clamp(14px,3cqi,26px);gap:18px;overflow-wrap:anywhere;font-size:15px;line-height:1.5;background:var(--surface);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px)}
[data-recued-yours] .record-identity {justify-items:start;gap:8px}
[data-recued-yours] .record-caption {color:var(--fg-muted);text-transform:uppercase;letter-spacing:.08em;font-size:12px;font-weight:650}
[data-recued-yours] .record-identity h3 {font-size:20px;line-height:1.25;letter-spacing:-.025em}
[data-recued-yours] .record-number {max-width:100%;font-size:14px;font-weight:600;color:var(--fg);background:var(--surface-sunk);border:1px solid var(--border);border-radius:6px;padding:3px 8px}
[data-recued-yours] .record-history {font-size:14px;color:var(--fg-muted);border-top:1px solid var(--border);padding-top:14px}
[data-recued-yours] .record-entry label {font-size:16px;font-weight:600}
[data-recued-yours] .record-entry .ref-picker-input {min-height:46px;font-size:16px;min-width:0}
[data-recued-yours] .record-entry .ref-picker-clear {top:1px;transform:none;width:44px}
[data-recued-yours] .record-entry [role=option] {min-height:54px}
[data-recued-yours] .record-entry :is(.ref-picker-option-sub,.ref-picker-option-label) {white-space:normal;overflow-wrap:anywhere}
[data-recued-yours] .record-chosen {color:var(--fg-muted);font-size:14px}
[data-recued-yours] :is(.record-alert,.record-outcome) {background:var(--accent-weak);color:var(--fg);padding:12px 14px;border-radius:var(--wc-radius,9px);overflow-wrap:anywhere}
[data-recued-yours] :is(.record-alert,.record-caution) {background:var(--warn-bg,var(--surface-sunk))}
[data-recued-yours] .record-alert button {margin-top:10px}
[data-recued-yours] .record-card .record-confirm {display:flex;align-items:flex-start;gap:10px;font-size:15px;font-weight:500;cursor:pointer;min-height:44px}
[data-recued-yours] .record-confirm input[type=checkbox] {flex:none;width:20px;height:20px;min-height:20px;margin:2px 0;accent-color:var(--accent)}
[data-recued-yours] [data-yours-asset-links] [hidden] {display:none}
[data-recued-yours] [data-yours-asset-links] .record-card [data-yours-editor-actions] {position:static;box-shadow:none;padding:16px 0 0;gap:8px;justify-content:flex-end}
[data-recued-yours] .record-card [data-yours-editor-actions] button {min-height:44px;flex:1 1 auto}
[data-recued-yours] .record-card :is(.record-caution,.record-alert) {font-weight:600;border-inline-start:3px solid var(--fg-muted)}
[data-recued-yours] [data-yours-linked-records] {scroll-margin-block:12px}
[data-recued-yours] [data-yours-linked-records]:focus-visible {outline:2px solid var(--accent);outline-offset:2px}
[data-recued-yours] .record-row {display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding-block:10px;border-bottom:1px solid var(--border);overflow-wrap:anywhere}
[data-recued-yours] .record-row>div {min-width:0;flex:1 1 185px}
[data-recued-yours] .record-row .yours-muted {font-size:14px;margin-top:2px}
@container (max-width:660px) {
  [data-recued-yours] .record-grid {grid-template-columns:minmax(0,1fr);gap:12px}
  [data-recued-yours] .record-heading {grid-template-columns:auto minmax(0,1fr);gap:6px 12px}
  [data-recued-yours] .record-icon {width:40px;height:40px}
  [data-recued-yours] .record-heading p {grid-column:1/-1}
  [data-recued-yours] .record-stage {grid-area:1/2;font-size:13px}
  [data-recued-yours] .record-card {gap:12px}
  [data-recued-yours] .record-identity {gap:5px}
  [data-recued-yours] .record-history {padding-top:10px}
}
`;
