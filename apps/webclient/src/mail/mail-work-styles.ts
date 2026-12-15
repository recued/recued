export const MAIL_WORK_STYLES = `
.mail-work { max-width:960px; margin:0 auto; padding:24px; color:var(--fg); }
.mail-work > header, .mail-work .work-actions { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin:14px 0; }
.mail-work h1 { font-size:24px; margin:12px 0; }
.mail-work h2 { font-size:19px; margin:24px 0 10px; }
.mail-work h3 { font-size:15px; margin:18px 0 8px; }
.mail-work p, .mail-work li { line-height:1.55; }
.mail-work small { color:var(--fg-muted); }
.mail-work label { display:block; font-weight:500; margin:12px 0; }
.mail-work input, .mail-work textarea, .mail-work select {
  box-sizing:border-box; display:block; width:100%; margin-top:6px; padding:10px;
  border:1px solid var(--border); border-radius:6px; color:inherit; background:var(--surface); font:inherit;
}
.mail-work textarea { min-height:84px; resize:vertical; }
.mail-work a { color:var(--rx-accent, var(--accent, #0e7490)); }
.mail-work button { padding:8px 14px; cursor:pointer; border:1px solid var(--border); border-radius:6px; background:var(--surface, white); color:inherit; font:inherit; }
.mail-work button[data-work-primary] { color:var(--on-accent); background:var(--accent, #0e7490); border-color:transparent; }
.mail-work button[data-work-action=confirm-delete] { color:var(--on-danger); background:var(--danger, #b84138); border-color:transparent; }
.mail-work button:hover:not(:disabled) { filter:brightness(.96); }
.mail-work button:disabled { cursor:wait; opacity:.6; }
.mail-work .work-card { border:1px solid var(--border); border-radius:8px; padding:16px; margin:10px 0; overflow-wrap:anywhere; }
.mail-work .work-card a { text-decoration:underline; }
.mail-work .work-meta { display:block; margin-top:5px; }
.mail-work .work-notice { border-left:3px solid var(--accent, #7182bb); padding:10px 14px; background:var(--surface); }
.mail-work [role=alert] { color:var(--danger, #b84138); }
.mail-work ul { padding-left:22px; }
.mail-work .work-evidence { display:flex; flex-wrap:wrap; gap:4px 8px; font-size:12px; margin:2px 0 0; }
.mail-work :focus-visible { outline:2px solid var(--accent, #7182bb); outline-offset:3px; }

.mail-work--detail { box-sizing:border-box; inline-size:100%; overflow-wrap:anywhere; }
.mail-work--detail > header { gap:8px; margin:0 0 12px; font-size:13px; }
.work-heading { display:grid; gap:12px 20px; margin-block-end:12px; }
.work-heading h1 { margin:0 0 4px; font-size:26px; }
.work-heading p { margin:6px 0 0; font-size:14px; }
.work-commands { display:flex; flex-wrap:wrap; align-items:flex-start; gap:8px; }
.work-command { position:relative; min-inline-size:0; max-inline-size:100%; }
.work-command[open] { flex-basis:100%; }
.work-command > summary {
  box-sizing:border-box; display:flex; align-items:center; gap:8px; min-height:44px;
  padding:7px 12px; border:1px solid var(--border); border-radius:var(--wc-radius, 9px); background:var(--surface);
}
.work-command > summary::-webkit-details-marker { display:none; }
.work-command > summary::before {
  content:""; width:0; height:0; border-block:4px solid transparent; border-inline-start:6px solid currentColor;
}
.work-command[open] > summary::before { transform:rotate(90deg); }
.mail-work--detail summary { cursor:pointer; }
.work-command-panel { box-sizing:border-box; display:grid; gap:6px; padding:12px; border:1px solid var(--border); border-radius:var(--wc-radius, 9px); margin-top:5px; background:var(--surface); }
.work-command-panel > label, .work-command-panel > p { margin:0; }
.mail-work--detail .work-commands button, .mail-work--detail .work-review-header button { min-height:44px; }
.mail-work--detail > .work-notice { border-radius:6px; margin:0 0 14px; padding:7px 12px; font-size:13px; }
.mail-work--detail > .work-notice[data-work-stale] { border-left-color:var(--warning, #a15c13); }
.mail-work--detail > .work-notice p { margin:4px 0; }
.work-detail-grid, .work-detail-side { display:grid; gap:12px; align-items:start; min-inline-size:0; }
.work-panel { min-inline-size:0; border:1px solid var(--border); border-radius:var(--wc-radius, 9px); padding:12px 14px; background:var(--surface); }
.work-panel > summary { font-weight:600; }
.work-panel summary { min-height:44px; align-content:center; }
.work-panel h2 { margin:0; font-size:17px; }
.work-panel p { margin:6px 0; }
.work-panel h3 { margin:12px 0 2px; font-size:14px; }
.work-review-header { display:flex; justify-content:space-between; flex-wrap:wrap; align-items:center; gap:6px 12px; }
.work-review-claim { border-top:1px solid var(--border); margin-top:9px; }
.work-review-claim ul { margin:4px 0 8px; }
.mail-work .work-source-list { list-style:none; padding:0; margin:2px 0; }
.work-source-row { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px 12px; padding:5px 0; border-bottom:1px solid var(--border); }
.work-source-row > div { flex:1 1 10rem; min-width:0; }
.work-source-row a { font-weight:550; }
.work-source-row small { display:block; }
.work-source-row summary { font-size:13px; }
.work-sources > details { margin-top:10px; font-size:13px; }
.work-source-search > div { margin-top:8px; }
.work-source-search .work-actions { margin:8px 0; }
.work-source-search label { margin:8px 0; }
@media (width > 1100px) and (hover:hover) and (pointer:fine) {
  .mail-work--detail { max-width:1200px; padding:18px 24px 28px; }
  .work-heading { display:flex; justify-content:space-between; flex-wrap:wrap; align-items:flex-start; }
  .work-heading > div:first-child { flex:1 1 15rem; min-width:0; }
  .work-detail-grid { grid-template-columns:minmax(0, 1.65fr) minmax(290px, 1fr); gap:16px; }
  .work-command-panel { position:absolute; z-index:2; inset-inline-end:0; inline-size:18rem; box-shadow:var(--shadow-md, 0 4px 18px #0002); }
  .work-command[open] { flex-basis:auto; }
  .work-command > summary, .mail-work--detail .work-commands button, .mail-work--detail .work-review-header button { min-height:38px; }
  .work-panel summary { min-height:24px; }
  .work-panel > summary { min-height:28px; }
}
@media (max-width:600px) { .mail-work { padding:14px; } }
`;
