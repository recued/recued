export const inventoryStyles = `
.asset-inventory {
  --pad:clamp(12px,2.2vw,22px); --line:1px solid var(--border); --soft:color-mix(in srgb,var(--fg) 74%,var(--surface));
  max-width:72rem; margin:auto; padding:var(--pad); color:var(--fg); overflow-wrap:anywhere;
  container-type:inline-size; font-size:.9375rem; line-height:1.45;
}
.asset-inventory *, .asset-inventory {box-sizing:border-box; min-width:0}
.asset-inventory [hidden] {display:none!important}
.asset-inventory :is(h1,h2,h3,p,ul) {margin:0}
.asset-inventory :is(h1,h2,h3) {line-height:1.25; letter-spacing:-.02em}
.asset-inventory h1 {font-size:clamp(1.45rem,3vw,1.95rem)}
.asset-inventory h2 {font-size:1.125rem}
.asset-inventory h3 {font-size:1rem}
.asset-inventory :is(small,.inventory-note) {display:block; color:var(--soft); font-size:.84rem}
.asset-inventory :is(a,summary) {color:var(--accent); text-underline-offset:.18em}
.asset-inventory :is(button,input:not([type=checkbox]),select,.inventory-primary) {
  min-height:44px; max-width:100%; border:1px solid var(--border-strong); border-radius:var(--wc-radius,9px);
  padding:8px 12px; color:var(--fg); background:var(--surface); font:inherit;
}
.asset-inventory :is(button,summary,.inventory-primary,select) {cursor:pointer; font-weight:600; font-size:.875rem}
.asset-inventory input:not([type=checkbox]) {width:100%; font-size:1rem}
.asset-inventory :is(button,.inventory-primary) {display:inline-flex; align-items:center; justify-content:center}
.asset-inventory :is(button:disabled,select:disabled) {opacity:.55; cursor:default}
.asset-inventory :is(button:enabled:hover,select:enabled:hover,input:focus-visible) {border-color:var(--accent)}
.asset-inventory :is(.inventory-primary,button.inventory-primary) {
  color:var(--on-accent); background:var(--accent); border-color:transparent; text-decoration:none;
}
.asset-inventory input[type=checkbox] {width:19px; height:19px; flex:none; margin:0; accent-color:var(--accent)}
.asset-inventory label:has(input[type=checkbox]) {display:flex; gap:10px; align-items:center; min-height:44px; cursor:pointer}
.asset-inventory summary {padding:11px 0; min-height:44px}
.asset-inventory ul {list-style:none; padding:0}
.asset-inventory header {display:grid; grid-template-columns:minmax(0,1fr) auto; gap:6px 12px; align-items:center; margin-bottom:16px}
.asset-inventory header>a:first-child {grid-column:1/-1; justify-self:start; font-size:.875rem}
.asset-inventory :is(.inventory-card,.inventory-count-tools) {padding:var(--pad); border:var(--line); border-radius:14px; background:var(--surface)}
.asset-inventory .inventory-card+.inventory-card {margin-top:14px}
.asset-inventory details.inventory-card {padding-block:4px}
.asset-inventory .inventory-entry {display:flex; gap:6px 16px; flex-wrap:wrap; align-items:center; justify-content:space-between; padding:14px 0; text-decoration:none}
.asset-inventory .inventory-entry strong {color:var(--fg); font-size:1rem}
.asset-inventory .inventory-entry:hover strong {text-decoration:underline}
.asset-inventory .inventory-entry b {font-size:.875rem; font-weight:600}
.asset-inventory li+li {border-top:var(--line)}
.asset-inventory [data-inventory-status] {margin-bottom:12px; font-weight:600; color:var(--accent)}
.asset-inventory [role=alert] {color:var(--danger)}
.asset-inventory :is(.inventory-setup,.inventory-review-workspace) {display:grid; gap:16px; align-items:start}
.asset-inventory .inventory-setup>.inventory-card {margin:0}
.asset-inventory [data-inventory-start] {display:grid; gap:12px}
.asset-inventory [data-inventory-start] details {border-block:var(--line)}
.asset-inventory [data-inventory-selection] {max-height:40vh; overflow:auto}
.asset-inventory [data-inventory-selection] li {padding:8px 0}
.asset-inventory [data-inventory-selection] button {margin:6px 6px 0 0}
.asset-inventory [data-inventory-search] {display:flex; align-items:end; gap:8px; margin-bottom:12px}
.asset-inventory [data-inventory-search] label {flex:1}
.asset-inventory form label:not(:has([type=checkbox])) {display:grid; gap:6px; font-weight:600}
.asset-inventory [data-inventory-choices] ul {margin-top:8px}
.asset-inventory .inventory-choices label {padding:10px 6px}
.asset-inventory .inventory-choices label:has(:checked) {background:var(--accent-weak)}
.asset-inventory .inventory-actions {display:flex; flex-wrap:wrap; gap:6px}
.asset-inventory .inventory-actions:not(:empty) {margin-top:10px}
.asset-inventory .inventory-progress {display:grid; gap:6px; font-weight:600; font-size:.875rem; font-variant-numeric:tabular-nums}
.asset-inventory progress {width:100%; height:6px; border:none; border-radius:8px; overflow:hidden; accent-color:var(--accent); background:var(--border)}
.asset-inventory progress::-webkit-progress-bar {background:var(--border)}
.asset-inventory progress::-webkit-progress-value {background:var(--accent)}
.asset-inventory .inventory-count-tools {
  position:sticky; top:0; z-index:2; display:grid; gap:8px; align-items:center; padding:10px;
  grid-template-columns:minmax(0,1fr) auto auto; box-shadow:0 3px 10px #00000008;
}
.asset-inventory .inventory-count-tools .inventory-progress {grid-column:1/-1}
.asset-inventory .inventory-count-tools input {grid-column:span 2}
.asset-inventory .inventory-count-tools [data-inventory-open-review] {grid-column:span 2}
.asset-inventory [data-inventory-no-match] {padding:20px 0}
.asset-inventory .inventory-items>li {
  display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; align-items:start; padding-block:15px;
  scroll-margin-block:12rem;
}
.asset-inventory .inventory-item-identity small {margin-top:3px}
.asset-inventory .inventory-items>li>:is(.inventory-actions,.inventory-change,.inventory-changed,label,[data-original-match]) {grid-column:1/-1; margin:0}
.asset-inventory .inventory-items>li .inventory-actions button {flex:auto}
.asset-inventory .inventory-item-state {max-width:10rem; display:grid; gap:4px; justify-items:end; font-size:.85rem}
.asset-inventory .inventory-finding {padding:3px 8px; border-radius:6px; font-size:.8125rem; font-weight:600; background:var(--surface-sunk)}
.asset-inventory [data-state=seen], .asset-inventory button[aria-pressed=true] {color:var(--accent); background:var(--accent-weak); border-color:var(--accent)}
.asset-inventory [data-state=not_found] {box-shadow:inset 0 0 0 1px var(--border-strong)}
.asset-inventory .inventory-change {display:grid; grid-template-columns:1fr 1fr; gap:10px; background:var(--surface-sunk); border-radius:8px; padding:10px}
.asset-inventory .inventory-change>div+div strong,.asset-inventory .inventory-changed {color:var(--accent)}
.asset-inventory .inventory-changed {font-weight:600; font-size:.875rem}
.asset-inventory .inventory-review-workspace,.asset-inventory .inventory-result {margin-top:16px}
.asset-inventory [data-inventory-review] {margin-bottom:12px}
.asset-inventory .inventory-group {display:flex; align-items:center; justify-content:space-between; gap:10px; padding-bottom:10px; border-bottom:var(--line)}
.asset-inventory .inventory-group span {color:var(--accent); font-variant-numeric:tabular-nums}
.asset-inventory .inventory-card .inventory-items li:last-child {padding-bottom:0}
.asset-inventory .inventory-review-panel {
  position:sticky; bottom:0; z-index:2; padding:6px 12px 12px; font-size:.875rem; box-shadow:0 -3px 16px #0000000a;
}
.asset-inventory .inventory-review-panel h2 {display:none}
.asset-inventory .inventory-review-panel .inventory-actions {display:grid; grid-template-columns:1fr 1fr; margin-top:4px}
.asset-inventory [data-inventory-tasks] ul {max-height:18vh; overflow:auto}
.asset-inventory [data-inventory-tasks] li {padding:4px 0}
.asset-inventory[data-inventory-phase] :focus-visible {outline:2px solid var(--accent); outline-offset:2px}
@container (max-width:360px) {
  .asset-inventory :is(button,select,.inventory-primary) {font-size:.8125rem; padding:6px 8px}
  .asset-inventory .inventory-count-tools {padding:8px; gap:6px}
  .asset-inventory .inventory-progress {font-size:.78rem}
  .asset-inventory .inventory-item-state {max-width:7rem}
  .asset-inventory .inventory-review-panel {padding-inline:8px}
  .asset-inventory .inventory-change {grid-template-columns:1fr}
  .asset-inventory [data-inventory-search] {display:grid}
}
@container (min-width:430px) {
  .asset-inventory .inventory-count-tools {grid-template-columns:minmax(0,1fr) auto auto auto}
  .asset-inventory .inventory-count-tools :is(input,[data-inventory-open-review]) {grid-column:auto}
}
@container (min-width:710px) {
  .asset-inventory .inventory-setup {grid-template-columns:minmax(260px,36%) minmax(0,1fr)}
  .asset-inventory .inventory-setup>section:first-child {position:sticky; top:12px}
  .asset-inventory .inventory-count-items>li {
    grid-template-columns:minmax(0,1fr) minmax(0,.9fr) minmax(16rem,auto);
    align-items:center; gap:8px 16px; padding:10px 12px;
  }
  .asset-inventory .inventory-count-items>li .inventory-actions {grid-column:3; grid-row:1; justify-content:end}
  .asset-inventory .inventory-count-items>li .inventory-actions button {flex:none}
  .asset-inventory .inventory-count-items .inventory-item-state {max-width:none; justify-items:start}
  .asset-inventory .inventory-review-workspace {grid-template-columns:minmax(0,1fr) minmax(17rem,30%); gap:22px}
  .asset-inventory .inventory-review-panel {top:12px; bottom:auto; box-shadow:none; padding:16px}
  .asset-inventory .inventory-review-panel h2 {display:block}
  .asset-inventory .inventory-review-panel .inventory-actions {grid-template-columns:1fr; margin-top:10px}
  .asset-inventory .inventory-review-panel [data-inventory-finish] {grid-row:1}
}
@container (min-width:870px) {
  .asset-inventory .inventory-count-tools {grid-template-columns:auto minmax(0,1fr) auto auto auto; gap:12px}
  .asset-inventory .inventory-count-tools .inventory-progress {grid-column:auto}
}
@media (max-height:420px) {
  .asset-inventory :is(.inventory-count-tools,.inventory-review-panel,.inventory-setup>section:first-child) {position:static}
}
`;
