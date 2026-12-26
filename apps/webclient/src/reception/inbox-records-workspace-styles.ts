/** Quiet canvas scale for the Inbox and the two Records lenses. Scoped to
 * Reception so embedded inbox panels keep their host's existing layout. */
const route = '[data-recued-reception-route]';
const recordsRoute = `${route}:has([data-recued-reception-records-section])`;
const inbox = `${route} [data-recued-reception-inbox-workspace]`;
const inboxRoute = `${route}:has([data-recued-reception-inbox-workspace])`;
const review = `${route} [data-recued-reception-inbox-workspace="review"]`;

export const RECEPTION_INBOX_RECORDS_WORKSPACE_STYLES = `
${route} .reception-route-title { font-size: var(--wc-font-title, 26px); }
${route} .reception-inbox-shell { border-radius: var(--wc-radius, 9px); box-shadow: none; font-size: 13px; line-height: 1.5; }
${route} .reception-inbox-head { padding: 16px; gap: 12px; background: var(--surface); }
${route} .reception-inbox-title { font-size: 18px; }
${route} .reception-inbox-detail-title { font-size: 16px; }
${route} .reception-inbox-btn { min-height: var(--wc-control-h, 40px); padding: 8px 12px; border-radius: var(--wc-radius, 9px); font-size: 12px; line-height: 1.4; }
${route} .reception-inbox-form { gap: 16px; }
${route} .reception-inbox-field { gap: 6px; }
${route} .reception-inbox-check-field { display: flex; align-items: center; gap: 8px; min-height: var(--wc-control-h, 40px); cursor: pointer; }
${route} .reception-inbox-check-field input[type="checkbox"] { order: -1; flex: 0 0 18px; width: 18px; height: 18px; min-height: 18px; margin: 0; padding: 0; }
${route} .reception-inbox-field :is(input:not([type="checkbox"]), select, textarea),
${route} .reception-inbox-reason { min-height: var(--wc-control-h, 40px); padding: 8px 11px; border-radius: var(--wc-radius, 9px); font-size: 13px; line-height: 1.4; }
${route} .reception-inbox-reason { margin-top: 16px; min-height: 80px; }
${route} .reception-inbox-detail-actions { gap: 8px; margin-top: 16px; padding-top: 12px; }
${route} .reception-inbox-help { font-size: var(--wc-font-small, 12px); line-height: 1.5; }
${route} .reception-inbox-chip { font-size: 11px; font-weight: 500; }
${route} .reception-inbox-row { border-radius: var(--wc-radius, 9px); box-shadow: none; }
${route} .reception-inbox-row[aria-selected="true"] { box-shadow: inset 3px 0 0 var(--accent); }
${route} .reception-inbox-row-title { font-size: 13px; }
${route} .reception-inbox-row-subtitle { font-size: 12px; line-height: 1.5; }

${inboxRoute} .reception-route-subtitle { display: none; }
${inboxRoute} .reception-route-header { margin-bottom: 10px; }
${inboxRoute} [data-recued-reception-route-tabs] { margin-bottom: 12px; }
${inbox} .reception-inbox-shell { overflow: clip; }
${inbox} .reception-inbox-head { padding: 10px 12px; gap: 6px 12px; }
${inbox} .reception-inbox-heading-group { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; }
${inbox} .reception-inbox-head .reception-inbox-toolbar { gap: 6px; }
${inbox} .reception-inbox-head .reception-inbox-btn { padding-inline: 10px; }
${inbox} [data-recued-reception-inbox-back] { display: none; }
${inbox} .reception-inbox-decision-footer {
  position: sticky;
  inset-block-end: 0;
  z-index: 1;
  display: grid;
  gap: 6px;
  margin-block-start: 12px;
  padding-block: 8px;
  border-top: 1px solid var(--border);
  background: var(--surface);
}
${inbox} .reception-inbox-decision-options { display: flex; flex-wrap: wrap; align-items: start; gap: 0 12px; }
${inbox} .reception-inbox-decision-options details[open] { flex-basis: 100%; }
${inbox} .reception-inbox-decision-options summary {
  min-height: var(--wc-control-h, 40px);
  padding: 10px 2px;
  color: var(--fg-muted);
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
}
${inbox} .reception-inbox-decision-options summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${inbox} .reception-inbox-decision-options .reception-inbox-reason { margin: 0 0 6px; }
${inbox} .reception-inbox-decision-options .reception-inbox-btn { margin-block-end: 6px; }
${inbox} .reception-inbox-decision-footer .reception-inbox-detail-actions { margin: 0; padding: 0; border: 0; }

${recordsRoute} .reception-route-subtitle { display: none; }
${recordsRoute} :is(.reception-route-header, [data-recued-reception-route-tabs]) { margin-bottom: 8px; }
@media (min-width: 900px) {
  ${recordsRoute} { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 10px 22px; }
  ${recordsRoute} :is(.reception-route-header, [data-recued-reception-route-tabs]) { margin-bottom: 0; }
  ${recordsRoute} > [data-recued-reception-route-content] { grid-column: 1 / -1; }
}
@media (max-width: 640px) {
  ${recordsRoute} [data-recued-reception-route-tabs] { gap: 1px; padding-inline: 2px; justify-content: space-between; }
  ${recordsRoute} [data-recued-reception-route-tabs] .reception-route-tab { padding-inline: 4px; font-size: 12px; }
  ${route} .reception-inbox-head, ${route} .reception-inbox-list, ${route} .reception-inbox-detail { padding: 12px; }
  ${route} .reception-inbox-detail-actions { display: grid; grid-template-columns: minmax(0, 1fr); }
}
@media (min-width: 900px) {
  ${inboxRoute} { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 12px 22px; }
  ${inboxRoute} :is(.reception-route-header, [data-recued-reception-route-tabs]) { margin-bottom: 0; }
  ${inboxRoute} > [data-recued-reception-route-content] { grid-column: 1 / -1; }
}
@media (max-width: 820px) {
  ${inboxRoute}:has([data-recued-reception-inbox-workspace="review"]) > :is(.reception-route-header, [data-recued-reception-route-tabs]),
  ${inbox}[data-recued-reception-inbox-workspace="queue"] .reception-inbox-detail,
  ${review} :is(.reception-inbox-list, .reception-inbox-visitor-updates, .reception-inbox-heading-group),
  ${review} .reception-inbox-head .reception-inbox-toolbar > :not([data-recued-reception-inbox-refresh]) { display: none; }
  ${review} .reception-inbox-head .reception-inbox-toolbar { width: auto; }
  ${review} [data-recued-reception-inbox-back] { display: inline-flex; align-items: center; }
  ${inbox} .reception-inbox-head .reception-inbox-toolbar .reception-inbox-btn { flex: 0 1 auto; }
  ${inbox} .reception-inbox-decision-footer .reception-inbox-detail-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`;
