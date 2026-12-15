export const PROJECT_TIME_DIALOG_STYLES = `
dialog[data-chat-file-picker].project-time-dialog {
  width: min(640px, calc(100vw - 16px)); max-width: none; padding: 0;
  height: min(720px, calc(100dvh - 16px)); max-height: calc(100dvh - 16px);
}
dialog.project-time-dialog > h2 {
  margin: 0; padding: 9px 14px; border-bottom: 1px solid var(--border); font-size: 18px;
}
dialog.project-time-dialog > .file-picker-body {
  flex: 1; display: flex; flex-direction: column; overflow: hidden;
}
.project-time-dialog :is(h3, p, dl, dd) { margin: 0; }
.project-time-dialog :is(button, input, [tabindex]):focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.project-time-header {
  flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 5px 14px; padding: 8px 14px; border-bottom: 1px solid var(--border);
}
.project-time-header h3 { flex: 1; min-width: 0; font-size: 16px; }
.project-time-dates { min-width: 0; }
.project-time-dates fieldset {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)) auto; align-items: end; gap: 6px 8px;
  border: 0; padding: 0; margin: 0; min-width: 0;
}
.project-time-dialog .project-time-dates label { display: grid; gap: 2px; font-size: 13px; }
.project-time-dates input {
  width: 100%; min-width: 0; box-sizing: border-box; min-height: 36px; padding: 4px 7px;
  font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--border);
  border-radius: var(--wc-radius, 8px);
}
.project-time-dialog :is(.project-time-dates, .project-time-footer) button { margin: 0; }
.project-time-summary {
  flex: none; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr); align-items: center;
  gap: 6px 14px; padding: 7px 14px; border-bottom: 1px solid var(--border); background: var(--surface-sunk);
}
.project-time-applied { font-weight: 600; }
.project-time-applied time { white-space: nowrap; }
.project-time-dialog .project-time-attribution { font-size: 12px; color: var(--fg-muted); }
.project-time-summary dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; }
.project-time-summary dt { font-size: 12px; color: var(--fg-muted); }
.project-time-summary dd { font-weight: 650; font-variant-numeric: tabular-nums; }
.project-time-report {
  flex: 1; min-height: 0; min-width: 0; overflow: auto; overscroll-behavior: contain;
  scrollbar-gutter: stable; scroll-padding-block-start: 2.75rem;
}
.project-time-report:focus-visible { outline-offset: -2px; }
.project-time-report > p { padding: 10px 14px; }
.project-time-report table { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; }
.project-time-report col:first-child { width: 56%; }
.project-time-report :is(td, th) { padding: 6px 9px; border-bottom: 1px solid var(--border); vertical-align: top; }
.project-time-report :is(td, thead th) { text-align: end; }
.project-time-report th:first-child { text-align: start; padding-inline-start: 14px; }
.project-time-report :is(td, th):last-child { padding-inline-end: 14px; }
.project-time-report thead th {
  position: sticky; top: 0; z-index: 1; background: var(--surface-sunk);
  border-bottom-color: var(--border); font-size: 13px;
}
.project-time-report td { font-variant-numeric: tabular-nums; }
.project-time-report .project-time-task-link {
  margin: 0; padding: 0; border: 0; background: transparent; color: var(--accent);
  font-weight: 650; text-align: start; overflow-wrap: anywhere;
}
.project-time-report .project-time-task-link:hover { text-decoration: underline; }
.project-time-report button { scroll-margin-block: 4px; }
.project-time-report .project-time-task-meta {
  display: flex; flex-wrap: wrap; gap: 0 9px; margin-top: 1px; font-weight: 400; color: var(--fg-muted);
}
.project-time-report .project-time-task-meta small { font-size: 12px; }
.project-time-report .project-time-task-notice { margin-top: 3px; font-weight: 400; }
.project-time-dialog :is(.project-time-feedback, .project-time-footer) p {
  margin: 0; font-size: 13px;
}
.project-time-dialog .project-time-feedback [role="alert"] { color: var(--danger, var(--fg)); }
.project-time-dialog .project-time-task-notice button { margin: 3px 0 0; }
.project-time-metric-label { display: none; }
dialog.project-time-dialog > .file-picker-actions { display: block; padding: 0; border-top: 1px solid var(--border); }
.project-time-footer {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 5px 10px; padding: 7px 14px;
}
.project-time-footer .project-time-page-context { flex: 1 1 170px; }
.project-time-page-actions, .project-time-page-buttons { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.project-time-page-actions { justify-content: flex-end; margin-inline-start: auto; }
@media (min-width: 1024px) and (hover: hover) and (pointer: fine) {
  dialog[data-chat-file-picker].project-time-dialog { width: min(1020px, calc(100vw - 32px)); }
  .project-time-dates fieldset { grid-template-columns: repeat(2, minmax(140px, 1fr)) auto; }
}
@media (max-width: 700px), (hover: none), (pointer: coarse) {
  .project-time-header h3, .project-time-dates { flex-basis: 100%; }
  .project-time-summary { grid-template-columns: minmax(0, 1fr); }
  .project-time-report { scroll-padding-block-start: 0; }
  .project-time-report table, .project-time-report tbody { display: block; }
  .project-time-report colgroup {
    position: absolute; clip-path: inset(50%); overflow: hidden; width: 1px; height: 1px;
  }
  .project-time-report thead {
    position: absolute; clip-path: inset(50%); overflow: hidden; width: 1px; height: 1px;
  }
  .project-time-report tbody > tr {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2px 7px;
    padding: 7px 14px; border-bottom: 1px solid var(--border);
  }
  .project-time-report tr > :is(th, td) { display: block; padding: 0; border: 0; text-align: start; }
  .project-time-report tbody th:first-child { grid-column: 1 / -1; padding: 0; }
  .project-time-report td:last-child { padding: 0; }
  .project-time-metric-label { display: block; color: var(--fg-muted); font-size: 11px; }
}
@media (max-width: 370px) {
  .project-time-dates fieldset { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .project-time-dates fieldset button { grid-column: 1 / -1; justify-self: end; }
  .project-time-footer { padding-inline: 9px; }
}
@media (max-height: 330px), (max-height: 470px) and (max-width: 700px),
       (max-height: 470px) and (hover: none), (max-height: 470px) and (pointer: coarse) {
  dialog.project-time-dialog > .file-picker-body { display: block; overflow: auto; }
  .project-time-report { overflow: visible; scrollbar-gutter: auto; }
}
`;
