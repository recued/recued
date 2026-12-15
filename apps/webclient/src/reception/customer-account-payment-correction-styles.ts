const correction = '[data-account-payment-corrections]';

export const ACCOUNT_PAYMENT_CORRECTION_STYLES = `
${correction} {
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 10px);
  background: var(--surface);
}
${correction} :is(.account-correction-header, .account-correction-history-header) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
${correction} .account-correction-header h4 { font-size: 16px; }
${correction} :is(h4, h5, [data-account-correction-feedback]) { scroll-margin-block-start: 12px; }
${correction} :is(h4, h5):focus-visible { outline-offset: 4px; }
${correction} :is(.account-correction-edit, .account-correction-review, .account-correction-entry,
  .account-correction-allocations, .account-correction-evidence, .account-correction-actions,
  .account-correction-history) {
  display: grid;
  align-content: start;
  gap: 10px;
  min-width: 0;
}
${correction} .account-correction-layout { display: grid; gap: 10px; align-items: start; min-width: 0; }
${correction} :is(.account-correction-entry, .account-correction-allocations, .account-correction-totals,
  .account-correction-actions, .account-correction-evidence) {
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 8px);
  min-width: 0;
}
${correction} .account-correction-review > h5 { font-size: 15px; }
${correction} .account-correction-entry textarea { min-block-size: 76px; resize: vertical; }
${correction} :is(.account-correction-totals, .account-correction-actions) { background: var(--surface-sunk); }
${correction} dl, ${correction} dd, ${correction} ul { margin: 0; }
${correction} dl {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 12px;
}
${correction} dt, ${correction} .account-correction-current { color: var(--fg-muted); font-size: 12px; }
${correction} :is(dd, .account-correction-current, input[inputmode="decimal"]) { font-variant-numeric: tabular-nums; }
${correction} .account-correction-totals dd { font-size: 17px; font-weight: 650; }
${correction} [data-account-correction-feedback]:empty { display: none; }
${correction} [data-account-correction-error] { color: var(--danger, var(--fg)); }
${correction} [data-account-correction-primary]:enabled {
  color: var(--on-accent);
  background: var(--accent);
  border-color: var(--accent);
  font-weight: 600;
}
${correction} .account-correction-controls { align-items: stretch; }
${correction} .account-correction-actions .financial-actions a {
  display: inline-flex;
  align-items: center;
  min-height: var(--wc-control-h, 40px);
}
${correction} :is(.account-correction-comparisons, .account-correction-field-changes) { padding: 0; list-style: none; }
${correction} :is(.account-correction-comparisons > li, [data-account-correction-allocations] > *) {
  border-block-start: 1px solid var(--border);
  padding-block: 8px;
  min-width: 0;
  overflow-wrap: anywhere;
}
${correction} .account-correction-comparisons > li {
  display: grid;
  grid-template-columns: minmax(64px, .32fr) minmax(0, 1fr);
  gap: 4px 10px;
  align-items: baseline;
}
${correction} .account-correction-field-changes { grid-column: 2; color: var(--fg-muted); }
${correction} [data-account-correction-allocations] > label {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(95px, .40fr);
  align-items: center;
  column-gap: 12px;
}
${correction} .account-correction-allocation-facts { display: grid; gap: 2px; }
${correction} .account-correction-history h6 { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
${correction} summary { cursor: pointer; width: fit-content; font-weight: 600; }
${correction} details[open] > :not(summary) { margin-block-start: 8px; }
${correction} .account-correction-reason p { white-space: pre-wrap; }
${correction} .account-correction-history { border-block-start: 1px solid var(--border); padding-block-start: 10px; }
@media (min-width: 1024px) and (hover: hover) and (pointer: fine) {
  ${correction} .account-correction-edit .account-correction-layout {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  ${correction} .account-correction-review .account-correction-layout {
    grid-template-columns: minmax(0, 1fr) minmax(264px, 32%);
    grid-template-areas: 'totals controls' 'evidence controls';
  }
  ${correction} .account-correction-totals { grid-area: totals; }
  ${correction} .account-correction-actions { grid-area: controls; }
  ${correction} .account-correction-evidence { grid-area: evidence; }
}
@media (min-width: 1024px) and (min-height: 560px) and (hover: hover) and (pointer: fine) {
  ${correction} .account-correction-actions { position: sticky; inset-block-start: 10px; }
}
@media (pointer: coarse) {
  ${correction} :is(button, input, select, .account-correction-actions .financial-actions a) { min-height: 44px; }
  ${correction} summary { display: list-item; min-height: 44px; align-content: center; }
}
@media (max-width: 475px) {
  ${correction} .account-correction-comparisons > li { grid-template-columns: minmax(0, 1fr); }
  ${correction} .account-correction-field-changes { grid-column: 1; }
}
`;
