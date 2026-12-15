export const MONTHLY_DOCUMENT_STYLES = `
dialog[data-chat-file-picker].monthly-documents-dialog {
  width: min(650px, calc(100vw - 16px)); max-width: none;
  height: min(720px, calc(100dvh - 16px)); max-height: calc(100dvh - 16px); padding: 0;
}
dialog.monthly-documents-dialog > h2 {
  flex: none; margin: 0; padding: 11px 14px; font-size: 18px; border-bottom: 1px solid var(--border);
}
dialog.monthly-documents-dialog > .file-picker-body {
  flex: 1; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  gap: 12px; padding: 10px 12px; overflow: hidden;
}
dialog.monthly-documents-dialog > .file-picker-actions {
  padding: 8px 12px; border-top: 1px solid var(--border);
}
.monthly-documents-dialog :is(h3, p, ul, fieldset) { margin: 0; }
.monthly-documents-dialog :is(button, h3, input, textarea):focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.monthly-documents-queue, .monthly-documents-detail {
  display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 8px);
}
.monthly-documents-dialog[data-monthly-view="cycle"] .monthly-documents-queue,
.monthly-documents-dialog[data-monthly-view="board"] .monthly-documents-detail { display: none; }
.monthly-documents-scroll { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.monthly-documents-toolbar, .monthly-documents-context {
  flex: none; padding: 8px 10px; background: var(--surface-sunk); border-bottom: 1px solid var(--border);
}
.monthly-documents-context:empty { display: none; }
.monthly-documents-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 8px; }
.monthly-documents-controls label { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.monthly-documents-dialog :is(.monthly-documents-controls, .monthly-documents-context, .monthly-documents-output) button {
  margin: 0;
}
.monthly-documents-dialog .monthly-documents-controls [data-monthly-action="board"] { margin-inline-start: auto; }
.monthly-documents-dialog :is(input:not([type="checkbox"]), textarea) {
  border: 1px solid var(--border); border-radius: var(--wc-radius, 8px); padding: 5px 7px;
  background: var(--surface); color: var(--fg); font: inherit; min-width: 0; max-width: 100%; margin: 0;
}
.monthly-documents-dialog textarea { resize: vertical; }
.monthly-documents-feedback:not(:empty) { margin-top: 6px; }
.monthly-documents-dialog .monthly-documents-feedback p { margin: 0; font-size: 13px; }
.monthly-documents-feedback [role="alert"] { color: var(--danger, var(--fg)); }
.monthly-documents-dialog :is(.monthly-documents-list, .monthly-documents-items) { list-style: none; padding: 0; }
.monthly-documents-list > li + li, .monthly-documents-items > li { border-top: 1px solid var(--border); }
.monthly-documents-dialog .monthly-documents-list button {
  display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) auto; align-items: center;
  gap: 6px; width: 100%; min-height: 43px; margin: 0; padding: 5px 10px;
  text-align: start; border: 0; border-radius: 0; background: var(--surface); color: var(--fg);
}
.monthly-documents-list button::after {
  content: ''; width: 5px; height: 5px; border: solid currentColor; border-width: 1px 1px 0 0;
  transform: rotate(45deg); color: var(--fg-muted); margin-inline-end: 2px;
}
.monthly-documents-list button:hover { background: var(--surface-sunk); }
.monthly-documents-dialog .monthly-documents-list button:focus-visible { outline-offset: -2px; }
.monthly-documents-list button[aria-current="true"] { background: var(--accent-weak); box-shadow: inset 3px 0 var(--accent); }
.monthly-documents-list small, .monthly-documents-status small, .monthly-documents-muted {
  display: block; color: var(--fg-muted); font-size: 12px;
}
.monthly-documents-status { display: block; font-size: 13px; }
.monthly-documents-context h3 { font-size: 16px; margin: 3px 0 0; }
.monthly-documents-context .monthly-documents-controls { margin-top: 6px; }
.monthly-documents-context .monthly-documents-controls .monthly-documents-status { margin-inline-end: auto; }
.monthly-documents-dialog :is([data-monthly-action="save"], [data-monthly-action="publish"], [data-monthly-action="remind"]) {
  background: var(--accent); border-color: var(--accent); color: var(--accent-fg, #fff); font-weight: 600;
}
.monthly-documents-tail, .monthly-documents-detail > .monthly-documents-scroll { padding: 8px 10px; }
.monthly-documents-detail > .monthly-documents-scroll > * + * { margin-top: 8px; }
.monthly-documents-output {
  display: grid; gap: 6px; padding: 8px; min-width: 0;
  background: var(--surface-sunk); border: 1px solid var(--border); border-radius: var(--wc-radius, 8px);
}
.monthly-documents-output-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 8px; }
.monthly-documents-dialog .monthly-documents-output-row label {
  display: grid; align-items: start; gap: 3px; font-weight: 600; min-width: 0;
}
.monthly-documents-dialog .monthly-documents-output-row :is(input, textarea) {
  width: 100%; box-sizing: border-box; font-weight: 400;
}
.monthly-documents-items > li {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; padding: 5px 0;
}
.monthly-documents-items .monthly-documents-muted { margin-top: 2px; }
.monthly-documents-setup { display: grid; align-content: start; gap: 10px; padding: 4px 6px; }
.monthly-documents-setup h3 { font-size: 16px; }
.monthly-documents-setup-fields {
  display: flex; flex-wrap: wrap; gap: 8px 16px; padding: 10px; background: var(--surface-sunk);
  border: 1px solid var(--border); border-radius: var(--wc-radius, 8px);
}
.monthly-documents-dialog .monthly-documents-setup-fields > label { display: grid; gap: 3px; }
.monthly-documents-dialog .monthly-documents-setup-fields > label:first-child {
  display: flex; align-items: center; gap: 8px; flex-basis: 100%;
}
.monthly-documents-setup-fields input[type="number"] { width: 6em; }
.monthly-documents-setup fieldset { min-width: 0; border: 1px solid var(--border); border-radius: var(--wc-radius, 8px); }
.monthly-documents-setup fieldset label {
  display: flex; align-items: center; gap: 8px; padding: 3px 0; min-height: 30px;
}
.monthly-documents-setup fieldset input { flex: none; }
.monthly-documents-setup > [data-monthly-action] { justify-self: start; }
@media (max-width: 480px) {
  .monthly-documents-context .monthly-documents-controls {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: stretch;
  }
  .monthly-documents-context .monthly-documents-controls .monthly-documents-status { grid-column: 1 / -1; }
}
@media (min-width: 1024px) and (hover: hover) and (pointer: fine) {
  dialog[data-chat-file-picker].monthly-documents-dialog:not([data-monthly-view="setup"]) {
    width: min(1080px, calc(100vw - 32px));
  }
  dialog.monthly-documents-dialog[data-monthly-view="cycle"] > .file-picker-body,
  dialog.monthly-documents-dialog[data-monthly-view="board"][data-monthly-has-clients] > .file-picker-body {
    grid-template-columns: minmax(0, 0.88fr) minmax(0, 1.12fr);
  }
  .monthly-documents-dialog[data-monthly-view="cycle"] .monthly-documents-queue,
  .monthly-documents-dialog[data-monthly-view="board"][data-monthly-has-clients] .monthly-documents-detail { display: flex; }
  .monthly-documents-dialog [data-monthly-action="back"] { display: none; }
}
`;
