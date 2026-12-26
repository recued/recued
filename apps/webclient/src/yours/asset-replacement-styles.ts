export const ASSET_REPLACEMENT_STYLES = `
[data-recued-yours] form[data-yours-replacement] {max-width:1024px;container-type:inline-size;grid-template-columns:minmax(0,1fr);padding:0;border:0;gap:16px;background:transparent;scroll-margin-top:14px}
[data-recued-yours] .replace-heading {display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 12px;align-items:center;scroll-margin-top:14px}
[data-recued-yours] .replace-heading h2 {font-size:clamp(22px,3vw,26px);letter-spacing:-.035em}
[data-recued-yours] .replace-heading p {font-size:15px}
[data-recued-yours] .replace-icon {grid-row:1/3;display:grid;place-items:center;width:46px;height:46px;border-radius:13px;color:var(--accent);background:var(--accent-weak)}
[data-recued-yours] :is(.replace-card,.replacement-alert,.replace-receipt) {min-width:0;box-sizing:border-box;padding:clamp(15px,3cqi,24px);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);background:var(--surface);overflow-wrap:anywhere;font-size:15px;color:var(--fg)}
[data-recued-yours] .replacement-alert {background:var(--warn-bg,var(--surface-sunk));scroll-margin-top:12px}
[data-recued-yours] .replacement-alert button {margin-top:8px}
[data-recued-yours] .replacement-alert:focus-visible {outline:2px solid var(--accent);outline-offset:2px}
[data-recued-yours] .replace-entry {display:grid;grid-template-columns:minmax(0,1fr);gap:10px;width:min(100%,680px)}
[data-recued-yours] .replace-entry .ref-picker-input {font-size:16px;min-width:0;min-height:46px}
[data-recued-yours] .replace-entry .ref-picker-clear {top:1px;transform:none;width:44px}
[data-recued-yours] .replace-entry [role=option] {min-height:48px}
[data-recued-yours] .replace-entry label {font-weight:600}
[data-recued-yours] .replace-selected {font-size:14px;color:var(--fg-muted);margin-bottom:6px}
[data-recued-yours] .replace-source {font-size:17px;font-weight:600;margin-bottom:8px}
[data-recued-yours] :is(.replace-grid,.replace-pair,.replace-review) {display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:16px}
[data-recued-yours] .replace-pair {grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:12px}
[data-recued-yours] .replace-pair button {grid-column:1/-1;color:var(--accent);font-weight:600}
[data-recued-yours] .replace-arrow {font-size:22px;color:var(--accent)}
[data-recued-yours] .replace-identity {display:grid;gap:5px;justify-items:start;min-width:0}
[data-recued-yours] .replace-kind {font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--fg-muted);font-weight:650}
[data-recued-yours] .replace-identity strong {font-size:17px}
[data-recued-yours] .replace-serial {display:inline-block;background:var(--surface-sunk);color:var(--fg);border:1px solid var(--border);border-radius:6px;font-weight:600;font-size:13px;padding:3px 7px}
[data-recued-yours] .replace-card h3 {font-size:19px;letter-spacing:-.02em}
[data-recued-yours] .replace-line {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}
[data-recued-yours] .replace-count {color:var(--accent);font-size:14px;font-weight:600}
[data-recued-yours] .replace-items>button {margin-top:12px}
[data-recued-yours] .replace-item {margin-top:18px;padding-top:18px;border-top:1px solid var(--border)}
[data-recued-yours] .replace-item h4 {margin:0;font-size:16px}
[data-recued-yours] .replace-item p {font-size:14px;margin-top:6px}
[data-recued-yours] .replace-card .replace-risk {color:var(--warn);font-weight:600;font-size:14px}
[data-recued-yours] .replace-choices {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:12px}
[data-recued-yours] [data-yours-replacement] button {min-height:44px;white-space:normal;overflow-wrap:anywhere;max-width:100%;min-width:0}
[data-recued-yours] .replace-choices button[aria-pressed=true] {background:var(--accent-weak);border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent);color:var(--accent);font-weight:650}
[data-recued-yours] .replace-choices button[aria-pressed=true]::before {content:'✓';margin-right:7px}
[data-recued-yours] .replace-review {border-top:3px solid var(--accent);gap:14px}
[data-recued-yours] :is(.replace-review,.replace-receipt) dl {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:0 18px;margin:0}
[data-recued-yours] .replace-effect {padding-block:12px;border-top:1px solid var(--border)}
[data-recued-yours] .replace-effect dt {font-size:14px;font-weight:500}
[data-recued-yours] .replace-effect dd {margin:4px 0 0;font-size:15px;font-weight:600}
[data-recued-yours] .replace-effect dd.yours-muted {font-size:14px;font-weight:400}
[data-recued-yours] .replace-review .replace-confirm {display:flex;align-items:flex-start;gap:10px;padding:12px;border-radius:10px;background:var(--warn-bg,var(--surface-sunk));font-size:14px}
[data-recued-yours] .replace-review .replace-confirm input {width:20px;height:20px;flex-shrink:0;margin:2px 0}
[data-recued-yours] [data-yours-replacement] .replace-card [data-yours-editor-actions] {position:static;border:0;box-shadow:none;padding:0;gap:8px;justify-content:flex-start}
[data-recued-yours] .replace-card [data-yours-editor-actions]>button {flex:1 1 auto}
[data-recued-yours] .yours-asset-identity .replace-receipt {flex-basis:100%;padding:0 12px;margin-block:4px}
[data-recued-yours] .replace-receipt summary {cursor:pointer;font-weight:600;color:var(--accent);padding-block:12px;min-height:44px;box-sizing:border-box}
@container(min-width:700px) {
  [data-recued-yours] .replace-grid {grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:20px}
  [data-recued-yours] .replace-grid:has(.replace-items[hidden]) {grid-template-columns:minmax(0,1fr)}
  [data-recued-yours] .replace-pair {grid-template-columns:minmax(0,1fr) auto minmax(0,1fr) auto;gap:18px}
  [data-recued-yours] .replace-pair button {grid-column:auto}
}
@container(max-width:336px) {
  [data-recued-yours] :is(.replace-pair,.replace-choices) {grid-template-columns:minmax(0,1fr)}
  [data-recued-yours] .replace-arrow {display:none}
}
`;
