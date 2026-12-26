const scope = '[data-recued-seller-subpage="offers"]';

export const SELLER_OFFER_STYLES = `
${scope} :is(.seller-collection-list,.seller-collection-detail,.offer-results,.offer-checkout,.offer-lifecycle) {
  display: grid;
  grid-template-columns: minmax(0,1fr);
  gap: 12px;
}
${scope} .offer-search {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}
${scope} .offer-search input {
  flex: 1 1 190px;
  min-height: var(--wc-control-h);
  padding: 8px 12px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  font: inherit;
  color: var(--fg);
}
${scope} :is(.offer-rows,.offer-checkout) {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
}
${scope} .offer-row {
  padding: 12px 16px 2px;
  display: grid;
  gap: 4px;
}
${scope} .offer-row + .offer-row { border-top: 1px solid var(--border); }
${scope} a.offer-preview {
  display: grid;
  gap: 4px;
  padding: 0;
  color: var(--fg);
  font-weight: 400;
}
${scope} a.offer-preview:hover { text-decoration: none; background: transparent; }
${scope} a.offer-preview:hover .offer-name, ${scope} .offer-open:hover { text-decoration: underline; }
${scope} .offer-identity {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px 10px;
}
${scope} .offer-name { flex: 1 1 115px; font-size: 15px; color: var(--accent); }
${scope} .offer-state {
  font-size: 12px;
  font-weight: 600;
  padding: 3px 10px;
  text-transform: capitalize;
  border-radius: 20px;
  color: var(--fg-muted);
  background: var(--surface-sunk);
}
${scope} .offer-state[data-state="active"] { color: var(--accent); background: var(--accent-weak); }
${scope} .offer-price { font-size: 15px; font-variant-numeric: tabular-nums; }
${scope} .offer-description { flex: 1 1 100%; }
${scope} :is(.offer-meta,.offer-id,.offer-hint,.offer-recipes) {
  font-size: 13px;
  line-height: 1.45;
  color: var(--fg-muted);
  margin: 0;
}
${scope} .offer-id { font-size: 12px; }
${scope} .offer-destination { font-weight: 550; }
${scope} .offer-warning { color: var(--danger); font-weight: 600; }
${scope} .offer-row-links { display: flex; align-items: start; justify-content: space-between; gap: 8px; }
${scope} :is(.offer-open,.offer-recipes summary,.offer-recipes a) {
  min-height: var(--wc-control-h);
  align-content: center;
  font-weight: 600;
  cursor: pointer;
}
${scope} .offer-open { color: var(--accent); text-decoration: none; flex-shrink: 0; padding-inline: 4px; }
${scope} .offer-recipes[open] > div { display: grid; gap: 6px; padding-bottom: 12px; }
${scope} .offer-recipes p { margin: 0; }
${scope} .offer-row-links:has(details[open]) { flex-wrap: wrap; }
${scope} .offer-summary { display: grid; gap: 3px; }
${scope} .offer-summary .offer-price { font-size: 18px; }
${scope} .offer-summary .offer-description { order: 1; }
${scope} .offer-current { font-size: 13px; }
${scope} .offer-checkout { padding: 14px; gap: 10px; }
${scope} .offer-checkout .seller-form-field { color: var(--fg); font-size: 14px; }
${scope} .seller-offer-actions { gap: 8px; }
${scope} .seller-offer-actions [data-recued-seller-offer-checkout-action="save"] {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
}
${scope} .seller-offer-actions [data-recued-seller-offer-state-action="archived"] {
  color: var(--danger);
  background: transparent;
  border-color: transparent;
}
${scope} .offer-lifecycle { gap: 6px; }
${scope} .offer-status { font-weight: 600; color: var(--accent); margin: 0; }
${scope} .offer-status:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${scope} .offer-status:empty { display: none; }
${scope} .offer-status[data-kind="error"], ${scope} .offer-comparison strong { color: var(--danger); }
${scope} .offer-comparison { padding: 10px 12px; border-radius: 9px; background: var(--surface-sunk); }
${scope} .offer-comparison p { margin: 2px 0 8px; }
${scope} .seller-offer-actions button[hidden] { display: none; }
@container seller-compact (min-width: 500px) {
  ${scope} .offer-row { grid-template-columns: minmax(0,1fr) auto; gap: 16px; padding-block: 14px; }
  ${scope} .offer-row-links { flex-direction: column-reverse; align-items: end; justify-content: start; gap: 0; }
  ${scope} .offer-row-links:has(details[open]) { grid-column: 1 / -1; align-items: start; }
  ${scope} .offer-identity .offer-name { flex: 0 1 auto; }
  ${scope} .offer-description { flex-basis: auto; }
  ${scope} .offer-row .offer-description { flex-basis: 100%; }
}
@container seller-compact (max-width: 420px) {
  ${scope} .offer-row { padding: 10px 12px 0; }
  ${scope} .offer-checkout { padding: 10px; gap: 8px; }
  ${scope} .offer-checkout > .seller-offer-actions > button { flex: 1 1 auto; }
  ${scope} .offer-checkout .seller-form-field input { font-size: 16px; }
}
@container seller-compact (max-width: 322px) {
  ${scope} .offer-name { flex-basis: 100%; }
  ${scope} .offer-search input { flex-basis: 135px; }
  ${scope} .seller-offer-actions button { padding-inline: 7px; }
  ${scope} .offer-row-links { flex-wrap: wrap; gap: 0; }
}
@media (max-height: 510px) {
  ${scope} :is(.seller-page-content,.seller-collection-detail,.offer-checkout) { gap: 6px; }
  ${scope} .seller-subpage-header { row-gap: 4px; }
}
`;
