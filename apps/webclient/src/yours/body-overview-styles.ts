export const BODY_OVERVIEW_STYLES = `
[data-recued-yours][data-yours-body-page] {padding-top:6px}
[data-yours-body-page] .yours-masthead {margin:0}
[data-yours-body-page]>.yours-navigation {margin-bottom:8px}
[data-yours-body-page]>.yours-content {gap:8px}
[data-yours-body-page] .yours-asset-header {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 12px}
[data-yours-body-page] .yours-asset-header .yours-page-title {display:flex;flex-wrap:wrap;align-items:center;gap:2px 12px;min-width:0}
[data-yours-body-page] .yours-page-title>h2 {flex-basis:100%}
[data-yours-body-page] .yours-page-title>:is(p,.yours-asset-identity) {margin:0}
[data-yours-body-page] .yours-body-access {display:flex;gap:6px;align-items:center;justify-content:end;flex-wrap:wrap;grid-column:1/-1}
[data-yours-body-page] .yours-body-access button {font-size:13px;padding-inline:10px}
[data-yours-body-page] .yours-body-access [data-yours-focus="body-access"] {color:var(--accent);border-color:transparent;background:transparent}
[data-yours-body-page] [data-yours-body-readings] {container:body-overview / inline-size;min-width:0;gap:10px;border-top:0;padding-top:0}
[data-recued-yours] .yours-body-heading,[data-recued-yours] .yours-body-setup {display:flex;align-items:center;justify-content:space-between;gap:6px 12px;flex-wrap:wrap}
[data-recued-yours] .yours-body-overview {display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:10px;min-width:0}
[data-recued-yours] .yours-body-list {display:flex;align-items:stretch;gap:4px;overflow-x:auto;overscroll-behavior-inline:contain;scrollbar-width:thin;min-width:0;padding:3px}
[data-recued-yours] .yours-body-list button {display:grid;flex:none;align-content:center;gap:1px 12px;min-width:100px;max-width:210px;white-space:normal;overflow-wrap:anywhere;text-align:left;background:var(--surface-sunk);border:1px solid transparent;padding:7px 12px;line-height:1.35}
[data-recued-yours] .yours-body-list button[aria-pressed=true] {border-color:var(--accent);background:color-mix(in srgb,var(--accent) 9%,var(--surface))}
[data-recued-yours] .yours-body-list button:hover {border-color:var(--accent)}
[data-recued-yours] .yours-body-list span {font-size:13px;font-weight:500}
[data-recued-yours] .yours-body-list strong {font-size:15px;font-variant-numeric:tabular-nums}
[data-recued-yours] .yours-body-list small {font-size:12px;color:var(--accent);grid-column:1/-1}
[data-recued-yours] .yours-body-detail {min-width:0}
[data-recued-yours] [data-yours-body-reading] {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px 14px;align-items:center;border:1px solid var(--border);background:var(--surface);border-radius:var(--wc-radius-lg,14px);padding:14px 18px;line-height:1.45}
[data-recued-yours] [data-yours-body-reading]>:not(h3,.yours-reading-value) {grid-column:1/-1;min-width:0}
[data-recued-yours] [data-yours-body-reading]>h3 {font-size:19px}
[data-recued-yours] [data-yours-body-reading]>.yours-reading-value {font-size:26px;letter-spacing:-.03em;font-weight:650;line-height:1.25;text-align:end}
[data-recued-yours] [data-yours-body-reading] .yours-reading-origin {display:block;letter-spacing:0}
[data-recued-yours] [data-yours-body-reading] :is(.yours-reading-goal,.yours-reading-range) {font-size:14px;margin-top:0;border-top:1px solid var(--border);padding-top:8px}
[data-recued-yours] [data-yours-body-reading]>.yours-reading-goal a {white-space:nowrap;font-weight:550}
[data-recued-yours] [data-yours-body-reading] [data-yours-range-due] {display:flex;justify-content:space-between;gap:8px;align-items:center;color:var(--fg);background:var(--surface-sunk);padding:6px 8px 6px 12px;border-radius:10px;font-size:13px}
[data-recued-yours] [data-yours-range-due] button {flex:none;border-color:var(--accent);color:var(--accent);font-weight:600}
[data-recued-yours] .yours-body-origin {display:flex;flex-wrap:wrap;gap:0 14px;align-items:center;color:var(--fg-muted);font-size:12px}
[data-recued-yours] .yours-body-origin small {font-size:inherit}
[data-recued-yours] .yours-body-origin>.yours-source {margin:0}
[data-recued-yours] .yours-body-origin>.yours-source[open] {width:100%}
[data-recued-yours] [data-yours-body-reading]>.yours-disclosure {padding:0;font-size:13px}
[data-recued-yours] [data-yours-body-reading]>.yours-disclosure>summary {font-size:13px}
[data-recued-yours] .yours-body-setup {border-top:1px solid var(--border);padding-top:12px}
[data-recued-yours] .yours-body-setup p {flex-basis:100%;font-size:13px}
[data-recued-yours] [data-yours-body-review] {display:grid;color:var(--fg);gap:8px;justify-items:start;grid-column:1/-1;padding:12px 14px;border-inline-start:3px solid var(--accent);background:var(--surface-sunk)}
@container body-overview (min-width:720px) {
  [data-recued-yours] .yours-body-overview:has(.yours-body-list:not([hidden])) {grid-template-columns:minmax(220px, .85fr) minmax(0,2fr);gap:16px}
  [data-recued-yours] .yours-body-list {flex-direction:column;max-height:540px;overflow-y:auto}
  [data-recued-yours] .yours-body-list button {width:100%;max-width:none;grid-template-columns:minmax(0,1fr) auto;align-items:center;min-height:54px;padding:10px 14px}
  [data-recued-yours] .yours-body-list button[aria-pressed=true] {box-shadow:inset 3px 0 var(--accent)}
  [data-recued-yours] [data-yours-body-reading] {gap:10px 16px;padding:18px 22px}
}
@media (min-width:960px) {
  [data-recued-yours][data-yours-body-page] {display:grid;grid-template-columns:auto minmax(0,1fr) auto;column-gap:24px;align-content:start}
  [data-recued-yours][data-yours-body-page]>* {grid-column:1/-1}
  [data-yours-body-page]>.yours-masthead {display:contents}
  [data-yours-body-page]>.yours-masthead>.yours-breadcrumb {grid-area:1/1}
  [data-yours-body-page]>.yours-masthead>button {grid-area:1/3;align-self:start}
  [data-yours-body-page]>.yours-navigation {grid-area:1/2;border:0}
  [data-yours-body-page] .yours-asset-header .yours-page-title {grid-row:1/span 2}
  [data-yours-body-page] .yours-body-access {grid-column:2}
}
@media (max-width:640px) {
  [data-yours-body-page] .yours-asset-header>.yours-actions {display:flex;flex-wrap:wrap}
  [data-yours-body-page] .yours-asset-header>.yours-actions .yours-menu>summary {font-size:0;gap:0}
  [data-yours-body-page] .yours-asset-header .yours-page-title {display:contents}
  [data-yours-body-page] .yours-asset-header>.yours-actions {grid-area:1/2}
  [data-yours-body-page] .yours-asset-header .yours-asset-identity {justify-content:end}
  [data-yours-body-page] .yours-asset-header p {font-size:13px}
  [data-yours-body-page] .yours-asset-header h2 {font-size:19px}
  [data-yours-body-page] .yours-asset-header {gap:0 6px}
  [data-yours-body-page] .yours-body-access {justify-content:space-between}
  [data-yours-body-page] .yours-body-access button {flex:1 1 120px;padding:4px;font-size:12px}
  [data-recued-yours] .yours-body-heading .yours-reading-actions {flex:auto}
  [data-recued-yours] .yours-body-overview {gap:6px}
  [data-recued-yours] [data-yours-body-reading] {padding:12px;gap:6px 8px}
  [data-recued-yours] [data-yours-body-reading]>.yours-actions {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch;gap:6px}
  [data-recued-yours] [data-yours-body-reading]>.yours-actions>button {padding-inline:4px;font-size:13px}
  [data-recued-yours] [data-yours-body-reading]>.yours-actions summary {justify-content:center;height:100%}
}
@media (max-width:379px) {
  [data-yours-body-page] .yours-asset-header {grid-template-columns:minmax(0,1fr)}
  [data-yours-body-page] .yours-asset-header .yours-page-title {display:flex}
  [data-yours-body-page] .yours-asset-header>.yours-actions {grid-area:auto;justify-content:start}
  [data-recued-yours] [data-yours-body-reading] [data-yours-range-due] {flex-wrap:wrap}
}
`;
