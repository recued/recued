/** Yours uses the shell's theme and control tokens; no separate palette. */
export const YOURS_STYLES = `
[data-recued-yours] {box-sizing:border-box;width:100%;max-width:var(--wc-content-max,1160px);margin:0 auto;padding:22px 24px 48px;color:var(--fg);overflow-wrap:anywhere;font-size:14px;line-height:1.55}
[data-recued-yours] *,[data-recued-yours] *::before,[data-recued-yours] *::after {box-sizing:border-box}
[data-recued-yours] [hidden] {display:none!important}
[data-recued-yours] :is(h1,h2,h3,h4,p) {margin:0}
[data-recued-yours] h1 {font-size:28px;letter-spacing:-.04em;line-height:1.2;font-weight:700}
[data-recued-yours] h2 {font-size:23px;letter-spacing:-.025em;line-height:1.3}
[data-recued-yours] :is(h3,h4) {font-size:15px;font-weight:650;line-height:1.4}
[data-recued-yours] a {color:var(--accent);text-underline-offset:3px}
[data-recued-yours] a:hover {text-decoration:underline}
[data-recued-yours] :is(button,input,select,textarea,summary,a):focus-visible {outline:2px solid var(--accent);outline-offset:3px}
[data-recued-yours] .yours-masthead {display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:8px}
[data-recued-yours] .yours-masthead>button {flex:none;white-space:nowrap;min-width:84px}
[data-recued-yours] .yours-masthead p {color:var(--fg-muted);margin-top:6px}
[data-recued-yours] .yours-navigation {display:flex;align-items:stretch;gap:4px;min-width:0;border-bottom:1px solid var(--border);margin-bottom:16px}
[data-recued-yours] .yours-nav {display:flex;flex:1;gap:24px;min-width:0;overflow-x:auto;overflow-y:hidden;scrollbar-width:thin}
[data-recued-yours] button.yours-nav-more {flex:none;align-self:center;padding:4px;width:44px;min-height:44px;border-color:transparent;background:transparent;color:var(--fg-muted);font-size:24px}
[data-recued-yours] .yours-nav a {flex:none;color:var(--fg-muted);text-decoration:none;white-space:nowrap;padding:12px 2px;min-height:44px;border-bottom:2px solid transparent}
[data-recued-yours] .yours-nav a[aria-current] {color:var(--accent);border-bottom-color:var(--accent);font-weight:650}
[data-recued-yours] .yours-content {display:flex;flex-direction:column;gap:16px;min-width:0}
[data-recued-yours] .yours-content>.yours-navigation {margin-bottom:0}
[data-recued-yours][data-yours-detail=true] .yours-masthead h1 {font-size:20px;letter-spacing:-.025em}
[data-recued-yours][data-yours-detail=true] .yours-masthead p {display:none}
[data-recued-yours] .yours-breadcrumb {display:flex;align-items:center;gap:10px}
[data-recued-yours] .yours-breadcrumb>a {display:inline-flex;align-items:center;min-height:44px;font-size:13px}
[data-recued-yours] .yours-breadcrumb>a::before {content:'/';color:var(--fg-muted);margin-inline-end:10px}
[data-recued-yours] .yours-asset-header {gap:12px}
[data-recued-yours] .yours-asset-identity {display:flex;align-items:center;flex-wrap:wrap;gap:4px 12px;margin-top:4px;color:var(--fg-muted);font-size:12px}
[data-recued-yours] .yours-asset-identity p {margin:0}
[data-recued-yours] .yours-content>.yours-section:first-child {border-top:0;padding-top:0}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-asset-overview-workspace] {display:grid;grid-template-columns:minmax(0,1fr);gap:24px;align-items:start;min-width:0}
 [data-recued-yours] [data-yours-asset-overview-workspace]:has(>[data-yours-asset-overview-side]:not([hidden])) {grid-template-columns:minmax(0,1.6fr) minmax(0,1fr)}
 [data-recued-yours] [data-yours-asset-overview-side] {border-inline-start:1px solid var(--border);padding-inline-start:20px}
 [data-recued-yours] [data-yours-asset-rules-workspace] {display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:24px;align-items:start;min-width:0}
 [data-recued-yours] [data-yours-asset-rules-workspace]>.yours-section {border-top:0;padding-top:0;gap:10px}
 [data-recued-yours] [data-yours-asset-rule-writers] {border-inline-start:1px solid var(--border);padding-inline-start:20px}
 [data-recued-yours] [data-yours-asset-rule-writers]>.yours-section-heading {flex-wrap:wrap;gap:8px 12px}
 [data-recued-yours] [data-yours-asset-rule-writers]>.yours-card {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:4px 10px;padding:8px 14px 12px}
 [data-recued-yours] [data-yours-asset-rule-writers]>.yours-card>:not(h3,.yours-state) {grid-column:1/-1}
 [data-recued-yours] [data-yours-asset-rule-writers]>.yours-card>p:not(.yours-state) {font-size:13px}
 [data-recued-yours] [data-yours-asset-rule-writers]>.yours-card>.yours-state {padding-block:2px}
 [data-recued-yours] [data-yours-asset-rule-writers]>.yours-card>small {color:var(--fg-muted)}
 [data-recued-yours] [data-yours-asset-rule-writers]>.yours-card>.yours-disclosure {padding-top:0;border:0}
}
[data-recued-yours] .yours-page-header {display:flex;align-items:flex-start;justify-content:space-between;gap:20px}
[data-recued-yours] .yours-page-header p {color:var(--fg-muted);margin-top:5px;max-width:66ch}
[data-recued-yours] .yours-actions {display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
[data-recued-yours] :is(button,.yours-button) {min-height:var(--wc-control-h,38px);padding:8px var(--wc-pad-x,14px);border:1px solid var(--border-strong);border-radius:var(--wc-radius,9px);background:var(--surface);color:var(--fg);font:inherit;font-weight:550;line-height:1.3;cursor:pointer;text-decoration:none;max-width:100%;overflow-wrap:anywhere}
[data-recued-yours] button:hover {background:var(--surface-sunk)}
[data-recued-yours] button.yours-action {display:inline-flex;align-items:center;justify-content:center;gap:6px}
[data-recued-yours] button.yours-action>svg {flex-shrink:0}
[data-recued-yours] .yours-menu-body button.yours-action {justify-content:flex-start}
[data-recued-yours] button.yours-primary {background:var(--accent);border-color:var(--accent);color:var(--on-accent,#fff)}
[data-recued-yours] button.yours-primary:hover {filter:brightness(.95)}
[data-recued-yours] button.yours-quiet {background:transparent;border-color:transparent;color:var(--fg-muted)}
[data-recued-yours] button.yours-danger {color:var(--danger)}
[data-recued-yours] button:disabled {opacity:.55;cursor:default;filter:none}
[data-recued-yours] .yours-toolbar {display:flex;align-items:end;flex-wrap:wrap;gap:12px;padding:16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px)}
[data-recued-yours] .yours-toolbar>label {flex:1 1 160px;max-width:240px}
[data-recued-yours] .yours-toolbar>label:first-child {flex:2 1 240px;max-width:none}
[data-recued-yours] .yours-toolbar button {flex:none}
[data-recued-yours][data-yours-asset-directory=true] .yours-content {gap:10px}
[data-recued-yours][data-yours-asset-directory=true] .yours-page-header {
  align-items:center;
  gap:6px 12px;
}
[data-recued-yours][data-yours-asset-directory=true] .yours-page-header .yours-actions {gap:6px}
[data-recued-yours][data-yours-asset-directory=true] .yours-page-header .yours-menu-body>a {
  box-sizing:border-box;
  display:flex;
  align-items:center;
  border-color:transparent;
}
[data-recued-yours][data-yours-asset-directory=true] .yours-page-header .yours-menu-body>a:hover {background:var(--surface-sunk)}
[data-recued-yours] .yours-asset-toolbar {
  display:grid;
  grid-template-columns:minmax(0,1fr) auto;
  gap:8px 16px;
  padding:8px 10px;
}
[data-recued-yours] .yours-search-row {
  display:grid;
  grid-template-columns:minmax(0,1fr) auto auto;
  align-items:end;
  gap:6px;
  max-width:42rem;
}
[data-recued-yours] .yours-search-row .yours-asset-filters {border:0;padding:0}
[data-recued-yours] .yours-search-row .yours-asset-filters>summary {
  box-sizing:border-box;
  display:flex;
  align-items:center;
  gap:6px;
  min-height:var(--wc-control-h,40px);
  padding:4px 10px;
  border:1px solid var(--border-strong);
  border-radius:var(--wc-radius,9px);
  background:var(--surface);
  list-style:none;
}
[data-recued-yours] .yours-asset-filters>summary::-webkit-details-marker {display:none}
[data-recued-yours] .yours-asset-filters>summary::before {
  content:'';
  width:6px;
  height:6px;
  border:solid var(--fg-muted);
  border-width:0 1.5px 1.5px 0;
  transform:rotate(-45deg);
}
[data-recued-yours] .yours-asset-filters[open]>summary::before {transform:rotate(45deg)}
[data-recued-yours] .yours-search-row:has(.yours-asset-filters[open]) {grid-template-columns:minmax(0,1fr) auto}
[data-recued-yours] .yours-asset-filters[open] {grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr;gap:12px}
[data-recued-yours] .yours-asset-filters[open]>summary {grid-column:1/-1;width:fit-content}
[data-recued-yours] .yours-asset-filters[open]>*+* {margin:0}
[data-recued-yours] .yours-asset-results {
  display:flex;
  align-items:center;
  justify-content:space-between;
  flex-wrap:wrap;
  gap:4px 12px;
  min-width:0;
  font-size:13px;
  color:var(--fg-muted);
}
[data-recued-yours] .yours-asset-results .yours-asset-pages {gap:6px}
[data-recued-yours] .yours-asset-pages>a {
  box-sizing:border-box;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  min-width:44px;
}
[data-recued-yours] .yours-asset-facets {grid-column:1/-1;overflow-wrap:anywhere}
[data-recued-yours] :is(.yours-asset-results,.yours-asset-facets):empty {display:none}
@media(max-width:750px) {
  [data-recued-yours] .yours-asset-toolbar {grid-template-columns:minmax(0,1fr)}
}
[data-recued-yours] .yours-list-meta {display:flex;align-items:center;flex-wrap:wrap;gap:8px;color:var(--fg-muted);font-size:13px}
[data-recued-yours] .yours-filter-chip {padding:3px 8px;border-radius:var(--wc-radius-pill,999px);background:var(--surface-sunk)}
[data-recued-yours] .yours-compact-filter {padding:0;border:0;background:transparent}
[data-recued-yours] .yours-compact-filter>label,[data-recued-yours] .yours-compact-filter>label:first-child {display:flex;align-items:center;gap:12px;flex:none;max-width:none}
[data-recued-yours] .yours-compact-filter select {width:auto}
[data-recued-yours] label {display:grid;gap:6px;min-width:0;font-size:13px;font-weight:550}
[data-recued-yours] :is(input,select,textarea) {box-sizing:border-box;min-height:40px;width:100%;font:inherit;font-weight:400;color:var(--fg);background:var(--surface);border:1px solid var(--border-strong);border-radius:var(--wc-radius,9px);padding:9px 11px;min-width:0}
[data-recued-yours] textarea {resize:vertical;min-height:112px}
[data-recued-yours] .yours-editor :is(input,select,textarea) {scroll-margin-block:100px}
[data-recued-yours] input[type=checkbox] {width:20px;min-height:20px;margin:0;accent-color:var(--accent)}
[data-recued-yours] label:has(>input[type=checkbox]) {display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:40px}
[data-recued-yours] :is(section,article,fieldset,details) {min-width:0}
[data-recued-yours] .yours-section {display:flex;flex-direction:column;gap:14px;border-top:1px solid var(--border);padding-top:24px}
[data-recued-yours] .yours-section-heading {display:flex;align-items:center;justify-content:space-between;gap:16px}
[data-recued-yours] .yours-attention-section {border-top:0;padding-top:0;gap:8px}
[data-recued-yours] .yours-attention {border:0;border-radius:var(--wc-radius,9px)}
[data-recued-yours] .yours-attention>summary {cursor:pointer;padding:8px 0;min-height:44px;font-size:13px;color:var(--fg-muted)}
[data-recued-yours] .yours-attention>.yours-content {padding:0 12px 12px}
[data-recued-yours] .yours-card {position:relative;display:flex;flex-direction:column;gap:10px;padding:20px;background:var(--surface);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);margin:0}
[data-recued-yours] .yours-card .yours-card {padding:16px;background:var(--surface-sunk);border-color:transparent}
[data-recued-yours] .yours-card>h3 {font-size:17px;letter-spacing:-.015em}
[data-recued-yours] .yours-card>h3 a {color:var(--fg);text-decoration:none}
[data-recued-yours] .yours-card>h3 a:hover {color:var(--accent);text-decoration:underline}
[data-recued-yours] .yours-reading-row {background:transparent;border:0;border-bottom:1px solid var(--border);border-radius:0;padding:12px 0;gap:5px}
[data-recued-yours] .yours-reading-row>h3 {font-size:14px}
[data-recued-yours] .yours-reading-value {font-size:18px;font-weight:550;font-variant-numeric:tabular-nums}
[data-recued-yours] .yours-reading-origin {font-size:14px;font-weight:400;color:var(--fg-muted)}
[data-recued-yours] .yours-reading-row>.yours-actions {margin-top:4px}
[data-recued-yours] .yours-reading-row>small {font-size:12px}
[data-recued-yours] :is([data-yours-body-reading],[data-yours-pursuit-progress])>.yours-actions {position:relative}
[data-recued-yours] :is([data-yours-body-reading],[data-yours-pursuit-progress])>.yours-actions>.yours-menu {position:static}
[data-recued-yours] :is([data-yours-body-reading],[data-yours-pursuit-progress])>.yours-actions .yours-menu-body {left:auto;right:0}
[data-recued-yours] .yours-pursuit-tasks {list-style:none;margin:0;padding:0;display:grid;gap:2px}
[data-recued-yours] .yours-pursuit-tasks>li {display:flex;align-items:center;flex-wrap:wrap;column-gap:6px;min-height:44px}
[data-recued-yours] .yours-pursuit-tasks>li>button {margin-inline-start:auto}
[data-recued-yours] .yours-pursuit-task-add {display:flex;gap:8px;margin-top:10px}
[data-recued-yours] .yours-pursuit-task-add>input {flex:1 1 auto;min-width:0}
[data-recued-yours] .yours-pursuit-task-add>button {flex:none;white-space:nowrap}
[data-recued-yours] .yours-pursuit-path {list-style:none;margin:0;padding:0;display:grid;gap:2px}
[data-recued-yours] .yours-pursuit-path>li {display:flex;align-items:center;flex-wrap:wrap;column-gap:6px;min-height:44px}
[data-recued-yours] .yours-pursuit-path>li[data-status="ahead"] {font-weight:600}
[data-recued-yours] .yours-pursuit-milestone-add {display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
[data-recued-yours] .yours-pursuit-milestone-add>input[type="text"] {flex:1 1 12rem;min-width:0}
[data-recued-yours] .yours-pursuit-milestone-add>button {flex:none;white-space:nowrap}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-body-reading-space] {container:yours-body-readings / inline-size}
 @container yours-body-readings (min-width:880px) {
  [data-recued-yours] [data-yours-body-readings] {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 16px}
  [data-recued-yours] [data-yours-body-readings]>:not([data-yours-body-reading]) {grid-column:1/-1}
  [data-recued-yours] [data-yours-body-reading] {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);align-content:start;align-items:center;gap:6px 12px;padding:12px 14px;border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);background:var(--surface)}
  [data-recued-yours] [data-yours-body-reading]>.yours-reading-value {text-align:end}
  [data-recued-yours] [data-yours-body-reading]>:not(h3,.yours-reading-value) {grid-column:1/-1}
 }
}
[data-recued-yours] .yours-reading-trend {display:flex;align-items:center;gap:10px;flex-wrap:wrap;color:var(--fg-muted)}
[data-recued-yours] .yours-reading-trend>svg {flex:none;overflow:visible}
[data-recued-yours] .yours-reading-trend small {font-size:12px}
[data-recued-yours] .yours-reading-words {flex:1 1 240px;min-width:0;display:grid;gap:2px}
/* Above the page's own dl grid (a wide label column; one column on a phone), which would otherwise
   win on specificity: the lenses keep a label column as wide as its longest label, at every width. */
[data-recued-yours] .yours-reading-words>dl.yours-reading-lenses {display:grid;grid-template-columns:max-content minmax(0,1fr);gap:2px 8px;margin:0;font-size:12px;line-height:1.4}
[data-recued-yours] .yours-reading-lenses>dt {grid-column:1;font-weight:600;color:var(--fg);white-space:nowrap;overflow-wrap:normal}
[data-recued-yours] .yours-reading-lenses>dd {grid-column:2;margin:0;overflow-wrap:anywhere}
[data-recued-yours] .yours-reading-trend-usual {fill:currentColor;opacity:.2}
[data-recued-yours] .yours-reading-trend-line {fill:none;stroke:var(--accent);stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round}
[data-recued-yours] .yours-reading-trend-latest {fill:var(--accent)}
[data-recued-yours] .yours-list {display:grid;gap:8px;min-width:0}
[data-recued-yours] :is([data-yours-asset-workspace],[data-yours-pursuit-workspace],[data-yours-proposal-workspace],[data-yours-due-workspace],[data-yours-occasion-workspace],[data-yours-episode-workspace]) {
  --yours-pane-height:clamp(20rem,calc(100dvh - var(--wc-header-height,64px) - var(--wc-connection-banner-h,0px) - 16rem),48rem);
  display:grid;grid-template-columns:minmax(18rem,40%) minmax(0,1fr);align-items:start;gap:var(--wc-space-lg,24px)
}
[data-recued-yours] :is(.yours-asset-index,.yours-pursuit-index,.yours-proposal-index,.yours-due-index,.yours-occasion-index,.yours-episode-index) {display:flex;flex-direction:column;gap:10px;min-width:0;max-height:var(--yours-pane-height)}
[data-recued-yours] :is([data-yours-asset-roster],[data-yours-pursuit-roster],[data-yours-proposal-roster],[data-yours-due-roster],[data-yours-occasion-roster],[data-yours-episode-roster]) {display:grid;align-content:start;gap:6px;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:4px}
[data-recued-yours] .yours-asset-roster-row {
  width:100%;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:3px 10px;
  padding:8px 11px;text-align:start;border-color:var(--border)
}
[data-recued-yours] .yours-asset-roster-row[aria-current=true] {border-color:var(--accent);background:var(--accent-weak);box-shadow:inset 3px 0 0 var(--accent)}
[data-recued-yours] .yours-asset-roster-row>strong,[data-recued-yours] .yours-asset-roster-row>small {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-recued-yours] .yours-asset-roster-row>small {grid-column:1/-1;color:var(--fg-muted);font-size:12px;font-weight:400}
[data-recued-yours] .yours-roster-attention {color:var(--fg-muted);font-size:12px;font-weight:550}
[data-recued-yours] :is([data-yours-asset-preview],[data-yours-pursuit-preview],[data-yours-proposal-preview-pane],[data-yours-due-preview],[data-yours-occasion-preview],[data-yours-episode-preview]) {display:flex;flex-direction:column;min-width:0;max-height:var(--yours-pane-height);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);background:var(--surface)}
[data-recued-yours] :is([data-yours-asset-preview],[data-yours-pursuit-preview],[data-yours-proposal-preview-pane],[data-yours-due-preview],[data-yours-occasion-preview],[data-yours-episode-preview])>.yours-empty {padding:20px}
[data-recued-yours] .yours-preview-header {display:flex;align-items:start;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid var(--border)}
[data-recued-yours] .yours-preview-header h3 {font-size:20px}
[data-recued-yours] .yours-preview-header button {flex:none}
[data-recued-yours] .yours-preview-body {display:grid;align-content:start;gap:16px;min-height:0;padding:16px 20px;overflow:auto;overscroll-behavior:contain}
[data-recued-yours] .yours-preview-body>[data-yours-asset-summary] {display:grid;gap:8px}
[data-recued-yours] .yours-preview-actions {justify-content:flex-end;padding:12px 20px;border-top:1px solid var(--border)}
[data-recued-yours] [data-yours-asset-preview] [data-yours-open-asset] {position:static;display:inline-flex;align-items:center}
[data-recued-yours] .yours-asset-directory-list {gap:6px}
[data-recued-yours] .yours-asset-directory-list>[data-yours-asset] {
  display:grid;
  grid-template-columns:minmax(0,1fr) auto 44px;
  align-items:center;
  gap:3px 6px;
  padding:6px 10px;
}
[data-recued-yours] .yours-asset-directory-list .yours-asset-identity {
  display:grid;
  grid-area:1/1;
  min-width:0;
  margin:0;
  gap:2px;
  overflow-wrap:anywhere;
}
[data-recued-yours] .yours-asset-directory-list .yours-asset-identity h3 {font-size:15px;line-height:1.25}
[data-recued-yours] .yours-asset-directory-list .yours-asset-identity h3>a {color:var(--fg);text-decoration:none}
[data-recued-yours] .yours-asset-directory-list .yours-asset-identity h3>a:hover {text-decoration:underline}
[data-recued-yours] .yours-asset-directory-list [data-yours-asset]>[data-yours-sphere]:not([open]) {
  grid-area:1/2;
  align-self:center;
}
[data-recued-yours] .yours-asset-directory-list [data-yours-asset]>[data-yours-sphere][open] {
  grid-column:1/-1;
}
[data-recued-yours] .yours-asset-directory-list :is([data-yours-asset-summary],.yours-asset-row-details) {
  grid-column:1/-1;
  display:grid;
  gap:3px;
}
[data-recued-yours] .yours-asset-directory-list [data-yours-open-asset] {
  position:static;
  grid-area:1/3;
  display:flex;
  align-items:center;
  justify-content:center;
  min-height:44px;
  font-size:22px;
  text-decoration:none;
}
[data-recued-yours] .yours-summary-count {color:var(--fg-muted);font-size:12px}
[data-recued-yours] [data-yours-status-kind] {font-weight:550}
[data-recued-yours] [data-yours-status-kind=overdue],[data-recued-yours] [data-yours-status-kind=unavailable] {border-inline-start:2px solid var(--danger);padding-inline-start:8px}
[data-recued-yours] [data-yours-status-kind=missing] {border-inline-start:2px solid var(--accent);padding-inline-start:8px}
[data-recued-yours] [data-yours-open-asset] {position:absolute;right:20px;top:20px;font-size:13px;font-weight:550}
[data-recued-yours] [data-yours-sphere] {font-size:12px;color:var(--fg-muted);align-self:flex-start;max-width:100%}
[data-recued-yours] [data-yours-sphere]>summary {cursor:pointer;min-height:28px;padding:3px 9px;background:var(--surface-sunk);border-radius:var(--wc-radius-pill,999px);width:fit-content}
[data-recued-yours] [data-yours-sphere][open] {align-self:stretch;padding:12px;border:1px solid var(--border);border-radius:var(--wc-radius,9px)}
[data-recued-yours] [data-yours-sphere][open]>*+* {margin-top:10px}
[data-recued-yours] .yours-menu {position:relative;display:inline-block;align-self:flex-start;margin:0}
[data-recued-yours] .yours-menu>summary {min-height:var(--wc-control-h,38px);display:flex;align-items:center;gap:8px;padding:8px 12px;border:1px solid var(--border);border-radius:var(--wc-radius,9px);cursor:pointer;list-style:none;background:var(--surface);font-size:13px;font-weight:550}
[data-recued-yours] .yours-menu>summary::-webkit-details-marker {display:none}
[data-recued-yours] .yours-menu>summary::after {content:'⋯';font-size:18px;line-height:1}
[data-recued-yours] .yours-menu-body {position:absolute;z-index:5;top:calc(100% + 6px);left:0;display:grid;gap:3px;padding:6px;width:260px;max-width:calc(100vw - 48px);background:var(--surface);border:1px solid var(--border-strong);border-radius:var(--wc-radius-lg,14px);box-shadow:var(--wc-shadow-panel,0 12px 32px #0002)}
[data-recued-yours] .yours-menu[data-align=end]>.yours-menu-body {left:auto;right:0}
/* These menus are at the row's trailing edge. Align before the asynchronous
 * details toggle event so the first visible frame stays inside the page. */
[data-recued-yours] :is(.yours-fact,.yours-asset-header) .yours-menu>.yours-menu-body {left:auto;right:0}
[data-recued-yours] .yours-menu-body button {text-align:left;border-color:transparent;background:transparent;font-size:13px;white-space:normal;min-height:40px}
[data-recued-yours] .yours-menu-body button:hover {background:var(--surface-sunk)}
[data-recued-yours] .yours-facts {display:grid;gap:0;margin:0}
[data-recued-yours] .yours-fact {display:grid;grid-template-columns:minmax(140px,1fr) minmax(0,2fr) auto;gap:16px;padding:16px 0;border-bottom:1px solid var(--border);align-items:start}
[data-recued-yours] .yours-fact dt {font-size:13px;color:var(--fg-muted);padding-top:3px}
[data-recued-yours] .yours-fact dd {margin:0;min-width:0;white-space:pre-wrap}
[data-recued-yours] .yours-fact small {display:block;white-space:normal;color:var(--fg-muted);font-size:12px;line-height:1.5;margin-top:5px}
[data-recued-yours] .yours-source {white-space:normal;font-size:12px;color:var(--fg-muted);margin-top:4px}
[data-recued-yours] .yours-source>summary {width:fit-content;cursor:pointer;min-height:24px;padding:3px 0}
[data-recued-yours] .yours-source>p {margin-top:4px;max-width:64ch}
[data-recued-yours] .yours-fact .yours-menu>summary {min-height:32px;border-color:transparent;padding:4px 8px}
[data-recued-yours] :is(.yours-section,.yours-card,.yours-asset-file-result-actions)>button {align-self:flex-start}
[data-recued-yours] :is(dl:not(.yours-facts)) {display:grid;grid-template-columns:minmax(90px,1fr) minmax(0,3fr);gap:8px;margin:0}
[data-recued-yours] dd {margin:0;white-space:pre-wrap}
[data-recued-yours] .yours-editor {width:100%;max-width:720px;margin:4px auto 24px;display:grid;gap:20px;padding:28px;background:var(--surface);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px)}
[data-recued-yours] .yours-editor>h2 {padding-bottom:4px}
[data-recued-yours] [data-yours-writer-setup] form {display:grid;gap:20px;min-width:0}
[data-recued-yours] [data-yours-writer-setup] :is(dt,dd) {overflow-wrap:anywhere;margin:0}
[data-recued-yours] [data-yours-writer-setup] :is(.yours-writer-source,.yours-writer-schedule,.yours-writer-decision) {display:contents}
[data-recued-yours] .yours-steps {display:flex;gap:24px;list-style:none;padding:0;margin:0;font-size:12px;color:var(--fg-muted);counter-reset:setup-step}
[data-recued-yours] .yours-steps li {counter-increment:setup-step}
[data-recued-yours] .yours-steps li::before {content:counter(setup-step) ' ';font-variant-numeric:tabular-nums}
[data-recued-yours] .yours-steps [aria-current] {color:var(--accent);font-weight:650}
/* D-339 slice 21 — Connect Apple Health: its steps one under another, each value with its Copy beside it. */
[data-recued-yours] .yours-guide-steps {display:grid;gap:20px;margin:0;padding-left:22px;list-style:decimal outside}
[data-recued-yours] .yours-guide-steps>li::marker {font-weight:650;color:var(--fg-muted)}
[data-recued-yours] .yours-guide-steps>li {min-width:0}
[data-recued-yours] .yours-guide-steps>li>*+* {margin-top:6px}
[data-recued-yours] .yours-guide-steps>li>h3 {margin:0;font-size:15px}
[data-recued-yours] .yours-guide-steps>li>p {margin:0}
[data-recued-yours] .yours-guide-value {display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;min-width:0}
[data-recued-yours] .yours-guide-value code {overflow-wrap:anywhere;min-width:0}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-apple-health] {max-width:1120px;grid-template-columns:minmax(0,1fr) auto;gap:8px 24px;padding:18px 22px}
 [data-recued-yours] [data-yours-apple-health]>:is(p,.yours-guide-steps,[data-yours-editor-actions]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-apple-health]>[data-yours-back-to-chat] {align-self:center;justify-self:end}
 [data-recued-yours] [data-yours-apple-health]>.yours-guide-steps {grid-template-columns:minmax(0,.8fr) minmax(0,1.25fr);grid-template-rows:auto 1fr;gap:14px 42px;align-items:start}
 [data-recued-yours] [data-yours-apple-health]>.yours-guide-steps>li:nth-child(2) {grid-column:1}
 [data-recued-yours] [data-yours-apple-health]>.yours-guide-steps>li:last-child {grid-column:2;grid-row:1/span 2}
 [data-recued-yours] [data-yours-apple-health]>.yours-guide-steps>li>p {font-size:13px;line-height:1.45}
 [data-recued-yours] [data-yours-apple-health] [data-yours-apple-health-value] {grid-template-columns:88px minmax(0,1fr);gap:8px 12px;align-items:center;padding:4px 0}
 [data-recued-yours] [data-yours-apple-health] [data-yours-apple-health-value]>dt {padding:0;font-size:12px}
 [data-recued-yours] [data-yours-apple-health] [data-yours-apple-health-value]>dd {font-size:13px;line-height:1.45}
 [data-recued-yours] [data-yours-apple-health] [data-yours-apple-health-value]>dd:has(>button) {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 12px}
 [data-recued-yours] [data-yours-apple-health] [data-yours-apple-health-value=address] code {word-break:break-all}
 [data-recued-yours] [data-yours-apple-health]>[data-yours-editor-actions] {justify-content:flex-end}
}
[data-recued-yours] .yours-writer-review {display:grid;gap:16px}
[data-recued-yours] .yours-writer-decision>.yours-actions {position:sticky;bottom:0;z-index:2;background:var(--surface);padding-block:12px}
[data-recued-yours] dl.yours-review-facts {grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 24px}
[data-recued-yours] .yours-review-facts>div {display:grid;align-content:start;gap:4px}
[data-recued-yours] .yours-review-facts dt {font-size:12px;color:var(--fg-muted)}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-writer-setup]:has(>form,>[data-writer-review]) {max-width:1120px;grid-template-columns:minmax(0,1fr) auto;gap:8px 16px;padding:18px 22px}
 [data-recued-yours] [data-yours-writer-setup]:has(>form,>[data-writer-review])>:not(h2,.yours-writer-toolbar) {grid-column:1/-1}
 [data-recued-yours] [data-yours-writer-setup]:has(>form,>[data-writer-review])>h2 {grid-column:1;grid-row:1;align-self:center;padding:0}
 [data-recued-yours] [data-yours-writer-setup]:has(>form,>[data-writer-review])>.yours-writer-toolbar {grid-column:2;grid-row:1;align-self:center;justify-content:flex-end;border:0;padding:0}
 [data-recued-yours] [data-yours-writer-setup]>:is(form,.yours-writer-review) {grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px;align-items:start}
 [data-recued-yours] [data-yours-writer-setup] :is(.yours-writer-source,.yours-writer-schedule,.yours-writer-decision) {display:grid;min-width:0;align-content:start;gap:8px}
 [data-recued-yours] [data-yours-writer-setup] :is(.yours-writer-schedule,.yours-writer-decision) {border-inline-start:1px solid var(--border);padding-inline-start:24px}
 [data-recued-yours] [data-yours-writer-setup] :is(.yours-writer-source,.yours-writer-decision)>p {font-size:13px;line-height:1.45}
 [data-recued-yours] [data-yours-writer-setup] .yours-writer-schedule>fieldset {grid-template-columns:repeat(2,minmax(0,1fr));padding-block-start:4px;gap:4px 12px}
 [data-recued-yours] [data-yours-writer-setup] .yours-writer-schedule label:has(>input[type=checkbox]) {min-height:32px;justify-content:flex-start;gap:8px}
 [data-recued-yours] [data-yours-writer-setup] .yours-writer-schedule input[type=checkbox] {flex:none}
 [data-recued-yours] [data-yours-writer-setup]>form>.yours-actions {grid-column:1/-1;position:sticky;bottom:0;z-index:2;background:var(--surface)}
 [data-recued-yours] [data-yours-writer-setup] :is(form>.yours-actions,.yours-writer-decision>.yours-actions) {justify-content:flex-end;padding-block:8px}
 [data-recued-yours] [data-yours-writer-setup] .yours-writer-review>h3 {grid-column:1/-1}
 [data-recued-yours] [data-yours-writer-setup] .yours-review-facts {gap:8px 16px}
 [data-recued-yours] [data-yours-writer-setup] .yours-writer-review-device {order:1}
 [data-recued-yours] [data-yours-writer-setup] .yours-writer-decision {align-self:stretch;grid-template-rows:auto auto 1fr}
 [data-recued-yours] [data-yours-writer-setup] .yours-writer-decision>.yours-actions {align-self:end}
}
[data-recued-yours] dl.yours-writer-receipts {display:grid;grid-template-columns:1fr;gap:12px}
[data-recued-yours] .yours-writer-receipts>div {display:grid;gap:4px;border-top:1px solid var(--border);padding-top:12px}
[data-recued-yours] .yours-writer-receipts dt {font-weight:650}
[data-recued-yours] .yours-writer-receipts dd {white-space:normal;font-size:13px}
[data-recued-yours] .yours-writer-receipts details {border:0;padding:0;margin-top:4px}
[data-recued-yours] .yours-writer-receipts summary {font-size:12px;color:var(--fg-muted)}
[data-recued-yours] .yours-source-note {margin:0;padding:16px;border-left:3px solid var(--accent);background:var(--surface-sunk);border-radius:0 var(--wc-radius,9px) var(--wc-radius,9px) 0;white-space:pre-wrap;overflow-wrap:anywhere}
[data-recued-yours] .yours-rule-preview {padding:16px;background:var(--surface-sunk);border-left:3px solid var(--accent);border-radius:0 var(--wc-radius,9px) var(--wc-radius,9px) 0;font-size:14px;line-height:1.6}
[data-recued-yours] .yours-change-preview {display:grid;gap:6px;padding:14px 16px;border-left:3px solid var(--accent);background:var(--surface-sunk);border-radius:0 var(--wc-radius,9px) var(--wc-radius,9px) 0}
[data-recued-yours] .yours-change-preview>a {font-weight:650}
[data-recued-yours] .yours-change-pair {display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:6px}
[data-recued-yours] .yours-change-pair>div {display:grid;align-content:start;gap:6px;padding:12px;border:1px solid var(--border);border-radius:var(--wc-radius,9px)}
[data-recued-yours] .yours-change-pair>div:last-child {background:var(--surface)}
[data-recued-yours] .yours-change-pair h4 {font-size:12px;color:var(--fg-muted)}
[data-recued-yours] .yours-proposal>.yours-preview-body>.yours-disclosure,
[data-recued-yours] .yours-proposal>.yours-disclosure {border:0;padding-top:0}
[data-recued-yours] .yours-proposal>.yours-disclosure>summary,
[data-recued-yours] .yours-proposal>.yours-preview-body>.yours-disclosure>summary {font-size:12px;color:var(--fg-muted);padding:4px 0}
[data-recued-yours] :is([data-yours-pursuit-intro],[data-yours-proposal-intro],[data-yours-due-intro],[data-yours-occasion-intro],[data-yours-episode-intro]) {display:grid;gap:10px;min-width:0}
[data-recued-yours][data-yours-queue-review=true] :is([data-yours-pursuit-intro],[data-yours-proposal-intro],[data-yours-due-intro],[data-yours-occasion-intro],[data-yours-episode-intro]) {display:none}
[data-recued-yours] :is([data-yours-pursuit-intro],[data-yours-proposal-intro],[data-yours-due-intro],[data-yours-occasion-intro],[data-yours-episode-intro]) .yours-page-header {align-items:center;gap:8px 12px}
[data-recued-yours] [data-yours-episode-intro]>.yours-page-header>.yours-actions {gap:6px}
[data-recued-yours] [data-yours-episode-intro] .yours-episode-toolbar {align-items:center;gap:6px 12px}
[data-recued-yours] [data-yours-episode-intro] .yours-episode-toolbar>label:first-child {flex:0 1 auto;min-width:0}
[data-recued-yours] .yours-episode-toolbar .yours-episode-pages {gap:6px}
[data-recued-yours] :is([data-yours-episode-intro],.yours-episode-pages) .yours-button {display:inline-flex;align-items:center}
[data-recued-yours] .yours-episode-settings {width:min(100%,48rem);display:grid;gap:8px}
[data-recued-yours] [data-yours-proposal-intro] .yours-proposal-toolbar {
  display:grid;
  grid-template-columns:repeat(2,minmax(9rem,14rem)) minmax(0,1fr);
  gap:8px 14px;
  padding:8px 10px;
}
[data-recued-yours] [data-yours-due-intro] .yours-due-toolbar {
  display:grid;
  grid-template-columns:minmax(10rem,15rem) auto minmax(0,1fr);
  align-items:end;
  gap:8px 14px;
  padding:8px 10px;
}
[data-recued-yours] [data-yours-due-count] {
  display:flex;
  align-items:center;
  min-height:var(--wc-control-h,40px);
  color:var(--fg-muted);
  font-size:13px;
}
[data-recued-yours] .yours-due-delivery {
  justify-self:end;
  align-self:center;
  color:var(--fg-muted);
  font-size:13px;
}
[data-recued-yours] [data-yours-occasion-intro] .yours-occasion-toolbar {align-items:center;gap:6px 12px}
[data-recued-yours] [data-yours-occasion-intro] .yours-occasion-toolbar>label:first-child {flex:0 1 auto;min-width:0}
[data-recued-yours] .yours-occasion-delivery {margin-inline-start:auto;color:var(--fg-muted);font-size:13px}
[data-recued-yours] [data-yours-occasion-intro] .yours-menu-body {width:max-content;min-width:10rem}
[data-recued-yours] :is(.yours-proposal-toolbar,.yours-due-toolbar)>label {
  display:grid;
  gap:4px;
  min-width:0;
  color:var(--fg-muted);
  font-size:13px;
}
[data-recued-yours] :is(.yours-proposal-toolbar,.yours-due-toolbar) select {min-width:0;font-size:14px}
[data-recued-yours] .yours-proposal-results {
  display:flex;
  justify-content:space-between;
  align-items:center;
  flex-wrap:wrap;
  gap:6px 12px;
  min-height:var(--wc-control-h,40px);
  color:var(--fg-muted);
  font-size:13px;
}
[data-recued-yours] .yours-proposal-results .yours-pages {gap:6px}
[data-recued-yours] .yours-proposal-pages>a {
  display:inline-flex;
  align-items:center;
  justify-content:center;
  min-width:44px;
}
@media(max-width:700px) {
  [data-recued-yours] [data-yours-proposal-intro] .yours-proposal-toolbar {grid-template-columns:repeat(2,minmax(0,1fr))}
  [data-recued-yours] .yours-proposal-results {grid-column:1/-1;min-height:24px}
  [data-recued-yours] [data-yours-due-intro] .yours-due-toolbar {grid-template-columns:minmax(0,1fr) auto}
  [data-recued-yours] .yours-due-delivery {grid-column:1/-1;justify-self:start}
  [data-recued-yours] .yours-occasion-delivery {flex-basis:100%;margin-inline-start:0}
}
[data-recued-yours] :is([data-yours-proposal-roster],[data-yours-due-roster],[data-yours-occasion-roster]) {gap:14px}
[data-recued-yours] .yours-queue-group {display:grid;gap:6px}
[data-recued-yours] .yours-queue-group>header {display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:30px}
[data-recued-yours] .yours-queue-group>header>h3 {font-size:13px;color:var(--fg-muted)}
[data-recued-yours] .yours-queue-group>header>button {font-size:12px;padding:6px 10px}
[data-recued-yours] .yours-queue-group>.yours-list {gap:6px}
[data-recued-yours] .yours-queue-row {scroll-margin-block:4px}
[data-recued-yours] [data-yours-proposal-workspace] {
  --yours-pane-height:clamp(14rem,calc(100dvh - var(--wc-header-height,64px) - var(--wc-connection-banner-h,0px) - 18rem),48rem);
}
[data-recued-yours] :is([data-yours-due-workspace],[data-yours-occasion-workspace]) {
  --yours-pane-height:clamp(13rem,calc(100dvh - var(--wc-header-height,64px) - var(--wc-connection-banner-h,0px) - 17rem),48rem);
}
[data-recued-yours] [data-yours-episode-workspace] {
  --yours-pane-height:clamp(13rem,calc(100dvh - var(--wc-header-height,64px) - var(--wc-connection-banner-h,0px) - 16rem),48rem);
}
[data-recued-yours] [data-yours-proposal-preview-pane]>.yours-proposal {padding:0;gap:0;min-height:0;border:0;background:transparent}
[data-recued-yours] [data-yours-proposal-preview-pane] .yours-preview-header {align-items:center;padding-block:10px}
[data-recued-yours] [data-yours-proposal-preview-pane] .yours-preview-body {gap:10px;padding-block:12px}
[data-recued-yours] [data-yours-proposal-preview-pane] .yours-preview-actions {justify-content:flex-start;padding-block:10px}
[data-recued-yours] [data-yours-proposal-preview-pane] .yours-menu-body {top:auto;bottom:calc(100% + 6px)}
[data-recued-yours] [data-yours-proposal-roster] .yours-menu>.yours-menu-body {
  inset-inline:auto 0;
  width:max-content;
  max-width:calc(100vw - 54px);
}
[data-recued-yours] [data-yours-compact-queue] {display:block}
[data-recued-yours] [data-yours-compact-queue] :is(.yours-pursuit-index,.yours-proposal-index,.yours-due-index,.yours-occasion-index,.yours-episode-index,[data-yours-pursuit-preview],[data-yours-proposal-preview-pane],[data-yours-due-preview],[data-yours-occasion-preview],[data-yours-episode-preview]) {max-height:none}
[data-recued-yours] [data-yours-compact-queue] :is([data-yours-pursuit-roster],[data-yours-proposal-roster],[data-yours-due-roster],[data-yours-occasion-roster],[data-yours-episode-roster]) {overflow:visible;padding:4px 0}
[data-recued-yours] [data-yours-compact-queue] :is(.yours-pursuit-roster-row,.yours-queue-row) {position:relative;padding-inline-end:32px;min-height:44px}
[data-recued-yours] [data-yours-compact-queue] :is(.yours-pursuit-roster-row,.yours-queue-row)::after {
  content:'';
  position:absolute;
  inset-inline-end:15px;
  top:calc(50% - 4px);
  width:7px;
  height:7px;
  border:solid var(--accent);
  border-width:0 1.5px 1.5px 0;
  transform:rotate(-45deg);
}
[data-recued-yours] [data-yours-compact-queue] .yours-preview-header {align-items:center;flex-wrap:wrap;padding:12px 14px}
[data-recued-yours] [data-yours-compact-queue] .yours-preview-body {overflow:visible;padding:12px 14px}
[data-recued-yours] [data-yours-compact-queue] .yours-preview-actions {
  position:sticky;
  bottom:0;
  z-index:2;
  padding:10px 14px;
  background:var(--surface);
  border-radius:0 0 var(--wc-radius-lg,14px) var(--wc-radius-lg,14px);
}
[data-recued-yours] [data-yours-compact-queue] :is(.yours-preview-header,.yours-preview-actions) :is(button,a,summary) {min-height:44px}
[data-recued-yours] [data-yours-queue-error]:empty {display:none}
[data-recued-yours] [data-yours-queue-error] {padding:8px 20px;color:var(--danger);border-top:1px solid var(--border)}
[data-recued-yours] .yours-proposal-settings {display:grid;gap:8px}
[data-recued-yours] .yours-proposal-settings:not(:has(>details[open])) {display:none}
[data-recued-yours] .yours-proposal-settings>.yours-disclosure {
  padding:6px 14px 14px;
  border:1px solid var(--border);
  border-radius:var(--wc-radius-lg,14px);
  background:var(--surface);
}
@media(pointer:coarse) {
  [data-recued-yours] [data-yours-proposal-intro] :is(select,.yours-proposal-pages>a,.yours-menu summary),
  [data-recued-yours] [data-yours-proposal-roster] :is(.yours-menu summary,.yours-menu-body button),
  [data-recued-yours] .yours-due-toolbar :is(select,[data-yours-due-count]),
  [data-recued-yours] :is([data-yours-due-preview],[data-yours-occasion-preview]) :is(input[type],button,summary),
  [data-recued-yours] :is([data-yours-occasion-intro],[data-yours-episode-intro]) :is(a,button,select,summary) {min-height:44px}
}
[data-recued-yours] :is([data-yours-due-preview]>[data-yours-occurrence],[data-yours-occasion-preview]>[data-yours-occasion],[data-yours-episode-preview]>[data-yours-episode]) {padding:0;gap:0;min-height:0;border:0;background:transparent}
[data-recued-yours] [data-yours-due-preview] .yours-preview-actions {justify-content:flex-start;padding-block:10px}
[data-recued-yours] [data-yours-due-preview] .yours-preview-header {align-items:center;padding-block:10px}
[data-recued-yours] [data-yours-due-preview] .yours-preview-actions>.yours-menu {margin-inline-start:auto}
[data-recued-yours] [data-yours-due-preview] .yours-menu-body {
  inset:auto 0 calc(100% + 6px) auto;
  width:max-content;
  max-width:calc(100vw - 54px);
}
[data-recued-yours] :is([data-yours-due-preview],[data-yours-occasion-preview],[data-yours-episode-preview]) .yours-preview-body {gap:10px;padding-block:12px}
[data-recued-yours] [data-yours-due-preview] .yours-preview-body>label,
[data-recued-yours] :is(.yours-due-reminder,.yours-due-reminder-fields)>label {width:min(100%,17rem)}
[data-recued-yours] :is([data-yours-occasion-preview],[data-yours-episode-preview]) .yours-preview-header {padding-block:12px}
[data-recued-yours] :is([data-yours-occasion-preview],[data-yours-episode-preview]) .yours-preview-header {display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:6px}
[data-recued-yours] :is([data-yours-occasion-preview],[data-yours-episode-preview]) .yours-preview-actions {justify-content:flex-start;gap:6px;padding-block:10px}
[data-recued-yours] :is([data-yours-occasion-preview],[data-yours-episode-preview]) .yours-preview-actions>[data-yours-queue-error] {flex-basis:100%;padding:0;border:0;overflow-wrap:anywhere}
[data-recued-yours] :is([data-yours-occasion-preview],[data-yours-episode-preview]) .yours-preview-header .yours-menu-body {inset-inline:auto 0;width:max-content;min-width:10rem}
[data-recued-yours] :is([data-yours-occasion-preview],[data-yours-episode-preview]) :is(.yours-preview-actions,.yours-menu-body)>a {display:inline-flex;align-items:center}
[data-recued-yours] :is([data-yours-occasion-preview],[data-yours-episode-preview]) .yours-menu-body>a {border-color:transparent;font-size:13px}
[data-recued-yours] :is([data-yours-occasion-preview],[data-yours-episode-preview]) .yours-menu-body>a:hover {background:var(--surface-sunk)}
[data-recued-yours] [data-yours-occasion-preview] .yours-section {gap:8px;padding-top:12px}
[data-recued-yours] [data-yours-occasion-next] {display:grid;gap:8px}
[data-recued-yours] :is(.yours-occasion-timing,.yours-episode-timing) {display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px}
[data-recued-yours] :is(.yours-occasion-timing,.yours-episode-timing)>.yours-event-date {flex:1 1 16rem}
[data-recued-yours] :is(.yours-occasion-timing,.yours-episode-timing)>[data-yours-sphere][open] {flex-basis:100%}
[data-recued-yours] .yours-occasion-date-fields {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;max-width:36rem}
[data-recued-yours] .yours-occasion-date-fields :is(label,input) {min-width:0}
@media(max-width:640px) {
  [data-recued-yours] :is([data-yours-occasion-intro],[data-yours-occasion-preview],[data-yours-episode-preview]) .yours-menu>summary {justify-content:center;min-width:44px;padding-inline:8px;font-size:0}
}
@media(max-width:420px) {
  [data-recued-yours] :is([data-yours-occasion-preview],[data-yours-episode-preview]) .yours-preview-header>button {display:grid;place-items:center;width:44px;padding:0;font-size:0}
  [data-recued-yours] :is([data-yours-occasion-preview],[data-yours-episode-preview]) .yours-preview-header>button::before {
    content:'';
    width:8px;
    height:8px;
    border:solid currentColor;
    border-width:0 0 1.5px 1.5px;
    transform:rotate(45deg);
  }
}
@media(max-width:340px) {
  [data-recued-yours] [data-yours-occasion-preview] .yours-preview-header h3 {font-size:18px}
  [data-recued-yours] .yours-occasion-date-fields {grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:8px}
  [data-recued-yours] .yours-occasion-date-fields label {font-size:12px}
  [data-recued-yours] .yours-occasion-date-fields input {padding-inline:6px;font-size:13px}
  [data-recued-yours] [data-yours-occasion-preview] .yours-preview-actions :is(a,button) {padding-inline:7px;font-size:13px}
}
[data-recued-yours] .yours-due-meta {display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;min-width:0}
[data-recued-yours] .yours-due-meta>p {font-weight:550}
[data-recued-yours] .yours-due-meta>a {margin-inline-start:auto}
[data-recued-yours] .yours-due-meta>[data-yours-sphere][open] {flex-basis:100%}
[data-recued-yours] .yours-due-reminder {display:flex;align-items:end;flex-wrap:wrap;gap:8px;border-top:1px solid var(--border);padding-top:12px}
[data-recued-yours] details.yours-due-reminder {display:block;padding-top:2px}
[data-recued-yours] .yours-due-reminder-fields {display:flex;align-items:end;flex-wrap:wrap;gap:8px;margin-top:4px}
[data-recued-yours] .yours-state {font-size:12px;color:var(--fg-muted);background:var(--surface-sunk);border-radius:6px;padding:3px 8px;align-self:flex-start}
[data-recued-yours] .yours-relationships {display:grid;gap:8px;border-inline-start:3px solid var(--accent);padding:8px 12px;font-weight:550}
[data-recued-yours] .yours-context-group {display:grid;gap:8px}
[data-recued-yours] .yours-context-row {padding:14px 0;border:0;border-bottom:1px solid var(--border);border-radius:0;background:transparent}
[data-recued-yours] .yours-event-date {font-weight:550;font-variant-numeric:tabular-nums}
[data-recued-yours] .yours-event {gap:8px}
[data-recued-yours] [data-yours-asset-activity-workspace] {display:flex;flex-direction:column;gap:14px;min-width:0}
[data-recued-yours] [data-yours-asset-activity-workspace]>.yours-section {border-top:0;padding-top:0}
[data-recued-yours] [data-yours-asset-activity-handoffs]>h3 {display:none}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-asset-activity-workspace] {display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:24px;align-items:start}
 [data-recued-yours] [data-yours-asset-activity-handoffs] {border-inline-start:1px solid var(--border);padding-inline-start:20px}
 [data-recued-yours] [data-yours-asset-activity-handoffs]>h3 {display:block}
 [data-recued-yours] [data-yours-asset-activity-handoffs]>.yours-card {gap:6px;padding:12px 14px}
 [data-recued-yours] [data-yours-asset-activity-handoffs] .yours-handoff-value {font-weight:550}
 [data-recued-yours] [data-yours-asset-activity-handoffs]>.yours-card>p:not(.yours-handoff-value) {font-size:13px;color:var(--fg-muted)}
}
[data-recued-yours] [data-yours-service-workspace] {display:grid;gap:16px;align-items:start;min-width:0}
[data-recued-yours] [data-yours-service-workspace] h4 {margin:0;font-size:14px}
[data-recued-yours] [data-yours-service-plan] {
 display:grid;gap:10px;min-width:0;padding:12px 14px;border:1px solid var(--border);
 border-radius:var(--wc-radius-lg,14px);background:var(--surface-sunk)
}
[data-recued-yours] [data-yours-service-due], [data-recued-yours] [data-yours-service-booking] {display:grid;gap:4px;min-width:0}
[data-recued-yours] [data-yours-service-due]+[data-yours-service-due],
[data-recued-yours] [data-yours-service-booking] {border-top:1px solid var(--border);margin-top:4px;padding-top:8px}
[data-recued-yours] .yours-service-due-date {font-weight:650}
[data-recued-yours] [data-yours-service-booking] .yours-actions {margin-top:3px}
[data-recued-yours] [data-yours-service-visits] {display:grid;gap:8px;min-width:0}
[data-recued-yours] [data-yours-service-visits]>button {justify-self:start}
[data-recued-yours] :is([data-yours-service-visits-header],[data-yours-service-totals]) {
 display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 12px;min-width:0
}
[data-recued-yours] [data-yours-service-totals] {font-size:13px}
[data-recued-yours] .yours-service-work {white-space:pre-wrap}
[data-recued-yours] :is(.yours-service-odometer,.yours-service-cost) {font-variant-numeric:tabular-nums}
[data-recued-yours] .yours-service-visit-actions {display:grid;gap:3px;min-width:0}
[data-recued-yours] .yours-service-visit-actions small {overflow-wrap:anywhere}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-service-workspace]:has([data-yours-service-plan]:not([hidden])) {
  grid-template-columns:minmax(15rem,.8fr) minmax(0,2fr);gap:16px
 }
 [data-recued-yours] [data-yours-service-visit] {
  display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.15fr) minmax(0,1fr) minmax(12.5rem,1.8fr);
  grid-template-areas:"date odometer cost actions" "work work work work" "details details details details";
  align-items:center;gap:5px 10px;padding:10px 12px
 }
 [data-recued-yours] [data-yours-service-visit]>h3 {grid-area:date;font-size:14px}
 [data-recued-yours] [data-yours-service-visit]>.yours-service-odometer {grid-area:odometer;font-size:13px}
 [data-recued-yours] [data-yours-service-visit]>.yours-service-cost {grid-area:cost;font-size:13px}
 [data-recued-yours] [data-yours-service-visit]>.yours-service-work {grid-area:work;font-size:13px}
 [data-recued-yours] [data-yours-service-visit]>.yours-service-visit-actions {grid-area:actions}
 [data-recued-yours] [data-yours-service-visit]>details {grid-area:details;font-size:13px}
}
[data-recued-yours] .yours-history-day {display:grid;gap:12px}
[data-recued-yours] .yours-history-day>h4 {font-size:13px;color:var(--fg-muted)}
[data-recued-yours] .yours-timeline {list-style:none;margin:0;padding:0 0 0 14px;border-inline-start:1px solid var(--border);display:grid;gap:16px}
[data-recued-yours] .yours-timeline li {position:relative}
[data-recued-yours] .yours-timeline li::before {content:'';position:absolute;left:-18px;top:7px;width:7px;height:7px;border-radius:50%;background:var(--fg-muted)}
[data-recued-yours] .yours-timeline-heading {display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:4px 16px}
[data-recued-yours] .yours-timeline time {color:var(--fg-muted);font-size:12px}
[data-recued-yours] .yours-timeline .yours-source {padding:0;border:0}
[data-recued-yours] [data-yours-evidence] {margin:0;padding-inline-start:20px;font-size:13px}
[data-recued-yours] [data-yours-evidence] li+li {margin-top:8px}
[data-recued-yours] [data-yours-evidence] li :is(a,button) {margin-inline-start:8px}
[data-recued-yours] .yours-disclosure.yours-evidence-earlier {border:0;padding-top:0}
[data-recued-yours] .yours-disclosure.yours-evidence-earlier[open]>*+* {margin-top:6px}
[data-recued-yours] .yours-class-field-list {display:grid;gap:12px}
[data-recued-yours] .yours-class-field-list:empty {display:none}
[data-recued-yours] .yours-class-fields>button {justify-self:start}
[data-recued-yours] .yours-editor fieldset {border:0;border-top:1px solid var(--border);padding:20px 0 0;margin:0;display:grid;gap:14px}
[data-recued-yours] .yours-editor legend {padding:0 10px 0 0;font-size:14px;font-weight:650}
[data-recued-yours] .yours-editor article {padding:16px;background:var(--surface-sunk);border:1px solid var(--border);border-radius:var(--wc-radius,9px);display:grid;gap:12px}
[data-recued-yours] .yours-editor details {border-top:1px solid var(--border);padding-top:16px}
[data-recued-yours] .yours-editor details>summary {cursor:pointer;font-weight:550;min-height:44px}
[data-recued-yours] .yours-editor details[open]>*+* {margin-top:14px}
[data-recued-yours] .yours-editor .yours-actions {padding-top:16px;border-top:1px solid var(--border)}
[data-recued-yours] .yours-editor [data-yours-editor-actions] {position:sticky;bottom:0;z-index:6;background:var(--surface);padding:12px 0;box-shadow:0 -8px 12px var(--surface)}
[data-recued-yours] .yours-editor [data-yours-form-error] {flex-basis:100%;font-size:13px;padding:0;margin:0}
[data-recued-yours] [data-yours-occasion-editor] :is(.yours-occasion-editor-schedule,.yours-occasion-editor-details,.yours-occasion-editor-option) {display:contents}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-occasion-editor] {max-width:1120px;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);align-items:start;gap:10px 24px;padding:18px 22px}
 [data-recued-yours] [data-yours-occasion-editor]>:is(h2,[data-yours-editor-actions]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-occasion-editor]>h2 {padding:0}
 [data-recued-yours] [data-yours-occasion-editor] :is(.yours-occasion-editor-schedule,.yours-occasion-editor-details) {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:8px 12px;min-width:0}
 [data-recued-yours] [data-yours-occasion-editor] .yours-occasion-editor-schedule>label:has(>[name=title]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-occasion-editor] .yours-occasion-editor-details {border-inline-start:1px solid var(--border);padding-inline-start:24px}
 [data-recued-yours] [data-yours-occasion-editor] .yours-occasion-editor-details>:is(label,.yours-occasion-editor-option:only-of-type) {grid-column:1/-1}
 [data-recued-yours] [data-yours-occasion-editor] .yours-occasion-editor-option {display:grid;gap:2px;min-width:0}
 [data-recued-yours] [data-yours-occasion-editor] .yours-occasion-editor-option p {font-size:13px;line-height:1.45;color:var(--fg-muted)}
 [data-recued-yours] [data-yours-occasion-editor] .yours-occasion-editor-details label:has(>input[type=checkbox]) {min-height:32px;gap:8px}
 [data-recued-yours] [data-yours-occasion-editor] .yours-occasion-editor-details input[type=checkbox] {flex:none}
 [data-recued-yours] [data-yours-occasion-editor]>[data-yours-editor-actions] {justify-content:flex-end}
}
[data-recued-yours] [data-yours-episode-editor] :is(.yours-episode-editor-timing,.yours-episode-editor-details) {display:contents}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-episode-editor] {max-width:1120px;grid-template-columns:minmax(0,1fr) minmax(0,1.12fr);align-items:start;gap:8px 22px;padding:16px 22px}
 [data-recued-yours] [data-yours-episode-editor]>:is(h2,label,[data-yours-editor-actions]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-episode-editor]>h2 {padding:0}
 [data-recued-yours] [data-yours-episode-editor] label {gap:4px}
 [data-recued-yours] [data-yours-episode-editor] :is(.yours-episode-editor-timing,.yours-episode-editor-details) {display:grid;align-items:start;gap:12px;min-width:0}
 [data-recued-yours] [data-yours-episode-editor] .yours-episode-editor-timing {grid-template-columns:repeat(2,minmax(0,1fr))}
 [data-recued-yours] [data-yours-episode-editor] .yours-episode-editor-details {grid-template-columns:minmax(0,1.15fr) minmax(0,1fr) minmax(0,.7fr);border-inline-start:1px solid var(--border);padding-inline-start:20px}
 [data-recued-yours] [data-yours-episode-editor]>[data-yours-editor-actions] {justify-content:flex-end}
}
[data-recued-yours] .yours-editor :is(.yours-observation-selection,.yours-observation-entry,.yours-observation-time) {display:contents}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-observation-editor] {max-width:1120px;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);align-items:start;gap:10px 24px;padding:18px 20px}
 [data-recued-yours] [data-yours-observation-editor]>:is(h2,.yours-observation-priority,[data-yours-editor-actions]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-observation-editor]>h2 {padding:0}
 [data-recued-yours] [data-yours-observation-editor]:has(>.yours-observation-asset)>h2 {grid-column:1}
 [data-recued-yours] [data-yours-observation-editor] :is(.yours-observation-asset,.yours-observation-selection p,.yours-observation-entry p,.yours-observation-time p,[data-yours-observation-previous]) {font-size:13px}
 [data-recued-yours] [data-yours-observation-editor] .yours-observation-asset {grid-column:2;align-self:center;text-align:end;color:var(--fg-muted)}
 [data-recued-yours] [data-yours-observation-editor] :is(.yours-observation-selection,.yours-observation-entry,.yours-observation-time) {display:grid;min-width:0;gap:6px 12px;align-items:start}
 [data-recued-yours] [data-yours-observation-editor] .yours-observation-selection:has(>div:not([hidden])) {grid-template-columns:repeat(2,minmax(0,1fr))}
 [data-recued-yours] [data-yours-observation-editor] .yours-observation-selection>div {display:contents}
 [data-recued-yours] [data-yours-observation-editor] .yours-observation-selection>div>p {grid-column:1/-1}
 [data-recued-yours] [data-yours-observation-editor="reading"] .yours-observation-entry {grid-template-columns:minmax(0,2fr) minmax(0,1fr)}
 [data-recued-yours] [data-yours-observation-editor] .yours-observation-entry>p {grid-column:1/-1}
 [data-recued-yours] [data-yours-observation-editor]>[data-yours-observation-previous] {padding:10px 12px;border-radius:var(--wc-radius,9px);background:var(--surface-sunk)}
 [data-recued-yours] [data-yours-observation-editor]>[data-yours-editor-actions] {position:static;justify-content:flex-end;padding:10px 0 0;box-shadow:none}
}
[data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) :is(.yours-asset-edit-identity,.yours-asset-edit-sharing,.yours-asset-edit-record,.yours-asset-edit-date-entry,.yours-asset-edit-identifiers,.yours-asset-edit-facts,.yours-asset-create-status) {display:contents}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-asset-edit] {max-width:1120px;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 24px;padding:22px}
 [data-recued-yours] [data-yours-asset-edit]>:is(h2,.yours-asset-edit-facts,[data-yours-editor-actions]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-asset-create] {max-width:920px;grid-template-columns:minmax(0,1fr) auto;gap:10px 16px;padding:18px 22px}
 [data-recued-yours] [data-yours-asset-create]:has(>[data-yours-asset-more][open]) {max-width:1120px}
 [data-recued-yours] [data-yours-asset-create]>:is(.yours-asset-edit-identity,[data-yours-asset-more],[data-yours-editor-actions]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-asset-create]>[data-yours-back-to-chat] {align-self:center;justify-self:end}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) :is(.yours-asset-edit-identity,.yours-asset-edit-record,.yours-asset-edit-sharing,.yours-asset-edit-facts,.yours-asset-edit-date-entry,.yours-asset-edit-identifiers,.yours-asset-create-status) {display:grid;align-content:start;min-width:0;gap:12px}
 [data-recued-yours] [data-yours-asset-edit] .yours-asset-edit-identity,
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) :is(.yours-asset-edit-identifiers,.yours-asset-edit-facts,.yours-asset-edit-record>fieldset) {grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}
 [data-recued-yours] [data-yours-asset-create]>.yours-asset-edit-identity {grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:6px 16px;align-items:start}
 [data-recued-yours] [data-yours-asset-create]>.yours-asset-edit-identity:has(>.yours-asset-create-holder:not([hidden])) {grid-template-columns:minmax(0,1.35fr) repeat(2,minmax(0,1fr))}
 [data-recued-yours] [data-yours-asset-create]>.yours-asset-edit-identity>p {grid-column:1/-1;font-size:13px;line-height:1.45}
 [data-recued-yours] [data-yours-asset-create] .yours-asset-create-holder {grid-column:3;grid-row:1;min-width:0}
 [data-recued-yours] [data-yours-asset-create]>[data-yours-asset-more] {padding-block-start:4px}
 [data-recued-yours] [data-yours-asset-create] .yours-asset-details {display:grid;grid-template-columns:minmax(0,.85fr) minmax(0,1.15fr);align-items:start;gap:18px 24px;margin-top:8px}
 [data-recued-yours] [data-yours-asset-create] .yours-asset-details>.yours-asset-edit-facts {grid-column:1/-1}
 [data-recued-yours] [data-yours-asset-edit] .yours-asset-edit-identity>:is(label:has(>[name=name]),.yours-asset-edit-visa) {grid-column:1/-1}
 [data-recued-yours] [data-yours-asset-edit] .yours-asset-edit-identity>div {min-width:0}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) .yours-asset-edit-sharing {gap:6px}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) .yours-asset-edit-sharing p {font-size:13px;color:var(--fg-muted)}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) .yours-asset-edit-record {border-inline-start:1px solid var(--border);padding-inline-start:24px}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) .yours-asset-edit-record>fieldset {padding-block-start:8px;gap:10px 12px}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) .yours-asset-edit-record>fieldset>label:only-of-type {grid-column:1/-1}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) .yours-asset-edit-date-entry {grid-template-columns:minmax(0,1fr) auto;align-items:end}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) .yours-asset-edit-identifiers>label:has(>[name=exact_address]) {grid-column:1/-1}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) .yours-asset-edit-facts {gap:18px 24px}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create]) .yours-asset-edit-facts>:is(p,fieldset:first-of-type) {grid-column:1/-1}
 [data-recued-yours] :is([data-yours-asset-edit],[data-yours-asset-create])>[data-yours-editor-actions] {justify-content:flex-end}
}
/* Keep the live summary ahead of the trigger-specific fields in the stacked editor. */
[data-recued-yours] [data-yours-rule-editor] :is(.yours-rule-trigger,.yours-rule-outcome,.yours-rule-effects) {display:contents}
[data-recued-yours] [data-yours-rule-editor] :is(.yours-rule-trigger>fieldset,.yours-rule-effects>*,[data-yours-editor-actions]) {order:1}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-asset-rule-editor] {max-width:1120px;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:16px 24px;padding:22px}
 [data-recued-yours] [data-yours-asset-rule-editor]>:is(h2,[data-yours-editor-actions]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-asset-rule-editor] :is(.yours-rule-trigger,.yours-rule-outcome) {display:grid;align-content:start;gap:14px;min-width:0}
 [data-recued-yours] [data-yours-asset-rule-editor] fieldset.yours-rule-amounts {grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-amounts>label:has(>select:is([name=direction],[name=mode])) {grid-column:1/-1}
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-outcome {border-inline-start:1px solid var(--border);padding-inline-start:24px}
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-preview {position:sticky;inset-block-start:12px;z-index:1}
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-effects {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:end;gap:12px}
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-effects>[data-yours-rule-more] {grid-column:1/-1}
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-effects :is(input,select,summary) {scroll-margin-block-start:132px}
 [data-recued-yours] [data-yours-asset-rule-editor]>[data-yours-editor-actions] {justify-content:flex-end}
}
/* D-339 slices 11 and 13 — "Ask with the numbers": choices as radios, and the message, word for word, in
   a fixed-width font (it holds a table) that wraps rather than scrolling sideways on a phone. */
[data-recued-yours] .yours-radio {display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer}
/* D-339 slice 14 — a Body's readings with no value yet, folded after the rest. */
[data-recued-yours] .yours-readings-unset {border-bottom:1px solid var(--border);padding:12px 0}
/* D-339 slice 16 — the owner's own range for a reading. */
[data-recued-yours] .yours-reading-range {margin:2px 0 0;font-size:13px}
/* D-339 slice 15 — a reading's goal, with where it stands. */
[data-recued-yours] .yours-reading-goal {margin:2px 0 0;font-size:13px}
/* D-339 slice 14 — why a reading has probably changed since it was measured. */
[data-recued-yours] .yours-reading-stale {margin:2px 0 0;font-size:13px;color:var(--warning-fg,var(--fg-muted,inherit))}
[data-recued-yours] .yours-readings-unset>summary {cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:600}
[data-recued-yours] .yours-radio input {width:20px;height:20px;margin:0;flex:none;accent-color:var(--accent)}
[data-recued-yours] .yours-numbers-message {box-sizing:border-box;width:100%;min-height:280px;margin:0;padding:12px 14px;resize:vertical;white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--fg);background:var(--surface-sunk);border:1px solid var(--border);border-radius:var(--wc-radius,9px)}
[data-recued-yours] :is(.yours-numbers-choices,.yours-numbers-review,.yours-numbers-message-note,.yours-numbers-destination,.yours-numbers-footer) {display:contents}
[data-recued-yours] [data-yours-ask-numbers] button[aria-disabled="true"] {opacity:.55;cursor:default;filter:none}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-ask-numbers] {max-width:1120px;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:12px 24px;padding:22px}
 [data-recued-yours] [data-yours-ask-numbers]>:is(h2,p,.yours-numbers-footer,[data-yours-numbers-sent]) {grid-column:1/-1}
 [data-recued-yours] :is(.yours-numbers-choices,.yours-numbers-review) {display:grid;align-self:start;gap:14px;min-width:0}
 [data-recued-yours] [data-yours-ask-numbers] fieldset {padding-block-start:10px;gap:8px}
 [data-recued-yours] fieldset.yours-numbers-request {grid-template-columns:repeat(2,minmax(0,1fr));column-gap:12px}
 [data-recued-yours] .yours-numbers-request>label:not(.yours-radio) {grid-column:1/-1}
 [data-recued-yours] .yours-numbers-review {position:sticky;top:16px;row-gap:10px;border-inline-start:1px solid var(--border);padding-inline-start:24px}
 [data-recued-yours] .yours-numbers-message {min-height:148px;height:clamp(148px,calc(100dvh - 620px),282px)}
 [data-recued-yours] .yours-numbers-message-note {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 12px}
 [data-recued-yours] .yours-numbers-destination {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:16px;min-width:0}
 [data-recued-yours] .yours-numbers-footer {display:flex;align-items:center;flex-wrap:wrap;gap:10px 20px;position:sticky;bottom:0;z-index:6;background:var(--surface);border-top:1px solid var(--border);padding-block:12px;box-shadow:0 -8px 12px var(--surface)}
 [data-recued-yours] .yours-numbers-footer>p {flex:1 1 340px;font-size:13px}
 [data-recued-yours] .yours-numbers-footer>[data-yours-editor-actions] {position:static;justify-content:flex-end;max-width:min(100%,24rem);margin-inline-start:auto;padding:0;border:0;box-shadow:none}
}
[data-recued-yours] [data-yours-form-error]:empty {display:none}
[data-recued-yours] .yours-field-error {color:var(--danger);font-weight:400}
[data-recued-yours] [aria-invalid=true] {border-color:var(--danger)}
[data-recued-yours] .yours-muted,[data-recued-yours] small {color:var(--fg-muted)}
[data-recued-yours] [data-yours-relationship] .yours-muted {white-space:nowrap}
[data-recued-yours] [data-yours-status]:empty,[data-recued-yours] [data-yours-error]:empty {display:none}
[data-recued-yours] [data-yours-status],[data-recued-yours] [data-yours-error] {padding:12px 16px;border-radius:var(--wc-radius,9px);background:var(--surface);margin-bottom:16px}
[data-recued-yours] [role=alert] {color:var(--danger)}
[data-recued-yours] .yours-notice {font-size:12px;color:var(--fg-muted);padding:0 0 16px}
[data-recued-yours] .yours-disclosure {border-top:1px solid var(--border);padding-top:16px}
[data-recued-yours] .yours-disclosure>summary {cursor:pointer;font-weight:550;min-height:44px;padding:10px 0}
[data-recued-yours] .yours-disclosure[open]>*+* {margin-top:14px}
[data-recued-yours] .yours-asset-files {display:flex;flex-direction:column;gap:14px;min-width:0}
[data-recued-yours] .yours-asset-files>.yours-section {border-top:0;padding-top:0}
[data-recued-yours] .yours-asset-files :is(.yours-asset-file-search,.yours-asset-file-result-actions) {display:contents}
[data-recued-yours] .yours-asset-files:not([data-yours-asset-files-desktop])>details[open] .yours-asset-file-search>label {margin-top:14px}
[data-recued-yours] [data-yours-asset-files-desktop] {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:start;gap:24px}
[data-recued-yours] [data-yours-asset-files-desktop]>.yours-disclosure {border:0;border-inline-start:1px solid var(--border);padding-block:0;padding-inline-start:20px}
[data-recued-yours] [data-yours-asset-files-desktop]>.yours-disclosure>summary {padding:0;min-height:32px}
[data-recued-yours] [data-yours-asset-files-desktop] .yours-asset-file-search {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:8px 12px;margin-top:4px}
[data-recued-yours] [data-yours-asset-files-desktop] .yours-asset-file-search>.yours-actions {display:contents}
[data-recued-yours] [data-yours-asset-files-desktop] .yours-asset-file-search a {grid-column:1/-1;justify-self:start;display:inline-flex;align-items:center;min-height:36px}
[data-recued-yours] [data-yours-asset-files-desktop] .yours-asset-file-results {display:grid;gap:8px}
[data-recued-yours] [data-yours-asset-files-desktop] .yours-asset-file-results:empty {display:none}
[data-recued-yours] [data-yours-asset-files-desktop] .yours-asset-file-results>[data-yours-file-more] {justify-self:start}
[data-recued-yours] [data-yours-asset-files-desktop] :is([data-yours-document],.yours-asset-file-results>.yours-card) {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:4px 12px;padding:12px 14px}
[data-recued-yours] [data-yours-asset-files-desktop] :is([data-yours-document]>.yours-actions,.yours-asset-file-result-actions) {grid-column:2;grid-row:1/span 2;align-self:center}
[data-recued-yours] [data-yours-asset-files-desktop] .yours-asset-file-result-actions {display:flex;gap:8px}
[data-recued-yours] [data-yours-asset-files-desktop] [data-yours-document]>dl {grid-column:1/-1;margin-top:6px}
[data-recued-yours] [data-yours-asset-files-desktop] .yours-asset-file-meta {color:var(--fg-muted);font-size:13px;min-width:0}
[data-recued-yours] .yours-empty {padding:32px 24px;background:var(--surface);border:1px dashed var(--border-strong);border-radius:var(--wc-radius-lg,14px);color:var(--fg-muted)}
[data-recued-yours] [data-yours-missing-facts] {list-style:none;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:8px}
[data-recued-yours] [data-yours-missing-facts] li {min-width:0;max-width:100%}
[data-recued-yours] [data-yours-missing-facts] button {max-width:100%;text-align:left;font-size:12px;background:var(--surface-sunk);border-color:transparent}
[data-recued-yours] :is([data-yours-more-facts],[data-yours-asset-more],[data-yours-rule-more])>summary {min-height:44px;padding:10px 0;cursor:pointer;font-size:13px;color:var(--fg-muted)}
[data-recued-yours] .yours-pages {display:flex;gap:16px;align-items:center;min-height:40px}
[data-recued-yours] .yours-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:12px}
/* D-325 — neutral comparison: below/above is a number relationship, not a verdict. */
[data-recued-yours] .yours-comparison {border-inline-start:3px solid var(--accent)}
[data-recued-yours] .yours-comparison-heading {display:flex;align-items:start;justify-content:space-between;gap:12px;flex-wrap:wrap}
[data-recued-yours] .yours-comparison-heading h3 {flex:1;min-width:0;margin:0}
[data-recued-yours] .yours-comparison-state {font-size:12px;color:var(--fg-muted);padding:3px 8px;background:var(--surface-sunk);border-radius:6px}
[data-recued-yours] .yours-comparison-gap {font-size:clamp(22px,3vw,28px);line-height:1.25;letter-spacing:-.02em;font-weight:600;font-variant-numeric:tabular-nums;margin:14px 0}
[data-recued-yours] dl.yours-comparison-inputs {grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;padding:14px;background:var(--surface-sunk);border-radius:9px}
[data-recued-yours] .yours-comparison-inputs>div {min-width:0}
[data-recued-yours] .yours-comparison-inputs dt {font-size:12px;margin-bottom:8px}
[data-recued-yours] .yours-comparison-inputs a {display:inline-flex;align-items:center;min-height:44px}
[data-recued-yours] .yours-comparison-inputs dd {margin:0;font-size:18px;font-weight:550;font-variant-numeric:tabular-nums}
[data-recued-yours] .yours-comparison-inputs small {display:block;font-size:12px;line-height:1.5;margin-top:6px}
[data-recued-yours] .yours-comparison-note {color:var(--fg-muted);font-size:12px;line-height:1.6;max-width:78ch}
[data-recued-yours] :is([data-yours-reading],[data-yours-rule],[data-yours-field]):focus {outline:2px solid var(--accent);outline-offset:4px;scroll-margin:24px}
/* D-342 — a part of a pursuit sits under it, one step in per level (four at most). */
[data-recued-yours] .yours-pursuit {margin-inline-start:calc(var(--yours-pursuit-depth,0) * 28px)}
[data-recued-yours] .yours-pursuit-progress {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:12px}
[data-recued-yours] [data-yours-pursuit-overview] {display:contents}
[data-recued-yours] [data-yours-pursuit-overview]>[data-yours-pursuit-facts] {border-top:0;padding-top:0}
[data-recued-yours] [data-yours-pursuit-overview] [data-yours-cited-episode]>.yours-actions {display:contents}
[data-recued-yours] [data-yours-pursuit-overview] [data-yours-cited-episode]>.yours-actions>button {align-self:flex-start}
[data-recued-yours] [data-yours-pursuit-editor] :is(.yours-pursuit-direction,.yours-pursuit-update,.yours-pursuit-count,.yours-pursuit-settings,.yours-pursuit-preferences) {display:contents}
/* 2026-12-05 — a pursuit's Days of week: a box a day, one row where it fits, its legend read as the labels beside it. */
[data-recued-yours] [data-yours-pursuit-editor] fieldset.yours-pursuit-days {border:0;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:0 18px;min-width:0}
[data-recued-yours] [data-yours-pursuit-editor] fieldset.yours-pursuit-days>legend {padding:0 0 6px;font-size:13px;font-weight:550}
[data-recued-yours] [data-yours-pursuit-editor] fieldset.yours-pursuit-days>label:has(>input[type=checkbox]) {justify-content:flex-start;gap:8px}
[data-recued-yours] [data-yours-pursuit-editor] fieldset.yours-pursuit-days input[type=checkbox] {flex:none}
[data-recued-yours] [data-yours-pursuit-editor] fieldset.yours-pursuit-days>small {flex-basis:100%}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
 [data-recued-yours] [data-yours-pursuit-overview] {display:grid;align-items:start;gap:16px 24px;min-width:0}
 [data-recued-yours] [data-yours-pursuit-overview]:not([data-yours-pursuit-overview-desktop]):has([data-yours-cited-episode]:not([hidden])) {grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)}
 [data-recued-yours] [data-yours-pursuit-overview]>[data-yours-pursuit-facts] {gap:8px}
 [data-recued-yours] [data-yours-pursuit-overview] .yours-fact {grid-template-columns:clamp(104px,22%,160px) minmax(0,1fr);gap:12px;padding-block:6px}
 [data-recued-yours] [data-yours-pursuit-overview] [data-yours-pursuit-progress] {display:grid;grid-template-columns:clamp(104px,22%,160px) minmax(0,1fr) auto;align-items:center;gap:4px 12px;padding:8px 0}
 [data-recued-yours] [data-yours-pursuit-overview] [data-yours-pursuit-progress]>.yours-reading-value {grid-column:2/-1}
 [data-recued-yours] [data-yours-pursuit-overview] [data-yours-pursuit-progress]>small {grid-column:1/3}
 [data-recued-yours] [data-yours-pursuit-overview] [data-yours-pursuit-progress]>.yours-actions {grid-column:3;margin-top:0;justify-self:end}
 [data-recued-yours] [data-yours-pursuit-overview] [data-yours-pursuit-progress]>:not(h3,.yours-reading-value,small,.yours-actions) {grid-column:1/-1}
 [data-recued-yours] [data-yours-pursuit-overview]:not([data-yours-pursuit-overview-desktop])>[data-yours-pursuit-history]:has(>[data-yours-cited-episode]:not([hidden])) {border-top:0;padding-top:0;border-inline-start:1px solid var(--border);padding-inline-start:20px;gap:10px}
 [data-recued-yours] [data-yours-pursuit-overview] [data-yours-cited-episode] {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:6px 12px;padding:12px 14px}
 [data-recued-yours] [data-yours-pursuit-overview] [data-yours-cited-episode]>:not(h3,[data-yours-sphere]:not([open]),.yours-event-date,.yours-event-date+.yours-muted) {grid-column:1/-1}
 [data-recued-yours] [data-yours-pursuit-overview] [data-yours-cited-episode]>p {font-size:13px}
 [data-recued-yours] [data-yours-pursuit-overview] [data-yours-cited-episode]>.yours-event-date+.yours-muted {text-align:end}
 [data-recued-yours] [data-yours-pursuit-overview] [data-yours-cited-episode]>.yours-actions {display:flex}
 [data-recued-yours] [data-yours-pursuit-overview][data-yours-pursuit-overview-desktop] {
  grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:12px 20px
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop]:not(:has(>[data-yours-pursuit-history])) {grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] [data-yours-pursuit-overview-desktop]>[data-yours-pursuit-facts] {
  grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;
  gap:12px 16px;border:1px solid var(--border);border-radius:var(--wc-radius,9px);padding:8px 14px
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop]>[data-yours-pursuit-facts]:has(>[data-yours-pursuit-progress]) {
  grid-template-columns:minmax(0,1fr) minmax(265px,26%) auto
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop]>[data-yours-pursuit-facts]:not(:has(>.yours-facts:not([hidden]),>[data-yours-pursuit-progress],>.yours-actions)) {
  padding:0;border:0
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop]>[data-yours-pursuit-facts]>h3 {display:none}
 [data-recued-yours] [data-yours-pursuit-overview-desktop]>[data-yours-pursuit-facts]>.yours-facts {
  grid-area:1/1;grid-template-columns:minmax(0,1.4fr) minmax(0,.85fr) minmax(0,1.15fr);gap:8px 18px
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop]>[data-yours-pursuit-facts]>.yours-facts>.yours-fact {
  grid-template-columns:minmax(0,1fr);align-content:start;gap:3px;padding:0;border:0;overflow-wrap:anywhere
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop]>[data-yours-pursuit-facts]>.yours-actions {grid-column:1/-1;grid-row:2;margin:0}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-pursuit-progress] {
  grid-area:1/2;grid-template-columns:minmax(0,1fr) auto;gap:1px 8px;
  align-items:start;min-width:0;padding:0;border:0;background:transparent;overflow-wrap:anywhere
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-pursuit-progress]>h3 {grid-area:1/1;color:var(--fg-muted);font-size:13px;font-weight:400}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-pursuit-progress]>.yours-reading-value {grid-area:2/1;font-size:15px}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-pursuit-progress]>small {grid-column:1/-1;line-height:1.35}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-pursuit-progress]>.yours-actions {grid-area:1/2/3/3;margin:0}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-pursuit-details] {grid-column:-2/-1;grid-row:1;border:0;padding:0}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-pursuit-details][open] {grid-column:1/-1;grid-row:3}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-pursuit-details]>summary {
  box-sizing:border-box;width:max-content;max-width:100%;min-height:36px;padding:6px 10px;
  border:1px solid var(--border);border-radius:var(--wc-radius,9px);font-weight:400;align-content:center
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop]>:is([data-yours-pursuit-tasks],[data-yours-pursuit-history]) {
  min-width:0;padding:10px 14px;border:1px solid var(--border);border-radius:var(--wc-radius,9px);gap:8px
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-history-task] {
  display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:6px 12px;padding:12px 14px;overflow-wrap:anywhere
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-history-task]>:not(.yours-event-date,.yours-event-date+.yours-muted) {grid-column:1/-1}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-history-task]>.yours-event-date+.yours-muted {text-align:end}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] .yours-pursuit-task-add {margin-top:0}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] .yours-pursuit-tasks>li {
  flex-wrap:nowrap;padding-block:2px;border-block-start:1px solid var(--border)
 }
 [data-recued-yours] [data-yours-pursuit-overview-desktop] .yours-pursuit-tasks>li>span {min-width:0;overflow-wrap:anywhere}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] .yours-pursuit-tasks>li>.yours-muted {max-width:35%;flex:none}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] .yours-pursuit-tasks>li>button {flex:none}
 [data-recued-yours] [data-yours-pursuit-overview-desktop] [data-yours-pursuit-completed] {padding-top:0}
 [data-recued-yours] [data-yours-pursuit-editor] {max-width:1120px;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px;padding:18px 22px}
 [data-recued-yours] [data-yours-pursuit-editor]>:is(h2,p,.yours-pursuit-settings,[data-yours-editor-actions]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-pursuit-editor] :is(.yours-pursuit-direction,.yours-pursuit-update,.yours-pursuit-count,.yours-pursuit-preferences) {display:grid;align-content:start;gap:8px;min-width:0}
 [data-recued-yours] [data-yours-pursuit-editor] textarea {min-height:72px}
 [data-recued-yours] [data-yours-pursuit-editor] :is(.yours-pursuit-direction,.yours-pursuit-update) {grid-template-columns:minmax(0,2fr) minmax(0,1fr);align-items:start;column-gap:12px}
 [data-recued-yours] .yours-pursuit-update {border-inline-start:1px solid var(--border);padding-inline-start:24px}
 [data-recued-yours] :is(.yours-pursuit-direction,.yours-pursuit-update)>:is(label:has(>textarea),small) {grid-column:1/-1}
 [data-recued-yours] .yours-pursuit-count>.yours-pursuit-progress {grid-template-columns:repeat(2,minmax(0,1fr))}
 [data-recued-yours] [data-yours-pursuit-editor] .yours-pursuit-settings {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:24px;border-top:1px solid var(--border);padding-block-start:12px}
 [data-recued-yours] [data-yours-pursuit-editor]>[data-yours-editor-actions] {justify-content:flex-end}
}
[data-recued-yours] [data-yours-pursuit-workspace] {--yours-pane-height:clamp(13rem,calc(100dvh - var(--wc-header-height,64px) - var(--wc-connection-banner-h,0px) - 15.5rem),48rem)}
[data-recued-yours] [data-yours-pursuit-intro] .yours-pursuit-toolbar {align-items:center;gap:6px 12px}
[data-recued-yours] [data-yours-pursuit-intro] .yours-pursuit-toolbar>label:first-child {flex:0 1 auto;min-width:0}
[data-recued-yours] .yours-pursuit-sections {display:flex;flex-wrap:wrap;align-items:center;gap:4px}
[data-recued-yours] .yours-pursuit-sections>button[aria-pressed=true] {color:var(--accent);background:var(--accent-weak);border-color:var(--accent)}
[data-recued-yours] [data-yours-pursuit-preview] dl.yours-pursuit-facts {grid-template-columns:max-content minmax(0,1fr);gap:6px 16px}
[data-recued-yours] .yours-pursuit-facts dt {color:var(--fg-muted)}
[data-recued-yours] [data-yours-pursuit-roster] .yours-list {gap:6px}
[data-recued-yours] [data-yours-pursuit-roster] .yours-pursuit {margin-inline-start:calc(var(--yours-pursuit-depth,0) * 16px)}
[data-recued-yours] :is(.yours-pursuit-roster-row,.yours-queue-row) {display:grid;gap:3px;width:100%;padding:8px 12px;text-align:start;border-color:var(--border)}
[data-recued-yours] :is(.yours-pursuit-roster-row,.yours-queue-row)[aria-current=true] {border-color:var(--accent);background:var(--accent-weak);box-shadow:inset 3px 0 0 var(--accent)}
[data-recued-yours] :is(.yours-pursuit-roster-row,.yours-queue-row) strong {font-weight:600}
[data-recued-yours] :is(.yours-pursuit-roster-row,.yours-queue-row) small {color:var(--fg-muted);font-size:12px;font-weight:400}
[data-recued-yours] [data-yours-pursuit-preview] .yours-preview-header {display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding-block:12px}
[data-recued-yours] [data-yours-pursuit-preview] .yours-preview-header>h3 {flex:1 1 8rem;min-width:0}
[data-recued-yours] .yours-pursuit-review-controls {display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px;margin-inline-start:auto}
[data-recued-yours] [data-yours-pursuit-preview] .yours-preview-body {gap:10px;padding-block:12px}
[data-recued-yours] [data-yours-pursuit-preview] .yours-preview-actions {justify-content:flex-start;gap:6px;padding-block:10px}
[data-recued-yours] [data-yours-pursuit-preview] .yours-preview-actions>a {display:inline-flex;align-items:center}
[data-recued-yours] [data-yours-pursuit-preview] .yours-preview-actions>.yours-primary {margin-inline-start:auto}
[data-recued-yours] [data-yours-pursuit-preview] a.yours-primary {color:var(--on-accent,#fff);background:var(--accent);border-color:var(--accent)}
[data-recued-yours] [data-yours-pursuit-preview] .yours-preview-actions>[data-yours-queue-error] {flex-basis:100%;padding:0;border:0}
[data-recued-yours] [data-yours-pursuit-preview] .yours-menu-body {inset-inline:auto 0;width:max-content;min-width:10rem}
/* D-343 slice 5 — Episodes by day: each day's heading above its records, quieter than a card's title. */
[data-recued-yours] .yours-episode-day {display:flex;flex-direction:column;gap:8px}
[data-recued-yours] .yours-episode-day+.yours-episode-day {margin-top:12px}
[data-recued-yours] .yours-episode-day>h3 {margin:0;color:var(--fg-muted);font-size:13px;font-weight:650;letter-spacing:.01em}
[data-recued-yours] [data-yours-episode-roster] {gap:10px}
[data-recued-yours] [data-yours-episode-roster] .yours-episode-day {display:grid;grid-template-columns:minmax(7rem,30%) minmax(0,1fr);align-items:start;gap:12px;margin:0}
[data-recued-yours] [data-yours-episode-roster] .yours-episode-day>h3 {padding-block:8px}
@media(max-width:640px) {
  [data-recued-yours] [data-yours-pursuit-intro] .yours-pursuit-toolbar {column-gap:8px}
  [data-recued-yours] .yours-pursuit-sections>button {font-size:13px;padding-inline:8px}
  [data-recued-yours] .yours-pursuit-review-controls>details>summary,
  [data-recued-yours] .yours-pursuit-review-controls>button {padding-inline:8px}
  [data-recued-yours] [data-yours-episode-intro] .yours-page-header {gap:8px 6px}
  [data-recued-yours] [data-yours-episode-intro] :is(.yours-page-header>.yours-actions,.yours-episode-pages)>:is(a,button) {font-size:13px;padding-inline:7px}
  [data-recued-yours] [data-yours-episode-intro] .yours-episode-toolbar {column-gap:8px}
  [data-recued-yours] [data-yours-compact-queue] [data-yours-episode-roster] {gap:8px}
  [data-recued-yours] [data-yours-compact-queue] .yours-episode-day {grid-template-columns:minmax(0,1fr);gap:4px}
  [data-recued-yours] [data-yours-compact-queue] .yours-episode-day>h3 {padding:2px 0}
}
@media(pointer:coarse) {
 [data-recued-yours] :is(button,input,select,summary) {min-height:44px}
 [data-recued-yours] .yours-fact .yours-menu>summary,[data-recued-yours] [data-yours-sphere]>summary {min-height:44px;display:flex;align-items:center}
 [data-recued-yours] .yours-source>summary {min-height:44px;padding-block:10px}
 [data-recued-yours] .yours-context-row>a {display:inline-flex;align-items:center;min-height:44px}
 [data-recued-yours] .yours-menu-body button,[data-recued-yours] label:has(>input[type=checkbox]) {min-height:44px}
 [data-recued-yours] [data-yours-sphere]>summary::after {content:'';width:6px;height:6px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(45deg);margin-inline-start:8px;flex:none}
 [data-recued-yours] .yours-search-row input[type=search] {height:44px}
 [data-recued-yours] .yours-search-row :is(button,select,.yours-asset-filters>summary),
 [data-recued-yours] :is(.yours-asset-pages,.yours-asset-facets)>:is(a,button),
 [data-recued-yours][data-yours-asset-directory=true] .yours-page-header .yours-actions :is(a,button,summary) {min-height:44px}
 [data-recued-yours] .yours-actions>a {min-height:44px;display:inline-flex;align-items:center}
 [data-recued-yours] .yours-nav a {min-width:44px;text-align:center}
}
@media(max-width:640px) {
 [data-recued-yours] {padding:16px 16px 32px;font-size:14px}
 [data-recued-yours] h1 {font-size:26px}
 [data-recued-yours] h2 {font-size:21px}
 [data-recued-yours] .yours-masthead {margin-bottom:4px}
 [data-recued-yours] .yours-masthead p {display:none}
 [data-recued-yours] .yours-navigation {margin-bottom:12px}
 [data-recued-yours] .yours-nav {gap:18px}
 [data-recued-yours] .yours-page-header {flex-wrap:wrap;gap:12px}
 [data-recued-yours] .yours-content {gap:16px}
 [data-recued-yours] .yours-toolbar {padding:12px;gap:12px}
 [data-recued-yours] .yours-toolbar>label,[data-recued-yours] .yours-toolbar>label:first-child {flex:1 1 100%;max-width:none}
 [data-recued-yours] .yours-compact-filter {padding:0}
 [data-recued-yours] .yours-card {padding:16px}
 [data-recued-yours] .yours-reading-row {padding:12px 0}
 [data-recued-yours] .yours-asset-header {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 10px}
 [data-recued-yours] .yours-asset-header>.yours-page-title {display:contents}
 [data-recued-yours] .yours-asset-header .yours-page-title>h2 {grid-column:1;grid-row:1;align-self:center}
 [data-recued-yours] .yours-asset-header .yours-page-title>p {grid-column:1/-1;grid-row:2;margin-top:0}
 [data-recued-yours] .yours-asset-header .yours-asset-identity {grid-column:1/-1;grid-row:3;margin-top:0}
 [data-recued-yours] .yours-asset-header>.yours-actions {grid-column:2;grid-row:1;gap:6px}
 [data-recued-yours] .yours-asset-header .yours-menu>summary {font-size:0;min-width:44px;padding:8px}
 [data-recued-yours] [data-yours-open-asset] {position:static;align-self:flex-start}
 [data-recued-yours] .yours-editor {padding:20px 16px;margin:0 auto 16px}
 [data-recued-yours] .yours-editor .yours-actions {padding-bottom:env(safe-area-inset-bottom,0px)}
 [data-recued-yours] .yours-fact {grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;padding:16px 0}
 [data-recued-yours] .yours-fact dt {grid-column:1}
 [data-recued-yours] .yours-fact dd {grid-column:1;grid-row:2}
 [data-recued-yours] .yours-fact dd.yours-fact-actions {grid-column:2;grid-row:1 / span 2}
 [data-recued-yours] .yours-fact .yours-menu {grid-column:2;grid-row:1 / span 2}
 [data-recued-yours] dl:not(.yours-facts) {grid-template-columns:1fr}
 [data-recued-yours] .yours-change-pair {grid-template-columns:1fr}
 [data-recued-yours] dl.yours-review-facts {grid-template-columns:1fr}
 [data-recued-yours] .yours-review-facts>div {grid-template-columns:minmax(90px,.7fr) minmax(0,1fr);gap:12px}
 [data-recued-yours] .yours-pursuit {margin-inline-start:calc(var(--yours-pursuit-depth,0) * 14px)}
}
`;
