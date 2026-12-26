const scope = '[data-recued-seller-subpage="usage"]';

export const SELLER_USAGE_STYLES = `
${scope} :is(.seller-collection-list,.seller-collection-detail,.usage-results) {
  display: grid;
  grid-template-columns: minmax(0,1fr);
  gap: 12px;
}
${scope} .usage-search {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;
}
${scope} .usage-search input {
  flex: 1 1 180px;
  min-height: var(--wc-control-h);
  padding: 8px 12px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius,9px);
  color: var(--fg);
  font: inherit;
}
${scope} :is(.usage-meta,.usage-note,.usage-period,.usage-foot,.usage-reports dt) {
  color: var(--fg-muted);
  font-size: 13px;
  line-height: 1.45;
  margin: 0;
}
${scope} :is(.usage-rows,.usage-counter,.usage-reports) {
  border-radius: var(--wc-radius-lg,14px);
  border: 1px solid var(--border);
  background: var(--surface);
}
${scope} .usage-row { padding: 13px 16px 3px; }
${scope} .usage-row + .usage-row { border-top: 1px solid var(--border); }
${scope} a.usage-preview {
  display: grid;
  gap: 4px 10px;
  grid-template-columns: minmax(0,1fr) auto;
  align-items: center;
  text-decoration: none;
  padding: 0;
  color: var(--fg);
  font-weight: 400;
}
${scope} a.usage-preview:hover { text-decoration: none; background: transparent; }
${scope} .usage-name { font-size: 15px; color: var(--accent); }
${scope} a.usage-preview:hover .usage-name, ${scope} a.usage-open:hover { text-decoration: underline; }
${scope} :is(.usage-count,.usage-period) { grid-column: 1 / -1; }
${scope} :is(.usage-count,.usage-total,.usage-badge,.usage-reports dd) { font-variant-numeric: tabular-nums; }
${scope} .usage-badge {
  justify-self: start;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  border-radius: 16px;
  color: var(--fg-muted);
  background: var(--surface-sunk);
  padding: 3px 10px;
}
${scope} .usage-badge[data-state="current"] { color: var(--accent); background: var(--accent-weak); }
${scope} .usage-badge[data-state="spent"] { color: var(--danger); background: var(--surface-sunk); }
${scope} :is(.usage-foot,.usage-related,.usage-total) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 2px 12px;
}
${scope} .usage-foot { font-size: 12px; }
${scope} .usage-foot span { flex: 1 1 120px; }
${scope} :is(.usage-open,.usage-related a) {
  min-height: var(--wc-control-h);
  align-content: center;
  color: var(--accent);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
}
${scope} .usage-related:empty { display: none; }
${scope} :is(.usage-counter,.usage-reports) { padding: 16px; display: grid; gap: 5px; }
${scope} :is(.usage-counter,.usage-reports) h3 { font-size: 15px; margin: 0; }
${scope} .usage-display { display: grid; gap: 3px; }
${scope} .usage-total { margin: 5px 0; font-size: 22px; letter-spacing: -.02em; }
${scope} .usage-total .usage-badge { font-size: 13px; letter-spacing: 0; }
${scope} progress { width: 100%; height: 10px; margin-bottom: 5px; accent-color: var(--accent); }
${scope} .usage-reports dl {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 8px;
  margin: 8px 0;
}
${scope} .usage-reports dd { font-size: 16px; font-weight: 600; margin: 2px 0 0; }
@container seller-compact (min-width: 540px) {
  ${scope} .usage-reports dl { grid-template-columns: repeat(4, minmax(0,1fr)); }
  ${scope} .usage-preview .usage-badge { grid-column: 2; grid-row: 2; justify-self: end; }
  ${scope} .usage-preview .usage-period { grid-column: 1; grid-row: 2; }
  ${scope} .usage-preview .usage-count { grid-column: 2; grid-row: 1; text-align: right; }
  ${scope} .usage-counter { grid-template-columns: 1fr auto; }
  ${scope} .usage-counter .usage-period { grid-column: 2; }
  ${scope} .usage-display { grid-column: 1 / -1; }
}
@container seller-compact (max-width: 420px) {
  ${scope} .usage-row { padding: 11px 12px 2px; }
  ${scope} :is(.usage-counter,.usage-reports) { padding: 12px; }
  ${scope} .usage-search input { font-size: 16px; }
}
@container seller-compact (max-width: 322px) {
  ${scope} .usage-search input { flex-basis: 100%; }
  ${scope} a.usage-preview { grid-template-columns: minmax(0,1fr); }
  ${scope} .usage-total { font-size: 18px; }
  ${scope} .usage-reports dd { font-size: 14px; }
}
@media (max-height: 510px) {
  ${scope} :is(.seller-page-content,.seller-collection-detail) { gap: 6px; }
}
`;
