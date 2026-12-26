export const LOCAL_CHANGE_STYLES = `
[data-local-change-sets-route] .approval-review-actions:empty,
.local-history .approval-review-back, .local-history .approval-review-summary:empty,
.local-history .local-history-filter[hidden], .local-history .local-history-footer:empty { display: none; }
[data-local-change-sets-route] .approval-review-header { margin-bottom: 10px; }
.local-history .approval-view-nav { margin-bottom: 6px; }
.local-history h1 { flex-basis: 150px; }
[data-local-change-sets-route].local-history .approval-review-content { gap: 0; }
.local-history-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 6px 12px;
  position: sticky; top: 0; z-index: 1; padding-block: 8px; background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.local-history-filter {
  display: flex; align-items: center; gap: 9px; font-weight: 600; max-width: 100%; flex-shrink: 0;
}
.local-history-filter select {
  box-sizing: border-box; min-height: var(--wc-control-h); max-width: 100%;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); padding: 6px 8px;
  font: inherit; font-weight: 500; color: var(--fg); background: var(--surface);
}
.local-history-filter select:focus-visible, .local-change-reference summary:focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.local-history-count { color: var(--muted); font-size: 12px; text-align: end; }
.local-history-list { list-style: none; padding: 0; margin: 0; min-width: 0; }
.local-history-list > li { border-bottom: 1px solid var(--border); }
.local-history .local-history-row {
  box-sizing: border-box; display: grid; width: 100%; align-items: center;
  grid-template-columns: minmax(0, 1fr) auto 10px;
  grid-template-areas: 'name status arrow' 'time time arrow' 'receipts receipts arrow';
  gap: 0 10px; padding: 12px 8px; color: var(--fg); line-height: 1.45;
  scroll-margin-block: 70px 6px; border-radius: var(--wc-radius, 9px);
}
.local-history a.local-history-row:focus {
  background: var(--accent-weak); box-shadow: inset 3px 0 var(--accent);
}
.local-history a.local-history-row:focus-visible { outline-offset: -2px; }
.local-history a.local-history-row::after {
  content: ''; grid-area: arrow; width: 6px; height: 6px; border-block-start: 1.5px solid;
  border-inline-end: 1.5px solid; transform: rotate(45deg); color: var(--muted);
}
.local-history-name {
  grid-area: name; display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px;
  font-size: 14px; font-weight: 600; min-width: 0;
}
.local-history-name code {
  color: var(--accent); font-size: 12px; font-weight: 500; overflow-wrap: anywhere; min-width: 0;
}
.local-history-status {
  grid-area: status; justify-self: start; color: var(--muted); background: var(--surface-sunk);
  font-size: 12px; font-weight: 600; padding: 3px 8px; border-radius: 6px;
}
.local-history-status[data-state="pending"] { color: var(--accent); background: var(--accent-weak); }
.local-history-status[data-state="completed"] { color: var(--fg); }
.local-history-status:is([data-state="unknown"], [data-state="failed"]) {
  color: var(--danger); background: var(--danger-weak);
}
.local-history-row time { grid-area: time; color: var(--muted); font-variant-numeric: tabular-nums; font-size: 12px; }
.local-history-receipts { grid-area: receipts; display: flex; align-items: center; gap: 1px 8px; flex-wrap: wrap; font-size: 12px; }
.local-history-receipts strong { font-weight: 600; color: var(--accent); }
.local-history .local-history-columns, .local-history-receipts:empty { display: none; }
.local-history-footer {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px 16px;
  padding-block: 14px 2px; scroll-margin-block-start: 70px;
}
.local-history-footer [role="alert"] { color: var(--danger); order: -1; }
[data-local-change-expiry] { scroll-margin-block: 70px 12px; }
.local-change-reference {
  margin: -6px 0 10px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums;
}
.local-change-reference summary { width: fit-content; padding-block: 10px; cursor: pointer; }
.local-change-reference code { display: block; user-select: all; margin-bottom: 8px; color: var(--fg); }
.local-change-reference [role="status"] { display: inline-block; vertical-align: middle; max-width: calc(100% - 94px); }
.local-change-reference button { margin-inline-end: 8px; }
@container approval-review (max-width: 320px) {
  .local-history-filter > span { display: none; }
  .local-history .local-history-row { padding-inline: 4px; column-gap: 6px; }
}
@container approval-review (max-width: 719px) {
  .local-history-row time, .local-history-receipts { margin-top: 4px; }
}
@container approval-review (min-width: 720px) {
  .local-history .local-history-row {
    grid-template-columns: minmax(0, 1.16fr) minmax(100px, .6fr) minmax(0, 1fr) minmax(0, 1.1fr) 10px;
    grid-template-areas: 'name status time receipts arrow';
    column-gap: 16px; min-height: 58px; padding: 10px 14px;
  }
  .local-history .local-history-columns:not([hidden]) {
    display: grid; min-height: 36px; padding-block: 6px; color: var(--muted); background: var(--surface-sunk);
    font-size: 12px; font-weight: 600; border-radius: 0;
  }
  .local-history-receipts:empty { display: block; }
  .local-history-receipts:empty::before { content: '—'; color: var(--muted); }
}
`;
