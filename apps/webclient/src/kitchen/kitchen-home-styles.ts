/** Only the home owns the start links. Editors keep the shared Kitchen tabs. */
const home = '[data-recued-kitchen-home]';
export const kitchenHomeStyles = `
[data-recued-kitchen-route]:has(${home}) > [data-recued-kitchen-route-tabs] { display:none }
${home} {
  container: kitchen-home / inline-size;
  box-sizing:border-box;
  max-width:1080px;
  margin:0 auto;
  padding:clamp(10px,2vw,24px);
  color:var(--fg);
  font-size:14px;
  line-height:1.4;
  overflow-wrap:anywhere;
}
${home} * { box-sizing:border-box; min-width:0 }
${home} [hidden] { display:none !important }
${home} :is(h1,h2,p,ul) { margin:0 }
${home} h1 { font-size:24px; font-weight:720; letter-spacing:-.035em; color:var(--fg-strong) }
${home} h2 { font-size:17px; font-weight:680; letter-spacing:-.015em; color:var(--fg-strong) }
${home} a { text-decoration:none; color:var(--accent) }
${home} :is(a,button,input,select):focus-visible { outline:2px solid var(--accent); outline-offset:1px }
${home} :is(button,input,select) {
  min-height:44px; border-radius:8px; font:inherit; font-size:13px; color:inherit;
  padding:0 12px; background:var(--surface); border:1px solid var(--border);
}
${home} button { cursor:pointer; font-weight:600 }
${home} :is(button:disabled,[aria-disabled=true]) { cursor:default; opacity:.65 }
${home} :is(.kh-head,.kh-saved,.kh-create,.kh-heading,.kh-info,.kh-notice,.kh-title,.kh-icon,.kh-kinds,.kh-type,.kh-arrow) {
  display:flex; align-items:center; gap:8px;
}
${home} .kh-head { gap:24px; margin-bottom:18px }
${home} .kh-saved { font-size:13px; gap:14px; color:var(--fg-muted) }
${home} .kh-saved a { display:flex; align-items:center; justify-content:center; min-width:44px; min-height:44px; font-weight:600 }
${home} .kh-create { margin-left:auto }
${home} .kh-create a {
  display:inline-flex; align-items:center; justify-content:center; gap:6px;
  min-height:44px; padding:0 14px; border-radius:9px; font-size:14px; font-weight:620;
  border:1px solid var(--border); background:var(--surface); color:var(--fg);
}
${home} .kh-create a:first-child { background:var(--accent); border-color:var(--accent); color:var(--on-accent) }
${home} .kh-create a:hover { filter:brightness(.94) }
${home} .kh-panel {
  --gutter:18px;
  background:var(--surface); border:1px solid var(--border); border-radius:14px;
  box-shadow:0 2px 4px rgb(0 0 0 / .025); padding-block:4px;
}
${home} .kh-heading { padding:2px var(--gutter) 2px; padding-right:8px }
${home} .kh-count { color:var(--fg-muted); font-size:13px; font-variant-numeric:tabular-nums }
${home} .kh-heading .kh-icon { margin-left:auto }
${home} .kh-icon { justify-content:center; width:44px; height:44px; color:var(--fg-muted); border:0; background:none; padding:0 }
${home} .kh-icon span { display:none }
${home} .kh-icon:hover { color:var(--accent); background:var(--accent-weak) }
${home} .kh-remove:hover { color:var(--danger); background:var(--danger-weak) }
${home} .kh-filters { display:flex; align-items:center; gap:8px; padding:2px var(--gutter) 12px }
${home} .kh-filters input { width:0; flex:1 1 auto; font-size:14px }
${home} select { max-width:25%; text-overflow:ellipsis; cursor:pointer }
${home} .kh-kinds { gap:0; background:var(--surface-subtle); border-radius:9px }
${home} .kh-kinds button { background:none; border-color:transparent }
${home} .kh-filters [aria-pressed=true] { background:var(--accent-weak); color:var(--accent); border-color:var(--accent) }
${home} .kh-filters button:hover { color:var(--accent) }
${home} :is(.kh-info,.kh-notice,.kh-messages) { padding:6px var(--gutter); font-size:13px; flex-wrap:wrap; color:var(--fg-muted) }
${home} .kh-info { justify-content:space-between }
${home} .kh-info:has([hidden]) { padding-bottom:20px }
${home} .kh-notice span { flex:1 1 14em }
${home} .kh-messages { color:var(--fg); background:var(--accent-weak) }
${home} .kh-messages a { font-weight:600; text-decoration:underline }
${home} .kh-text { background:none; color:var(--accent); border:0; padding:0 }
${home} :is(.kh-text,.kh-saved a):hover { text-decoration:underline }
${home} .kh-older { margin:0 var(--gutter) 12px; color:var(--accent); max-width:calc(100% - 2 * var(--gutter)) }
${home} .kh-list { list-style:none; padding:0 }
${home} .kh-row { display:flex; align-items:center; border-top:1px solid var(--border); padding-right:8px }
${home} .kh-open {
  flex:1; display:grid; grid-template-columns:auto minmax(0,1fr) auto auto; align-items:center;
  gap:12px; padding:9px 12px 9px var(--gutter); color:var(--fg);
}
${home} .kh-open:focus-visible { outline-offset:-2px; border-radius:8px }
${home} .kh-open[href]:hover { background:var(--surface-subtle) }
${home} :is(.kh-open[href]:hover,.kh-open:focus-visible) strong { color:var(--accent); text-decoration:underline }
${home} .kh-type { width:34px; height:34px; justify-content:center; background:var(--accent-weak); color:var(--accent); border-radius:9px }
${home} .kh-pack { color:var(--fg); background:var(--surface-subtle); border:1px solid var(--border) }
${home} .kh-details { display:grid; gap:2px }
${home} .kh-title { flex-wrap:wrap; row-gap:1px }
${home} strong { font-weight:640; font-size:15px; color:var(--fg-strong) }
${home} :is(.kh-meta,.kh-kind,.kh-arrow) { color:var(--fg-muted); font-size:13px }
${home} .kh-kind { font-size:12px }
${home} .kh-condition { font-size:13px; font-weight:520; color:var(--fg-muted) }
${home} .kh-problem { color:var(--danger) }
@container kitchen-home (min-width:890px) {
  ${home} .kh-toolbar:has(.kh-filters:not([hidden])) {
    display:flex; align-items:center; gap:14px; padding:9px var(--gutter);
  }
  ${home} .kh-toolbar:has(.kh-filters:not([hidden])) .kh-heading { padding:0 }
  ${home} .kh-filters { padding:0; flex:1 }
}
@container kitchen-home (max-width:720px) {
  ${home} .kh-filters { flex-wrap:wrap }
  ${home} .kh-filters input { flex-basis:50%; font-size:16px }
  ${home} select { max-width:46% }
  ${home} .kh-kinds { flex:1 0 50% }
  ${home} .kh-kinds button { flex:1; padding:0 6px }
}
@container kitchen-home (max-width:610px) {
  ${home} .kh-head { flex-wrap:wrap; gap:6px; margin-bottom:12px }
  ${home} h1 { font-size:21px }
  ${home} .kh-saved { margin-left:auto; gap:10px }
  ${home} .kh-create { width:100% }
  ${home} .kh-create a { flex:1; padding:0 4px; font-size:13px }
  ${home} .kh-panel { --gutter:12px }
  ${home} .kh-row { padding-right:2px }
  ${home} .kh-heading { padding-right:2px }
  ${home} .kh-open { grid-template-columns:auto minmax(0,1fr); gap:2px 10px; padding:10px 0 10px var(--gutter) }
  ${home} .kh-arrow { display:none }
  ${home} .kh-open[href] strong { color:var(--accent) }
  ${home} .kh-type { align-self:start; grid-row:1/3; margin-top:2px }
  ${home} .kh-condition { grid-column:2 }
  ${home} .kh-fixes { padding:0 8px }
  ${home} .kh-info { padding-block:0 }
}
@container kitchen-home (max-width:400px) {
  ${home} .kh-type { display:none }
  ${home} .kh-open { grid-template-columns:minmax(0,1fr) }
  ${home} .kh-condition { grid-column:1 }
  ${home} .kh-filters { gap:6px }
  ${home} :is(input,select) { padding:0 6px }
}
@container kitchen-home (max-width:330px) {
  ${home} .kh-panel { --gutter:8px }
  ${home} .kh-saved span, ${home} .kh-create svg { display:none }
  ${home} .kh-filters button { padding:0 3px; font-size:12px }
  ${home} .kh-filters input { flex-basis:100% }
  ${home} .kh-kinds { order:1; flex-basis:100% }
  ${home} select { max-width:58%; flex:1 }
  ${home} .kh-fixes { flex:1 }
}
`;
