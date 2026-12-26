export const ASSET_FILE_STYLES = `
[data-recued-yours] .yours-asset-files {container-type:inline-size;display:grid;gap:14px;min-width:0}
[data-recued-yours] .yours-file-header {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 16px}
[data-recued-yours] .yours-file-count {display:inline-block;min-width:24px;margin-inline-start:8px;padding:2px 7px;border-radius:16px;background:var(--accent-weak);color:var(--accent);text-align:center;font-size:13px}
[data-recued-yours] :is(.yours-file-layout,.yours-file-list,.yours-file-panel,.yours-file-results,.yours-file-search,.yours-document-body,.yours-document-review) {display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0;align-content:start}
[data-recued-yours] .yours-file-layout {gap:16px;align-items:start}
[data-recued-yours] .yours-file-list {gap:8px}
[data-recued-yours] .yours-file-list .yours-empty {padding:16px}
[data-recued-yours] .yours-file-row {position:relative;padding:13px 16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px)}
[data-recued-yours] .yours-file-row:has([aria-pressed=true]) {background:var(--accent-weak);border-color:var(--accent);box-shadow:inset 3px 0 var(--accent)}
[data-recued-yours] .yours-file-row h3 button {scroll-margin-block:14px;padding:0;border:none;min-height:0;font:inherit;text-align:start;background:transparent}
[data-recued-yours] .yours-file-row h3 button::after {position:absolute;inset:0;content:''}
[data-recued-yours] .yours-file-row:has(h3 button:hover) {border-color:var(--accent)}
[data-recued-yours] .yours-file-row :is(p,.yours-file-meta) {margin-top:4px}
[data-recued-yours] .yours-file-meta button {position:relative;margin-top:6px}
[data-recued-yours] .yours-file-panel {background:var(--surface);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);padding:clamp(12px,3cqi,22px);gap:16px}
[data-recued-yours] .yours-file-name {flex:1 1 150px;min-width:0;font-size:17px;line-height:1.35;letter-spacing:-.015em}
[data-recued-yours] .yours-file-header+.yours-file-meta {margin-top:-10px}
[data-recued-yours] button.yours-file-back {min-height:32px;padding:4px 8px;font-size:13px}
[data-recued-yours] :is(.yours-file-meta,.yours-file-attached,[data-yours-document-editor] .yours-muted) {font-size:13px;line-height:1.5;color:var(--fg-muted)}
[data-recued-yours] .yours-file-attached {display:block;margin-top:6px;color:var(--accent)}
[data-recued-yours] :is(.yours-file-meta,.yours-file-results):empty {display:none}
[data-recued-yours] .yours-file-search {display:flex;flex-wrap:wrap;align-items:end;gap:8px 12px}
[data-recued-yours] .yours-file-search label {flex:1 1 180px}
[data-recued-yours] .yours-file-search a {display:inline-flex;align-items:center;min-height:38px}
[data-recued-yours] .yours-file-result {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding-block:14px 4px;border-top:1px solid var(--border)}
[data-recued-yours] .yours-file-description {flex:1 1 185px;min-width:0}
[data-recued-yours] .yours-file-description h3 {margin-bottom:4px}
[data-recued-yours] .yours-file-results>button {justify-self:start}
[data-recued-yours] :is(.yours-file-notice,.yours-document-review) {display:grid;gap:8px;flex-basis:100%;padding:14px;border-radius:10px;background:color-mix(in srgb,var(--warning) 9%,var(--surface));border:1px solid color-mix(in srgb,var(--warning) 55%,var(--border))}
[data-recued-yours] .yours-file-notice button {justify-self:start}
[data-recued-yours] .yours-file-result:focus-visible {outline:2px solid var(--accent);outline-offset:3px}
[data-recued-yours] :is(.yours-file-panel,.yours-document-body) dl.yours-document-facts {display:block;margin:0}
[data-recued-yours] .yours-document-facts>div {display:grid;grid-template-columns:minmax(0,1fr);gap:2px 16px;padding:10px 0;border-top:1px solid var(--border)}
[data-recued-yours] .yours-document-facts dt {color:var(--fg-muted);font-size:13px}
[data-recued-yours] .yours-document-name {display:grid;gap:3px;padding-inline-start:12px;border-inline-start:3px solid var(--accent)}
[data-recued-yours] .yours-document-review fieldset {border:0;border-top:1px solid var(--border);padding:8px 0;min-width:0;margin:6px 0 0}
[data-recued-yours] .yours-document-review legend {font-weight:650;padding:0 8px 0 0;max-width:100%}
[data-recued-yours] .yours-document-review fieldset strong {display:block;margin-top:6px}
[data-recued-yours] .yours-document-choice {display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer}
[data-recued-yours] .yours-document-choice input {flex:none;min-height:0;width:18px;height:18px;padding:0;margin:0;accent-color:var(--accent)}
[data-recued-yours] [data-yours-document-editor] [data-yours-editor-actions] {position:static;padding:12px 0 0;box-shadow:none}
[data-recued-yours] :is(.yours-file-name,.yours-file-panel,.yours-file-result,.yours-document-review h3,[data-yours-document-editor] h2) {scroll-margin-top:18px}
@container (min-width:720px) {
  [data-recued-yours] .yours-file-layout {grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:20px}
  [data-recued-yours] .yours-file-panel .yours-document-facts>div {grid-template-columns:minmax(115px,1fr) minmax(0,1.8fr)}
  [data-recued-yours] button.yours-file-back {display:none}
}
@media (min-width:640px) {
  [data-recued-yours] .yours-document-body .yours-document-facts>div {grid-template-columns:minmax(115px,1fr) minmax(0,2fr)}
}
`;

