export const ASSET_LOAN_STYLES = `
[data-recued-yours] form[data-yours-loan] {max-width:960px;grid-template-columns:minmax(0,1fr);container-type:inline-size;gap:16px;padding:0;border:0;background:transparent;scroll-margin-top:14px}
[data-recued-yours] .loan-title {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:3px 12px}
[data-recued-yours] .loan-icon {grid-row:1/3;display:grid;place-items:center;background:var(--accent-weak);color:var(--accent);width:46px;height:46px;border-radius:13px}
[data-recued-yours] .loan-title h2 {font-size:clamp(21px,3vw,26px);letter-spacing:-.035em}
[data-recued-yours] .loan-title p {font-size:15px}
[data-recued-yours] :is(.loan-card,.loan-fields,.loan-entry,.loan-review),
[data-recued-yours] .loan-review dl,[data-recued-yours] .loan-review dl>div {display:grid;grid-template-columns:minmax(0,1fr);min-width:0;align-content:start;gap:14px;margin:0}
[data-recued-yours] .loan-card {--loan-pad:clamp(14px,3cqi,24px);gap:16px;align-items:start}
[data-recued-yours] .loan-card :is(.loan-fields,.loan-review,.loan-notice) {background:var(--surface);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);padding:var(--loan-pad);min-width:0;overflow-wrap:anywhere}
[data-recued-yours] .loan-card .loan-fields {gap:20px}
[data-recued-yours] .loan-card .loan-entry {gap:7px}
[data-recued-yours] .loan-card label {font-weight:600;font-size:15px;gap:7px}
[data-recued-yours] .loan-card :is(button,input) {max-width:100%;min-height:44px;min-width:0;scroll-margin-block:14px}
[data-recued-yours] [data-yours-loan] .loan-card .loan-fields input[type] {font-size:16px;min-height:46px;font-weight:400;width:100%;box-sizing:border-box}
[data-recued-yours] .loan-card .ref-picker-clear {top:1px;transform:none;width:44px}
[data-recued-yours] .loan-card [role=option] {min-height:48px}
[data-recued-yours] .loan-card .loan-contact {color:var(--fg-muted);font-size:14px}
[data-recued-yours] .loan-card .loan-review {border-top:3px solid var(--accent)}
[data-recued-yours] .loan-review h3 {font-size:18px;letter-spacing:-.02em}
[data-recued-yours] .loan-review dl>div {gap:3px;padding-bottom:12px;border-bottom:1px solid var(--border)}
[data-recued-yours] .loan-review dd {margin:0;font-size:16px;font-weight:600}
[data-recued-yours] .loan-review dd span {display:block;font-size:14px;font-weight:400;margin-top:2px}
[data-recued-yours] .loan-card .loan-notice {grid-column:1/-1;background:var(--warn-bg,var(--surface-sunk));scroll-margin-block:14px}
[data-recued-yours] .loan-notice:focus-visible {outline:2px solid var(--accent);outline-offset:2px}
[data-recued-yours] .loan-notice button {margin-top:10px}
[data-recued-yours] .loan-card .loan-conflict {background:var(--warn-bg,var(--surface-sunk));color:var(--warning-fg,var(--fg));padding:10px;border-radius:8px}
[data-recued-yours] [data-yours-loan] .loan-card [data-yours-editor-actions] {position:static;box-shadow:none;justify-content:flex-start;gap:8px;padding:0}
[data-recued-yours] .loan-review [data-yours-editor-actions]>button {flex:1 1 auto}
[data-recued-yours] [data-yours-status].loan-saved {padding:10px 12px;margin:0;border-radius:9px;background:var(--accent-weak)}
@container (min-width:660px) {
  [data-recued-yours] .loan-card {grid-template-columns:minmax(0,1.14fr) minmax(0,1fr);gap:20px}
  [data-recued-yours] .loan-card:has(.loan-fields[hidden]) .loan-notice {grid-column:1}
}
@container (max-width:355px) {
  [data-recued-yours] .loan-review dl {gap:10px}
  [data-recued-yours] .loan-review dl>div {padding-bottom:9px}
}
`;
