const report = '[data-receivables-aging][data-customer-financial-workspace]';

export const AGING_STYLES = `
${report} {
  container: aging / inline-size;
  gap: 10px; border: 1px solid var(--border); overflow-wrap: anywhere;
  --aging-control: var(--wc-control-h, 40px);
}
${report} :is(.aging-toolbar, .aging-problem, [data-aging-warning]) {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center;
}
${report} h3 { width: fit-content; font-size: 18px; line-height: 1.3; scroll-margin-block-start: 12px; }
${report} :is(h3, h4):focus-visible { outline-offset: 0; border-radius: 3px; }
${report} .aging-meta { color: var(--fg-muted, var(--muted)); font-size: 12px; }
/* Whole pixels: half of one here leaves a row that was scrolled to the edge cut by the other half. */
${report} .aging-covers { line-height: 20px; }
${report} .aging-covers a { white-space: nowrap; }
${report} [data-aging-actions] { gap: 6px; }
${report} button { font-weight: 600; padding: 6px 10px; }
${report} button.aging-icon { display: grid; place-items: center; width: var(--aging-control); padding: 0; }
${report} button:enabled:hover, ${report} summary:hover { background: var(--surface-sunk); }
${report} form {
  grid-template-columns: minmax(0, 1fr) minmax(140px, .46fr) minmax(128px, .34fr) auto; gap: 8px;
}
${report} form button { padding-inline: 16px; background: var(--accent); color: var(--on-accent, #fff); border-color: var(--accent); }
${report} form button:enabled:hover { background: var(--accent); filter: brightness(.92); }
${report} :is(.aging-problem, [data-aging-warning]) {
  padding: 5px 8px; border-radius: var(--wc-radius, 9px); border: 1px solid var(--border);
  background: color-mix(in srgb, var(--accent) 7%, var(--surface));
}
${report} .aging-problem { border-color: var(--fail); background: color-mix(in srgb, var(--fail) 6%, var(--surface)); }
${report} :is(.aging-workspace, .aging-summary, .aging-breakdown, .aging-invoices, [data-aging-totals]) {
  display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 8px; align-content: start;
}
${report} .aging-workspace { grid-template: "invoices summary" / minmax(0, 1fr) minmax(240px, 26%); gap: 16px; }
${report} .aging-summary { grid-area: summary; }
${report} .aging-invoices { grid-area: invoices; }
${report} .aging-toggle { display: none; }
${report} [data-aging-currency] {
  display: grid; gap: 3px; padding: 10px 12px 4px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  background: var(--surface-sunk); font-variant-numeric: tabular-nums;
}
${report} [data-aging-currency] > p { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 6px; }
${report} [data-aging-currency] > p span:last-child { margin-inline-start: auto; }
${report} .aging-outstanding { font-size: 14px; font-weight: 650; }
${report} .aging-refunds { padding-block-start: 6px; border-top: 1px solid var(--border); font-size: 12px; }
${report} summary {
  cursor: pointer; line-height: var(--aging-control); color: var(--accent); font-weight: 600;
}
${report} [data-aging-bands] dl {
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); font-size: 12px; margin: 0 0 8px; gap: 6px;
}
${report} [data-aging-bands] dd { margin: 0; text-align: end; }
${report} .aging-report-notes > div { display: grid; gap: 6px; padding-block-start: 6px; }
${report} .aging-list-header > div:first-child {
  display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px;
}
${report} .aging-applied { flex-basis: 100%; }
${report} [data-aging-rows] {
  display: grid; grid-template-columns: minmax(0, 1fr); border-top: 1px solid var(--border);
}
${report} [data-aging-rows] > p { padding-block: 12px; }
${report} :is(.aging-columns, [data-aging-invoice]) {
  display: grid; align-items: center; gap: 10px;
  grid-template-columns: minmax(0, 1.5fr) minmax(7rem, 1fr) minmax(7rem, .95fr) 13.25rem;
  padding-inline: 6px;
}
${report} .aging-columns { font-size: 12px; font-weight: 600; color: var(--fg-muted, var(--muted)); }
${report} [data-aging-invoice] {
  padding-block: 9px; border: 0; border-radius: 0; border-bottom: 1px solid var(--border);
}
${report} [data-aging-invoice]:is(:focus-within, :hover) { background: var(--surface-sunk); }
${report} [data-aging-invoice] > div { min-width: 0; }
${report} [data-aging-invoice] strong { font-variant-numeric: tabular-nums; }
${report} [data-aging-invoice] button { padding-inline: 8px; }
${report} [data-aging-invoice] button:first-child { color: var(--accent); }
/* Keep the visually hidden amount label in the scrolling report, even for invoices below the fold. */
${report} .aging-balance { position: relative; }
${report} .aging-balance-label {
  position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%);
}
${report} .aging-issue { grid-column: 2 / 4; }
@container aging (max-width: 870px) {
  ${report} .aging-workspace { grid-template: "summary" "invoices" / minmax(0, 1fr); gap: 8px; }
  ${report} .aging-summary > h4,
  ${report} .aging-toggle[aria-expanded="false"] + .aging-breakdown { display: none; }
  ${report} .aging-toggle {
    display: flex; align-items: center; gap: 8px; width: 100%; text-align: start; font-size: 13px;
  }
  ${report} .aging-toggle .aging-meta { margin-inline-start: auto; font-weight: 400; }
  ${report} .aging-toggle::after {
    content: ''; width: 6px; height: 6px; border: solid currentColor; border-width: 0 2px 2px 0;
    transform: rotate(45deg); margin: 0 3px 3px; flex: none;
  }
  ${report} .aging-toggle[aria-expanded="true"]::after { transform: rotate(225deg); margin-block: 3px 0; }
  ${report} [data-aging-totals] { grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); }
}
@container aging (max-width: 615px) {
  ${report} form { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
  ${report} form input { grid-column: span 3; }
  ${report} form select { grid-column: span 2; }
  ${report} form button { grid-area: 1 / 4; padding-inline: 8px; width: 100%; }
  ${report} [data-aging-warning] { font-size: 12px; }
  ${report} .aging-columns { display: none; }
  ${report} [data-aging-invoice] {
    grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; padding: 10px 0; gap: 6px 10px;
  }
  ${report} .aging-balance { text-align: end; }
  ${report} .aging-balance-label {
    display: block; position: static; inline-size: auto; block-size: auto; clip-path: none; color: var(--fg-muted, var(--muted)); font-size: 12px;
  }
  ${report} :is(.aging-due, [data-aging-invoice] [data-aging-actions]) {
    display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; justify-content: space-between;
  }
  ${report} [data-aging-invoice] > :is(.aging-due, [data-aging-actions], .aging-issue) { grid-column: 1 / -1; }
  ${report} [data-aging-invoice]:has(.aging-issue) > div:first-child { grid-column: 1 / -1; }
  ${report} [data-aging-invoice] button { flex: 1; }
}
`;
