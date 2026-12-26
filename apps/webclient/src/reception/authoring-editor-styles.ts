/** Routed Reception editors and the shared form controls used by Setup. */
export const RECEPTION_EDITOR_STYLES = `
[data-recued-reception-route][data-reception-editor] {
  max-width: 1260px; padding: 16px clamp(12px, 2.8vw, 36px) 36px;
  --editor-offset: 76px;
}
[data-recued-reception-route][data-reception-editor] .reception-route-header,
[data-reception-editor] .customer-work-tabs { display:none; }
[data-reception-editor] [data-recued-reception-route-tabs] { margin-bottom: 8px; }
[data-reception-editor] .reception-authoring-back { min-height: 40px; }
[data-editor-state] { display:inline-flex; align-items:center; gap:7px; }
[data-editor-state]::before { content:''; width:7px; height:7px; border-radius:50%; background:var(--border); }
[data-editor-state][data-edited]::before { background:var(--accent); }
[data-reception-editor] .reception-authoring-section { gap: 4px; }
[data-reception-editor] .reception-authoring-back { padding-inline: 0; color: var(--accent); }
[data-reception-editor] .reception-form {
  display: block; max-width: none; border: 0; box-shadow: none; padding: 0; border-radius: 0; background: transparent;
}
.rx-edit-title, .rx-edit-bar, .rx-edit-choices { display: flex; gap: 6px 12px; align-items: center; flex-wrap: wrap; }
.rx-edit-title { justify-content: space-between; margin-bottom: 10px; }
.rx-edit-title .reception-form-title { font-size: clamp(21px,2vw,26px); letter-spacing: -.025em; line-height: 1.22; }
[data-editor-state], [data-edit-name] { font-size: 13px; color: var(--fg-muted); }
[data-edit-name] { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; flex: 1 1 0; }
.rx-edit-bar {
  position: sticky; top: 0; z-index: 3; flex-wrap: nowrap; justify-content: space-between; gap: 12px;
  border-block: 1px solid var(--border); padding-block: 9px; background: var(--surface);
}
.rx-edit-jump { display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 600; }
.rx-edit-jump select {
  font: inherit; text-overflow: ellipsis; padding: 7px 10px; min-height: 40px; width: min(260px,32vw);
  color: var(--fg); background: var(--surface); border: 1px solid var(--border); border-radius: 8px;
}
.rx-edit-bar .rx-edit-notice { color:var(--accent); background: var(--accent-weak); border:0; }
.rx-edit-bar .rx-action-bar { flex-wrap: nowrap; border: 0; padding: 0; margin: 0; gap: 8px; }
.rx-edit-bar [data-action="reception-form-cancel"] { color: var(--fg-muted); background: none; border-color: transparent; }
.rx-edit-bar .rx-btn { padding-inline: 16px; }
.rx-edit-layout { display: grid; gap: 16px 24px; grid-template-columns: 212px minmax(0,1fr); align-items: start; margin-top: 18px; }
.rx-edit-main { display: grid; gap: 16px; }
.rx-edit-sections {
  position: sticky; top: var(--editor-offset); display: grid; gap: 4px; max-height: calc(100dvh - 165px);
  overflow: auto; padding: 4px; margin: -4px; counter-reset: edit-step;
}
.rx-edit-sections button {
  display: flex; align-items: baseline; gap: 10px; font: inherit; font-weight: 550; font-size: 13px;
  padding: 11px 12px; border: 0; border-radius: 8px; text-align: start; line-height: 1.45;
  color: var(--fg-muted); background: transparent; min-height: 42px; cursor: pointer; counter-increment: edit-step;
}
.rx-edit-sections button::before { content: counter(edit-step,decimal-leading-zero); flex-shrink:0; white-space:nowrap; font-size: 11px; font-variant-numeric: tabular-nums; }
.rx-edit-sections button:hover { background: var(--surface-sunk); color: var(--fg); }
.rx-edit-sections [aria-current] { background: var(--accent-weak); color: var(--accent); font-weight: 700; }
[data-reception-editor] .rx-edit-layout :is(input,select,textarea,button,h4,[tabindex]) { scroll-margin-block: var(--editor-offset) 16px; }
[data-reception-editor] .rx-edit-layout :focus-visible, .rx-edit-bar :focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
[data-reception-editor] .reception-form-section {
  padding: clamp(14px, 1.5vw, 22px); gap: 16px 20px; background: var(--surface); border-radius: 12px;
}
[data-reception-editor] .reception-form-section-title { font-size: 17px; letter-spacing: -.015em; font-weight: 660; }
[data-reception-editor] .reception-form-label { font-size: 13px; }
[data-reception-editor] .reception-form-help { margin: 0; font-size: 12px; line-height: 1.5; color: var(--fg-muted); }
[data-reception-editor] .reception-form-textarea { min-height: 76px; }
[data-reception-editor] .reception-form-repeater-row {
  background: var(--surface-sunk); border: 1px solid var(--border); grid-template-columns: minmax(0,1fr) auto;
  padding: 12px; gap: 8px; align-items: center;
}
.rx-edit-row-label { font-size: 13px; font-weight: 650; overflow-wrap: anywhere; }
[data-reception-editor] .reception-form-repeater-cells { grid-row: 2; grid-column: 1 / -1; }
[data-reception-editor] .reception-form-repeater-row > .rx-btn { grid-column: 2; grid-row: 1; justify-self: end; }
[data-reception-editor] [data-action="reception-form-add-row"] { background: var(--accent-weak); color: var(--accent); border-color: transparent; }
[data-reception-editor] .reception-form-field:has(> [aria-invalid=true]) .reception-form-label,
[data-reception-editor] .reception-form-cell:has([aria-invalid=true]) .reception-form-cell-label { color: var(--danger); }
[data-reception-editor] [aria-invalid=true] { border-color: var(--danger); }
.rx-edit-check, .rx-edit-main > .rx-panel {
  display:grid; gap:10px; font-size:14px; border:1px solid var(--border); border-radius:10px;
  background:var(--surface-sunk); padding:14px; overflow-wrap:anywhere;
}
.rx-edit-check { border-left: 3px solid var(--accent); }
.rx-edit-check :is(h3,p), .rx-edit-main .reception-form-errors { margin:0; padding:0; }
.rx-edit-diff {
  display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:4px 12px; align-items:start;
  border-top:1px solid var(--border); padding-top:10px;
}
.rx-edit-diff strong { grid-column: 1 / -1; }
.rx-edit-diff small { display:block; color:var(--fg-muted); margin-bottom:3px; }
.rx-edit-check > button { justify-self: start; }
.rx-edit-main .reception-form-error { list-style:none; font-size:13px; line-height:1.5; }
[data-edit-issue] button { display:block; text-align:left; cursor:pointer; padding:4px 0; min-height:36px; font:inherit; font-weight:650; color:var(--accent); background:none; border:0; text-decoration:underline; }
.rx-edit-layout.with-preview { grid-template-columns: minmax(0,1.15fr) minmax(380px,1fr); }
.with-preview .rx-edit-sections { display:none; }
[data-reception-editor] .reception-form-preview-region {
  position: sticky; top: var(--editor-offset); max-height: calc(100dvh - 162px); overflow: auto;
  overscroll-behavior: contain; padding: 0 16px 16px; border: 1px solid var(--border); background: var(--surface); border-radius: 12px;
}
[data-reception-editor] .reception-vav-head { position: sticky; top: 0; padding: 12px 0; background: var(--surface); z-index: 1; }
[data-reception-editor] .reception-vav-frame { width:100%; }
[data-reception-editor] .reception-form-preview-region .reception-vav-fieldsplit { grid-template-columns: minmax(0,1fr); }
@media (min-width: 1000px) {
  [data-reception-editor] .with-preview .reception-form-section,
  [data-reception-editor] .with-preview .reception-form-repeater-cells { grid-template-columns: minmax(0,1fr); }
  .rx-edit-bar:not(:has(+ .with-preview)) .rx-edit-jump { display:none; }
}
@media (max-width: 999px) {
  .rx-edit-sections, .rx-edit-layout.with-preview .rx-edit-main,
  .rx-edit-bar:has(+ .with-preview) :is(.rx-edit-jump,[data-action="reception-form-preview"]) { display:none; }
  .rx-edit-layout, .rx-edit-layout.with-preview { grid-template-columns:minmax(0,1fr); }
  [data-reception-editor] .reception-form-preview-region { position:static; max-height:none; overflow:visible; }
  [data-reception-editor] .reception-vav-head { top: 64px; }
}
@media (max-width: 700px) {
  [data-recued-reception-route][data-reception-editor] { padding:10px 12px 24px; }
  [data-reception-editor] [data-recued-reception-route-tabs] {
    width:100%; gap:2px; flex-wrap:wrap; margin-bottom:3px;
  }
  [data-reception-editor] [data-recued-reception-route-tabs] .reception-route-tab {
    display:flex; align-items:center; justify-content:center; flex:1 0 min-content;
    white-space:normal; padding:4px; min-height:44px; font-size:12px; line-height:1.3;
  }
  .rx-edit-title [data-editor-state] { font-size:12px; }
  .rx-edit-jump span, [data-edit-name], .rx-edit-bar:has(.rx-edit-notice) .rx-edit-jump { display:none; }
  .rx-edit-bar .rx-edit-notice { white-space:normal; }
  .rx-edit-diff { grid-template-columns:minmax(0,1fr); }
  .rx-edit-jump { flex: 1; }
  .rx-edit-jump select { width: 100%; padding: 6px; min-height:44px; }
  .rx-edit-bar:has(+ .with-preview) { justify-content:flex-end; }
  .rx-edit-bar, .rx-edit-bar .rx-action-bar { gap: 6px; }
  .rx-edit-bar .rx-btn { padding-inline: 10px; }
  .rx-edit-layout { margin-top:12px; }
  [data-reception-editor] .reception-form-section { padding: 12px; gap:12px; }
  [data-reception-editor] .reception-form-repeater-row { padding:8px; }
  [data-reception-editor] .reception-form-preview-region { padding-inline:12px; }
  [data-reception-editor] .reception-form-repeater[data-repeater-key="available_window_definition.explicit_windows"] .reception-form-repeater-cells {
    grid-template-columns:repeat(2,minmax(0,1fr));
  }
  [data-reception-editor] [data-row-field="day_of_week"] { width:100%; }
  [data-reception-editor] .reception-form-cell:has([data-row-field="day_of_week"]) { grid-column:1/-1; }
}
@media (max-width: 319px) {
  [data-reception-editor] [data-recued-reception-route-tabs] .reception-route-tab { flex-basis:28%; }
}
@media (max-width: 359px) {
  [data-recued-reception-route][data-reception-editor] { --editor-offset:122px; }
  .rx-edit-bar { flex-wrap:wrap; }
  .rx-edit-jump, .rx-edit-bar .rx-action-bar { flex:1 1 100%; }
  .rx-edit-bar .rx-action-bar { justify-content:space-between; }
  [data-reception-editor] .reception-form-repeater-row, .rx-edit-diff,
  [data-reception-editor] .reception-form-repeater[data-repeater-key="available_window_definition.explicit_windows"] .reception-form-repeater-cells {
    grid-template-columns:minmax(0,1fr);
  }
  [data-reception-editor] .reception-form-repeater-row > .rx-btn { grid-row:3; grid-column:1; }
}
`;
