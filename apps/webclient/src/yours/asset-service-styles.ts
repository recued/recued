export const ASSET_SERVICE_STYLES = `
[data-recued-yours] [data-yours-service-workspace] {display:grid;gap:16px;align-items:start;min-width:0}
[data-recued-yours] [data-yours-service-workspace] h4 {margin:0;font-size:15px}
[data-recued-yours] [data-yours-service-plan] {
 display:grid;gap:14px;min-width:0;padding:16px 18px;border:1px solid var(--border);
 border-radius:var(--wc-radius-lg,14px);background:var(--surface-sunk)
}
[data-recued-yours] :is([data-yours-service-due],[data-yours-service-booking],[data-yours-service-totals]) {display:grid;gap:6px;min-width:0;font-size:14px}
[data-recued-yours] [data-yours-service-due]+:is([data-yours-service-due],[data-yours-service-totals]),
[data-recued-yours] [data-yours-service-booking] {border-top:1px solid var(--border);padding-top:12px}
[data-recued-yours] :is(.yours-service-due-date,[data-yours-service-totals]>p:first-child:has(strong)) {font-size:13px;font-weight:550;color:var(--fg-muted)}
[data-recued-yours] :is(.yours-service-due-date time,[data-yours-service-totals] strong) {
 display:block;font-size:20px;font-weight:650;color:var(--fg);letter-spacing:-.025em;line-height:1.35;margin-top:2px
}
[data-recued-yours] [data-yours-service-booking] .yours-actions {margin-top:3px}
[data-recued-yours] [data-yours-service-visits] {display:grid;gap:10px;min-width:0}
[data-recued-yours] [data-yours-service-visits]>button {justify-self:start}
[data-recued-yours] [data-yours-service-visits-header] {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;min-width:0}
[data-recued-yours] .yours-service-work {white-space:pre-wrap;overflow-wrap:anywhere}
[data-recued-yours] :is(.yours-service-odometer,.yours-service-cost,[data-yours-service-totals],.yours-service-comparison) {font-variant-numeric:tabular-nums}
[data-recued-yours] .yours-service-visit-actions {display:grid;gap:4px;min-width:0}
[data-recued-yours] .yours-service-visit-actions small {overflow-wrap:anywhere}
[data-recued-yours] .yours-card[data-yours-service-visit] {gap:8px;padding:14px 16px;scroll-margin-block:10px}
[data-recued-yours] [data-yours-service-visit]>h3 {display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap}
[data-recued-yours] .yours-card[data-yours-saved-visit] {border-color:var(--accent);box-shadow:inset 3px 0 0 var(--accent)}
[data-recued-yours] .yours-service-tag {font-size:12px;letter-spacing:0;background:var(--accent-weak);color:var(--accent);border-radius:6px;padding:3px 7px}
[data-recued-yours] [data-yours-service-visit]>details {font-size:14px;overflow-wrap:anywhere}
[data-recued-yours] [data-yours-service-visit]>details>summary {color:var(--accent);font-weight:550;padding-block:8px}
@media (min-width:960px) {
 [data-recued-yours] [data-yours-service-workspace]:has([data-yours-service-plan]:not([hidden])) {grid-template-columns:minmax(15rem,1fr) minmax(0,2.25fr);gap:22px}
 [data-recued-yours] [data-yours-service-workspace]>[data-yours-service-plan] {grid-column:1;grid-row:1}
 [data-recued-yours] .yours-card[data-yours-service-visit] {
  display:grid;grid-template-columns:minmax(0,1fr) minmax(145px,auto);align-items:center;gap:6px 14px
 }
 [data-recued-yours] [data-yours-service-visit]>* {grid-column:1;min-width:0}
 [data-recued-yours] [data-yours-service-visit]>.yours-service-visit-actions {grid-column:2;grid-row:1/span 2;max-width:260px;justify-self:end}
 [data-recued-yours] [data-yours-service-visit]>details {grid-column:1/-1}
 [data-recued-yours] [data-yours-service-visit] :is(.yours-service-odometer,.yours-service-cost) {font-size:14px}
}
[data-recued-yours] .yours-editor[data-yours-service-editor] {
 max-width:720px;align-items:start;grid-template-columns:minmax(0,1fr);gap:16px;padding:22px 24px 0
}
[data-recued-yours] [data-yours-service-editor] :is(input,select,textarea) {min-width:0;max-width:100%;min-height:44px;scroll-margin-block:68px}
[data-recued-yours] [data-yours-service-editor] textarea {min-height:88px}
[data-recued-yours] .yours-service-fields {display:grid;gap:14px;min-width:0}
[data-recued-yours] .yours-service-pair {display:grid;grid-template-columns:minmax(0,1.5fr) minmax(112px,1fr);gap:12px;align-items:start}
[data-recued-yours] .yours-service-receipt {display:grid;gap:7px;min-width:0;overflow-wrap:anywhere;font-size:14px}
[data-recued-yours] .yours-service-receipt:empty {display:none}
[data-recued-yours] .yours-service-receipt .yours-actions {border:0;padding:0}
[data-recued-yours] [data-yours-service-editor]>[data-yours-editor-actions] {padding-block:12px}
[data-recued-yours] [data-yours-service-editor]:has(:is(.yours-service-review:not([hidden]),.yours-field-error,[data-yours-form-error]:not(:empty)))>[data-yours-editor-actions] {
 position:static;box-shadow:none
}
[data-recued-yours] :is(.yours-service-recovery,.yours-service-review) {
 display:grid;min-width:0;gap:10px;scroll-margin-block:14px;padding:16px;background:var(--surface-sunk);
 border-radius:var(--wc-radius-lg,14px);font-size:14px;line-height:1.45;overflow-wrap:anywhere
}
[data-recued-yours] .yours-service-recovery {border-inline-start:3px solid var(--accent)}
[data-recued-yours] .yours-service-recovery button {justify-self:start}
[data-recued-yours] [data-yours-service-editor] h3 {font-size:18px;letter-spacing:-.02em}
[data-recued-yours] dl.yours-service-comparison {display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin:0;min-width:0}
[data-recued-yours] .yours-service-columns {display:grid;grid-template-columns:1fr 1fr;gap:36px;font-size:13px;font-weight:600;color:var(--fg-muted)}
[data-recued-yours] .yours-service-comparison>div {display:grid;gap:3px;border-top:1px solid var(--border);padding-top:8px;min-width:0}
[data-recued-yours] .yours-service-comparison dt {font-size:13px;color:var(--fg-muted);font-weight:550}
[data-recued-yours] .yours-service-comparison dd {display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:baseline;gap:12px;white-space:pre-wrap;margin:0}
[data-recued-yours] .yours-service-comparison strong {color:var(--accent)}
[data-recued-yours] .yours-service-arrow {color:var(--fg-muted)}
@media (min-width:640px) {
 [data-recued-yours] .yours-service-comparison>div {grid-template-columns:minmax(0,30%) minmax(0,1fr);align-items:baseline;gap:12px}
 [data-recued-yours] .yours-service-columns {margin-inline-start:calc(30% + 12px)}
}
@media (max-width:600px) {
 [data-recued-yours] .yours-editor[data-yours-service-editor] {padding:16px 16px 0;gap:14px}
 [data-recued-yours] [data-yours-service-plan] {padding:12px 14px;gap:10px}
 [data-recued-yours] :is(.yours-service-due-date time,[data-yours-service-totals] strong) {font-size:17px}
 [data-recued-yours] :is(.yours-service-recovery,.yours-service-review) {padding:12px}
 [data-recued-yours] .yours-service-comparison dd {gap:6px}
}
@media (max-width:365px) {
 [data-recued-yours] .yours-service-pair {grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] .yours-editor[data-yours-service-editor] {padding-inline:12px}
 [data-recued-yours] .yours-service-comparison dd {font-size:13px}
}
`;
