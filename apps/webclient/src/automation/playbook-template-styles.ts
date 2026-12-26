export const TEMPLATE_STYLES = `
.automation-flow .pt-panel {margin:14px 0;background:var(--af-wash)}
.automation-flow .pt-panel p {white-space:pre-line}
.automation-flow .pt-panel ul {padding-left:20px}
.automation-flow .pt-panel li+li {margin-top:8px}
.automation-flow .pt-fields {width:100%}
.automation-flow .pt-fields label {gap:6px;font-size:13px;font-weight:600}
.automation-flow .pt-fields :is(input:not([type=checkbox]),select,textarea) {
 width:100%;max-width:100%;color:var(--fg);font:inherit;font-size:14px;font-weight:400;background:var(--surface);
 border:1px solid var(--af-line);border-radius:8px;padding:10px}
.automation-flow .pt-fields fieldset {margin:0;border:1px solid var(--border);border-radius:10px;padding:12px}
.automation-flow .pt-fields legend,.automation-flow .pt-fields summary {font-weight:650}
.automation-flow .pt-fields summary {cursor:pointer;margin-bottom:9px}
.automation-flow .pt-fields .pt-check {display:flex;align-items:center;gap:9px;font-weight:450}
.automation-flow .pt-check input {accent-color:var(--accent);width:17px;height:17px;flex:none;margin:0}
.automation-flow .pt-fields p {font-size:13px;color:var(--af-muted)}
.automation-flow .pt-fields .af-pair {display:grid;gap:10px;margin-bottom:10px}
.automation-flow .pt-badge {background:var(--af-soft);border-radius:18px;padding:4px 10px;color:var(--accent);font-size:12px;font-weight:600}
.automation-flow .pt-note {padding:12px;background:var(--surface);border-radius:8px;max-height:240px;overflow:auto}
.automation-flow .pt-info {color:var(--af-muted);font-size:13px}
@container (max-width:760px) {
 .automation-flow .pt-fields :is(input:not([type=checkbox]),select,textarea) {font-size:16px}
 .automation-flow .pt-panel {padding:14px}
}

.automation-flow.pt-page :is(button[data-template],.pt-more summary) {
  display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:42px;line-height:1.35}
.automation-flow.pt-page [hidden] {display:none!important}
.pt-page svg {flex:none}
.pt-page :is(h1,h2,[role=status],[role=alert])[tabindex="-1"]:focus {outline:none}
.pt-page .pt-title,.pt-page .pt-filter,.pt-page .pt-tools {
  display:flex;align-items:center;flex-wrap:wrap;gap:12px;justify-content:space-between}
.pt-page .pt-title {margin:12px 0 22px}
.pt-page .pt-modes,.pt-page .pt-categories,.pt-page .pt-tools>div {display:flex;flex-wrap:wrap;gap:8px}
.pt-page .pt-modes button {font-size:13px}
.pt-page .pt-modes button[aria-pressed=true] {background:var(--af-soft);border-color:var(--accent);color:var(--accent)}
.pt-page .pt-filter label {display:flex;align-items:center;gap:10px;border:1px solid var(--af-line);
  border-radius:11px;color:var(--af-muted);padding:0 14px;flex:1}
.pt-page .pt-filter label:focus-within {outline:2px solid var(--accent)}
.pt-page .pt-filter input {font:inherit;min-height:44px;flex:1;width:100%;border:none;background:transparent;color:var(--fg);outline:none}
.pt-page .pt-filter button {color:var(--af-muted);font-size:13px}
.pt-page .pt-offline {margin-top:10px}
.pt-page .pt-categories {margin:14px 0 16px;border-bottom:1px solid var(--border);gap:4px}
.pt-page .pt-categories button {padding:9px 12px;border:none;border-radius:0;border-bottom:3px solid transparent;
  background:none;color:var(--af-muted);font-size:14px}
.pt-page .pt-categories button span {background:var(--af-wash);border-radius:12px;padding:2px 8px;font-size:12px;font-variant-numeric:tabular-nums}
.pt-page .pt-categories button[aria-pressed=true],.pt-page .pt-categories button:hover {color:var(--accent);border-color:var(--accent)}
.pt-page .pt-categories button[aria-pressed=true] span {background:var(--af-soft)}
.pt-page .pt-results {display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);
  gap:clamp(16px,2vw,30px);align-items:start}
.pt-page .pt-results>ul {list-style:none;padding:0;display:grid;gap:8px}
.pt-page .af-empty {grid-column:1/-1}
.pt-page .pt-item {display:flex;align-items:center;border-radius:13px;border:1px solid var(--border)}
.pt-page .pt-item[data-current=true] {border-color:var(--accent);background:var(--af-soft)}
.pt-page .pt-item:hover {border-color:var(--accent)}
.pt-page .pt-item button {background:transparent;border:none;color:var(--af-muted)}
.pt-page .pt-item button[data-template^="delete:"] {width:42px;flex:none;margin-right:5px}
.pt-page .pt-item button[data-template^="delete:"]:hover {color:var(--danger);background:var(--af-wash)}
.automation-flow .pt-item button.pt-open[data-template] {display:grid;grid-template-columns:auto 1fr auto;flex:1;
  text-align:left;gap:14px;padding:15px 16px;align-self:stretch}
.pt-page .pt-copy {display:grid;gap:4px;line-height:1.45;font-weight:400;font-size:13px}
.pt-page .pt-copy strong {font-size:15px;letter-spacing:-.015em;color:var(--fg)}
.pt-page .pt-go {display:flex;align-items:center;font-size:12px;color:var(--accent);gap:4px}
.pt-page .pt-icon {width:39px;height:39px;display:grid;place-items:center;flex:none;border-radius:11px;
  color:var(--accent);background:color-mix(in srgb,currentColor 10%,var(--surface))}
.pt-page [data-job=booking],.pt-page [data-job=tenant],.pt-page [data-job=outreach] {color:color-mix(in srgb,#108871 85%,var(--fg))}
.pt-page [data-job=sales],.pt-page [data-job=hiring],.pt-page [data-job=invoices] {color:color-mix(in srgb,#8462cf 85%,var(--fg))}
.pt-page .pt-results aside {position:sticky;top:16px;max-height:calc(100dvh - 130px);overflow:auto}
.pt-page .pt-overview {display:grid;gap:16px;padding:clamp(18px,2vw,28px);border-radius:18px;border:1px solid var(--border);
  background:linear-gradient(155deg,var(--af-soft),var(--surface) 68%)}
.pt-page .pt-overview .af-row>div {flex:1}
.pt-page .pt-overview h2 {font-size:22px;margin-top:3px}
.pt-page .pt-overview small {font-size:11px;color:var(--accent);text-transform:uppercase;letter-spacing:.07em}
.pt-page .pt-overview li {display:flex;align-items:center;gap:12px;font-weight:550;position:relative;padding:7px 0}
.pt-page .pt-overview li span {display:grid;place-items:center;flex:none;border:1px solid var(--af-line);
  width:28px;height:28px;border-radius:50%;color:var(--accent);background:var(--surface);font-size:12px}
.pt-page .pt-overview li+li:before {content:"";position:absolute;top:-7px;left:14px;height:14px;border-left:1px solid var(--af-line)}
.pt-page :is(.pt-panel,.pt-fields,.pt-fields fieldset,.pt-fields label) {display:grid;gap:12px}
.pt-page .pt-panel {padding:clamp(14px,2vw,22px);border-radius:15px;border:1px solid var(--border)}
.pt-page :is(.pt-panel,.pt-next).pt-alert {border-left:4px solid var(--danger,#be2525)}
.pt-page>.pt-fields,.pt-page>.pt-review {max-width:740px;margin:22px auto}
.pt-page .pt-fields label {gap:6px;grid-template-columns:minmax(0,1fr)}
.pt-page .pt-fields :is(input,select,textarea) {text-overflow:ellipsis}
.pt-page .pt-fields textarea {resize:vertical}
.pt-page .pt-fields label:has(select) {overflow:clip}
.pt-page .pt-tools {margin:14px 0;gap:10px}
.pt-page .pt-tools .pt-save {align-items:center;font-size:13px}
.pt-page .pt-save strong {display:block;color:var(--fg)}
.pt-page .pt-more {font-size:13px}
.pt-page .pt-more summary {cursor:pointer;font-weight:600;color:var(--accent);padding:4px 8px}
.pt-page .pt-more[open] {flex-basis:100%}
.pt-page .pt-next {border:1px solid var(--border);background:var(--af-wash);border-radius:14px;padding:14px 16px;
  display:grid;gap:10px;margin:14px 0 20px}
.pt-page .pt-next button {text-align:left;font-size:13px;color:var(--accent)}
.pt-page .pt-next .af-row {gap:7px}
.pt-page .pt-next button:first-child {border-color:var(--accent);background:var(--af-soft)}
.pt-page .pt-next a {display:inline-flex;align-items:center;min-height:42px}
.pt-page .pt-toolbar {padding-bottom:14px;border-bottom:1px solid var(--border);margin-bottom:18px}
.pt-page .pt-toolbar a {min-height:36px;display:inline-flex;align-items:center}
.pt-page .pt-review li {line-height:1.55}
.pt-page .pt-review .af-row {padding-top:10px;border-top:1px solid var(--border)}
.pt-page .pt-review p {font-weight:550}
@container (width < 820px) {
  .pt-page .pt-results {display:block}
  .pt-page .pt-results aside {display:none}
  .pt-page .pt-item[data-current=true] {background:none;border-color:var(--border)}
  .pt-page .pt-go span {display:none}
  .pt-page .pt-modes {gap:6px}
  .pt-page .pt-modes button {flex:1;padding:7px 8px}
  .pt-page .pt-filter input {font-size:16px}
}
@container (width < 540px) {
  .pt-page .pt-title {margin:6px 0 12px}
  .pt-page .pt-modes,.pt-page .pt-categories {display:grid;grid-template-columns:repeat(3,1fr);width:100%}
  .pt-page .pt-modes button[data-template] {flex-direction:column;gap:4px;font-size:12px;line-height:1.25}
  .pt-page .pt-categories button[data-template] {padding:6px 1px;gap:4px;font-size:13px}
  .pt-page .pt-categories button span {padding:2px 5px}
  .pt-page .pt-filter {gap:6px}
  .pt-page .pt-filter label {padding:0 10px;gap:6px}
  .pt-page .pt-filter button[data-template] {font-size:0;padding:10px;gap:0}
  .automation-flow .pt-item button.pt-open[data-template] {gap:9px;padding:12px 9px}
  .pt-page .pt-icon {width:32px;height:32px;border-radius:9px}
  .pt-page .pt-saved .pt-go {display:none}
  .pt-page .pt-next {padding:12px}
  .pt-page .pt-next button {flex:auto}
  .pt-page .pt-tools .pt-save {flex-basis:100%;justify-content:space-between}
  .pt-page .pt-tools .pt-commands {flex:1}
  .pt-page .pt-commands button {flex:auto}
  .pt-page .pt-review button {flex:auto}
  .pt-page .pt-toolbar {padding-bottom:6px;margin-bottom:10px}
}
@container (width < 330px) {
  .pt-page .pt-categories button[data-template] {flex-direction:column}
  .pt-page .pt-saved .pt-icon {display:none}
  .automation-flow .pt-saved button.pt-open[data-template] {grid-template-columns:1fr}
  .pt-page .pt-tools {gap:5px}
  .pt-page .pt-tools .pt-commands {flex-basis:100%}
  .pt-page .pt-tools .pt-commands button {padding:6px}
  .pt-page .pt-tools .pt-more summary {padding-left:0}
}
`;
