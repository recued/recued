const form = '[data-recued-seller-provider-tier-sync-form]';

export const SELLER_PROVIDER_IMPORT_STYLES = `
${form}, ${form} :where(.provider-setup, .provider-changes, ul, li, .provider-fields) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
${form} [hidden] { display: none !important; }
${form} {
  padding: 18px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  font-size: 14px;
  line-height: 1.45;
}
${form} :is(p, h3, ul) { margin: 0; }
${form} .provider-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
${form} .provider-wide { grid-column: 1 / -1; }
${form} .seller-form-field { font-size: 14px; color: var(--fg); }
${form} .seller-form-field :is(input, select) {
  font-size: 15px;
  border-color: var(--border-strong);
}
${form} .seller-form-field [aria-invalid="true"] { border-color: var(--danger); }
${form} .provider-caption { color: var(--fg-muted); font-size: 13px; }
${form} .provider-warning {
  background: var(--surface-sunk);
  border-inline-start: 3px solid var(--border-strong);
  padding: 8px 12px;
}
${form} a { color: var(--accent); text-underline-offset: 3px; }
${form} ul { gap: 0; padding: 0; list-style: none; }
${form} li {
  grid-template-columns: minmax(0, 1fr) auto;
  border-top: 1px solid var(--border);
  gap: 4px 10px;
  padding-block: 12px;
}
${form} li > :is(.provider-choice, span:not(.provider-outcome)) { grid-column: 1 / -1; }
${form} .provider-outcome { text-align: end; font-size: 13px; font-weight: 600; color: var(--accent); }
${form} .provider-outcome[data-change="missing"] { color: var(--fg-muted); }
${form} .provider-choice {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: var(--wc-control-h);
  cursor: pointer;
}
${form} .provider-choice input { width: 18px; height: 18px; flex: none; margin: 0; accent-color: var(--danger); }
${form} .provider-choice:has(:checked) { color: var(--danger); }
${form} .seller-form-footer { justify-content: end; gap: 8px; }
${form} .seller-form-footer button { font-size: 14px; }
${form} .seller-form-footer .provider-submit {
  color: var(--on-accent);
  background: var(--accent);
  border-color: var(--accent);
}
${form} .seller-form-footer [data-deactivate="true"] {
  color: var(--danger);
  background: var(--surface);
  border-color: var(--danger);
}
${form} .seller-form-footer button:disabled {
  opacity: 1;
  color: var(--fg-muted);
  background: var(--surface-sunk);
  border-color: var(--border);
}
@container seller-compact (min-width: 540px) {
  ${form} .provider-fields .provider-wide:nth-child(-n+2) { grid-column: auto; }
}
@container seller-compact (max-width: 539px) {
  ${form} { padding: 12px; }
  ${form} .seller-form-field :is(input, select) { font-size: 16px; }
  ${form} .seller-form-footer button { flex: 1 1 auto; width: auto; }
}
@container seller-compact (max-width: 302px) {
  ${form} .provider-outcome { text-align: start; }
  ${form} :is(.provider-fields, li) { grid-template-columns: minmax(0, 1fr); }
}
@media (max-height: 540px), (max-width: 340px) {
  ${form}, ${form} :is(.provider-setup, .provider-fields) { gap: 8px; }
  ${form} .seller-form-field { gap: 2px; }
  ${form} { padding-block: 8px; }
}
`;
