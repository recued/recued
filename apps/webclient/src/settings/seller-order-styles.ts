const scope = '[data-recued-seller-subpage="orders"]';

export const SELLER_ORDER_STYLES = `
${scope} .order-workspace { display: grid; gap: 12px; }
${scope} .order-meta {
  margin: 0;
  color: var(--fg-muted);
  font-size: 12px;
  font-weight: 400;
  line-height: 1.5;
}
${scope} .order-meta:empty { display: none; }
${scope} .order-counts {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 16px;
  padding-block: 9px;
  border-block: 1px solid var(--border);
}
${scope} .order-counts dl {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
}
${scope} .order-counts dl > div {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 12px;
}
${scope} .order-counts dt { color: var(--fg-muted); }
${scope} .order-counts dd { margin: 0; font-weight: 650; font-variant-numeric: tabular-nums; }
${scope} .order-group h3 { margin: 0 0 8px; font-size: 14px; font-weight: 650; }
${scope} .order-group ul, ${scope} .order-record {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${scope} .order-group li + li { border-top: 1px solid var(--border); }
${scope} .order-group .order-link {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, auto) 8px;
  grid-template-areas: "offer amount arrow" "buyer status arrow" "meta meta arrow";
  align-items: center;
  padding: 13px 16px;
  border-radius: var(--wc-radius-lg, 14px);
  gap: 3px 14px;
  color: var(--fg);
  font-weight: 400;
}
${scope} .order-link::after {
  content: '';
  grid-area: arrow;
  width: 6px;
  height: 6px;
  color: var(--fg-muted);
  border-right: 1.5px solid;
  border-top: 1.5px solid;
  transform: rotate(45deg);
}
${scope} .order-group .order-link:hover { text-decoration: none; }
${scope} .order-link:hover .order-offer { text-decoration: underline; }
${scope} .order-offer { grid-area: offer; color: var(--accent); font-size: 15px; font-weight: 650; }
${scope} .order-buyer { grid-area: buyer; }
${scope} .order-amount { grid-area: amount; font-size: 14px; font-weight: 650; justify-self: end; }
${scope} .order-link .order-meta { grid-area: meta; display: flex; gap: 2px 12px; flex-wrap: wrap; }
${scope} .order-link .order-meta > span:first-child { font-variant-numeric: tabular-nums; }
${scope} .order-link .order-status {
  grid-area: status;
  justify-self: end;
  color: var(--fg-muted);
  font-size: 12px;
  font-weight: 600;
}
${scope} [data-recued-seller-order-bucket="needs_owner"] .order-status {
  color: var(--fg);
  background: var(--surface-sunk);
  padding: 3px 9px;
  border-radius: 7px;
}
${scope} .order-record { display: grid; padding: 16px; gap: 8px; }
${scope} .order-record .order-line, ${scope} .order-person {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 2px 12px;
}
${scope} .order-record .order-line .order-amount { font-size: 16px; }
${scope} .order-record .order-status { margin: 0; font-size: 16px; line-height: 1.35; }
${scope} .order-person {
  padding-block: 9px;
  border-block: 1px solid var(--border);
}
${scope} .order-person strong { display: block; font-size: 14px; font-weight: 600; }
${scope} .order-person a, ${scope} .order-references summary {
  width: fit-content;
  max-width: 100%;
  min-height: var(--wc-control-h);
  align-content: center;
  color: var(--accent);
  font-weight: 600;
  cursor: pointer;
  text-underline-offset: 3px;
}
${scope} .order-advice { margin: 3px 0; }
${scope} .order-record button { justify-self: start; }
${scope} .order-references dl {
  margin: 0;
  padding: 14px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2.6fr);
  gap: 8px 14px;
  background: var(--surface-sunk);
  border-radius: 10px;
}
${scope} .order-references dt { color: var(--fg-muted); }
${scope} .order-references dd { margin: 0; user-select: all; -webkit-user-select: all; }
${scope} .order-result, ${scope} .order-warning {
  margin: 0;
  background: var(--surface-sunk);
  border-inline-start: 3px solid var(--accent);
  border-radius: 6px;
  padding: 10px 12px;
}
${scope} .order-result a {
  display: flex;
  align-items: center;
  min-height: var(--wc-control-h);
  color: var(--accent);
  font-weight: 600;
}
${scope} .order-result:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${scope} .order-result[role="alert"], ${scope} .order-warning { border-color: var(--danger); }
@container seller-compact (max-width: 490px) {
  ${scope} .order-counts { display: grid; }
  ${scope} .order-counts dl { justify-content: space-between; gap: 6px 8px; }
  ${scope} .order-group .order-link {
    grid-template-areas: "offer amount arrow" "buyer buyer arrow" "status status arrow" "meta meta arrow";
    gap: 5px 8px;
    padding: 12px;
  }
  ${scope} .order-link .order-status { justify-self: start; }
  ${scope} .order-record { padding: 12px; }
  ${scope} .order-record .order-line { align-items: baseline; }
  ${scope} .order-person a { font-size: 12px; }
  ${scope} .order-references dl { grid-template-columns: minmax(0,1fr); gap: 2px; }
  ${scope} .order-references dd + dt { margin-top: 8px; }
}
@container seller-compact (max-width: 340px) {
  ${scope} .order-counts dl { display: grid; grid-template-columns: 1fr 1fr; }
  ${scope} .order-counts dl > div { justify-content: space-between; padding-right: 8px; }
}
`;
