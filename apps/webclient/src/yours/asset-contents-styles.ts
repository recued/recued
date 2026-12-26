export const ASSET_CONTENTS_STYLES = `
[data-recued-yours] form[data-yours-contents] {container-type:inline-size;grid-template-columns:minmax(0,1fr);max-width:1100px;gap:16px;padding:0;border:0;background:transparent;scroll-margin-top:12px}
[data-recued-yours] [data-yours-contents] h2 {font-size:clamp(22px,3vw,30px);letter-spacing:-.035em;scroll-margin-top:14px}
[data-recued-yours] [data-yours-contents] h3 {font-size:20px;letter-spacing:-.025em}
[data-recued-yours] .kit-grid {display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:20px;align-items:start}
[data-recued-yours] :is(.kit-panel,.kit-receipt) {display:grid;grid-template-columns:minmax(0,1fr);gap:14px;min-width:0;padding:clamp(14px,2.3cqi,26px);border:1px solid var(--border);background:var(--surface);border-radius:var(--wc-radius-lg,14px);line-height:1.5;overflow-wrap:anywhere;scroll-margin-block:16px}
[data-recued-yours] .kit-receipt {border-inline-start:4px solid var(--accent);gap:8px}
[data-recued-yours] .kit-findings {margin:0;padding-inline-start:18px;overflow-wrap:anywhere}
[data-recued-yours] .kit-findings li+li {margin-top:6px}
[data-recued-yours] :is(.kit-details,.kit-name,.kit-bar,.kit-summary,.kit-actions,.kit-report,.kit-impact,.kit-status,.kit-warning,.kit-part) {min-width:0}
[data-recued-yours] .kit-identity {display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:8px 12px;padding-bottom:18px;margin-bottom:2px;border-bottom:1px solid var(--border)}
[data-recued-yours] .kit-icon {display:grid;place-items:center;width:44px;height:44px;color:var(--accent);background:var(--accent-weak);border-radius:12px}
[data-recued-yours] .kit-details {display:grid;gap:4px}
[data-recued-yours] :is(.kit-name,.kit-bar,.kit-line) {display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;justify-content:space-between}
[data-recued-yours] .kit-name {justify-content:flex-start;font-size:16px;letter-spacing:-.015em}
[data-recued-yours] .kit-name code {font:600 12px/1.35 ui-monospace,monospace;letter-spacing:0;white-space:normal;color:var(--fg-muted);padding:3px 7px;border:1px solid var(--border);background:var(--surface-sunk);border-radius:5px}
[data-recued-yours] .kit-part {padding:12px 16px;border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px)}
[data-recued-yours] .kit-part:has(.kit-report) {border-color:var(--accent)}
[data-recued-yours] [data-yours-contents] button {min-height:44px}
[data-recued-yours] [data-yours-contents] button.yours-quiet {color:var(--accent);padding-inline:6px}
[data-recued-yours] .kit-options {display:flex;flex-wrap:wrap;gap:6px}
[data-recued-yours] .kit-options label {display:flex;justify-content:center;align-items:center;gap:6px;min-height:44px;padding:8px 12px;cursor:pointer;color:var(--fg);font-weight:550;border:1px solid var(--border-strong);border-radius:var(--wc-radius,9px)}
[data-recued-yours] .kit-options label:has(:checked) {background:var(--accent-weak);border-color:var(--accent);color:var(--accent)}
[data-recued-yours] .kit-options label:has(:focus-visible) {outline:2px solid var(--accent);outline-offset:2px}
[data-recued-yours] .kit-options input[type=radio] {min-height:0;min-width:0;margin:0;padding:0;width:16px;height:16px;accent-color:var(--accent)}
[data-recued-yours] .kit-report {display:grid;grid-template-columns:minmax(0,1fr);gap:10px;grid-column:1/-1;border-top:1px solid var(--border);padding-top:8px;margin-top:10px}
[data-recued-yours] .kit-report .kit-bar strong {color:var(--fg)}
[data-recued-yours] .kit-report fieldset {min-width:0;grid-template-columns:minmax(0,1fr);border:0;padding:0;gap:8px}
[data-recued-yours] .kit-report textarea {min-height:76px;resize:vertical}
[data-recued-yours] .kit-note {white-space:pre-wrap}
[data-recued-yours] .kit-report .file-actions {display:flex;flex-wrap:wrap;gap:8px;align-items:center}
[data-recued-yours] :is(.kit-status,.kit-warning,.kit-impact) {border-radius:var(--wc-radius,9px);padding:14px;background:var(--surface-sunk);color:var(--fg);scroll-margin-block:12px}
[data-recued-yours] :is(.kit-status,.kit-warning):empty,[data-recued-yours] .kit-notice:has(>.kit-status:only-child:empty) {display:none}
[data-recued-yours] .kit-notice .kit-actions {display:flex;flex-wrap:wrap;align-items:center;margin-top:10px}
[data-recued-yours] .kit-panel[inert] {opacity:.7}
[data-recued-yours] :is(.kit-summary,.kit-impact,.kit-actions) {display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
[data-recued-yours] .kit-actions {gap:4px}
[data-recued-yours] .kit-line+.kit-line {border-top:1px solid var(--border);padding-top:12px}
[data-recued-yours] .kit-impact {gap:6px}
[data-recued-yours] .kit-side {position:sticky;top:12px}
@container (max-width:820px) {
 [data-recued-yours] .kit-grid {grid-template-columns:minmax(0,1fr);gap:14px}
 [data-recued-yours] .kit-side {position:static}
}
@container (max-width:490px) {
 [data-recued-yours] .kit-notice .kit-actions {display:grid}
 [data-recued-yours] .kit-identity {grid-template-columns:auto minmax(0,1fr)}
 [data-recued-yours] .kit-identity>button {grid-column:1/-1;justify-self:start}
 [data-recued-yours] .kit-panel {gap:12px;padding:14px}
 [data-recued-yours] .kit-part {padding:12px}
 [data-recued-yours] .kit-options {width:100%}
 [data-recued-yours] .kit-options label {flex:1 1 auto;padding-inline:6px}
}
@container (max-width:320px) {
 [data-recued-yours] .kit-identity {grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] .kit-icon {display:none}
 [data-recued-yours] .kit-options label {padding-inline:4px;font-size:13px}
}
`;
