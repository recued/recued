/** Quiet canvas scale for Sign-offs and its nested completion/receipt views. */
const workspace = '[data-recued-quote-signoffs]';
const route = `[data-recued-reception-route]:has(${workspace})`;

export const CUSTOMER_SIGNOFF_WORKSPACE_STYLES = `
${workspace} { max-width: 1100px; gap: 16px; font-size: 13px; line-height: 1.5; }
${workspace} h2 { font-size: 18px; }
${workspace} h3 { font-size: 16px; }
${workspace} h4 { font-size: 14px; }
${workspace} label { min-width: 0; gap: 6px; font-size: 12px; }
${workspace} :is(input:not([type="checkbox"]), select, textarea) {
  box-sizing: border-box; min-width: 0; max-width: 100%;
  padding: 8px 11px; border-radius: var(--wc-radius, 9px); font-size: 13px; line-height: 1.4;
}
${workspace} :is(input:not([type="checkbox"]), select) { min-height: var(--wc-control-h, 40px); }
${workspace} select { overflow: hidden; text-overflow: ellipsis; }
${workspace} button, ${workspace} .signoff-primary, ${workspace} [data-signoff-create] > summary {
  box-sizing: border-box; max-width: 100%; min-height: var(--wc-control-h, 40px); padding: 8px 12px;
  border-radius: var(--wc-radius, 9px); font-size: 12px; line-height: 1.5;
}
${workspace} :is(form, [data-signoff-history], [data-signoff-completions], [data-completion-history], [data-signoff-receipt], [data-signoff-receipt-requests]) { gap: 16px; }
${workspace} :is(.signoff-actions, .request-actions) { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
${workspace} :is(.signoff-actions, .request-actions) h3 { margin-right: auto; }
${workspace} article { padding: 16px; gap: 12px; border-radius: var(--wc-radius, 9px); }
${workspace} [data-signoff-create] { max-width: 850px; }
${workspace} [data-signoff-create][open] > summary { margin-bottom: 12px; }
${workspace} [data-signoff-create] > form, ${workspace} form[aria-label="Request customer completion"] {
  max-width: 850px; padding: 16px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
}
${workspace} .signoff-billing-fields { min-width: 0; padding: 12px; gap: 12px; align-items: end; border-radius: var(--wc-radius, 9px); }
${workspace} .signoff-billing-fields legend { padding-inline: 4px; font-size: 12px; }
${workspace} :is(.signoff-expiry-help, .signoff-replacement-notice) { font-size: 12px; }
${workspace} pre { margin: 0; padding: 12px; border-radius: var(--wc-radius, 9px); font-size: 13px; }
${workspace} [data-signoff-preview]:not(:empty) { display: grid; gap: 16px; margin-top: 16px; }
${workspace} [data-completion-preview]:not(:empty) { display: grid; gap: 16px; }
${workspace} [data-customer-preview-freshness] { display: grid; gap: 8px; padding: 12px; border-left: 3px solid var(--accent); background: var(--surface-sunk); font-size: 12px; }
${workspace} label:has(input[type="checkbox"]) { display: flex; align-items: center; gap: 8px; min-height: var(--wc-control-h, 40px); cursor: pointer; }
${workspace} input[type="checkbox"] { flex: 0 0 18px; width: 18px; height: 18px; min-height: 18px; padding: 0; margin: 0; }
${workspace} .reminder-account-field { display: grid; min-width: 0; gap: 6px; }
${workspace} [data-signoff-reminder-editor] form { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: end; }
${workspace} [data-signoff-reminder-editor] form > :is(p, button) { grid-column: 1 / -1; }
${workspace} [data-customer-link-share] { gap: 12px; padding: 16px; border-radius: var(--wc-radius, 9px); }

${route} > .reception-route-header { margin-bottom: 8px; }
${route} > .reception-route-header .reception-route-subtitle { display: none; }
${route} > [data-recued-reception-route-tabs] { display: flex; margin-bottom: 6px; }
${route} > .customer-work-tabs { margin-bottom: 12px; padding-block: 2px 4px; }
${route} > .customer-work-tabs a { display: inline-flex; align-items: center; }
${workspace} .signoff-workspace-header {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px 20px; padding-block: 2px 6px;
  border-bottom: 1px solid var(--border);
}
${workspace} .signoff-workspace-header h2 { line-height: 1.25; }
${workspace} .signoff-workspace-tabs { display: flex; gap: 4px; min-width: 0; }
${workspace} .signoff-workspace-tabs button { font-weight: 650; color: var(--fg-muted); }
${workspace} .signoff-workspace-tabs [aria-selected="true"] {
  color: var(--accent); border-color: transparent; background: var(--accent-weak);
}
${workspace} :is(.signoff-workspace-pane, .signoff-quote-tools) { display: grid; gap: 8px; min-width: 0; }
${workspace} .signoff-quote-tools:not(:has([data-signoff-create][open])) { grid-template-columns: auto minmax(0, 1fr); align-items: start; }
${workspace} [data-signoff-create] > summary { width: fit-content; background: var(--surface); }
${workspace} .signoff-filters { grid-template-columns: minmax(0, 1fr) minmax(13rem, .48fr); align-items: start; gap: 6px; }
${workspace} :is(.signoff-search-field, .signoff-search-tools, .signoff-status-tools) {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px;
}
${workspace} .signoff-refresh { display: grid; place-items: center; width: var(--wc-control-h, 40px); padding-inline: 0; }
${workspace} .signoff-refresh svg { width: 16px; height: 16px; }
${workspace} .signoff-workspace-pane [data-signoff-completions] { gap: 8px; }
${workspace} .completion-filters { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
${workspace} .completion-filter-field { display: grid; min-width: 0; gap: 4px; }
${workspace} .completion-filter-field select { width: auto; min-width: 10.5rem; }
${workspace} .signoff-results {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding-block: 2px 5px; border-bottom: 1px solid var(--border); min-width: 0; overflow-wrap: anywhere;
}
${workspace} .signoff-applied-filter { font-size: 12px; color: var(--fg-muted); }
${workspace} .signoff-pages { display: flex; flex: 0 0 auto; gap: 6px; }
${workspace} .signoff-pages [aria-disabled="true"] { opacity: .6; cursor: default; }
${workspace} :is([data-signoff-history], [data-completion-history]) { gap: 6px; }
${workspace} article.signoff-queue-card {
  grid-template-columns: minmax(0, 1fr) minmax(0, 10.75rem) minmax(0, 9.25rem); align-items: start; gap: 6px 10px;
  padding: 9px 12px; background: var(--surface); font-size: 12px;
}
${workspace} .signoff-card-overview { display: grid; grid-column: 1; grid-row: 1; gap: 4px; min-width: 0; }
${workspace} .signoff-card-overview h3 { font-size: 14px; line-height: 1.35; margin: 0; }
${workspace} .signoff-card-header { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 4px 12px; }
${workspace} .signoff-amount { font-weight: 650; font-variant-numeric: tabular-nums; }
${workspace} .signoff-card-status { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
${workspace} [data-signoff-state] { width: fit-content; padding: 2px 7px; border-radius: 6px; background: var(--surface-sunk); font-size: 12px; }
${workspace} [data-customer-request-expiry] { color: var(--fg-muted); }
${workspace} .signoff-card-action { grid-column: 2; grid-row: 1; align-self: center; justify-self: end; }
${workspace} .signoff-card-action:empty { display: none; }
${workspace} .signoff-card-action .signoff-primary { background: var(--surface); border-color: var(--border); color: var(--fg); font-weight: 650; }
${workspace} .signoff-card-action[data-signoff-needs-review] .signoff-primary { color: var(--accent); background: var(--accent-weak); border-color: transparent; }
${workspace} .signoff-card-action .signoff-primary:hover, ${workspace} .signoff-card-details > summary:hover { border-color: var(--accent); }
${workspace} .signoff-card-details { align-self: center; justify-self: end; grid-column: 3; grid-row: 1; }
${workspace} .signoff-completion-response { grid-column: 1 / -1; }
${workspace} .signoff-card-details[open] { grid-column: 1 / -1; grid-row: auto; justify-self: stretch; border-top: 1px solid var(--border); padding-top: 6px; }
${workspace} .signoff-card-details > summary {
  box-sizing: border-box; width: fit-content; max-width: 100%; min-height: var(--wc-control-h, 40px); padding: 8px 10px;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); color: var(--fg); cursor: pointer;
}
${workspace} .signoff-card-details[open] > summary { margin-inline-start: auto; }
${workspace} .signoff-request-details { display: grid; gap: 10px; padding-top: 8px; }
${workspace} .signoff-request-details h4 { margin: 0; }
${workspace} .signoff-queue-card:focus-within { border-color: var(--accent); }

@media (max-width: 860px) {
  ${workspace} .signoff-quote-tools:not(:has([data-signoff-create][open])) { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 760px) {
  ${route} { padding: 12px; }
  ${route} > .reception-route-header {
    position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
  }
  ${route} > .customer-work-tabs { margin-bottom: 8px; gap: 2px; }
  ${route} > .customer-work-tabs a { min-height: 44px; padding: 6px 8px; font-size: 13px; }
  ${workspace} { gap: 8px; }
  ${workspace} .signoff-workspace-header { gap: 6px; padding-block: 0 4px; }
  ${workspace} :is(.signoff-workspace-pane, .signoff-quote-tools) { gap: 6px; }
  ${workspace} .signoff-workspace-tabs { width: 100%; }
  ${workspace} .signoff-workspace-tabs button { flex: 1; width: auto; }
  ${workspace} :is(button, input:not([type="checkbox"]), select, .signoff-primary, .signoff-card-details > summary, [data-signoff-create] > summary) { min-height: 44px; }
  ${workspace} .signoff-refresh { width: 44px; }
  ${workspace} .signoff-filters { grid-template-columns: minmax(0, 1fr); }
  ${workspace} article.signoff-queue-card { grid-template-columns: minmax(0, 1fr) auto; gap: 5px 8px; padding: 8px 9px; }
  ${workspace} .signoff-card-overview { grid-column: 1 / -1; }
  ${workspace} .signoff-card-header { gap: 4px 8px; }
  ${workspace} .signoff-card-action { grid-column: 1; grid-row: 2; justify-self: start; }
  ${workspace} .signoff-card-details { grid-column: 2; grid-row: 2; justify-self: end; }
}
@media (max-width: 640px) {
  ${workspace} [data-signoff-reminder-editor] form { grid-template-columns: minmax(0, 1fr); }
  ${workspace} article, ${workspace} [data-signoff-create] > form, ${workspace} form[aria-label="Request customer completion"], ${workspace} [data-customer-link-share] { padding: 12px; }
  ${workspace} .signoff-billing-fields { padding: 10px; }
}
`;
