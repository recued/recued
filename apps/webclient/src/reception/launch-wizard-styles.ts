/** Setup scrolls in the route pane. Keep navigation above fields and the visitor preview. */
export const SETUP_STYLES = `
[data-reception-setup] .reception-wizard-section { padding:0; gap:4px; max-width:none; }
[data-reception-setup] .reception-wizard-section-back { color:var(--accent); min-height:40px; padding-inline:0; }
.rx-setup { min-width:0; overflow-wrap:anywhere; }
.rx-setup :is(h1,h2,h3,p) { margin:0; }
.rx-setup .rx-btn { min-height:40px; max-width:100%; white-space:normal; overflow-wrap:anywhere; }
.rx-setup :focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.rx-setup .setup-main :is(input,textarea,select,button,a,[tabindex]) { scroll-margin-block:var(--editor-offset) 16px; }
.setup-title, .setup-head, .setup-bar, .setup-buttons { display:flex; gap:8px 12px; align-items:center; }
.setup-title, .setup-head { flex-wrap:wrap; }
.setup-title { margin-bottom:10px; }
.setup-title h1 { font-size:clamp(21px,2vw,26px); letter-spacing:-.025em; line-height:1.22; }
.setup-title .rx-btn, .setup-buttons { margin-left:auto; }
.setup-title .rx-btn { color:var(--fg-muted); border-color:transparent; background:none; }
.setup-bar {
  position:sticky; top:0; z-index:3; border-block:1px solid var(--border);
  background:var(--surface); padding-block:9px; font-size:13px; font-weight:600;
}
.setup-bar .rx-btn { padding-inline:16px; }
.setup-bar [data-setup-notice] { background:var(--accent-weak); color:var(--accent); border:0; }
[data-setup-picker] {
  display:none; min-width:0; max-width:100%; color:var(--fg); flex:1; font:inherit; text-overflow:ellipsis;
  background:var(--surface); padding:6px 8px; min-height:44px; border-radius:8px; border:1px solid var(--border);
}
.setup-layout {
  display:grid; grid-template-columns:220px minmax(0,1fr); gap:24px; align-items:start; margin-top:18px;
}
.rx-setup .reception-wizard-stepper {
  display:grid; grid-template-columns:minmax(0,1fr); gap:4px; padding:4px; margin:-4px;
  position:sticky; top:var(--editor-offset); max-height:calc(100dvh - 165px); overflow:auto;
}
.rx-setup .reception-wizard-stepper > * {
  display:grid; grid-template-columns:26px minmax(0,1fr); align-items:center; gap:10px;
  padding:10px; background:none; border:0; border-radius:9px; color:var(--fg);
  text-align:left; font:inherit; font-size:13px; font-weight:600; line-height:1.45;
}
.rx-setup .reception-wizard-stepper button:enabled { cursor:pointer; }
.rx-setup .reception-wizard-stepper button:enabled:hover { background:var(--surface-sunk); }
.rx-setup .reception-wizard-stepper [aria-current] { color:var(--accent); background:var(--accent-weak); }
.setup-index {
  display:grid; place-items:center; border:1px solid var(--border); border-radius:50%; width:24px; height:24px;
  font-size:12px; font-variant-numeric:tabular-nums;
}
[aria-current] .setup-index { background:var(--accent); color:var(--on-accent,#fff); border-color:transparent; }
.rx-setup small { display:block; color:var(--fg-muted); font-size:12px; font-weight:500; }
.rx-setup .reception-wizard-stepper .setup-skip { color:var(--fg-muted); }
.setup-main, .setup-review, .setup-previews, .setup-feedback, .setup-recover {
  display:grid; grid-template-columns:minmax(0,1fr); min-width:0; gap:12px;
}
.setup-main { gap:16px; }
.setup-head { justify-content:space-between; }
.setup-head .reception-wizard-current-title { font-size:20px; letter-spacing:-.02em; line-height:1.35; }
.rx-setup .reception-wizard-access, .rx-setup .setup-scope { display:grid; gap:8px; justify-items:start; font-size:14px; }
.rx-setup .setup-scope { max-width:72ch; margin-top:20px; }
.rx-setup .setup-scope h3 { font-size:16px; font-weight:650; }
.rx-setup .reception-wizard-access strong { font-size:15px; font-weight:650; }
.rx-setup .reception-wizard-access a { display:flex; align-items:center; min-height:40px; font-weight:600; }
.rx-setup .reception-wizard-save-status { font-size:14px; margin-bottom:14px; }
.setup-summary, .setup-feedback {
  border:1px solid var(--border); border-radius:12px; padding:16px; background:var(--surface);
}
.setup-summary, .setup-feedback > div {
  display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px 16px;
}
.setup-summary > div, .setup-feedback span { min-width:0; flex:1 1 240px; }
.setup-summary h3 { margin:2px 0; font-size:16px; font-weight:650; line-height:1.4; }
.setup-summary p, .setup-recover { color:var(--fg-muted); }
.setup-summary[data-selected] { border-color:var(--accent); }
.setup-summary .setup-recover { justify-items:start; flex-basis:100%; }
.setup-feedback { font-size:14px; line-height:1.5; background:var(--surface-sunk); border-left:3px solid var(--danger); }
.rx-setup .reception-form > .rx-panel { margin-bottom:14px; }
.rx-setup .reception-form-errors { margin:0; padding:0; list-style:none; }
.setup-previews.is-open { grid-template-columns:minmax(0,1fr) minmax(360px,1.25fr); align-items:start; gap:18px; }
@media (max-width:999px) {
  .rx-setup .reception-wizard-stepper, .setup-count, .setup-previews.is-open .setup-review { display:none; }
  .setup-layout, .setup-previews.is-open { grid-template-columns:minmax(0,1fr); margin-top:12px; }
  [data-setup-picker] { display:block; }
}
@media (max-width:700px) {
  .setup-title { gap:4px 8px; }
  .setup-title [data-editor-state] { order:3; flex-basis:100%; font-size:12px; }
  .setup-head .reception-wizard-current-title { font-size:18px; }
  .setup-bar, .setup-buttons { gap:6px; }
  .rx-setup .rx-btn, .rx-setup .reception-wizard-access a { min-height:44px; padding-inline:10px; }
  .rx-setup .reception-wizard-access a { padding-inline:0; }
  .setup-feedback, .setup-summary { padding:12px; }
  .setup-feedback > div { align-items:start; flex-direction:column-reverse; gap:6px; }
  .setup-feedback span { flex:auto; }
}
@media (max-width:359px) {
  .setup-bar { flex-wrap:wrap; padding-block:6px; }
  .setup-bar [data-setup-picker], .setup-bar [data-setup-notice] { flex-basis:100%; }
  .setup-buttons { flex:1; }
  .setup-buttons .rx-btn { flex:1; padding:6px; }
  [data-recued-reception-route][data-reception-setup] { --editor-offset:118px; }
  [data-reception-setup] .reception-vav-head { top:108px; }
}
`;
