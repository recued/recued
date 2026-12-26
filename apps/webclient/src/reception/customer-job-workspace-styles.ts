/** Quiet canvas spacing for the jobs board and its mounted job workspace. */
const jobs = '[data-customer-jobs]';
const board = '[data-customer-jobs-board]';
const boardRoute = `[data-recued-reception-route]:has(${board})`;

export const CUSTOMER_JOB_WORKSPACE_STYLES = `
${jobs} { gap: 16px; min-width: 0; font-size: 13px; line-height: 1.5; }
${jobs} h2 { font-size: 18px; }
${jobs} h3 { font-size: 16px; }
${jobs} h4 { font-size: 14px; }
${jobs} article { padding: 16px; gap: 16px; border-radius: var(--wc-radius, 9px); }
${jobs} :is(input:not([type="checkbox"]), select, textarea) {
  box-sizing: border-box; min-width: 0; min-height: var(--wc-control-h, 40px); padding: 8px 11px;
  border-radius: var(--wc-radius, 9px); font-size: 13px; line-height: 1.4;
}
${jobs} button {
  box-sizing: border-box; min-height: var(--wc-control-h, 40px); max-width: 100%; padding: 8px 12px;
  border-radius: var(--wc-radius, 9px); font-size: 12px; line-height: 1.5;
}
${jobs} :is(form, [data-job-list]) { gap: 16px; }
${jobs} label, ${jobs} .job-timeline-field { display: grid; gap: 6px; min-width: 0; font-size: 12px; }
${jobs} .job-actions, ${jobs} [data-timeline-actions], ${jobs} .statement-actions { gap: 8px; }
${jobs} .job-statuses { gap: 12px; }
${jobs} .job-statuses > div { gap: 6px; border-radius: var(--wc-radius, 9px); }

${boardRoute} > .reception-route-header { margin-bottom: 8px; }
${boardRoute} > .reception-route-header .reception-route-subtitle { display: none; }
${boardRoute} > [data-recued-reception-route-tabs] { display: flex; margin-bottom: 6px; }
${boardRoute} > .customer-work-tabs { margin-bottom: 12px; padding-block: 2px 4px; }
${boardRoute} > .customer-work-tabs a { display: inline-flex; align-items: center; }
${board} > [data-jobs-board] { gap: 8px; }
${board} .job-board-toolbar { display: grid; grid-template-columns: minmax(9rem, 1fr) minmax(0, 2fr); gap: 8px 16px; }
${board} .job-board-toolbar h2 { display: flex; align-items: center; min-height: var(--wc-control-h, 40px); line-height: 1.3; }
${board} .job-board-toolbar form { grid-template-columns: minmax(0, 1fr) auto auto; align-items: start; gap: 8px; }
${board} .job-search-field { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }
${board} .job-board-refresh {
  display: grid; place-items: center; width: var(--wc-control-h, 40px); padding-inline: 0;
}
${board} .job-board-refresh svg { width: 16px; height: 16px; }
${board} .job-board-toolbar [aria-expanded="true"] { color: var(--accent); background: var(--accent-weak); }
${board} .job-filter-fields {
  grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)) auto;
  align-items: end; gap: 8px; padding: 10px; background: var(--surface-sunk);
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
}
${board} .job-filter-fields > div { display: grid; gap: 4px; min-width: 0; }
${board} .job-filter-fields label { font-weight: 650; }
${board} .job-board-results {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding-block: 1px 3px; background: var(--surface); border-bottom: 1px solid var(--border);
}
${board} .job-board-results:has(.job-board-paging:not([hidden])) { position: sticky; top: 0; z-index: 1; }
${board} .job-board-result-status { padding-block: 4px; overflow-wrap: anywhere; }
${board} .job-board-applied-filters { font-size: 12px; color: var(--fg-muted); }
${board} .job-board-paging { display: flex; flex: 0 0 auto; gap: 6px; }
${board} .job-board-paging [aria-disabled="true"] { opacity: .6; cursor: default; }
${board} [data-job-list] { gap: 6px; }
${board} article.job-summary {
  grid-template-columns: minmax(0, 1.5fr) minmax(0, .85fr) minmax(0, 1fr) minmax(0, 1.32fr) minmax(0, 8.25rem);
  align-items: start; gap: 8px 16px; padding: 10px 12px; background: var(--surface); overflow-wrap: anywhere;
}
${board} .job-summary h3 { font-size: 14px; line-height: 1.35; }
${board} .job-summary h3 a { display: grid; align-content: center; gap: 2px; color: var(--fg); text-decoration: none; }
${board} .job-summary-title { text-decoration: underline; text-decoration-color: var(--fg-muted); }
${board} .job-summary h3 a:hover { color: var(--accent); }
${board} .job-summary h3 .job-summary-meta { margin: 0; font-size: 12px; font-weight: 400; }
${board} .job-summary a { scroll-margin-top: 66px; }
${board} .job-summary p { font-size: 12px; line-height: 1.3; }
${board} .job-summary-meta, ${board} .job-summary-label { color: var(--fg-muted); }
${board} .job-summary-meta { margin-top: 3px; }
${board} .job-summary-label { display: block; margin-bottom: 2px; font-size: 11px; line-height: 1.25; font-weight: 650; }
${board} .job-summary-facts { display: contents; }
${board} .job-primary-action {
  box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; align-self: center; justify-self: end;
  min-height: var(--wc-control-h, 40px); padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  background: var(--surface); color: var(--fg); font-size: 12px; font-weight: 650; line-height: 1.25;
  text-align: center; text-decoration: none;
}
${board} .job-primary-action:hover { background: var(--surface-sunk); }
${board} .job-review-action { color: var(--accent); background: var(--accent-weak); border-color: transparent; }
${board} .job-review-action:hover { border-color: var(--accent); background: var(--accent-weak); }
${board} .job-summary:focus-within { border-color: var(--accent); }

@media (max-width: 760px) {
  ${boardRoute} { padding: 12px 12px 22px; }
  ${boardRoute} > .reception-route-header {
    position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
  }
  ${boardRoute} > .customer-work-tabs { margin-bottom: 8px; gap: 2px; }
  ${boardRoute} > .customer-work-tabs a { min-height: 44px; padding: 6px 8px; font-size: 13px; }
  ${board} .job-board-toolbar { grid-template-columns: minmax(0, 1fr); gap: 6px; }
  ${board} .job-board-toolbar h2 { min-height: 0; }
  ${board} :is(button, input[type="search"], select, .job-primary-action) { min-height: 44px; }
  ${board} .job-board-refresh { width: 44px; }
  ${board} .job-filter-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  ${board} .job-filter-fields button { grid-column: 1 / -1; justify-self: end; }
  ${board} article.job-summary { grid-template-columns: minmax(0, 1fr) fit-content(7.5rem); gap: 5px 8px; padding: 7px 9px; }
  ${board} .job-summary-facts {
    grid-row: 2; grid-column: 1 / -1; display: grid; grid-template-columns: .83fr 1fr 1.72fr; gap: 8px;
  }
  ${board} .job-summary-facts > div { min-width: 0; }
  ${board} .job-summary h3 a { min-height: 44px; }
  ${board} .job-primary-action { grid-row: 1; grid-column: 2; align-self: start; }
}
@media (max-width: 380px) {
  ${boardRoute} { padding-inline: 10px; }
  ${board} > [data-jobs-board] { gap: 6px; }
  ${board} .job-summary h3 { font-size: 13px; }
  ${board} article.job-summary { grid-template-columns: minmax(0, 1fr) fit-content(7.25rem); padding: 6px 8px; }
  ${board} .job-summary-facts { grid-template-columns: .8fr 1fr 1.9fr; }
}

${jobs} .job-invoice { padding: 12px; gap: 12px; border-radius: var(--wc-radius, 9px); }
${jobs} :is([data-job-timeline], [data-job-closeout]) { padding: 16px; gap: 16px; border-radius: var(--wc-radius, 9px); }
${jobs} form[aria-label="Find job activity"] { grid-template-columns: minmax(0, 1fr) minmax(180px, .6fr) auto; align-items: end; gap: 12px; }
${jobs} [data-job-timeline-summary] { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 16px; }
${jobs} [data-job-timeline-summary] > :is(details, [data-timeline-issue]) { grid-column: 1 / -1; }
${jobs} [data-job-timeline] ol { padding: 0; list-style: none; gap: 12px; }
${jobs} [data-job-timeline] li { padding: 12px; background: var(--surface-sunk); border-radius: 0 var(--wc-radius, 9px) var(--wc-radius, 9px) 0; }
${jobs} [data-job-closeout] label { display: flex; align-items: center; gap: 8px; min-height: var(--wc-control-h, 40px); cursor: pointer; }
${jobs} [data-job-closeout] input[type="checkbox"] { flex: 0 0 18px; width: 18px; height: 18px; padding: 0; margin: 0; }
${jobs} [data-customer-job-payment-statement] { gap: 16px; }
[data-customer-work] [data-customer-job-header] { gap: 8px; padding-top: 12px; }
[data-customer-work] [data-customer-job-header] h2 { font-size: 18px; line-height: 1.4; }
[data-customer-work] [data-customer-job-header] p { font-size: 12px; line-height: 1.5; }
[data-job-overview-header] .customer-job-identity { display: grid; gap: 8px; min-width: 0; overflow-wrap: anywhere; }
${jobs} [data-job-overview] > section { display: grid; gap: 12px; align-content: start; min-width: 0; }
${jobs} [data-job-overview] .job-overview-heading {
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 12px;
}
${jobs} [data-job-overview] .job-statuses > div { overflow-wrap: anywhere; }
${jobs} .job-overview-warning { padding: 8px 10px; border-inline-start: 2px solid var(--accent); background: var(--surface-sunk); }
${jobs} [data-job-overview] summary { color: var(--accent); font-weight: 650; cursor: pointer; }
${jobs} .job-overview-status > details { border-top: 1px solid var(--border); padding-top: 10px; }
${jobs} .job-agreement-details { display: grid; gap: 10px; margin-top: 10px; }
${jobs} .job-agreement-details :is(h4, pre) { margin: 0; }
${jobs} .job-agreement-details h4 { margin-bottom: 4px; }
${jobs} .job-agreement-facts, ${jobs} .job-purchase-state { color: var(--fg-muted); }
${jobs} .job-overview-purchases p:empty { display: none; }
${jobs} .job-overview-purchases ul { margin: 0; padding: 0; list-style: none; }
${jobs} .job-overview-purchases li {
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, max-content); align-items: baseline;
  gap: 2px 12px; padding: 7px 0 8px; border-top: 1px solid var(--border); overflow-wrap: anywhere;
}
${jobs} .job-purchase-amount { text-align: end; font-variant-numeric: tabular-nums; }
${jobs} .job-purchase-state { grid-column: 1 / -1; font-size: 12px; }
${jobs} .job-overview-purchases details > ul { margin-top: 8px; }
${jobs} .job-overview-purchases details > p { margin-top: 8px; }
@media (min-width: 1280px) and (hover: hover) and (pointer: fine) {
  [data-customer-work] [data-job-overview-header] {
    grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 5px 18px; padding-top: 8px;
  }
  [data-job-overview-header] > :is(a:first-child, nav, small) { grid-column: 1 / -1; }
  [data-job-overview-header] .customer-job-identity { display: flex; flex-wrap: wrap; align-items: baseline; gap: 1px 12px; }
  [data-job-overview-header] .customer-job-primary:not([hidden]) {
    display: inline-flex; align-items: center; justify-self: end; min-height: 36px; padding: 6px 12px;
    border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface); text-decoration: none;
  }
  [data-job-overview-header] .customer-job-review:not([hidden]), ${jobs} [data-job-overview] .job-overview-primary {
    color: var(--on-accent, #fff); background: var(--accent); border-color: var(--accent);
  }
  ${jobs} [data-job-overview] { align-items: start; gap: 12px; padding: 12px 0 0; border: 0; }
  ${jobs} [data-job-overview]:has(> .job-overview-purchases) { grid-template-columns: minmax(0, 1.72fr) minmax(0, 1fr); }
  ${jobs} [data-job-overview] > section {
    padding: 14px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
  }
  ${jobs} [data-job-overview] .job-overview-heading { min-height: var(--wc-control-h, 40px); }
  ${jobs} [data-job-overview] .job-statuses { gap: 8px; }
  ${jobs} [data-job-overview] .job-statuses > div { padding: 10px; gap: 4px; }
  ${jobs} [data-job-overview] .job-overview-primary { font-weight: 650; }
}
@media (max-width: 640px) {
  ${jobs} article, ${jobs} :is([data-job-timeline], [data-job-closeout]) { padding: 12px; gap: 12px; }
  ${jobs} form[aria-label="Find job activity"], ${jobs} [data-job-timeline-summary] { grid-template-columns: minmax(0, 1fr); }
  ${jobs} .job-invoice { padding: 10px; }
}
`;
