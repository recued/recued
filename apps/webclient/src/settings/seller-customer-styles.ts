const scope = '[data-recued-seller-subpage="customers"]';

export const SELLER_CUSTOMER_STYLES = `
${scope} .seller-list-toolbar a,
${scope} .customer-grant .seller-form-footer button,
${scope} .customer-actions [data-recued-seller-copy-link] {
  border-color: var(--accent);
  color: var(--on-accent);
  background: var(--accent);
  border-radius: var(--wc-radius, 9px);
  padding-inline: 14px;
}
${scope} [data-recued-seller-collection-list], ${scope} .customer-results { display: grid; gap: 10px; }
${scope} .customer-search { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
${scope} .customer-search input {
  flex: 1 1 190px;
  min-height: var(--wc-control-h);
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px);
  padding: 6px 12px;
  font: inherit;
  color: var(--fg);
  background: var(--surface);
}
${scope} .customer-search span { margin: 0; }
${scope} .customer-rows {
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--surface);
}
${scope} .customer-row {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) auto;
  grid-template-areas: "name terms state" "facts facts facts";
  align-items: start;
  column-gap: 14px;
  padding: 12px 16px 4px;
}
${scope} .customer-row + .customer-row { border-top: 1px solid var(--border); }
${scope} .customer-identity { grid-area: name; }
${scope} .customer-terms { grid-area: terms; }
${scope} .customer-terms strong { font-size: 13px; font-weight: 600; }
${scope} .customer-identity :is(strong,a) { font-size: 14px; font-weight: 650; }
${scope} .customer-identity a {
  margin-block: -10px;
  padding: 10px 0;
  display: flex;
  width: fit-content;
  max-width: 100%;
  align-items: center;
  min-height: var(--wc-control-h);
}
${scope} .customer-meta { display: block; color: var(--fg-muted); font-size: 12px; margin: 3px 0 0; }
${scope} .customer-state {
  grid-area: state;
  justify-self: end;
  background: var(--surface-sunk);
  border-radius: 99px;
  padding: 3px 10px;
  font-weight: 600;
  font-size: 12px;
}
${scope} .customer-state[data-state="active"] { background: var(--accent-weak); color: var(--accent); }
${scope} .customer-facts { grid-area: facts; }
${scope} .customer-facts summary {
  color: var(--fg-muted);
  font-size: 12px;
  font-weight: 600;
  min-height: var(--wc-control-h);
  align-content: center;
  cursor: pointer;
}
${scope} .customer-facts dl {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  gap: 7px 12px;
  margin: 0 0 12px;
  border-radius: 8px;
  background: var(--surface-sunk);
  padding: 12px;
}
${scope} .customer-facts dt { color: var(--fg-muted); }
${scope} .customer-facts dd { margin: 0; }
${scope} .customer-row > p { grid-column: 1 / -1; margin: 0 0 10px; }
${scope} .customer-grant { gap: 12px; }
${scope} .customer-grant .seller-form-help { font-weight: 400; font-size: 12px; margin: 0; }
${scope} .customer-grant .seller-form-field input { max-width: 100%; }
${scope} .customer-grant .seller-form-footer { align-items: center; justify-content: flex-end; }
${scope} .customer-grant-hint { padding: 10px 12px; color: var(--fg); background: var(--surface-sunk); border-radius: 8px; margin: 0; }
${scope} .customer-grant-hint:empty { display: none; }
${scope} .customer-delivery-choice { border-block: 1px solid var(--border); padding-block: 8px; }
${scope} .customer-delivery-choice p { margin: 0; font-size: 12px; color: var(--fg-muted); }
${scope} :is(.customer-delivery-choice, .customer-receipt) a {
  display: inline-flex;
  width: fit-content;
  max-width: 100%;
  min-height: var(--wc-control-h);
  align-items: center;
  font-weight: 600;
  color: var(--accent);
}
${scope} .customer-receipt {
  border-left: 4px solid var(--accent);
  gap: 8px;
}
${scope} .customer-receipt[data-kind="error"] { border-left-color: var(--danger); }
${scope} .customer-receipt h4 { font-size: 17px; }
${scope} .customer-receipt p { margin: 0; }
${scope} .customer-receipt code {
  background: var(--surface-sunk);
  padding: 12px;
  border-radius: 8px;
  font-size: 13px;
  user-select: all;
  -webkit-user-select: all;
}
${scope} .customer-receipt code + p { font-size: 12px; color: var(--fg-muted); }
${scope} .customer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 4px; }
${scope} .seller-form-footer button[data-recued-seller-customer-lifecycle-submit="close"] { border-color: var(--danger); color: var(--danger); }
${scope} .seller-lifecycle-action strong { display: block; margin-bottom: 4px; }
@container seller-compact (max-width: 540px) {
  ${scope} .customer-row {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: "name state" "terms terms" "facts facts";
    padding: 12px 12px 2px;
    column-gap: 8px;
  }
  ${scope} .customer-terms { margin-top: 10px; }
  ${scope} .customer-terms strong { font-weight: 500; }
}
@container seller-compact (max-width: 322px) {
  ${scope} .customer-row { grid-template-areas: "name name" "state state" "terms terms" "facts facts"; }
  ${scope} .customer-state { justify-self: start; margin-top: 6px; }
}
`;
