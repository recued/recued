export const WORK_ENTITY_FILES_WIDE = '(min-width: 1024px) and (hover: hover) and (pointer: fine)';

export const WORK_ENTITY_FILES_STYLES = `
dialog[data-chat-file-picker].work-files-dialog[open] {
  width: min(660px, calc(100vw - 20px)); max-width: none;
  height: min(720px, calc(100dvh - 20px)); max-height: none;
  padding: 16px; border-radius: var(--wc-radius-lg, 14px);
}
.work-files-dialog > h2 { margin: 0 0 2px; }
.work-files-dialog .work-files-owner {
  margin: 0 0 14px; color: var(--fg-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.work-files-dialog .file-picker-body {
  flex: 1; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr);
  gap: 12px; overflow: hidden;
}
.work-files-dialog .file-picker-body[data-split] {
  grid-template-columns: minmax(300px, 42fr) minmax(0, 58fr);
}
.work-files-pane {
  display: flex; flex-direction: column; min-width: 0; min-height: 0;
  overflow: hidden; border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px);
}
.work-files-pane > header {
  flex: none; min-width: 0; padding: 8px 10px;
  border-bottom: 1px solid var(--border); background: var(--surface-sunk);
}
.work-files-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; min-width: 0; }
.work-files-toolbar h3 {
  flex: 1 1 7rem; min-width: 0; margin: 0; font-size: 14px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.work-files-dialog button { margin: 0; min-height: 36px; padding: 6px 10px; }
.work-files-dialog button[aria-disabled="true"] { opacity: .55; cursor: default; }
.work-files-dialog :is(button,summary,input,h3,.work-files-name[tabindex],.work-files-scroll):focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.work-files-dialog :is(h3,.work-files-scroll):focus-visible { outline-offset: -2px; }
.work-files-dialog .work-files-scroll {
  flex: 1; min-height: 0; min-width: 0; overflow: auto; overscroll-behavior: contain; padding: 0 8px;
}
.work-files-dialog .work-files-list { list-style: none; margin: 0; padding: 0; }
.work-files-list > li {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px;
  min-height: 44px; padding: 2px 4px; border-bottom: 1px solid var(--border);
}
.work-files-list > li:last-child { border-bottom: 0; }
.work-files-list > li:is(:hover,:focus-within) { background: var(--surface-sunk); }
.work-files-name { min-width: 0; display: grid; gap: 1px; overflow: hidden; }
.work-files-name > :is(span,small), .work-files-name button > :is(span,small) {
  display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.work-files-name :is(button,span) { font-weight: 600; }
.work-files-name small { font-size: 12px; font-weight: 400; color: var(--fg-muted); }
.work-files-dialog .work-files-name button {
  min-width: 0; min-height: 40px; padding: 3px 4px; border-color: transparent;
  background: transparent; text-align: start;
}
.work-files-name button:focus-visible { outline-offset: -2px; }
.work-files-row-actions { min-width: 0; display: grid; justify-items: end; }
.work-files-row-actions > summary {
  display: grid; place-items: center; justify-self: end; width: 40px; min-height: 40px; box-sizing: border-box;
  border-radius: var(--wc-radius, 8px); color: var(--fg-muted); cursor: pointer; list-style: none;
}
.work-files-row-actions > summary::-webkit-details-marker { display: none; }
.work-files-row-actions > summary:hover, .work-files-row-actions[open] > summary { background: var(--accent-weak); color: var(--fg); }
.work-files-row-actions > summary svg { width: 18px; height: 18px; }
.work-files-row-actions > button { margin-block: 2px 4px; color: var(--danger, var(--fg)); }
.work-files-dialog .work-files-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 6px; }
.work-files-dialog .work-files-filters input[type=search] { flex: 1 1 10rem; min-width: 0; width: auto; min-height: 36px; margin: 0; }
.work-files-dialog .work-files-filters label { gap: 4px; font-size: 13px; }
.work-files-dialog .work-files-saved-choice { min-width: 0; min-height: 42px; overflow: hidden; cursor: pointer; }
.work-files-saved-choice input { flex: none; }
.work-files-dialog :is(.work-files-pane,.work-files-messages) p[role] { margin: 6px 0 0; color: var(--fg-muted); }
.work-files-dialog :is(.work-files-pane,.work-files-messages) p[role="alert"] { color: var(--danger, var(--fg)); }
.work-files-dialog .work-files-messages {
  flex: 1 1 12rem; min-width: 0; max-height: 20dvh; overflow: auto; align-self: center;
}
.work-files-dialog .work-files-messages p[role] { margin: 0; }
.work-files-dialog .file-picker-actions {
  align-items: center; padding-top: 12px; gap: 8px;
}
.work-files-dialog .file-picker-actions > button { min-height: 40px; }
.work-files-dialog .work-files-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600; }
.work-files-dialog .work-files-primary:not([aria-disabled="true"]):hover { filter: brightness(.94); }
.work-files-dialog [data-file-preview-body] { padding: 10px 4px; }
.work-files-dialog [data-file-preview-body] pre {
  margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.55 ui-monospace,monospace;
}
.work-files-dialog [data-file-preview-body] img { display: block; margin: auto; max-width: 100%; max-height: 55dvh; object-fit: contain; }
.work-files-dialog [data-file-preview-body] canvas { display: block; }
.work-files-dialog [data-file-preview-body] .file-preview-toolbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding-block: 4px;
}
.work-files-dialog [data-file-preview-body] .file-preview-toolbar :is(button,input,select) {
  box-sizing: border-box; width: auto; max-width: 100%; min-height: 32px;
}
.work-files-dialog [data-file-preview-body] .file-preview-icon-button { display: grid; place-items: center; width: 36px; padding: 0; }
.work-files-dialog [data-file-preview-body] .file-preview-icon-button svg { width: 16px; height: 16px; }
.work-files-dialog .pdf-preview .pdf-page-announcement { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media ${WORK_ENTITY_FILES_WIDE} {
  dialog[data-chat-file-picker].work-files-dialog[open] { width: min(1100px, calc(100vw - 48px)); height: min(720px, calc(100dvh - 36px)); }
}
@media (max-width: 440px) {
  dialog[data-chat-file-picker].work-files-dialog[open] { padding: 12px; }
  .work-files-dialog .work-files-owner { margin-bottom: 10px; }
  .work-files-dialog .work-files-toolbar h3 { flex-basis: 8rem; }
  .work-files-dialog #work-files-preview-heading { order: 1; flex-basis: 100%; }
  .work-files-dialog .work-files-toolbar button { min-height: 40px; }
  .work-files-dialog .work-files-messages { flex-basis: 100%; }
}
`;
