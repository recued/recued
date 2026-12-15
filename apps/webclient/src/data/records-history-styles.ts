export const RECORDS_HISTORY_STYLES = `
dialog[data-chat-file-picker].records-history-dialog[open] {
  width: min(620px, calc(100vw - 24px));
  height: min(720px, calc(100dvh - 24px));
  max-height: calc(100dvh - 24px);
  padding: 0;
  border-radius: var(--wc-radius-lg, 14px);
}
dialog[data-chat-file-picker].records-history-wide[open] {
  width: min(1120px, calc(100vw - 64px));
  height: min(740px, calc(100dvh - 48px));
  max-height: calc(100dvh - 48px);
}
.records-history-dialog .records-history-header {
  display: flex; justify-content: space-between; align-items: center; gap: 12px;
  flex: none; padding: 14px 18px; border-bottom: 1px solid var(--border);
}
.records-history-dialog .records-history-header :is(h2, p) { margin: 0; }
.records-history-dialog .records-history-header p { margin-top: 2px; color: var(--fg-muted); font-size: 13px; }
.records-history-dialog .records-history-header > button { flex: none; }
.records-history-dialog .records-history-workspace {
  display: grid; flex: 1 1 auto; grid-template-rows: minmax(0, 1fr); overflow: hidden;
}
.records-history-wide .records-history-workspace:has(.records-history-detail:not([hidden])) {
  grid-template-columns: minmax(290px, 1fr) minmax(0, 1.85fr);
}
.records-history-timeline, .records-history-detail {
  display: flex; flex-direction: column; min-width: 0; min-height: 0;
}
.records-history-timeline { background: var(--surface-subtle); }
.records-history-wide .records-history-detail { border-inline-start: 1px solid var(--border); }
.records-history-entries, .records-history-detail-scroll {
  flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain;
}
.records-history-entries { padding: 8px 12px; }
.records-history-entries ol {
  display: grid; gap: 4px; padding: 0; margin: 0; list-style: none;
}
.records-history-dialog .records-history-entries button {
  display: grid; gap: 3px; width: 100%; min-height: var(--wc-control-h, 44px);
  padding: 8px 10px; margin: 0; border: 1px solid transparent;
  border-radius: var(--wc-radius, 9px); background: transparent; text-align: start;
}
.records-history-dialog .records-history-entries button[aria-current="true"] {
  border-color: var(--accent); background: var(--surface);
}
@media (hover: hover) and (pointer: fine) {
  .records-history-dialog .records-history-entries button:hover { background: var(--surface); }
}
.records-history-row-heading {
  display: flex; justify-content: space-between; align-items: baseline; gap: 4px 10px; flex-wrap: wrap;
}
.records-history-row-heading time, .records-history-row-fields {
  color: var(--fg-muted); font-size: 12px;
}
.records-history-pager {
  display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 6px 12px; flex: none;
  padding: 8px 14px; border-top: 1px solid var(--border); background: var(--surface);
}
.records-history-pager:not(:has(:not([hidden]))) { display: none; }
.records-history-dialog .records-history-pager p {
  flex: 1 1 130px; margin: 0; font-size: 13px;
}
.records-history-pager [role=alert] { color: var(--danger); }
.records-history-dialog :is(.records-history-header, .records-history-pager) button,
.records-history-dialog button.records-history-back {
  min-height: var(--wc-control-h, 44px); margin: 0; font-weight: 600;
}
.records-history-dialog :is(button, h3, [role=status]):focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.records-history-dialog [aria-disabled=true] { opacity: .6; cursor: default; }
.records-history-dialog button.records-history-back { align-self: flex-start; margin: 10px 16px 0; }
.records-history-detail-scroll { padding: 16px 18px; }
.records-history-detail-scroll > h3 { margin: 0; font-size: 18px; line-height: 1.35; }
.records-history-detail-scroll > time { display: block; margin: 3px 0 14px; color: var(--fg-muted); }
.records-history-runs { margin: 0 0 14px; }
.records-history-runs summary { cursor: pointer; }
.records-history-runs ul { margin: 6px 0; padding-inline-start: 20px; }
.records-history-dialog .records-change-review :is(th, td) { padding: 10px 8px; }
.records-history-wide .records-change-review th:first-child { width: 24%; }
.records-history-wide .records-change-review td:last-child { background: var(--surface-subtle); }
.records-history-dialog:not(.records-history-wide) .records-change-review thead {
  position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%);
}
.records-history-dialog:not(.records-history-wide) .records-change-review :is(table, tbody, tbody tr) {
  display: grid; gap: 8px;
}
.records-history-dialog:not(.records-history-wide) .records-change-review tbody tr {
  padding: 12px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
}
.records-history-dialog:not(.records-history-wide) .records-change-review :is(th, td) {
  display: block; min-width: 0; border: 0; padding: 0;
}
.records-history-dialog:not(.records-history-wide) .records-change-review td:last-child {
  padding-top: 8px; border-top: 1px solid var(--border);
}
.records-history-dialog:not(.records-history-wide) .records-change-review .records-change-value-label {
  display: block; margin-bottom: 2px; color: var(--fg-muted); font-size: 12px; font-weight: 600;
}
`;
