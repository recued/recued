import { DISH_START_STYLES } from './dish-page-styles.js';

export const FLOW_STYLES = `
${DISH_START_STYLES}
.automation-flow .af-dialog[open]:has(.af-starts) { display: grid; grid-template-rows: auto minmax(0, 1fr); }
.automation-flow .af-dialog [data-body]:has(> .af-starts) { min-height: 0; grid-template-rows: minmax(0, 1fr) auto; }
.automation-flow .af-starts { font-size: 14px; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; padding-inline: 4px; }
.automation-flow .af-starts > ul:first-child { padding-left: 18px; margin-bottom: 12px; }
.automation-flow .af-starts .dish-start-label { color: var(--muted); font-size: 12px; }
.automation-flow .af-starts .automation-row-error { color: var(--danger); }
.automation-flow .af-starts + .af-row { padding-top: 8px; border-top: 1px solid var(--border); }

.automation-flow {
  container-type:inline-size;
  --af-wash:color-mix(in srgb,var(--fg) 4%,var(--surface));
  --af-line:color-mix(in srgb,var(--fg) 22%,var(--surface));
  --af-soft:color-mix(in srgb,var(--accent) 8%,var(--surface));
  --af-muted:color-mix(in srgb,var(--fg) 72%,var(--surface));
  color:var(--fg);font-size:14px;line-height:1.5;
  margin:0 auto;width:min(100%,1160px);padding:clamp(12px,2.2vw,28px);overflow-wrap:anywhere;
}
.automation-flow,.automation-flow * {box-sizing:border-box;min-width:0}
.automation-flow :is(h1,h2,p,ol,ul) {margin:0}
.automation-flow h1 {font-size:clamp(22px,3vw,30px);line-height:1.2;letter-spacing:-.035em}
.automation-flow h2 {font-size:18px;letter-spacing:-.02em;line-height:1.35}
.automation-flow :is(button,select) {font:inherit;color:inherit;background:var(--surface);
  border:1px solid var(--border);padding:7px 12px;border-radius:9px;cursor:pointer;max-width:100%;font-weight:550}
.automation-flow a {color:var(--accent);font-weight:600;text-decoration:none}
.automation-flow a:hover {text-decoration:underline}
.automation-flow :focus-visible {outline:3px solid var(--accent);outline-offset:3px}
.automation-flow button:hover {border-color:var(--accent)}
.automation-flow .af-row,.automation-flow .af-between,.automation-flow .af-node-top {
  display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.automation-flow .af-between {justify-content:space-between}
.automation-flow .af-head {margin:12px 0 16px}
.automation-flow .af-top {gap:6px 10px}
.automation-flow .af-top #af-refresh {font-size:13px;min-height:36px}
.automation-flow .af-summary {display:grid;gap:5px}
.automation-flow .af-summary p {font-size:13px;color:var(--af-muted)}
.automation-flow .af-kind {color:var(--af-muted);font-size:13px;font-weight:550}
.automation-flow [data-tone=quiet] {--ink:var(--af-muted)}
.automation-flow .af-summary .af-badge {font-size:12px;display:inline-flex;align-items:center;gap:6px}
.automation-flow .af-badge:before {content:"";width:7px;height:7px;background:currentColor;border-radius:50%;flex:none}
.automation-flow .af-back,.automation-flow .af-links,.automation-flow .af-tabs {font-size:13px}
.automation-flow .af-back a+a {border-left:1px solid var(--border);padding-left:12px}
.automation-flow .af-toolbar {margin-bottom:16px;border-bottom:1px solid var(--border);padding-bottom:12px}
.automation-flow .af-tabs {padding:4px;display:flex;flex-wrap:wrap;border-radius:12px;background:var(--af-wash)}
.automation-flow .af-tabs button {font-weight:600;background:transparent;border-color:transparent;color:var(--af-muted)}
.automation-flow .af-tabs button[aria-pressed=true] {color:var(--accent);background:var(--surface);border-color:var(--border);
  box-shadow:0 1px 3px #0000000d}
.automation-flow .af-pick {margin:0 0 14px;display:flex;align-items:end;flex-wrap:wrap;gap:10px}
.automation-flow .af-pick label {display:grid;gap:5px;font-weight:550;flex:1 1 245px;max-width:100%}
.automation-flow .af-pick label:first-child:not(:only-child):has(+ label) {flex:0 1 178px}
.automation-flow .af-pick select,.automation-flow .af-jump select {
 display:block;width:100%;max-width:100%;font-weight:500;font-variant-numeric:tabular-nums;min-height:40px;text-overflow:ellipsis}
/* WebKit includes the longest native option in the parent's scroll area,
   even with a constrained select. Keep the focus ring inside that control. */
.automation-flow .af-pick label,.automation-flow .af-jump,.automation-flow .af-dialog label:has(>select) {overflow:clip}
.automation-flow select:focus-visible {outline-offset:-3px}
.automation-flow .af-pick label {grid-template-columns:minmax(0,1fr)}
.automation-flow .af-outcome {color:var(--fg);padding:13px 16px;margin-bottom:16px;border:1px solid var(--border);
 border-left:4px solid var(--ink);border-radius:12px;background:color-mix(in srgb,var(--ink) 5%,var(--surface))}
.automation-flow .af-outcome h2 {color:var(--ink)}
.automation-flow .af-outcome .af-id {display:flex;flex-wrap:wrap;gap:3px 12px;justify-content:space-between;
 border-top:1px solid var(--border);margin-top:8px;padding-top:7px}
.automation-flow .af-outcome .af-id span {font-size:12px;color:var(--af-muted);font-variant-numeric:tabular-nums}
.automation-flow .af-outcome p {margin-top:3px}
.automation-flow .af-outcome .af-between {gap:3px 12px}
.automation-flow .af-outcome a {font-size:13px}
.automation-flow .af-caption {color:var(--af-muted);margin-bottom:16px}
.automation-flow .af-warning {border:1px solid var(--border);border-left:3px solid var(--accent);padding:10px 12px;
  border-radius:8px;margin:0 0 12px;background:var(--af-wash)}
.automation-flow .af-empty {text-align:center;padding:36px 16px;border:1px dashed var(--af-line);border-radius:14px}
.automation-flow .af-empty p {color:var(--af-muted);margin:8px auto;max-width:48ch}
.automation-flow .af-diagram {display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:clamp(18px,2.7vw,34px);align-items:start}
.automation-flow ol {list-style:none;padding:0}
.automation-flow .af-jump {display:grid;align-items:center;grid-template-columns:auto minmax(0,1fr);gap:12px;
 font-size:13px;color:var(--af-muted);font-weight:600;margin-bottom:12px}
.automation-flow .af-jump select {color:var(--fg)}
.automation-flow .af-group {border-top:1px solid var(--border)}
.automation-flow .af-track>ol:has(+.af-group),.automation-flow .af-group[open] {padding-bottom:14px}
.automation-flow .af-group summary {cursor:pointer;display:grid;gap:5px 12px;align-items:center;
 grid-template-columns:auto minmax(0,1fr) 16px;min-height:52px;padding:10px 6px;font-size:13px;list-style:none}
.automation-flow .af-group summary::-webkit-details-marker {display:none}
.automation-flow .af-group summary:hover {color:var(--accent)}
.automation-flow .af-group summary span {color:var(--af-muted);font-variant-numeric:tabular-nums}
.automation-flow .af-group summary:after {content:"";width:7px;height:7px;transform:rotate(45deg);
 border:solid currentColor;border-width:0 1.5px 1.5px 0}
.automation-flow .af-group[open] summary:after {transform:rotate(225deg)}
.automation-flow .af-return {margin-top:14px;min-height:42px;font-size:13px}
.automation-flow .af-node {scroll-margin-block:8px}
.automation-flow .af-spine>li {position:relative}
.automation-flow .af-spine>li+li {padding-top:17px}
.automation-flow .af-spine>li+li:before,.automation-flow .af-spine>li+li:after {content:"";position:absolute;left:28px;top:0}
.automation-flow .af-spine>li+li:before {width:2px;height:14px;background:var(--af-line)}
.automation-flow .af-spine>li+li:after {width:7px;height:7px;top:6px;left:25px;transform:rotate(45deg);
  border:solid var(--af-line);border-width:0 2px 2px 0}
.automation-flow .af-node {--ink:var(--accent);display:flex;align-items:center;text-align:left;gap:12px;
  padding:12px 14px;width:100%;border-radius:13px;background:var(--surface);box-shadow:0 2px 5px #00000005;font-weight:400}
.automation-flow [data-tone=waiting] {--ink:light-dark(#945100,#ffbb63)}
.automation-flow [data-tone=stop] {--ink:var(--danger,#b23333)}
.automation-flow [data-tone=done] {--ink:light-dark(#19704c,#7edba7)}
.automation-flow .af-node[aria-pressed=true] {border-color:var(--accent);box-shadow:0 0 0 1px var(--accent);background:var(--af-soft)}
.automation-flow .af-mark {color:var(--ink);background:color-mix(in srgb,var(--ink) 10%,var(--surface));border-radius:50%;
  width:30px;height:30px;flex:none;display:grid;place-items:center;font-size:14px;font-weight:700}
.automation-flow .af-copy {flex:1}
.automation-flow .af-description {color:var(--af-muted);display:block;font-size:13px;margin-top:2px}
.automation-flow .af-meets,.automation-flow #af-inspect p.af-meets {color:light-dark(#945100,#ffbb63)}
.automation-flow .af-node .af-meets {display:block;margin-top:5px;font-size:13px}
.automation-flow .af-meeting {border-left:3px solid light-dark(#945100,#ffbb63);padding-left:12px;margin-top:14px}
.automation-flow .af-meeting .af-links {margin-top:5px}
.automation-flow .af-meeting .af-links+.af-meets {margin-top:12px}
.automation-flow .af-time {display:block;margin-top:3px;font-size:12px;color:var(--af-muted);font-variant-numeric:tabular-nums}
.automation-flow .af-chevron {color:var(--af-muted);font-size:19px}
.automation-flow small {font-size:11px;font-weight:650}
.automation-flow .af-node-top {gap:5px 9px}
.automation-flow .af-node-top small,.automation-flow .af-badge {color:var(--ink,var(--accent));padding:2px 8px;
  background:color-mix(in srgb,var(--ink,var(--accent)) 9%,var(--surface));border-radius:16px;max-width:100%}
.automation-flow .af-fork {display:grid;margin-left:28px;padding:5px 0 0 19px;border-left:2px solid var(--af-line);gap:5px}
.automation-flow .af-fork li {position:relative}
.automation-flow .af-fork li:before {content:"";position:absolute;left:-19px;top:25px;width:19px;border-top:2px solid var(--af-line)}
.automation-flow .af-fork .af-node {border-radius:10px;padding:9px 12px;gap:8px}
.automation-flow .af-fork .af-mark {width:23px;height:23px;border-radius:6px}
.automation-flow .af-fork .af-fork {margin-left:12px}
.automation-flow #af-inspect {position:sticky;top:15px;border:1px solid var(--border);border-radius:15px;
  padding:20px;background:var(--surface);max-height:calc(100dvh - 140px);overflow:auto}
.automation-flow .af-overline {display:block;color:var(--accent);letter-spacing:.06em;text-transform:uppercase;margin-bottom:8px}
.automation-flow #af-inspect p {margin-top:6px;color:var(--af-muted)}
.automation-flow .af-links {display:grid;gap:7px;margin-top:15px}
.automation-flow .af-links a {width:fit-content}
.automation-flow .af-facts {padding:0;list-style:none;font-size:13px}
.automation-flow .af-facts li {border-top:1px solid var(--border);padding:10px 0}
.automation-flow .af-facts li:first-child {margin-top:16px}
.automation-flow .af-hint {font-size:12px}
.automation-flow li>#af-inspect {position:static;margin-top:6px;max-height:none;padding:14px}
.automation-flow .af-tools {gap:8px;font-size:13px}
.automation-flow .af-tools :is(a,button) {display:inline-flex;align-items:center;justify-content:center;min-height:38px}
.automation-flow .af-tools a {gap:4px;padding-inline:6px}
.automation-flow .af-tools [data-af-tool=switch] {border-color:var(--af-line)}
.automation-flow .af-step-tools {margin:12px 0;display:flex;flex-wrap:wrap;gap:8px}
.automation-flow .af-notes {max-height:44dvh;overflow:auto}
.automation-flow .af-notes .af-choice {min-height:36px;padding:6px 10px;border-radius:8px;background:var(--af-wash)}
.automation-flow .af-primary {background:var(--accent);color:var(--on-accent,#fff);border-color:var(--accent)}
.automation-flow .af-primary:hover {filter:brightness(.92)}
.automation-flow button:disabled {opacity:.6;cursor:default}
.automation-flow .af-saved,.automation-flow #af-sample {padding:12px 16px;border-radius:12px;
  border:1px solid var(--accent);background:var(--af-soft);margin:0 0 16px}
.automation-flow #af-sample p {margin:6px 0}
.automation-flow #af-sample:not([hidden])~.af-diagram [data-example-path] {
  border-color:var(--accent);background:var(--af-soft);box-shadow:inset 4px 0 var(--accent)}
.automation-flow .af-dialog {width:min(580px,calc(100vw - 32px));max-width:100%;max-height:calc(100dvh - 36px);
  margin:auto;padding:20px 24px 24px;overflow:auto;overscroll-behavior:contain;box-shadow:0 20px 70px #0003;
  border:1px solid var(--border);border-radius:16px;background:var(--surface);color:var(--fg);font:inherit;overflow-wrap:anywhere}
.automation-flow .af-dialog.af-wide {width:min(860px,calc(100vw - 28px))}
.automation-flow .af-dialog::backdrop {background:rgb(10 20 35 / .46)}
.automation-flow .af-dialog>header {display:flex;align-items:center;gap:12px;justify-content:space-between;
  border-bottom:1px solid var(--border);padding-bottom:14px;margin-bottom:16px}
.automation-flow .af-dialog>header [data-close] {flex:none;white-space:nowrap}
.automation-flow .af-dialog>header small {color:var(--af-muted);font-size:12px}
.automation-flow .af-dialog>header h2 {margin-top:4px;font-size:20px;outline:0}
.automation-flow .af-dialog :is([data-body],.af-options,form,form div:not([hidden])) {display:grid;gap:14px}
.automation-flow .af-dialog .af-options button {text-align:left}
.automation-flow .af-dialog .af-options a {display:flex;align-items:center;min-height:36px;gap:6px}
.automation-flow .af-dialog form label:not([hidden]) {display:grid;gap:6px;font-size:13px;font-weight:600}
.automation-flow .af-dialog form label.af-choice {display:flex;align-items:center;gap:8px;font-weight:500}
.automation-flow .af-start-options {padding:0;margin:0;border:0}
.automation-flow .af-start-options legend {font-size:13px;font-weight:650;padding:0}
.automation-flow .af-start-options label {margin-top:6px;padding:9px;border:1px solid var(--border);border-radius:9px;
 cursor:pointer;min-height:44px}
.automation-flow .af-start-options input {flex:none;width:16px;height:16px;accent-color:var(--accent);margin:0}
.automation-flow .af-start-options label:has(:checked) {background:var(--af-soft);border-color:var(--accent)}
.automation-flow .af-dialog form .af-pair {grid-template-columns:repeat(auto-fit,minmax(min(100%,185px),1fr))}
.automation-flow .af-dialog form :is(input:not([type=checkbox],[type=radio]),textarea,select) {
  background:var(--surface);font:inherit;font-size:15px;font-weight:400;padding:10px;
  color:var(--fg);border:1px solid var(--af-line);width:100%;border-radius:8px;resize:vertical}
.automation-flow .af-dialog form p {color:var(--af-muted)}
.automation-flow .af-dialog [data-body]>ul {padding-left:18px;display:grid;gap:9px;white-space:pre-line}
.automation-flow .af-dialog>[role=alert] {margin-top:12px;border-left:3px solid var(--danger,#b23333);padding:8px 12px}
.automation-flow .af-dialog form [hidden] {display:none}
@container (width < 760px) {
 .automation-flow .af-tools {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;gap:6px}
 .automation-flow .af-tools :is(button,a) {min-height:42px;padding:6px 8px}
 .automation-flow .af-tools :last-child:nth-child(odd) {grid-column:1/-1}
 .automation-flow .af-back {gap:6px;font-size:12px}
 .automation-flow .af-back a+a {padding-left:6px}
 .automation-flow .af-back a {min-height:34px;display:inline-flex;gap:4px;align-items:center}
 .automation-flow .af-head {margin:7px 0 12px}
 .automation-flow .af-summary {gap:3px}
 .automation-flow .af-tabs button {min-height:40px}
 .automation-flow .af-toolbar {gap:8px;margin-bottom:12px;padding-bottom:10px}
 .automation-flow .af-group summary {padding:8px 2px;gap:4px 8px}
 .automation-flow .af-group summary span {font-size:12px}
 .automation-flow .af-outcome a {display:inline-flex;gap:4px;align-items:center;min-height:36px}
 .automation-flow .af-head .af-kind {font-size:12px}
 .automation-flow .af-pick {display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
 .automation-flow .af-pick select,.automation-flow .af-jump select {font-size:16px;min-height:44px}
 .automation-flow .af-pick button {min-height:42px}
 .automation-flow .af-outcome {padding:11px 12px}
 .automation-flow .af-dialog {padding:14px}
 .automation-flow .af-dialog form :is(input,textarea,select) {font-size:16px}
 .automation-flow .af-diagram {display:block}
 .automation-flow .af-node {padding:10px;gap:8px}
 .automation-flow .af-fork,.automation-flow .af-fork .af-fork {margin-left:12px;padding-left:10px}
 .automation-flow .af-fork li:before {left:-10px;width:10px}
 .automation-flow .af-fork .af-mark {display:none}
 .automation-flow .af-tabs {width:100%}
 .automation-flow .af-tabs button {padding:7px;flex:auto}
 .automation-flow .af-pick label:first-child:not(:only-child):has(+ label) {flex:auto}
}
@container (width < 315px) {
 .automation-flow .af-back a {font-size:12px}
 .automation-flow .af-top {flex-wrap:nowrap;gap:5px}
 .automation-flow .af-top #af-refresh {flex:none;font-size:12px;padding-inline:7px;min-height:40px}
 .automation-flow .af-back {gap:2px 6px}
 .automation-flow .af-back a+a span {display:none}
 .automation-flow .af-tabs button {padding-inline:4px;font-size:12px}
 .automation-flow .af-tools {font-size:12px}
}
@media (max-height:520px) {
 @container (350px <= width < 760px) {
  .automation-flow .af-tools:not(:has(:nth-child(5))) {display:flex}
  .automation-flow .af-tools :is(a,button) {font-size:12px;flex:auto;padding-inline:6px}
  .automation-flow .af-toolbar {padding-bottom:6px;margin-bottom:8px}
  .automation-flow .af-jump {margin-bottom:7px}
  .automation-flow .af-head {margin-block:4px 8px}
 }
}
`;
