export const CUSTOMER_JOB_CLOSEOUT_STYLES = `
[data-job-closeout] {
  min-width: 0; padding: 10px 12px 12px; border: 1px solid var(--border);
  border-radius: var(--wc-radius, 12px); background: var(--surface); overflow-wrap: anywhere;
}
[data-job-closeout] [hidden], [data-job-closeout][hidden] { display: none !important; }
[data-job-closeout] :is(h3, h4, p, dl, dd, ul) { margin: 0; }
[data-job-closeout] h3 { font-size: 17px; margin-bottom: 8px; }
[data-job-closeout] h4 { font-size: 14px; }
[data-job-closeout] :is(a, button, .closeout-controls, [data-closeout-feedback], [data-closeout-blockers] h4) {
  scroll-margin-block-start: var(--closeout-header-top, 8px);
}
.closeout-layout, .closeout-evidence, .closeout-facts { display: grid; gap: 8px; min-width: 0; }
.closeout-layout { align-items: start; }
.closeout-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.closeout-card, .closeout-decision {
  min-width: 0; border: 1px solid var(--border); border-radius: var(--wc-radius, 8px); padding: 8px 10px;
}
.closeout-card { display: grid; gap: 6px; }
.closeout-facts dl { display: grid; gap: 4px; line-height: 1.35; }
.closeout-facts dl > div {
  display: flex; align-items: baseline; flex-wrap: wrap; justify-content: space-between; column-gap: 6px;
}
.closeout-facts dt { color: var(--fg-muted); font-size: 12px; }
.closeout-facts dd { font-weight: 600; }
.closeout-balances dd, .closeout-invoices td:nth-child(2) { font-variant-numeric: tabular-nums; }
[data-job-closeout-copy] { display: grid; gap: 8px; min-width: 0; }
[data-closeout-blockers] { border-inline-start: 3px solid var(--danger); }
[data-closeout-blockers] ul, .closeout-history ul { padding-inline-start: 18px; }
.closeout-blocker-links { display: flex; flex-wrap: wrap; gap: 2px 10px; }
.closeout-blocker-links a { display: inline-flex; align-items: center; min-height: 32px; }
.closeout-decision { display: grid; gap: 8px; background: var(--surface-sunk); }
.closeout-controls { display: grid; gap: 6px; }
[data-closeout-feedback] { font-weight: 600; }
[data-closeout-feedback][data-problem] { color: var(--danger); }
[data-closeout-job], .closeout-note { color: var(--fg-muted); }
[data-closeout-job] { font-weight: 600; }
.closeout-decision label { display: flex; align-items: flex-start; gap: 8px; min-height: 28px; }
.closeout-decision input[type="checkbox"] { flex: none; margin: 3px 0 0; }
[data-job-closeout-actions] { display: flex; flex-wrap: wrap; gap: 5px; }
[data-job-closeout-actions] button { min-height: 36px; padding: 5px 9px; font: inherit; }
[data-job-closeout-actions] [data-primary]:enabled {
  background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600;
}
.closeout-invoices { width: 100%; table-layout: fixed; border-collapse: collapse; }
.closeout-invoices :is(th, td) {
  padding: 5px 6px; border-bottom: 1px solid var(--border); text-align: start; vertical-align: top;
}
.closeout-invoices thead { color: var(--fg-muted); font-size: 12px; }
.closeout-invoices :is(th, td):nth-child(2) { text-align: end; }
.closeout-invoices th:first-child { width: 34%; }
.closeout-invoices th:last-child { width: 29%; }
.closeout-invoices tr:last-child td { border-bottom: 0; }
.closeout-scope summary { cursor: pointer; font-weight: 600; }
.closeout-scope pre { margin: 6px 0 0; font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
@media (min-width: 1024px) and (hover: hover) and (pointer: fine) {
  .closeout-layout {
    grid-template-columns: minmax(0, 1fr) minmax(300px, 35%);
    grid-template-areas: 'summary decision' 'evidence decision';
  }
  [data-job-closeout-copy] { grid-area: summary; }
  .closeout-evidence { grid-area: evidence; }
  .closeout-decision { grid-area: decision; }
}
@media (min-width: 1024px) and (min-height: 560px) and (hover: hover) and (pointer: fine) {
  .closeout-decision { position: sticky; top: var(--closeout-header-top, 8px); }
}
@media (pointer: coarse) {
  [data-job-closeout-actions] button, .closeout-blocker-links a { min-height: 44px; }
  .closeout-decision label { min-height: 38px; }
}
@media (max-width: 340px) {
  .closeout-facts { grid-template-columns: minmax(0, 1fr); }
}
`;
