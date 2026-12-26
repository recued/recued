const form = '[data-recued-seller-settings-form]';

export const SELLER_DEFAULTS_STYLES = `
[data-recued-seller-subpage="setup"][data-recued-seller-compact] .seller-page-content {
  align-content: start;
  min-height: calc(100dvh - 76px);
}
${form} {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  padding: 18px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
  overflow-wrap: anywhere;
}
${form} .seller-form-field { color: var(--fg); font-size: 14px; }
${form} .seller-form-field :is(input, select) {
  border-color: var(--border-strong);
  font-size: 15px;
}
${form} .seller-form-field textarea { min-height: 110px; }
${form} .seller-form-field [aria-invalid="true"] { border-color: var(--danger); }
${form} .seller-form-help { font-size: 13px; color: var(--fg-muted); }
${form} .seller-advanced-settings {
  padding: 0;
  border: 0;
  border-top: 1px solid var(--border);
  border-radius: 0;
}
${form} .seller-advanced-settings summary {
  color: var(--accent);
  padding: 10px 0;
  font-size: 13px;
}
${form} .seller-advanced-settings[open] {
  border-bottom: 1px solid var(--border);
  padding-bottom: 14px;
}
${form} .seller-form-footer { justify-content: end; }
${form} .seller-form-footer .seller-form-status { flex: 1 1 180px; font-size: 14px; }
${form} .seller-form-footer button {
  background: var(--accent);
  color: var(--on-accent);
  border-color: var(--accent);
  font-size: 14px;
  padding-inline: 18px;
}
${form} .seller-form-footer button:disabled {
  opacity: 1;
  background: var(--surface-sunk);
  color: var(--fg-muted);
  border-color: var(--border);
}
${form} .defaults-summary, ${form} .defaults-conflicts section {
  padding: 10px 12px;
  border-radius: var(--wc-radius, 9px);
  background: var(--accent-weak);
  color: var(--fg);
  font-size: 13px;
  line-height: 1.5;
}
${form} .defaults-conflicts section + section { margin-top: 8px; }
${form} .defaults-conflicts div { white-space: pre-wrap; }
${form} .defaults-conflicts button { margin: 6px 8px 0 0; }
${form} :is(.defaults-summary,.defaults-conflicts):empty { display: none; }
@container seller-compact (min-width: 540px) {
  ${form} > .seller-settings-form-grid { grid-template-columns: 2fr 3fr; }
}
@container seller-compact (max-width: 539px) {
  ${form} { padding: 12px; gap: 10px; }
  ${form} .seller-form-field :is(input, select, textarea) { font-size: 16px; }
  ${form} .seller-form-footer button { width: 100%; }
}
@media (max-height: 510px) {
  ${form} { gap: 4px; padding: 8px 12px; }
  ${form} .seller-form-field { gap: 3px; }
  ${form} .defaults-summary { padding: 2px 9px; line-height: 1.35; }
  ${form} .seller-settings-form-grid { row-gap: 8px; }
}
`;
