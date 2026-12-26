export const ASSET_OBSERVATION_STYLES = `
[data-recued-yours] form[data-yours-observation-editor] {max-width:1060px;min-width:0;padding:0;border:0;background:transparent;grid-template-columns:minmax(0,1fr);gap:14px;align-items:start}
[data-recued-yours] .yours-observation-header {display:flex;align-items:baseline;justify-content:space-between;gap:4px 16px;flex-wrap:wrap}
[data-recued-yours] .yours-observation-asset {color:var(--fg-muted)}
[data-recued-yours] :is(.yours-observation-draft,.yours-observation-side) {display:grid;grid-template-columns:minmax(0,1fr);min-width:0;background:var(--surface);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);gap:16px;padding:clamp(12px,2vw,22px)}
[data-recued-yours] [data-yours-observation-editor] :is(.yours-observation-fields,.yours-observation-selection,.yours-observation-entry,.yours-observation-time) {display:grid;min-inline-size:0;grid-template-columns:minmax(0,1fr);gap:8px 12px;align-items:end}
[data-recued-yours] [data-yours-observation-editor] fieldset.yours-observation-fields {gap:14px;border:0;padding:0;container-type:inline-size}
[data-recued-yours] [data-yours-observation-editor] .yours-observation-selection>div {display:contents}
[data-recued-yours] [data-yours-observation-editor] :is(label,button,input,select) {min-width:0;max-width:100%;scroll-margin-block:14px}
[data-recued-yours] [data-yours-observation-editor] :is(input,select,button) {min-height:44px}
[data-recued-yours] [data-yours-observation-editor] input[readonly] {background:var(--surface-sunk)}
[data-recued-yours] [data-yours-observation-editor] :is(.yours-muted,.yours-observation-priority) {font-size:13px;line-height:1.5;color:var(--fg-muted)}
[data-recued-yours] [data-yours-observation-editor] :is(.yours-muted,.yours-observation-offsets) {grid-column:1/-1}
[data-recued-yours] .yours-observation-time>button {justify-self:start}
[data-recued-yours] [data-yours-observation-editor] .yours-observation-offsets {padding-top:8px;min-width:0;gap:8px}
[data-recued-yours] .yours-observation-offsets label {display:flex;align-items:center;gap:10px;cursor:pointer;padding:10px;border:1px solid var(--border);border-radius:var(--wc-radius,9px);min-height:44px}
[data-recued-yours] .yours-observation-offsets label:has(:checked) {border-color:var(--accent);background:var(--accent-weak)}
[data-recued-yours] .yours-observation-offsets input[type=radio] {width:18px;height:18px;min-height:0;flex:none;margin:0;accent-color:var(--accent)}
[data-recued-yours] .yours-observation-notice {padding:12px 16px;background:var(--accent-weak);border-inline-start:4px solid var(--accent);border-radius:var(--wc-radius,9px);scroll-margin:12px}
[data-recued-yours] .yours-observation-notice strong {font-size:16px}
[data-recued-yours] .yours-observation-notice p {margin-top:3px}
[data-recued-yours] .yours-observation-warning {background:var(--accent-weak);border-color:var(--accent)}
[data-recued-yours] .yours-observation-draft-title {color:var(--accent)}
[data-recued-yours] .yours-observation-notice:focus-visible {outline:2px solid var(--accent);outline-offset:2px}
[data-recued-yours] .yours-observation-latest {padding-inline-start:14px;border-inline-start:3px solid var(--accent)}
[data-recued-yours] .yours-observation-latest strong {font-size:21px;line-height:1.25;letter-spacing:-.02em}
[data-recued-yours] .yours-observation-latest p {margin-top:4px}
[data-recued-yours] .yours-observation-side>button {justify-self:start}
[data-recued-yours] .yours-observation-related {border-top:1px solid var(--border);padding-top:12px}
[data-recued-yours] .yours-observation-related p {margin-top:3px}
[data-recued-yours] .yours-observation-effect {background:var(--surface-sunk);padding:10px 12px;border-radius:var(--wc-radius,9px)}
[data-recued-yours] .yours-observation-draft [data-yours-editor-actions] {position:static;padding:14px 0 0;box-shadow:none}
@container (min-width:260px) {
 [data-recued-yours] [data-yours-observation-editor="reading"] .yours-observation-entry {grid-template-columns:minmax(0,2fr) minmax(0,1fr)}
}
@container (min-width:426px) {
 [data-recued-yours] [data-yours-observation-editor] .yours-observation-selection:has(>div:not([hidden])) {grid-template-columns:repeat(2,minmax(0,1fr))}
 [data-recued-yours] [data-yours-observation-editor] .yours-observation-time {grid-template-columns:minmax(0,1fr) auto}
}
@media(min-width:1024px) {
 [data-recued-yours] form[data-yours-observation-editor] {grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:16px 20px}
 [data-recued-yours] :is(.yours-observation-header,.yours-observation-notice) {grid-column:1/-1}
}
@media(max-height:680px) {
 [data-recued-yours] :is(.yours-observation-draft,.yours-observation-side) {gap:10px;padding:12px}
 [data-recued-yours] [data-yours-observation-editor] fieldset.yours-observation-fields {gap:8px}
 [data-recued-yours] [data-yours-observation-editor] :is(.yours-observation-entry,.yours-observation-time) {row-gap:4px}
 [data-recued-yours] .yours-observation-draft [data-yours-editor-actions] {padding-top:10px}
}
`;
