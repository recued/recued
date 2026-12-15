export const FILE_BROWSER_DESKTOP_MEDIA = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
export const FILE_TOOLS_OPTIONS = 'details[data-file-tools]';
export const FILE_SOURCE_OPTIONS = 'details[data-file-source-options]';
export const FILE_TOOL_FOCUS = 'data-file-tool-focus';

export const FILE_BROWSER_TOOLBAR_STYLES = `
.file-browser-toolbar {
  position:relative; display:flex; align-items:center; flex-wrap:wrap; gap:8px; min-width:0;
  margin:0 0 10px; padding:0 0 10px; border-bottom:1px solid var(--border);
}
.file-browser-sources { flex:1 1 auto; min-width:0; }
.file-browser-sources:has(.col-explorer-instances) { flex-basis:100%; }
.file-browser-source-label { color:var(--fg); font-size:15px; font-weight:650; overflow-wrap:anywhere; }
.file-browser-toolbar .col-explorer-instance-chip {
  appearance:none; min-height:var(--wc-control-h,44px); max-width:100%; overflow-wrap:anywhere; border-radius:var(--wc-radius,9px);
}
.file-browser-toolbar .col-explorer-instance-chip.is-active {
  background:var(--accent-weak,var(--surface-sunk)); color:var(--accent); border-color:var(--border);
  font-weight:650;
}
.file-browser-view {
  display:inline-flex; gap:2px; max-width:100%; padding:3px; border-radius:var(--wc-radius,9px); background:var(--surface-sunk);
}
.file-browser-toolbar :is(summary,.file-browser-view-button,.upload-dropzone) {
  display:inline-flex; align-items:center; justify-content:center; box-sizing:border-box;
  min-height:var(--wc-control-h,44px); padding:6px 10px; border-radius:var(--wc-radius,9px); font-weight:600;
}
.file-browser-view-button {
  appearance:none; border:1px solid transparent; background:transparent; color:var(--muted);
  font:inherit; font-size:13px; white-space:nowrap; cursor:pointer;
}
.file-browser-view-button[aria-pressed="true"] {
  color:var(--accent); background:var(--accent-weak); border-color:var(--border);
}
.file-browser-view-button:disabled { opacity:.55; cursor:default; }
.file-browser-toolbar [data-file-tools] { margin-inline-start:auto; }
.file-browser-toolbar summary { list-style:none; gap:8px; cursor:pointer; }
.file-browser-toolbar summary::-webkit-details-marker, .file-browser-more-symbol { display:none; }
.file-browser-toolbar summary::after {
  content:""; width:6px; height:6px; border-inline-end:1.5px solid; border-block-end:1.5px solid;
  transform:translateY(-2px) rotate(45deg);
}
.file-browser-toolbar details[open] > summary::after { transform:translateY(2px) rotate(225deg); }
.file-browser-tools-panel {
  position:absolute; inset-block-start:calc(100% - 4px); inset-inline-end:0; z-index:5;
  display:none; gap:2px; box-sizing:border-box; inline-size:min(100%,320px); padding:6px;
  border:1px solid var(--border); border-radius:var(--wc-radius-lg,12px);
  background:var(--surface); box-shadow:0 8px 24px rgb(0 0 0 / .16);
}
.file-browser-toolbar [data-file-tools][open] > .file-browser-tools-panel { display:grid; }
.file-browser-toolbar .file-browser-tools-panel :is(summary,.data-button) {
  display:flex; justify-content:space-between; align-items:center; box-sizing:border-box;
  min-height:var(--wc-control-h,44px); width:100%; padding:6px 10px; border-color:transparent;
  border-radius:var(--wc-radius,9px); text-align:start; overflow-wrap:anywhere;
}
.file-browser-toolbar .file-browser-tools-panel :is(summary,.data-button):hover { background:var(--surface-sunk); }
.file-browser-toolbar .file-browser-tools-panel [data-file-source-options][open] ~ .data-button { display:none; }
.files-workspace .file-browser-tools-panel .data-file-sources {
  display:block; margin:0; padding:8px; border:0; background:var(--surface-sunk);
}
.files-workspace [data-file-source-options]:not([open]) > .data-file-sources { display:none; }
.files-workspace .data-file-sources-links { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:2px; margin-top:4px; }
.file-browser-toolbar .upload-widget { display:contents; }
.file-browser-toolbar .upload-dropzone {
  position:relative; background:var(--accent); color:var(--on-accent); border:1px solid var(--accent);
}
.file-browser-toolbar .upload-dropzone[data-dragover] {
  background:var(--surface-sunk); color:var(--accent); border-style:dashed;
}
.file-browser-toolbar .upload-dropzone:has(.upload-input:focus-visible),
.file-browser-toolbar :is(summary,button,a):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.file-browser-toolbar .upload-progress { order:1; flex:1 1 100%; min-width:0; }
.file-browser-toolbar .upload-row { flex-wrap:wrap; }
.file-browser-toolbar .upload-status { flex-shrink:1; min-width:0; overflow-wrap:anywhere; }
.files-workspace .saved-file-results[data-saved-file-preview-open] { margin-block-start:0; }
.saved-file-controls { margin:0 0 10px; min-width:0; }
.files-workspace .data-file-search {
  grid-template-columns:minmax(0,1fr) min(35%,7.5rem); gap:6px 8px;
}
.files-workspace .saved-file-controls .data-file-search { margin:0; }
.files-workspace .data-file-search > .data-button,
.file-batch-select-shown .data-button { appearance:none; }
.files-workspace .saved-file-controls:has(> .file-batch-select-shown) {
  display:grid; grid-template-columns:minmax(0,1fr) min(35%,7.5rem); align-items:center; gap:6px 8px;
}
.files-workspace .saved-file-controls:has(> .file-batch-select-shown) .data-file-search { display:contents; }
.files-workspace .saved-file-controls:has(> .file-batch-select-shown) [data-saved-file-status] {
  grid-column:1; grid-row:2;
}
.file-batch-select-shown { grid-column:2; grid-row:2; min-width:0; }
.file-batch-select-shown .data-button {
  box-sizing:border-box; width:100%; min-height:var(--wc-control-h,44px); border-radius:var(--wc-radius,9px); font-weight:600;
}
.files-workspace .file-batch--compact {
  display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px;
  margin:8px 0 0; padding:8px 10px; border-radius:var(--wc-radius,9px);
}
.files-workspace .file-batch--compact p { flex-basis:100%; }
@media (max-width:600px) {
  .file-browser-sources:has(.file-browser-source-label--saved) { display:none; }
}
@media (max-width:360px) {
  .file-browser-toolbar { gap:6px; }
  .file-browser-toolbar .file-browser-view-button { padding-inline:6px; }
  .file-browser-toolbar .upload-dropzone { padding-inline:8px; }
  .file-browser-toolbar [data-file-tools] > summary { width:44px; padding-inline:0; }
  .file-browser-toolbar [data-file-tools] > summary::after, .file-browser-more-label { display:none; }
  .file-browser-more-symbol { display:inline; font-size:17px; line-height:1; }
  .files-workspace .col-explorer-row-summary { gap:2px 8px; }
  .files-workspace .col-explorer-row-summary .col-explorer-field-label { display:none; }
}
`;
