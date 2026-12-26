/** Compact collection navigation for Search and Recently deleted. */
export const SEARCH_WORKSPACE_STYLES = `
.saved-data-tools.saved-data-compact { padding-top:10px; }
.saved-data-compact .saved-data-header { margin-bottom:0; gap:6px 12px; }
.saved-data-compact .saved-data-header-actions { gap:4px; }
[data-recued-data-route][data-compact-navigation="true"] { padding-top:10px; }
[data-compact-navigation="true"] .rq-navigation {
  display:flex; align-items:center; justify-content:space-between; gap:8px;
}
[data-compact-navigation="true"] .rq-navigation .data-collection-toolbar { flex:1; min-width:0; }
[data-compact-navigation="true"] .rq-navigation .data-lens-switch { margin:0; padding:0 3px; }
[data-compact-navigation="true"] .data-collection-picker { min-width:0; margin:0; }
[data-compact-navigation="true"] .data-collection-picker select { width:100%; min-width:0; }
[data-compact-navigation="true"] .rq-navigation .data-collection-rail-toggle { margin-bottom:10px; }
@media(max-width:959px) {
  [data-compact-navigation="true"] .rq-navigation { margin-bottom:12px; }
  [data-compact-navigation="true"] .data-tab-groups { display:none; }
  [data-compact-navigation="true"] .data-collection-header { display:flex; min-width:0; width:min(52%,17rem); }
  [data-compact-navigation="true"] .data-collection-picker { display:flex; width:100%; }
  [data-compact-navigation="true"] .data-collection-picker select { min-height:var(--wc-control-h,44px); font:inherit; }
  [data-compact-navigation="true"] .data-collection-picker-label { display:none; }
  [data-compact-navigation="true"] .data-lens-btn { min-height:44px; padding:0 10px; }
}
@media(max-width:360px) {
  .saved-data-compact .saved-data-header-actions { gap:0; }
  .saved-data-compact .saved-data-header-actions :is(button,a) { font-size:12px; padding-inline:6px; }
  [data-compact-navigation="true"] .data-lens-btn { padding:0 6px; font-size:12px; }
}
.rq-search { gap:8px; }
.rq-place { display:contents; }
.rq-search .rq-search-tools { display:grid; grid-template-columns:minmax(0,1fr) minmax(8rem,12rem); gap:8px; align-items:stretch; }
.rq-search .rq-query-field { position:relative; min-width:0; }
.rq-query-field > svg { position:absolute; inset-inline-start:14px; top:50%; transform:translateY(-50%); width:18px; height:18px; color:var(--fg-muted); pointer-events:none; }
.rq-search #rq-search-input { box-sizing:border-box; padding:0 12px 0 40px; font-size:16px; min-width:0; min-height:46px; }
.rq-search-tools :is(.rq-search-label,.rq-type-controls label), .rq-query-field .rq-search-label {
  position:absolute; width:1px; height:1px; margin:-1px; overflow:hidden; clip-path:inset(50%);
}
.rq-search-tools > .rq-type-controls { display:grid; grid-template-columns:minmax(0,1fr); align-items:stretch; }
.rq-search-tools > .rq-type-controls select,.rq-type-current { grid-area:1 / 1; }
.rq-search-tools > .rq-type-controls select { color:transparent; height:100%; cursor:pointer; }
.rq-search-tools > .rq-type-controls option { color:var(--fg); background:var(--surface); }
.rq-search-tools .rq-type-current { align-self:center; z-index:1; padding:4px 28px 4px 12px; font-weight:600; font-size:13px; overflow-wrap:anywhere; pointer-events:none; }
.rq-search-tools > .rq-type-controls::after { bottom:50%; }
.rq-matches { display:flex; gap:5px; min-width:0; overflow-x:auto; overscroll-behavior-x:contain; scrollbar-width:thin; }
.rq-search :is(.rq-matches,.rq-recovery,.rq-confirm,.rq-refresh,.rq-document-search)[hidden] { display:none; }
.rq-search .rq-matches button {
  display:inline-flex; align-items:center; justify-content:center; gap:8px; flex:none; padding:0 12px; min-height:var(--wc-control-h,44px);
  border:1px solid var(--border); border-radius:var(--wc-radius,8px); background:var(--surface); color:var(--fg);
  font:inherit; font-size:13px; font-weight:550; cursor:pointer;
}
.rq-matches button span { font-size:12px; font-variant-numeric:tabular-nums; color:var(--fg-muted); }
.rq-matches button[aria-pressed="true"],.rq-matches button:hover { color:var(--accent); background:var(--accent-weak); border-color:color-mix(in srgb,var(--accent) 35%,var(--border)); }
.rq-matches button[aria-pressed="true"] span { color:inherit; }
.rq-matches button:focus-visible { outline-offset:-3px; }
.rq-source-bar { align-items:flex-start; gap:0 8px; }
.rq-source-bar .rq-sources { flex:1 1 12rem; }
.rq-source-bar .rq-sources summary { line-height:1.45; min-height:44px; color:var(--fg-muted); padding:10px 0; }
.rq-sources summary > span:first-child { color:var(--fg); font-weight:600; }
.rq-source-details-label { color:var(--accent); white-space:nowrap; }
.rq-source-state { margin-inline-start:8px; }
.rq-source-body { max-height:clamp(7rem,22vh,12rem); overflow:auto; padding:10px 12px; background:var(--surface-sunk); }
.rq-source-body .rq-refresh { justify-self:start; }
.rq-source-body .rq-group-head { margin-top:4px; }
.rq-source-bar .rq-document-search-idle { border:0; padding:0; margin:0; }
.rq-search .rq-source-bar :is(.rq-retry:not(.rq-refresh),.rq-document-search-idle button) {
  font-size:13px; min-height:var(--wc-control-h,44px); background:transparent; color:var(--accent); padding:0 6px;
  font-weight:600; border-color:transparent;
}
.rq-search .rq-source-bar :is(.rq-retry,.rq-document-search-idle button):hover { background:var(--accent-weak); }
.rq-search .rq-document-search:not(.rq-document-search-idle) { margin:0; border-color:color-mix(in srgb,var(--accent) 35%,var(--border)); }
.rq-recovery,.rq-confirm { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:13px; line-height:1.45;
  background:var(--surface-sunk); border-radius:var(--wc-radius,8px); padding:0 4px 0 12px; margin:0; overflow-wrap:anywhere; }
.rq-recovery button { flex:none; padding:0 12px; font:inherit; font-weight:600; min-height:44px; background:transparent; border:0; color:var(--accent); cursor:pointer; }
.rq-confirm { color:var(--fg); padding-block:9px; }
.rq-search .rq-group-head { margin-top:10px; font-size:15px; font-weight:650; }
.rq-search .rq-group-count { font-variant-numeric:tabular-nums; font-size:12px; margin-left:0; font-weight:600; }
.rq-search .rq-group { gap:6px; }
.rq-search .rq-rows { gap:6px; }
.rq-search .rq-rows > .rq-row:has(.record-result-preview-row, .rq-record-pin) {
  border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface); min-width:0;
  padding-inline-end:6px; gap:4px;
}
.rq-search .rq-row .record-result-preview-row { gap:4px; }
.rq-search .rq-row:is(.rq-pinnable,:has(.record-result-preview-row)) .rq-row-btn { border-color:transparent; }
.rq-search .rq-row .rq-row-btn { gap:3px; padding:10px 12px; }
.rq-search .rq-row .rq-row-title { line-height:1.35; }
.rq-search .rq-row .rq-row-excerpt { line-height:1.4; }
.rq-search .rq-row :is(.record-result-preview-trigger,button.rq-record-pin) {
  margin-top:5px; min-height:44px; min-width:44px; padding:0 9px; border:1px solid transparent;
  border-radius:var(--wc-radius,8px); color:var(--accent); font:inherit; font-size:13px; font-weight:600; background:transparent;
}
.rq-search .rq-row :is(.record-result-preview-trigger,button.rq-record-pin):is(:hover,[aria-pressed="true"]) { background:var(--accent-weak); }
.rq-search .rq-record-pin-notice { padding:0 12px 10px; }
@media(max-width:640px) {
  .rq-search .rq-search-tools { grid-template-columns:minmax(0,1fr) 31%; gap:6px; }
  .rq-search .rq-type-current { padding-inline:8px 22px; }
  .rq-source-bar .rq-sources summary:has(.rq-source-state) { padding:3px 0; }
  .rq-source-bar .rq-source-state { display:block; margin:0; font-size:12px; }
  .rq-search .rq-search-tools .rq-type-controls::after { right:10px; }
  .rq-search .rq-source-bar .rq-sources { flex-basis:10rem; }
  .rq-search .rq-source-bar .rq-sources[open] { flex-basis:100%; }
  .rq-search .rq-row .rq-row-btn { padding:9px; align-self:stretch; }
  .rq-search .rq-rows > .rq-row.rq-pinnable:has(.record-result-preview-row) {
    display:grid; grid-template-columns:minmax(0,1fr) max-content; grid-template-rows:minmax(44px,1fr) minmax(44px,1fr); gap:0;
  }
  .rq-search .rq-pinnable .record-result-preview-row { display:contents; }
  .rq-search .rq-pinnable .record-result-preview-row .rq-row-btn { grid-row:1 / 3; }
  .rq-search .rq-row :is(.record-result-preview-trigger,button.rq-record-pin) { margin:0; font-size:12px; padding:0 6px; }
  .rq-search .rq-pinnable:has(.record-result-preview-row) .rq-record-pin { width:100%; }
}
@media(forced-colors:active) {
  .rq-search-tools > .rq-type-controls select { color:ButtonText; }
  .rq-search-tools > .rq-type-controls .rq-type-current { display:none; }
  .rq-matches [aria-pressed="true"] { outline:2px solid Highlight; outline-offset:-2px; }
}
`;
