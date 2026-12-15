export const PURCHASE_REQUEST_STYLES = `
dialog[data-chat-file-picker].purchase-requests-dialog {
  width: min(670px, calc(100vw - 16px)); max-width: none; padding: 0;
  height: min(730px, calc(100dvh - 16px)); max-height: calc(100dvh - 16px);
}
dialog.purchase-requests-dialog > h2 {
  margin: 0; padding: 10px 14px; font-size: 18px; border-bottom: 1px solid var(--border);
}
dialog.purchase-requests-dialog > .file-picker-body {
  flex: 1; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  min-height: 0; overflow: hidden; gap: 10px; padding: 10px 12px;
}
dialog.purchase-requests-dialog > .file-picker-actions { padding: 8px 12px; border-top: 1px solid var(--border); }
.purchase-requests-dialog :is(h3, p, ul, dl, dd) { margin: 0; }
.purchase-requests-dialog :is(button, h3, input, select, textarea, a):focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.purchase-request-queue, .purchase-request-detail {
  display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 8px);
}
.purchase-requests-dialog[data-purchase-view="detail"] .purchase-request-queue,
.purchase-requests-dialog[data-purchase-view="board"] .purchase-request-detail { display: none; }
.purchase-request-scroll { flex: 1; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.purchase-request-header, .purchase-request-context {
  flex: none; padding: 8px 10px; background: var(--surface-sunk); border-bottom: 1px solid var(--border);
}
.purchase-request-context:empty { display: none; }
.purchase-request-header h3, .purchase-request-context h3, .purchase-request-form h3 { font-size: 16px; }
.purchase-request-context h3 { margin-block: 3px 0; }
.purchase-request-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 7px; }
.purchase-request-header .purchase-request-controls, .purchase-request-context .purchase-request-controls { margin-top: 6px; }
.purchase-requests-dialog :is(.purchase-request-controls, .purchase-request-context, .purchase-request-output) button { margin: 0; }
.purchase-request-feedback:not(:empty) { margin-top: 5px; }
.purchase-requests-dialog .purchase-request-feedback p { margin: 0; font-size: 13px; }
.purchase-request-feedback [role="alert"] { color: var(--danger, var(--fg)); }
.purchase-requests-dialog :is([data-purchase-action="new"], [data-purchase-action="save"], [data-purchase-action="review"],
  [data-purchase-action="order-email"], [data-purchase-action="open-email"]) {
  background: var(--accent); border-color: var(--accent); color: var(--accent-fg, #fff); font-weight: 600;
}
.purchase-requests-dialog .purchase-request-list { list-style: none; padding: 0; }
.purchase-request-list li + li { border-top: 1px solid var(--border); }
.purchase-requests-dialog .purchase-request-list button {
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, auto) auto; align-items: center;
  gap: 7px; width: 100%; min-height: 46px; padding: 5px 10px; margin: 0;
  border: 0; border-radius: 0; text-align: start; background: var(--surface);
}
.purchase-request-list button:hover { background: var(--surface-sunk); }
.purchase-request-list button:focus-visible { outline-offset: -2px; }
.purchase-request-list button[aria-current="true"] { background: var(--accent-weak); box-shadow: inset 3px 0 var(--accent); }
.purchase-request-list button::after {
  content: ''; width: 5px; height: 5px; border: solid currentColor; border-width: 1px 1px 0 0;
  transform: rotate(45deg); color: var(--fg-muted); margin-inline-end: 2px;
}
.purchase-request-row-terms { text-align: end; font-variant-numeric: tabular-nums; }
.purchase-request-row-terms small, .purchase-request-muted { display: block; color: var(--fg-muted); font-size: 12px; }
.purchase-request-tail, .purchase-request-detail > .purchase-request-scroll { padding: 8px 10px; }
.purchase-requests-dialog .purchase-request-detail > .purchase-request-scroll > * + * { margin-top: 8px; }
.purchase-request-detail dl, .purchase-request-form-grid {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px 12px;
}
.purchase-request-detail dl > div { min-width: 0; }
.purchase-request-detail dt { color: var(--fg-muted); font-size: 12px; }
.purchase-request-detail a { color: var(--accent); text-underline-offset: 3px; }
.purchase-request-output {
  display: grid; gap: 6px; padding: 8px; background: var(--surface-sunk);
  border: 1px solid var(--border); border-radius: var(--wc-radius, 8px);
}
.purchase-request-output-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 6px; }
.purchase-requests-dialog .purchase-request-output-row label,
.purchase-requests-dialog .purchase-request-form label { display: grid; align-items: start; gap: 3px; min-width: 0; }
.purchase-requests-dialog :is(input, select, textarea) {
  width: 100%; min-width: 0; box-sizing: border-box; padding: 6px 8px; border: 1px solid var(--border);
  border-radius: var(--wc-radius, 8px); background: var(--surface); color: var(--fg); font: inherit;
}
.purchase-request-form { display: grid; align-content: start; gap: 9px; padding: 3px 6px; }
.purchase-request-form .purchase-request-terms {
  display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, .65fr) minmax(0, 1fr); gap: 7px 10px;
}
.purchase-request-form .purchase-request-description { grid-column: 1 / -1; }
.purchase-requests-dialog textarea { resize: vertical; }
@media (min-width: 1024px) and (hover: hover) and (pointer: fine) {
  dialog[data-chat-file-picker].purchase-requests-dialog[data-purchase-queue-available] {
    width: min(1080px, calc(100vw - 32px));
  }
  dialog.purchase-requests-dialog[data-purchase-queue-available] > .file-picker-body {
    grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr);
  }
  .purchase-requests-dialog[data-purchase-queue-available][data-purchase-view="detail"] .purchase-request-queue,
  .purchase-requests-dialog[data-purchase-queue-available][data-purchase-view="board"] .purchase-request-detail { display: flex; }
  .purchase-requests-dialog[data-purchase-queue-available] .purchase-request-context [data-purchase-action="back"] { display: none; }
}
@media (max-width: 420px) {
  .purchase-request-form-grid { grid-template-columns: minmax(0, 1fr); }
  .purchase-request-form .purchase-request-terms { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .purchase-request-form .purchase-request-terms label:last-child { grid-column: 1 / -1; }
}
@media (max-height: 420px) {
  .purchase-request-detail { overflow: auto; overscroll-behavior: contain; }
  .purchase-request-detail > .purchase-request-scroll { flex: none; overflow: visible; }
}
`;
