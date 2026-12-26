export const ASSET_RULE_STYLES = `
[data-recued-yours][data-yours-rules-page] {padding-top:6px}
[data-yours-rules-page] .yours-masthead {margin:0}
[data-yours-rules-page]>.yours-navigation {margin-bottom:8px}
[data-yours-rules-page]>.yours-content {gap:8px}
[data-yours-rules-page] .yours-asset-header {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 12px}
[data-yours-rules-page] .yours-asset-header .yours-page-title {display:flex;flex-wrap:wrap;align-items:center;gap:2px 12px;min-width:0}
[data-yours-rules-page] .yours-page-title>h2 {flex-basis:100%}
[data-yours-rules-page] .yours-page-title>:is(p,.yours-asset-identity) {margin:0}
[data-recued-yours] .yours-section.yours-rules {min-width:0;border:0;padding-top:0;gap:8px;container:asset-rules / inline-size}
[data-recued-yours] .yours-rules-board {display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:10px;min-width:0}
[data-recued-yours] .yours-rule-list:not([hidden]) {display:flex;align-items:stretch;gap:6px;min-width:0;overflow:auto;padding:3px;scroll-padding:3px}
[data-recued-yours] .yours-rule-list>button {display:grid;align-content:center;gap:3px;text-align:start;flex-shrink:0;padding:9px 12px;max-width:min(84%,260px);min-width:0;white-space:normal;font-size:14px;line-height:1.3}
[data-recued-yours] .yours-rule-list>button[aria-pressed=true] {background:var(--accent-soft,var(--surface-sunk));border-color:var(--accent);color:var(--accent)}
[data-recued-yours] .yours-rule-list :is(strong,small) {display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
[data-recued-yours] .yours-rule-list small {font-size:12px;color:var(--fg-muted)}
[data-recued-yours] .yours-rule-detail {min-width:0}
[data-recued-yours] .yours-rule-detail>[hidden] {display:none}
[data-recued-yours] .yours-rule-detail>.yours-card {gap:8px;padding:14px;overflow-wrap:anywhere}
[data-recued-yours] .yours-rule-heading {display:flex;align-items:center;justify-content:space-between;gap:6px}
[data-recued-yours] .yours-rule-heading button {flex:none;padding-inline:10px;font-size:14px}
[data-recued-yours] .yours-rule-detail h3 {min-width:0;font-size:19px;line-height:1.25;letter-spacing:-.015em}
[data-recued-yours] .yours-rule-status,[data-recued-yours] .yours-rule-source {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:2px 12px}
[data-recued-yours] .yours-rule-status {padding:8px 12px;border-inline-start:3px solid var(--accent);background:var(--surface-sunk);font-size:15px}
[data-recued-yours] .yours-rule-source {font-size:13px;color:var(--fg-muted)}
[data-recued-yours] .yours-rule-detail :is(summary,.yours-rule-source a,.yours-rule-status a) {cursor:pointer;font-size:14px;line-height:1.4;padding-block:6px}
[data-recued-yours] .yours-rule-detail details[open] p {margin-block:6px}
[data-recued-yours] .yours-rule-detail .yours-actions {gap:6px}
[data-recued-yours] .yours-rule-detail .yours-actions button {font-size:14px;padding-inline:12px}
[data-recued-yours] [data-yours-rule-review]:not([hidden]) {display:flex;flex-wrap:wrap;align-items:center;gap:10px;order:1;grid-column:1/-1;padding:12px;border-inline-start:3px solid var(--accent);background:var(--surface-sunk);scroll-margin-block:96px;overflow-wrap:anywhere}
[data-recued-yours] [data-yours-rule-fact-hint]:empty {display:none}
@container asset-rules (min-width:700px) {
 [data-recued-yours] .yours-rules-board:has(.yours-rule-list:not([hidden])) {grid-template-columns:minmax(215px,32%) minmax(0,1fr);gap:16px}
 [data-recued-yours] .yours-rule-list:not([hidden]) {flex-direction:column;max-height:clamp(255px,53vh,660px)}
 [data-recued-yours] .yours-rule-list>button {max-width:none;width:100%;padding:12px}
 [data-recued-yours] .yours-rule-detail>.yours-card {padding:20px;gap:12px}
}
@media (max-width:760px) {
 [data-yours-rules-page] .yours-asset-header {gap:0 6px}
 [data-yours-rules-page] .yours-asset-header .yours-page-title {display:contents}
 [data-yours-rules-page] .yours-asset-header>.yours-actions {grid-area:1/2;display:flex;flex-wrap:wrap}
 [data-yours-rules-page] .yours-asset-header .yours-menu>summary {font-size:0;gap:0}
 [data-yours-rules-page] .yours-asset-header .yours-asset-identity {justify-content:end}
 [data-yours-rules-page] .yours-asset-header h2 {font-size:19px}
 [data-yours-rules-page] .yours-asset-header p {font-size:13px}
 [data-recued-yours] [data-yours-asset-rule-editor] {gap:8px;padding:12px}
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-preview {padding:10px;font-size:14px;line-height:1.4}
 [data-recued-yours] [data-yours-asset-rule-editor] :is(.yours-rule-trigger,.yours-rule-effects)>label {gap:4px}
 [data-recued-yours] .yours-rule-detail>.yours-card {gap:6px;padding:12px}
}
@media (min-width:620px) and (max-width:1279px) {
 [data-recued-yours] [data-yours-asset-rule-editor] {gap:12px;padding:18px}
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-trigger {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-trigger>:not(label:has([name=kind],[name=field])) {grid-column:1/-1}
}
@media (min-width:360px) and (max-width:1279px) {
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-effects {display:grid;order:1;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:8px 12px}
 [data-recued-yours] [data-yours-asset-rule-editor] .yours-rule-effects>:not(label:has([name=before],[name=on-day],[name=reaction],[name=notify])) {grid-column:1/-1}
}
@media (max-width:359px) {
 [data-recued-yours] .yours-rule-detail h3 {font-size:16px}
 [data-recued-yours] .yours-rule-heading button {padding-inline:6px;font-size:13px}
 [data-yours-rules-page] .yours-asset-header {grid-template-columns:minmax(0,1fr)}
 [data-yours-rules-page] .yours-asset-header .yours-page-title {display:flex}
 [data-yours-rules-page] .yours-asset-header>.yours-actions {grid-area:auto;justify-content:start}
}
`;
