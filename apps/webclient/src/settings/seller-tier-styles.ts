const scope = '[data-recued-seller-subpage="tiers"]';

export const SELLER_TIER_STYLES = `
${scope} :is(.seller-collection-list, .seller-collection-detail, .tier-results, .seller-create, .tier-editor) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
${scope} .seller-list-toolbar a {
  font-weight: 600;
  padding-inline: 12px;
  border-radius: var(--wc-radius, 9px);
}
${scope} :is(.seller-list-toolbar a:first-child, .seller-form-footer button:last-child) {
  background: var(--accent);
  color: var(--on-accent);
  border-color: var(--accent);
}
${scope} .seller-list-toolbar a:first-child:hover,
${scope} .seller-form-footer button:last-child:hover { filter: brightness(.94); }
${scope} .tier-search {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}
${scope} .tier-search input {
  flex: 1 1 190px;
  min-height: var(--wc-control-h, 44px);
  background: var(--surface);
  color: var(--fg);
  padding: 8px 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  font: inherit;
}
${scope} :is(.tier-rows, .tier-review, .tier-limit-group) {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
}
${scope} .tier-row { padding: 12px 16px 2px; }
${scope} .tier-row + .tier-row { border-top: 1px solid var(--border); }
${scope} .tier-open {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px 10px;
  text-decoration: none;
  color: var(--fg);
}
${scope} .tier-name { font-size: 15px; font-weight: 650; color: var(--accent); }
${scope} .tier-open:hover .tier-name { text-decoration: underline; }
${scope} .tier-state {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  padding: 3px 10px;
  color: var(--fg-muted);
  background: var(--surface-sunk);
  border-radius: 20px;
}
${scope} .tier-state[data-active="true"] { color: var(--accent); background: var(--accent-weak); }
${scope} :is(.tier-meta, .tier-identity) {
  font-size: 13px;
  line-height: 1.45;
  color: var(--fg-muted);
  margin: 0;
}
${scope} .tier-open :is(.tier-meta,.tier-allowance) { grid-column: 1 / -1; }
${scope} .tier-allowance { font-size: 13px; margin: 0; font-variant-numeric: tabular-nums; }
${scope} :is(.tier-options, .tier-facts) summary {
  cursor: pointer;
  color: var(--accent);
  min-height: var(--wc-control-h, 44px);
  font-weight: 600;
  font-size: 13px;
  align-content: center;
}
${scope} .tier-facts summary { color: var(--fg-muted); font-size: 12px; }
${scope} :is(.tier-facts, .tier-review) dl {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  gap: 6px 12px;
  font-size: 13px;
  margin: 0;
}
${scope} .tier-facts dl {
  margin-bottom: 12px;
  background: var(--surface-sunk);
  padding: 12px;
  border-radius: 9px;
}
${scope} :is(.tier-facts, .tier-review) dt { color: var(--fg-muted); }
${scope} :is(.tier-facts, .tier-review) dd { margin: 0; }
${scope} .seller-detail-tabs {
  gap: 0 16px;
  border-bottom: 1px solid var(--border);
}
${scope} .seller-detail-tabs a {
  background: transparent;
  color: var(--fg-muted);
  border: 0;
  border-bottom: 2px solid transparent;
  padding: 6px 3px;
  border-radius: 0;
}
${scope} .seller-detail-tabs a[aria-current="page"] {
  color: var(--accent);
  background: transparent;
  border-color: var(--accent);
}
${scope} :is(.tier-limits, .seller-reapply-preview) { display: grid; gap: 10px; }
${scope} .tier-limit-group {
  margin: 0;
  min-inline-size: 0;
  padding: 8px 14px 14px;
}
${scope} .tier-limit-group legend { font-weight: 650; padding-inline: 4px; font-size: 14px; }
${scope} .tier-limit-fields {
  display: grid;
  align-items: end;
  gap: 10px;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1fr);
}
${scope} .tier-limit-fields .seller-form-field :is(input,select) { padding-inline: 8px; }
${scope} :is(.tier-options, .seller-advanced-settings) {
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
}
${scope} :is(.tier-options,.seller-advanced-settings)[open] { padding-bottom: 12px; }
${scope} .seller-advanced-settings[open] > label + label { margin-top: 10px; }
${scope} .tier-limit-link { min-height: var(--wc-control-h, 44px); align-content: center; }
${scope} .tier-review { padding: 12px; display: grid; gap: 8px; }
${scope} :is(.tier-invalid, .tier-message, .tier-conflict, .tier-delta) {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  font-weight: 550;
}
${scope} .tier-delta { margin-top: 8px; color: var(--accent); }
${scope} .seller-form-footer { justify-content: flex-end; }
${scope} :is(.seller-form-footer button,.tier-results > button) { padding-inline: 16px; border-radius: var(--wc-radius, 9px); }
${scope} :is(.tier-message,.seller-form-status) { flex: 1 1 175px; }
${scope} .tier-message[data-kind="success"] { color: var(--accent); }
${scope} :is(.tier-invalid, .tier-message[data-kind="error"], .tier-conflict) { color: var(--danger); grid-column: 1 / -1; }
${scope} .tier-conflict { display: grid; gap: 4px; }
${scope} .tier-conflict a { min-height: var(--wc-control-h,44px); align-content: center; }
${scope} :is(.seller-reapply-preview,.tier-message,.tier-conflict,.tier-delta):empty { display: none; }
@container seller-compact (max-width: 420px) {
  ${scope} .tier-limit-group { padding: 5px 10px 10px; }
  ${scope} .tier-limit-fields { gap: 7px; grid-template-columns: minmax(0,1fr) 91px minmax(0,1fr); }
  ${scope} .tier-limit-fields .seller-form-field :is(input,select) { padding-inline: 5px; }
  ${scope} .seller-list-toolbar a { padding-inline: 9px; }
  ${scope} .seller-form-footer > button { width: 100%; }
  ${scope} .tier-row { padding-inline: 12px; }
}
@container seller-compact (max-width: 322px) {
  ${scope} .tier-limit-group { padding-inline: 6px; }
  ${scope} .tier-limit-fields { gap: 5px; grid-template-columns: minmax(0,1.15fr) 76px minmax(0,1fr); }
  ${scope} .tier-limit-fields .seller-form-field { font-size: 11px; }
  ${scope} .tier-limit-fields .seller-form-field :is(input,select) { font-size: 12px; padding-inline: 3px; }
  ${scope} .tier-editor { gap: 6px; }
  ${scope} .tier-limits { gap: 6px; }
  ${scope} .seller-detail-tabs { gap: 0 8px; }
  ${scope} .seller-list-toolbar { gap: 5px; }
  ${scope} .seller-list-toolbar a { padding-inline: 7px; }
}
@media (max-height: 510px) {
  ${scope} :is(.seller-page-content,.seller-collection-detail,.tier-limits,.tier-editor) { gap: 5px; }
  ${scope} .seller-subpage-header { row-gap: 4px; }
  ${scope} .tier-limit-group { padding-block: 0 4px; }
  ${scope} .tier-limit-fields .seller-form-field { gap: 3px; }
}
`;
