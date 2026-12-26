export const EMAIL_SETUP_STYLES = `
.email-guide { --tint: color-mix(in srgb, var(--accent) 9%, var(--surface));
  --wash: color-mix(in srgb, var(--fg) 4%, var(--surface));
  box-sizing:border-box; width:min(100%,1100px); margin:0 auto; padding:clamp(14px,2.4vw,28px);
  font-size:14px; line-height:1.5; color:var(--fg); overflow-wrap:anywhere; container-type:inline-size; }
.email-guide * { box-sizing:border-box; min-width:0; }
.email-guide :is(h1,h2,h3,p) { margin:0; }
.email-guide h1 { margin:10px 0 14px; font-size:clamp(22px,3vw,28px); line-height:1.2; letter-spacing:-.035em; }
.email-guide h2 { font-size:20px; line-height:1.25; letter-spacing:-.02em; }
.email-guide :is(p,small) { color:var(--muted); font-size:13px; }
.email-guide :is(p,select,textarea,input) { margin-top:5px; }
.email-guide :is([tabindex],input,select,button,textarea,a) { scroll-margin-block:14px; }
.email-guide :is(a,button,select,input,textarea):focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
.email-guide a, .email-guide .eg-link { color:var(--accent); font-weight:600; text-underline-offset:3px; }
.email-guide :is(button,select,textarea,input) { background:var(--surface); color:inherit; border:1px solid var(--border);
  border-radius:8px; padding:9px 11px; min-height:40px; font:inherit; font-weight:400; }
.email-guide :is(select,input,textarea) { width:100%; display:block; }
.email-guide textarea { resize:vertical; }
.email-guide label { display:block; margin-top:14px; font-weight:600; }
.email-guide button { font-weight:600; cursor:pointer; }
.email-guide button:hover:enabled { border-color:var(--accent); }
.email-guide button:disabled { cursor:default; opacity:.55; }
.email-guide .eg-link { background:none; border:0; padding:0; min-height:38px; }
.email-guide .eg-primary { width:100%; color:var(--on-accent); background:var(--accent); border-color:var(--accent); margin-top:18px; min-height:44px; }
.email-guide .eg-primary:disabled { background:var(--wash); color:var(--muted); border-color:var(--border); opacity:1; }
.email-guide .eg-jobs { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; margin:0 0 14px; }
.email-guide .eg-jobs button { display:flex; align-items:center; gap:12px; text-align:left; padding:12px 15px; border-radius:12px; }
.email-guide .eg-jobs button[aria-pressed=true] { background:var(--tint); border-color:var(--accent); box-shadow:inset 0 0 0 1px var(--accent); }
.email-guide .eg-jobs button:after { content:''; width:16px; height:16px; border:1px solid var(--border);
  border-radius:50%; margin-left:auto; flex:none; box-sizing:border-box; }
.email-guide .eg-jobs button[aria-pressed=true]:after { border:5px solid var(--accent); }
.email-guide .eg-jobs svg { width:38px; height:38px; flex:none; background:var(--wash); border-radius:11px; padding:9px;
  fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; }
.email-guide .eg-jobs button[aria-pressed=true] svg { color:var(--on-accent); background:var(--accent); }
.email-guide .eg-jobs small { display:block; font-weight:400; }
.email-guide .eg-columns { display:grid; grid-template-columns:minmax(0,1.34fr) minmax(0,1fr); gap:16px; align-items:start; }
.email-guide section { scroll-margin-top:16px; }

.email-guide .eg-card { border:1px solid var(--border); background:var(--surface); border-radius:16px; padding:clamp(15px,2vw,22px); }
.email-guide :is(header,.eg-fact,.eg-tabs) { display:flex; flex-wrap:wrap; align-items:center; gap:8px; justify-content:space-between; }
.email-guide header small { color:var(--accent); background:var(--tint); border-radius:6px; padding:4px 9px; font-weight:600; }
.email-guide .eg-tabs { justify-content:start; gap:16px; margin:6px 0 12px; border-bottom:1px solid var(--border); }
.email-guide .eg-tabs button { background:none; border:0; border-bottom:2px solid transparent; padding:8px 0; border-radius:0; color:var(--muted); }
.email-guide .eg-tabs button[aria-pressed=true] { color:var(--accent); border-color:var(--accent); }
.email-guide .eg-from strong { color:var(--fg); }
.email-guide :is(.eg-message,.eg-result,.eg-alert) { border-radius:3px 12px 12px; background:var(--wash); padding:13px; margin-top:9px; }
.email-guide .eg-result { border-radius:12px 3px 12px 12px; background:var(--tint); margin:12px 0; }
.email-guide .eg-result div { font-size:16px; margin:8px 0; }
.email-guide :is(.eg-fact,.eg-review,.eg-result p) { border-top:1px solid var(--border); padding-top:11px; }
.email-guide .eg-fact select { width:auto; max-width:100%; margin:0; }
.email-guide .eg-review { margin-top:16px; }
.email-guide .eg-alert { border-left:3px solid var(--accent); }
.email-guide dt { color:var(--muted); margin-top:12px; font-size:13px; }
.email-guide dd { margin:0; font-weight:600; white-space:pre-line; }
.email-guide .eg-note { max-height:12em; overflow:auto; white-space:pre-wrap; padding:10px 12px; background:var(--wash); border-radius:8px; margin-top:6px; }
.email-guide .eg-preview { margin-block:14px 8px; font-size:13px; }
.email-guide .eg-modes { display:flex; gap:5px; border:1px solid var(--border); background:var(--wash);
  padding:4px; border-radius:12px; margin-bottom:16px; width:fit-content; max-width:100%; }
.email-guide .eg-modes button { padding:7px 18px; background:transparent; color:var(--muted); border-color:transparent; }
.email-guide .eg-modes button[aria-pressed=true] { background:var(--surface); border-color:var(--border); color:var(--fg); box-shadow:0 1px 3px #0001; }
.email-guide .eg-modes #eg-edit[aria-pressed=false] { background:var(--accent); color:var(--on-accent); }
.email-guide .eg-origin { margin:-4px 0 14px; }
.email-guide .eg-steps { padding:0; margin-block:18px; list-style:none; counter-reset:eg-line; }
.email-guide .eg-steps li { position:relative; padding:0 0 18px 40px; }
.email-guide .eg-steps li:last-child { padding-bottom:0; }
.email-guide .eg-steps li::before { counter-increment:eg-line; content:counter(eg-line); position:absolute; top:0; left:0;
  display:grid; place-items:center; color:var(--accent); background:var(--tint); width:28px; height:28px; border-radius:50%; font-weight:700; }
.email-guide .eg-steps li:not(:last-child)::after {content:''; position:absolute; top:32px; bottom:4px; left:14px; border-left:1px solid var(--border); }
.email-guide .eg-steps p { margin-top:2px; }
.email-guide .eg-side { position:sticky; top:16px; }
.email-guide .eg-rule { border-top:1px solid var(--border); padding-top:14px; }
.email-guide .eg-rule strong { display:flex; align-items:center; gap:8px; }
.email-guide .eg-rule svg { flex:none; width:17px; height:17px; color:var(--accent); }
.email-guide .eg-next,.email-guide .eg-done { margin-top:10px; border-radius:10px; padding:10px 12px; font-size:13px; background:var(--wash); }
.email-guide .eg-done { background:var(--tint); color:var(--accent); font-weight:600; }
.email-guide .eg-row { display:flex; flex-wrap:wrap; gap:6px 14px; margin-top:8px; align-items:center; }
.email-guide .eg-row button.eg-primary { width:auto; margin:0; padding-inline:18px; }
.email-guide .eg-next .eg-row { gap:6px; }
.email-guide [data-jump] { padding:6px 10px; min-height:36px; color:var(--accent); text-align:start; }
.email-guide .eg-writer { margin-top:16px; padding-top:1px; border-top:1px solid var(--border); }
.email-guide .eg-recovery { margin-block:12px; padding:14px; border-radius:10px; background:var(--tint); }
.email-guide .eg-recovery h3 { font-size:16px; }
.email-guide .eg-receipt { font-weight:600; color:var(--fg); background:var(--tint); padding:12px 14px; border-radius:10px; margin:0 0 10px; }
.email-guide #eg-error { margin:0 0 12px; background:var(--surface); border:1px solid var(--border); border-left:4px solid var(--accent); }
.email-guide .eg-card :is(h2, h3) { min-width:0; }
.email-guide .eg-card dd { margin:1px 0 0; }
.email-guide .eg-card > :is(input,select,textarea) { scroll-margin-top:44px; }
.email-guide .eg-link:hover:enabled,.email-guide a:hover { text-decoration:underline; }
.email-guide button:focus-visible,.email-guide a:focus-visible { outline-offset:2px; }
.eg-progress { position:fixed; z-index:5; bottom:24px; left:50%; transform:translateX(-50%); background:var(--surface);
  color:var(--fg); padding:12px 16px; border:1px solid var(--border); border-radius:10px; box-shadow:0 4px 16px #0002;
  width:max-content; max-width:85vw; font-size:14px; pointer-events:none; }
@media(max-height:720px) { .email-guide .eg-side { position:static; } }
@container (max-width:740px) {
  .email-guide .eg-columns { grid-template-columns:minmax(0,1fr); gap:12px; }
  .email-guide .eg-side { position:static; }
  .email-guide .eg-modes { width:100%; }
  .email-guide .eg-modes button { flex:1; padding-inline:5px; }
  .email-guide .eg-summary { display:none; }
  .email-guide .eg-summary + .eg-rule { border:0; padding:0; }
  .email-guide .eg-next { padding:8px 10px; }
  .email-guide .eg-next .eg-row { margin-top:5px; }
  .email-guide .eg-jobs svg { width:32px; height:32px; padding:6px; }
  .email-guide .eg-jobs { gap:6px; }
  .email-guide .eg-jobs button { flex-direction:column; text-align:center; padding:10px 3px; gap:5px; font-size:13px; }
  .email-guide .eg-jobs small { display:none; }
  .email-guide .eg-jobs button:after { display:none; }
  .email-guide :is(input,select,textarea) { font-size:16px; }
}
`;
