export const ASSET_EVIDENCE_STYLES = `
[data-recued-yours] form[data-yours-evidence-editor] {container-type:inline-size;grid-template-columns:minmax(0,1fr);max-width:1056px;gap:18px;padding:0;border:0;background:transparent;box-shadow:none;scroll-margin-top:12px}
[data-recued-yours] [data-yours-evidence-editor] h2 {font-size:clamp(22px,3vw,28px);line-height:1.18;letter-spacing:-.035em;padding:0}
[data-recued-yours] .evidence-grid {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:20px;align-items:start}
[data-recued-yours] :is(.evidence-target,.evidence-panel,.evidence-receipt) {display:grid;grid-template-columns:minmax(0,1fr);gap:16px;min-width:0;padding:clamp(14px,2.6cqi,24px);border-radius:var(--wc-radius-lg,14px);border:1px solid var(--border);background:var(--surface);overflow-wrap:anywhere;line-height:1.5;scroll-margin-block:12px}
[data-recued-yours] .evidence-target {gap:8px}
[data-recued-yours] .evidence-identity {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;column-gap:12px;border-bottom:1px solid var(--border);padding-bottom:16px;margin-bottom:8px}
[data-recued-yours] .evidence-identity strong {font-size:18px;letter-spacing:-.02em}
[data-recued-yours] .evidence-symbol {display:grid;place-items:center;grid-row:1/3;width:44px;height:44px;border-radius:12px;color:var(--accent);background:var(--accent-weak)}
[data-recued-yours] .evidence-metric {display:grid;gap:4px}
[data-recued-yours] .evidence-value {font-size:clamp(20px,3cqi,32px);font-weight:700;letter-spacing:-.03em;line-height:1.2}
[data-recued-yours] .evidence-panel {container-type:inline-size}
[data-recued-yours] .evidence-panel h3 {font-size:20px;line-height:1.25;letter-spacing:-.025em;margin:0}
[data-recued-yours] :is(.evidence-body,.evidence-list,.evidence-description,.evidence-version) {display:grid;grid-template-columns:minmax(0,1fr);gap:14px;min-width:0;margin:0;padding:0}
[data-recued-yours] .evidence-list {list-style:none;gap:12px}
[data-recued-yours] .evidence-file {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px 14px;padding:16px;border:1px solid var(--border);border-radius:var(--wc-radius,10px)}
[data-recued-yours] .evidence-file:focus-within,[data-recued-yours] .evidence-file:hover {border-color:var(--accent)}
[data-recued-yours] .evidence-file button {color:var(--accent)}
[data-recued-yours] .evidence-description {gap:3px}
[data-recued-yours] .evidence-description strong {font-size:16px}
[data-recued-yours] .evidence-body>a {justify-self:start;align-content:center;min-height:44px}
[data-recued-yours] .evidence-panel :is(.evidence-note,.evidence-summary) {padding:12px 14px;background:var(--surface-sunk);border-radius:var(--wc-radius,10px)}
[data-recued-yours] .evidence-panel .evidence-summary {color:var(--accent);background:var(--accent-weak)}
[data-recued-yours] .evidence-versions {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:12px;align-items:start}
[data-recued-yours] .evidence-version {gap:6px;padding:14px;border:1px solid var(--border);border-radius:var(--wc-radius,10px)}
[data-recued-yours] .evidence-version h4 {margin:0;color:var(--accent);font-size:14px}
[data-recued-yours] .evidence-version :empty:is(p,.evidence-preview),[data-recued-yours] .evidence-versions:empty {display:none}
[data-recued-yours] .evidence-preview {max-height:clamp(128px,34dvh,350px);overflow:auto;background:var(--surface-sunk);border-radius:var(--wc-radius,10px);padding:12px;margin-block:4px;min-width:0}
[data-recued-yours] .evidence-preview pre {font:14px/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:0}
[data-recued-yours] .evidence-preview img {display:block;max-width:100%;max-height:300px;margin:auto}
[data-recued-yours] .evidence-panel [data-yours-editor-actions] {position:static;justify-content:flex-end;gap:8px;box-shadow:none;border-top:1px solid var(--border);padding:14px 0 0}
[data-recued-yours] .evidence-panel button {white-space:normal;max-width:100%;overflow-wrap:anywhere;min-height:44px}
[data-recued-yours] .evidence-panel [type=submit] {order:1}
[data-recued-yours] .evidence-saved-version {display:block;margin-block:3px 6px;overflow-wrap:anywhere;color:var(--fg-muted)}
[data-recued-yours] .evidence-receipt {gap:6px;padding:14px;justify-items:start;border-color:var(--accent);margin-block:12px}
[data-recued-yours] .evidence-receipt [data-yours-status] {padding:0;margin:0}
@container(max-width:720px) {
 [data-recued-yours] .evidence-grid {grid-template-columns:minmax(0,1fr);gap:12px}
 [data-recued-yours] .evidence-identity {margin-bottom:2px;padding-bottom:10px}
 [data-recued-yours] .evidence-panel {gap:12px}
 [data-recued-yours] .evidence-metric {display:flex;align-items:center;justify-content:space-between;gap:4px 12px;flex-wrap:wrap}
}
@container(max-width:430px) {
 [data-recued-yours] .evidence-file {grid-template-columns:minmax(0,1fr);padding:12px}
 [data-recued-yours] .evidence-body {gap:12px}
 [data-recued-yours] .evidence-panel [data-yours-editor-actions] button {width:100%}
 [data-recued-yours] .evidence-panel [type=submit] {order:0}
}
`;
