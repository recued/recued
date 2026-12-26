/** Shared account controls in Connections, Chat setup and AI / Models. */
export const AI_ACCOUNT_STYLES = `
.rq-ai-usage { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; min-width: 0; max-width: 34rem; margin-block: 6px; font-size: 12px; font-variant-numeric: tabular-nums; line-height: 1.45; color: var(--fg-muted); }
.rq-ai-usage:has(.rq-ai-refresh) { grid-template-columns: minmax(0,1fr) auto; column-gap: 10px; }
.rq-ai-usage .rq-ai-refresh { grid-column: 2; grid-row: 1 / span 3; align-self: center; background: none; color: var(--accent); border: none; padding: 6px; font-size: 12px; cursor: pointer; }
.rq-ai-usage > span:first-child { font-weight: 550; color: var(--fg); }
.rq-ai-usage progress { appearance: none; overflow: hidden; height: 6px; width: 100%; border: 0; border-radius: 8px; background: var(--border); --fill: var(--accent, #176a60); }
.rq-ai-usage progress::-webkit-progress-bar { background: var(--border); }
.rq-ai-usage progress::-webkit-progress-value { background: var(--fill); }
.rq-ai-usage progress::-moz-progress-bar { background: var(--fill); }
.rq-ai-usage[data-limit=reached] progress { --fill: var(--danger); }
.rq-ai-usage[data-limit=reached] > span:last-of-type { color: var(--danger); }
.rq-ai-impact { width: 100%; box-sizing: border-box; min-width: 0; font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; margin-block: 8px; }
.rq-ai-impact ul { margin: 6px 0; list-style: none; padding: 0; overflow: auto; max-height: min(32vh, 16rem); }
.rq-ai-impact li { padding: 7px 0; border-top: 1px solid var(--border); }
.rq-ai-impact li span { display: block; font-size: 12px; color: var(--fg-muted); }
dialog.rq-ai-review { background: var(--surface); color: var(--fg); padding: 20px; border: 1px solid var(--border); border-radius: 12px; box-sizing: border-box; width: min(430px, calc(100vw - 28px)); max-height: 90dvh; overflow: auto; overflow-wrap: anywhere; margin: auto; }
dialog.rq-ai-review::backdrop { background: rgb(0 0 0 / 38%); }
.rq-ai-review h3 { font-size: 16px; margin: 0; }
.rq-ai-review p { font-size: 14px; line-height: 1.5; }
.rq-ai-review-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px; flex-wrap: wrap; }
.rq-ai { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; min-width: 0; container-type: inline-size; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.rq-ai :where(*) { min-width: 0; box-sizing: border-box; }
.rq-ai [hidden] { display: none !important; }
.rq-ai p { margin: 0; }
.rq-ai .rq-ai-note { margin: 0; color: var(--fg-muted); font-size: 12px; line-height: 1.5; }
.rq-ai :is(.rq-ai-actions, .rq-ai-heading) { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; }
.rq-ai :is(.rq-ai-signin, .rq-ai-add, .rq-ai-tools, .rq-ai-feedback, .rq-ai-confirm) { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: start; gap: 8px; }
.rq-ai .rq-ai-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: end; gap: 10px 14px; }
.rq-ai .rq-ai-fields > :only-child { grid-column: 1 / -1; }
.rq-ai .rq-ai-search { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; }
.rq-ai .rq-ai-search input { grid-area: 1 / 1; }
.rq-ai .rq-ai-models { grid-template-columns: minmax(0, 1.6fr) minmax(140px, 1fr) auto; }
.rq-ai .rq-ai-limit { display: grid; grid-template-columns: minmax(120px, 1fr) 2fr; align-items: end; gap: 6px 14px; }
.rq-ai .ai-models-field { display: grid; width: 100%; gap: 6px; font-size: 12px; }
.rq-ai :is(input:not([type=checkbox]), select) { width: 100%; min-height: var(--wc-control-h, 40px); font-size: 13px; text-overflow: ellipsis; }
.rq-ai .rx-btn { min-height: var(--wc-control-h, 40px); font-size: 12px; white-space: normal; }
.rq-ai .rq-ai-badge { display: inline-flex; gap: 6px; align-items: center; color: var(--accent); font-size: 12px; font-weight: 600; }
.rq-ai-badge::before { content: ''; flex: none; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.rq-ai-badge:not([data-status="connected"]) { color: var(--danger); }
.rq-ai .rq-ai-feedback, .rq-ai .rq-ai-confirm { width: 100%; padding: 10px 12px; background: var(--accent-weak); border-radius: var(--wc-radius, 9px); }
.rq-ai .rq-ai-confirm, .rq-ai [role=alert] { color: var(--danger); }
.rq-ai .rq-ai-confirm, .rq-ai .rq-ai-feedback[role=alert] { background: color-mix(in srgb, var(--danger) 7%, var(--surface)); }
.rq-ai .rq-ai-device code { font-size: 17px; letter-spacing: .08em; font-weight: 650; user-select: all; }
.rq-ai .rq-ai-toolbar strong { margin-inline-end: auto; }
.rq-ai .rq-ai-account { display: grid; gap: 10px 18px; align-items: center; padding: 14px 0; border-top: 1px solid var(--border); }
.rq-ai .rq-ai-identity { display: grid; gap: 3px; }
.rq-ai .rq-ai-address { font-weight: 500; }
.rq-ai .rq-ai-remove { margin-inline-start: auto; color: var(--danger); border-color: transparent; background: transparent; }
.rq-ai .rq-ai-remove:hover { border-color: currentColor; }
.rq-ai .rq-ai-add { border-top: 1px solid var(--border); padding-top: 16px; }
.rq-ai .rq-ai-add .rq-ai-signin { width: 100%; }
.rq-ai .rq-ai-submit { padding-top: 12px; border-top: 1px solid var(--border); }
.rq-ai .rq-ai-extra { display: flex; align-items: start; flex-wrap: wrap; gap: 0 24px; }
.rq-ai-extra details[open], .rq-ai-limit [role=alert] { flex-basis: 100%; grid-column: 1 / -1; }
.rq-ai details > summary { cursor: pointer; font-weight: 500; min-height: var(--wc-control-h, 40px); padding: 10px 0; }
.rq-ai details[open] > :not(summary) { margin-block: 8px; }
@container (min-width: 590px) {
  .rq-ai-account { grid-template-columns: 1fr 1.3fr; }
  .rq-ai .rq-ai-tools { justify-items: end; }
  .rq-ai-tools .rq-ai-actions { justify-content: flex-end; }
  .rq-ai .rq-ai-add .rq-ai-signin { grid-template-columns: minmax(200px, 1fr) auto; align-items: end; }
  .rq-ai-add .rq-ai-signin > :is(p, label:not(:first-child)) { grid-column: 1 / -1; }
  .rq-ai-add .rq-ai-signin > button:not(:nth-child(2)) { grid-column: 1 / -1; }
  .rq-ai-account > :is(.rq-ai-confirm, .rq-ai-feedback) { grid-column: 1 / -1; }
}
@container (max-width: 500px) {
  .rq-ai .rq-ai-extra { justify-content: space-between; gap: 0 12px; }
  .rq-ai .rq-ai-tools .rq-ai-actions { gap: 4px 8px; width: 100%; }
  .rq-ai .rq-ai-fields { grid-template-columns: minmax(0, 1fr); }
  .rq-ai .rq-ai-models { grid-template-columns: minmax(0, 1fr) minmax(0, .95fr); }
  .rq-ai-models > :first-child { grid-column: 1 / -1; }
  .rq-ai .rq-ai-limit { grid-template-columns: minmax(0, 1fr); }
  .rq-ai .rq-ai-submit { gap: 8px; }
  .rq-ai-submit > button { flex: 1 auto; }
}
@container (max-width: 300px) {
  .rq-ai .rq-ai-models { grid-template-columns: minmax(0, 1fr); }
}
`;
