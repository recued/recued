export const OFFLINE_LIBRARY_STYLES = `
.offline-copies {
  --offline-muted:color-mix(in srgb, var(--fg-muted) 72%, var(--fg));
  --offline-danger:color-mix(in srgb, var(--danger) 76%, var(--fg));
  box-sizing:border-box; container:library / inline-size; display:flex; flex-direction:column;
  margin:auto; width:min(100%,1040px); height:100%; min-height:320px;
  padding:clamp(12px,3vw,30px) clamp(12px,3vw,34px) 0; color:var(--fg); overflow-wrap:anywhere;
}
.offline-copies.offline-reading { width:min(100%,1220px); }
.offline-copies *, .offline-copies *::before { box-sizing:border-box; min-width:0; }
.offline-copies :is(h1,h2,h3,p,dl,dd,pre) { margin:0; }
.offline-copies [hidden] { display:none !important; }
.offline-copies p:empty, .offline-copies [data-count]:empty { display:none; }
.offline-copies :is(a,button,summary) { color:inherit; text-decoration:none; cursor:pointer; }
.offline-copies :is(a,button,summary):focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
.offline-copies svg { flex:none; }
.offline-copies :is(.offline-heading,.offline-tools,.offline-actions,.offline-meta) {
  display:flex; align-items:center; flex-wrap:wrap; gap:6px 12px;
}
.offline-heading>div { flex:1; }
.offline-heading,.offline-tools { justify-content:space-between; }
.offline-heading h1 { color:var(--fg-strong); font-size:clamp(22px,4cqi,28px); line-height:1.2; letter-spacing:-.03em; }
.offline-heading p { color:var(--offline-muted); margin-top:3px; font-size:13px; }
.offline-copies :is(.offline-source,.offline-back,.data-button,.offline-tools a) {
  display:inline-flex; align-items:center; justify-content:center; min-height:44px; gap:7px;
  padding:7px 12px; border-radius:9px; font:inherit; font-weight:550; line-height:1.35; max-width:100%;
}
.offline-copies :is(.offline-source,.offline-back) { color:var(--accent); padding:5px 2px; font-size:13px; }
.offline-copies :is(.offline-source,.offline-back):hover { text-decoration:underline; text-underline-offset:3px; }
.offline-source svg { width:15px; }
.offline-tools { margin:18px 0 14px; }
.offline-tools nav { display:flex; gap:3px; background:var(--surface-sunk); border-radius:11px; padding:3px; }
.offline-tools a { flex:1 0 auto; color:var(--offline-muted); border:1px solid transparent; }
.offline-tools a:hover { color:var(--fg); }
.offline-tools [aria-current] { background:var(--surface); color:var(--accent); border-color:var(--border); box-shadow:0 1px 2px #0000000d; }
.offline-tools [data-count] { white-space:nowrap; font-size:12px; font-variant-numeric:tabular-nums; }
.offline-tools [aria-current] [data-count] { background:var(--accent-weak); padding:2px 7px; border-radius:12px; }
.offline-search { display:flex; align-items:center; width:min(340px,100%); border:1px solid var(--border-strong);
  border-radius:10px; padding-inline-start:12px; color:var(--offline-muted); }
.offline-search:focus-within { border-color:var(--accent); box-shadow:0 0 0 2px var(--accent-weak); }
[data-recued-webclient-content] .offline-copies .offline-search input[type=search] {
  width:100%; min-height:44px; padding:6px 9px; border:0; outline:none; background:transparent; color:var(--fg); font-size:15px;
}
.offline-search input::placeholder { color:var(--offline-muted); }
.offline-search input::-webkit-search-cancel-button { display:none; }
.offline-search button { flex:none; display:grid; place-items:center; width:44px; height:44px; border:0; background:transparent; border-radius:9px; }
.offline-body { min-height:0; flex:1; display:grid; grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(0,1fr); border-top:1px solid var(--border); }
.offline-index { display:flex; flex-direction:column; }
.offline-items,.offline-detail { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; padding-bottom:24px; }
.offline-copies :is(.offline-notice,.offline-feedback) {
  font-size:13px; font-weight:550; color:var(--accent); padding:9px 12px; background:var(--accent-weak);
  border-radius:8px; margin:8px 0; max-height:25%; overflow:auto;
}
.offline-copies .offline-row { display:flex; align-items:center; gap:14px; padding:14px 12px;
  border-bottom:1px solid var(--border); color:var(--fg); }
.offline-row:hover { background:var(--surface-sunk); }
.offline-copies .offline-row[aria-current] { background:var(--accent-weak); box-shadow:inset 3px 0 var(--accent); }
.offline-row>svg { color:var(--offline-muted); }
.offline-glyph { display:grid; place-items:center; width:36px; height:40px; border-radius:9px; flex:none;
  color:var(--accent); background:var(--accent-weak); }
.offline-info { flex:1; display:flex; flex-direction:column; gap:3px; }
.offline-info strong { font-size:15px; font-weight:600; }
.offline-copies .offline-meta { font-size:13px; color:var(--offline-muted); gap:3px 10px; }
.offline-status { padding:2px 7px; border-radius:6px; background:var(--surface-sunk); font-size:12px; font-weight:600; color:var(--fg); }
.offline-status[data-status-kind="cancelled"] { background:var(--danger-weak); color:var(--offline-danger); }
.offline-attachment { display:inline-flex; align-items:center; gap:4px; color:var(--accent); }
.offline-attachment svg { width:15px; }
.offline-group { padding:14px 10px 8px; font-size:13px; color:var(--offline-muted); }
.offline-empty { display:grid; justify-items:center; text-align:center; gap:8px; padding:clamp(20px,6cqi,64px) 12px; }
.offline-empty svg { width:26px; height:26px; color:var(--accent); }
.offline-empty p { font-weight:600; }
.offline-empty span { color:var(--offline-muted); }
.offline-reading :is(.offline-index,.offline-tools) { display:none; }
.offline-reading .offline-heading { margin-bottom:12px; }
.offline-detail h2 { color:var(--fg-strong); font-size:clamp(19px,3cqi,23px); letter-spacing:-.02em; line-height:1.3; }
.offline-detail :is(h2,p)[tabindex="-1"]:focus { outline:none; }
.offline-detail article { display:grid; gap:14px; }
.offline-detail .offline-saved { color:var(--offline-muted); font-size:13px; margin-top:-6px; }
.offline-saved .offline-status { display:inline-block; margin-right:6px; }
.offline-detail dl { display:grid; gap:7px; }
.offline-detail dl div { display:grid; grid-template-columns:minmax(70px,21%) 1fr; gap:10px; }
.offline-detail dt { color:var(--offline-muted); }
.offline-detail h3 { font-size:14px; margin-bottom:4px; }
.offline-description,.offline-detail pre { white-space:pre-wrap; overflow-wrap:anywhere; }
.offline-detail [data-offline-file-content] { display:grid; justify-items:start; gap:6px; }
.offline-detail details { width:100%; }
.offline-detail summary { min-height:44px; padding-block:10px; font-weight:550; color:var(--accent); }
.offline-detail pre { font:13px/1.55 ui-monospace,monospace; max-height:38dvh; overflow:auto; background:var(--surface-sunk); border-radius:8px; padding:12px; }
.offline-detail img { display:block; max-width:100%; max-height:50dvh; object-fit:contain; }
[data-recued-webclient-content] .offline-copies .data-button { white-space:normal; min-height:44px; padding:8px 12px; }
.offline-copies .data-button { background:var(--surface); border:1px solid var(--border-strong); font-size:14px; }
.offline-copies .data-button:hover { background:var(--surface-sunk); }
.offline-copies .data-button:disabled { opacity:.6; cursor:default; }
.offline-copies .data-button[download] { color:var(--on-accent); background:var(--accent); border-color:transparent; }
.offline-copies .data-button[download]:hover { filter:brightness(.93); }
.offline-actions { padding-top:14px; border-top:1px solid var(--border); }
.offline-copies .offline-actions [data-remove] { color:var(--offline-danger); border-color:transparent; }
.offline-copies [data-offline-copy-dialog] [data-confirm] { color:var(--on-danger); background:var(--danger); border-color:var(--danger); }
.offline-copies [data-offline-copy-dialog] p + p { margin-top:8px; }
.offline-copies [role="alert"] { color:var(--offline-danger); }
@container library (min-width:800px) {
  .offline-reading .offline-index { display:flex; }
  .offline-reading .offline-tools { display:flex; }
  .offline-reading .offline-heading { margin-bottom:0; }
  .offline-reading .offline-body { grid-template-columns:minmax(0,42%) minmax(0,1fr); }
  .offline-detail { border-inline-start:1px solid var(--border); padding-inline:24px 10px; }
  .offline-detail article { margin-top:10px; }
  .offline-copies:not(.offline-reading) .offline-info { flex-direction:row; align-items:center; justify-content:space-between; gap:14px; }
  .offline-copies:not(.offline-reading) .offline-meta { flex-shrink:0; max-width:65%; }
  .offline-copies:not(.offline-reading) .offline-meta:has(.offline-status) {
    display:grid; width:65%; grid-template-columns:90px minmax(0,1.2fr) minmax(0,1fr); justify-items:start;
  }
  .offline-copies:not(.offline-reading) .offline-attachment { grid-column:3; }
}
@container library (max-width:600px) {
  .offline-tools { margin:12px 0; gap:10px; }
  .offline-tools nav,.offline-search { width:100%; }
  .offline-tools a { flex:1; }
  [data-recued-webclient-content] .offline-copies .offline-search input[type=search] { font-size:16px; }
  .offline-copies .offline-row { gap:10px; padding:13px 3px; }
  .offline-copies .offline-actions { display:grid; gap:6px; }
}
@container library (max-width:320px) {
  .offline-copies .offline-row { padding-inline:4px; gap:5px; }
  .offline-glyph { display:none; }
  .offline-copies .offline-heading { gap:3px; }
  .offline-copies .offline-heading h1 { font-size:20px; }
  .offline-copies .offline-source { font-size:12px; gap:4px; }
  .offline-detail dl div { grid-template-columns:1fr; gap:0; }
  .offline-copies .offline-tools a { padding-inline:5px; }
  .offline-heading .offline-source { padding:3px 0; }
  .offline-detail article { gap:11px; }
}
`;
