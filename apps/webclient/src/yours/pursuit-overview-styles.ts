/** The pursuit has one progress reading and two independent ways to add work. */
export const PURSUIT_OVERVIEW_STYLES = `
[data-recued-yours][data-yours-pursuit-page] {padding-top:10px}
[data-recued-yours][data-yours-pursuit-page] .yours-masthead {margin:0;gap:6px}
[data-recued-yours][data-yours-pursuit-page]>.yours-navigation {margin-bottom:10px}
[data-recued-yours][data-yours-pursuit-page]>.yours-content {gap:10px}
[data-recued-yours][data-yours-pursuit-page] .yours-asset-header {gap:6px 12px}
[data-recued-yours] [data-yours-pursuit-work] {display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-items:start;min-width:0}
[data-recued-yours] [data-yours-pursuit-work]>.yours-section {min-width:0;gap:10px;padding-top:14px}
[data-recued-yours] [data-yours-pursuit-work]>[data-yours-pursuit-facts] {
  grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr);align-items:start;
  padding:14px 16px 6px;gap:8px 20px;background:var(--surface-sunk);border:0;border-radius:var(--wc-radius-lg,14px)
}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-facts]>h3 {display:none}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-facts]>.yours-actions {grid-column:1/-1;margin:0}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-facts]>.yours-facts {
  display:grid;grid-template-columns:repeat(auto-fit,minmax(min(144px,100%),1fr));gap:8px 16px
}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-facts]>.yours-facts>.yours-fact {
  grid-template-columns:minmax(0,1fr);gap:3px;align-content:start;padding:0;border:0;line-height:1.4
}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-facts]>.yours-facts dt {padding:0}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-details] {grid-column:1/-1;min-width:0;padding:0;border-top:1px solid var(--border)}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-details]>summary {min-height:40px;align-content:center;padding:6px 0;font-size:13px}
[data-recued-yours] [data-yours-pursuit-work] .yours-progress-source {display:grid;justify-items:start;gap:6px;padding:10px 0}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-progress] {
  display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 8px;
  border:0;border-radius:0;min-width:0;padding:0;background:transparent
}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-progress]>h3 {grid-area:1/1;color:var(--fg-muted);font-size:13px;font-weight:500}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-progress]>.yours-reading-value {grid-area:2/1;font-size:20px;line-height:1.2;font-weight:650;letter-spacing:-.025em}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-progress]>.yours-actions {grid-area:1/2/3/3;margin:0;justify-self:end;gap:4px}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-progress]>:not(h3,.yours-reading-value,.yours-actions) {grid-column:1/-1;min-width:0}
[data-recued-yours] [data-yours-pursuit-work] progress {width:100%;height:7px;appearance:none;accent-color:var(--accent);background:var(--border);border:none;border-radius:9px;overflow:hidden;margin:6px 0 2px}
[data-recued-yours] [data-yours-pursuit-work] progress::-webkit-progress-bar {background:var(--border)}
[data-recued-yours] [data-yours-pursuit-work] progress::-webkit-progress-value {background:var(--accent);border-radius:9px}
[data-recued-yours] [data-yours-pursuit-work] progress::-moz-progress-bar {background:var(--accent)}
[data-recued-yours] [data-yours-pursuit-work] :is([data-yours-pursuit-tasks],[data-yours-pursuit-path]) {container-type:inline-size}
[data-recued-yours] [data-yours-pursuit-work] :is(.yours-pursuit-tasks,.yours-pursuit-path) {display:grid;gap:2px;list-style:none;margin:0;padding:0}
[data-recued-yours] [data-yours-pursuit-work] :is(.yours-pursuit-tasks,.yours-pursuit-path)>li {
  display:flex;align-items:center;min-height:44px;gap:2px 6px;flex-wrap:wrap;min-width:0
}
[data-recued-yours] [data-yours-pursuit-work] li+li {border-top:1px solid var(--border);padding-top:4px}
[data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-path>li>a {display:flex;max-width:100%;align-items:center;min-height:44px;font-weight:550;min-width:0}
[data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-path>li[data-next] {padding-inline-start:10px;border-inline-start:3px solid var(--accent)}
[data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-tasks>li>span:first-child {flex:1 1 30%;min-width:0}
[data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-tasks>li>button {margin-inline-start:auto;flex:none}
[data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-tasks>li[data-saved] {font-weight:600}
[data-recued-yours] [data-yours-pursuit-work] :is(.yours-pursuit-milestone-add,.yours-pursuit-task-add) {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center}
[data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-milestone-add {grid-template-columns:minmax(0,1fr) minmax(145px,auto) auto}
[data-recued-yours] [data-yours-pursuit-work] :is(.yours-pursuit-milestone-add,.yours-pursuit-task-add) :is(input,button) {font-size:14px;min-height:44px;min-width:0;padding-inline:10px}
[data-recued-yours] [data-yours-pursuit-work] :is(.yours-pursuit-milestone-add,.yours-pursuit-task-add) input[type=date] {max-width:100%}
[data-recued-yours] [data-yours-pursuit-work] :is(.yours-pursuit-milestone-add,.yours-pursuit-task-add) :is(.yours-quiet,.yours-pursuit-feedback) {grid-column:1/-1;justify-self:start}
[data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-feedback {font-size:13px;color:var(--accent)}
[data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-feedback[data-error] {color:var(--fg);padding-inline-start:10px;border-inline-start:3px solid var(--accent)}
[data-recued-yours] [data-yours-pursuit-work] .yours-task-pages {display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:13px}
[data-recued-yours] [data-yours-pursuit-work] .yours-task-pages span {margin-inline-end:auto;color:var(--fg-muted)}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-completed] {padding-top:0}
@container (max-width:460px) {
  [data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-milestone-add {grid-template-columns:minmax(0,1fr) auto}
  [data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-milestone-add>input:first-child {grid-column:1/-1}
}
@container (max-width:305px) {
  [data-recued-yours] [data-yours-pursuit-work] .yours-pursuit-milestone-add {grid-template-columns:minmax(0,1fr)}
}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-path]>.yours-section-heading {gap:6px;flex-wrap:wrap}
[data-recued-yours] [data-yours-pursuit-work] [data-yours-focus="pursuit-milestone-toggle"] {min-height:44px;padding:6px 10px;font-size:13px}
@media (max-width:959px) {
  [data-recued-yours] [data-yours-pursuit-path]:has([aria-expanded=false][data-yours-focus="pursuit-milestone-toggle"]) form:not(:focus-within) {display:none}
}
@media (min-width:960px) {
  [data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-path]>.yours-section-heading>.yours-actions {display:none}
  [data-recued-yours][data-yours-pursuit-page] .yours-asset-header>.yours-page-title {display:flex;align-items:center;flex-wrap:wrap;gap:4px 12px}
  [data-recued-yours][data-yours-pursuit-page] .yours-asset-header h2 {flex-basis:100%}
  [data-recued-yours][data-yours-pursuit-page] .yours-asset-header .yours-page-title>p {margin:0}
  [data-recued-yours][data-yours-pursuit-page] {display:grid;align-content:start;grid-template-columns:auto minmax(0,1fr) auto;column-gap:24px}
  [data-recued-yours][data-yours-pursuit-page]>* {grid-column:1/-1}
  [data-recued-yours][data-yours-pursuit-page]>.yours-masthead {display:contents}
  [data-recued-yours][data-yours-pursuit-page]>.yours-masthead>.yours-breadcrumb {grid-area:1/1}
  [data-recued-yours][data-yours-pursuit-page]>.yours-masthead>button {grid-area:1/3;align-self:start}
  [data-recued-yours][data-yours-pursuit-page]>.yours-navigation {grid-area:1/2;border:0}

  [data-recued-yours] [data-yours-pursuit-work]:has(>[data-yours-pursuit-tasks]):has(>[data-yours-pursuit-history],>[data-yours-pursuit-path]) {grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 24px}
  [data-recued-yours] [data-yours-pursuit-work]:has(>[data-yours-pursuit-path])>[data-yours-pursuit-history] {grid-column:1/-1}
  [data-recued-yours] [data-yours-pursuit-work]>[data-yours-pursuit-facts]:has(>[data-yours-pursuit-progress]):has(>.yours-facts:not([hidden])) {grid-template-columns:minmax(300px,1fr) minmax(0,1.15fr)}
  [data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-details]>summary {min-height:34px}
  [data-recued-yours] [data-yours-pursuit-work] [data-yours-history-task] {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;padding:12px 14px}
  [data-recued-yours] [data-yours-pursuit-work] [data-yours-history-task]>:not(.yours-event-date,.yours-event-date+.yours-muted) {grid-column:1/-1}
}
@media (max-width:640px) {
  [data-recued-yours][data-yours-pursuit-page] {padding-top:4px}
  [data-recued-yours][data-yours-pursuit-page]>.yours-content {gap:6px}
  [data-recued-yours] [data-yours-pursuit-work] {gap:10px}
  [data-recued-yours] [data-yours-pursuit-work]>.yours-section {padding-top:8px;gap:4px}
  [data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-facts]>.yours-facts dt {font-size:12px}
  [data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-facts]>.yours-facts dd {font-size:13px}
  [data-recued-yours] [data-yours-pursuit-work]>[data-yours-pursuit-facts] {padding:12px 12px 2px;gap:8px}
  [data-recued-yours] [data-yours-pursuit-work] :is(.yours-pursuit-milestone-add,.yours-pursuit-task-add) input {font-size:16px}
  [data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-details]>summary {min-height:44px}
}
@media (max-width:379px) {
  [data-recued-yours] [data-yours-pursuit-work] [data-yours-pursuit-progress]>.yours-actions {grid-area:auto/1/auto/-1;justify-self:start}
}
`;
