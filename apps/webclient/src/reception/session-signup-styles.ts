const panel = '.reception-session-signups';
const route = `[data-recued-reception-route]:has(${panel})`;

export const SESSION_SIGNUP_STYLES = `
${route} .reception-route-subtitle { display: none; }
${route} :is(.reception-route-header, [data-recued-reception-route-tabs], .customer-work-tabs) { margin-bottom: 10px; }
${route} .customer-work-tabs { padding-block: 0; }
${panel} {
  --signup-control: var(--wc-control-h, 40px);
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px;
  font-size: 14px; line-height: 1.45; overflow-wrap: anywhere;
}
${panel} [hidden] { display: none !important; }
${panel} :is(h2,h3,h4,p,ul) { margin: 0; }
${panel} h2 { font-size: 20px; line-height: 1.3; }
${panel} h3 { font-size: 15px; line-height: 1.4; }
${panel} :is(.signup-stack, [role=tabpanel]) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
${panel}:has(form, [data-signup-move-heading], [data-signup-action=publish]) { max-width: 760px; }
${panel} :is(.signup-bar, .signup-actions, .signup-tools, .signup-guest, .signup-seats, .signup-copy) {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0;
}
${panel} :is(.signup-bar, .signup-guest, .signup-tools) { justify-content: space-between; }
${panel} .signup-card { padding: 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); }
${panel} .signup-field { display: grid; min-width: 0; gap: 5px; }
${panel} .signup-copy { align-items: end; }
${panel} .signup-copy label { flex: 1 1 20rem; }
${panel} fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
${panel} :is(button,input,select) {
  max-width: 100%; min-width: 0; min-height: var(--signup-control); box-sizing: border-box; padding: 7px 12px;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface); color: inherit; font: inherit;
}
${panel} :is(input,select) { width: 100%; }
${panel} :is(button, .signup-bar a) {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-weight: 600; font-size: 13px;
}
${panel} .signup-bar a { min-height: var(--signup-control); text-decoration: none; color: var(--accent); }
${panel} .signup-bar a:hover { text-decoration: underline; }
${panel} button:enabled { cursor: pointer; }
${panel} button:disabled { opacity: .6; }
${panel} button:enabled:hover { background: var(--surface-sunk); }
${panel} .signup-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent, #fff); }
${panel} .signup-primary:enabled:hover { background: var(--accent); filter: brightness(.92); }
${panel} :is(button,a,input,select):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${panel} [role=alert] { color: var(--fail); }
${panel} .signup-filters { display: grid; grid-template-columns: minmax(0, 1fr) minmax(13rem, 24%); gap: 8px; }
${panel} .signup-search { display: flex; align-items: center; position: relative; min-width: 0; }
${panel} .signup-tools .signup-search { flex: 1 1 18rem; max-width: 32rem; }
${panel} .signup-search svg { position: absolute; left: 12px; pointer-events: none; color: var(--fg-muted); }
[data-recued-webclient-content] ${panel} .signup-search input[type=search] { padding-inline-start: 38px; }
${panel} .signup-result-count { margin-bottom: 8px; justify-content: flex-start; }
${panel} .signup-result-count button:last-child[data-signup-action=more-signups] { margin-inline-start: auto; }
${panel} [data-signup-action=clear] { border: 0; color: var(--accent); background: none; }
${panel} ul {
  list-style: none; padding: 0; border: 1px solid var(--border); border-radius: 12px; background: var(--surface);
}
${panel} :is(.signup-session, .signup-guest) { padding: 12px 16px; }
${panel} li + li { border-block-start: 1px solid var(--border); }
${panel} .signup-session { display: grid; grid-template-columns: minmax(0,1fr) auto 18px; gap: 4px 16px; align-items: center; position: relative; }
${panel} .signup-session h3 a { color: var(--fg); text-decoration: none; }
${panel} .signup-session h3 a::after { content: ''; position: absolute; inset: 0; }
${panel} .signup-session:is(:hover,:focus-within) h3 a { color: var(--accent); text-decoration: underline; }
${panel} :is(.signup-hint, .signup-heading p, .signup-session p, .signup-session svg, .signup-guest p, .signup-result-count) {
  color: var(--fg-muted); font-size: 13px;
}
${panel} .signup-heading { display: grid; align-items: center; gap: 4px 12px; }
${panel} .signup-seats { font-size: 13px; gap: 4px 10px; }
${panel} :is(.signup-state, [role=tab] span) {
  display: inline-block; background: var(--surface-sunk); color: var(--fg-muted);
  border-radius: 12px; padding: 3px 9px; line-height: 1.35; font-size: 12px; font-weight: 600;
}
${panel} :is([data-state=open], [role=tab][aria-selected=true] span, .signup-guest .signup-attendance) {
  color: var(--accent); background: var(--accent-weak);
}
${panel} .signup-state:is([data-state=waitlist], [data-state=event_changed]) { color: var(--fg); background: color-mix(in srgb, #eea316 18%, var(--surface)); }
${panel} .signup-guest .signup-attendance { display: inline-block; border-radius: 5px; padding: 1px 5px; font-size: 12px; }
${panel} [role=tablist] {
  display: flex; width: fit-content; max-width: 100%; gap: 3px; padding: 3px; box-sizing: border-box;
  background: var(--surface-sunk); border: 1px solid var(--border); border-radius: 11px;
}
${panel} [role=tab] { background: transparent; color: var(--fg-muted); border: 0; }
${panel} button[role=tab][aria-selected=true] { color: var(--fg); background: var(--surface); box-shadow: 0 1px 3px rgb(0 0 0 / 10%); }
@media (min-width: 901px) {
  ${panel} .signup-roster-head { display: grid; grid-template-columns: auto minmax(0,1fr) auto; align-items: center; gap: 20px; }
  ${panel} .signup-roster-head .signup-bar { display: contents; }
  ${panel} .signup-roster-head .signup-bar button { grid-column: 3; grid-row: 1; }
  ${panel} .signup-heading { border-inline-start: 1px solid var(--border); padding-inline-start: 20px; grid-template-columns: minmax(0,1fr) auto; }
  ${panel} .signup-heading .signup-seats { grid-column: 2; grid-row: 1 / 3; }
  ${panel} .signup-session .signup-state { min-width: 9rem; text-align: center; }
}
@media (max-width: 900px) {
  ${panel} .signup-roster-head { display: grid; gap: 8px; }
  ${panel} .signup-session { grid-template-columns: minmax(0,1fr) 18px; gap: 5px 0; }
  ${panel} .signup-session > svg { grid-column: 2; grid-row: 1 / 3; }
}
@media (max-width: 640px) {
  ${route} :is(.reception-route-header, [data-recued-reception-route-tabs], .customer-work-tabs) { margin-bottom: 7px; }
  ${route} :is([data-recued-reception-route-tabs], .customer-work-tabs) { width: 100%; gap: 2px; }
  ${route} :is(.reception-route-tab, .customer-work-tabs a) {
    display: flex; align-items: center; justify-content: center; flex: 1 0 min-content; min-height: 44px;
    padding: 4px; font-size: 12px; line-height: 1.3; text-align: center; white-space: normal; overflow-wrap: normal;
  }
  ${panel} { --signup-control: 44px; }
  ${panel}, ${panel} [role=tabpanel] { gap: 8px; }
  ${panel} :is(input,select) { font-size: 16px; }
  ${panel} button { font-size: 12px; padding-inline: 9px; }
  ${panel} .signup-directory .signup-actions { width: 100%; }
  ${panel} .signup-actions { gap: 6px; }
  ${panel} .signup-actions button { flex: auto; }
  ${panel} .signup-filters { grid-template-columns: minmax(0, 1fr) minmax(0, 40%); gap: 6px; }
  ${panel} .signup-filters select { padding-inline: 6px; }
  ${panel} .signup-search svg { left: 8px; }
  [data-recued-webclient-content] ${panel} .signup-search input[type=search] { font-size: 16px; padding-inline: 31px 4px; }
  ${panel} :is(.signup-directory button, [role=tab]) { padding-inline: 6px; gap: 4px; }
  ${panel} [role=tablist] { width: 100%; }
  ${panel} [role=tab] { flex: auto; }
  ${panel} :is(.signup-session, .signup-guest) { padding: 10px; }
  ${panel} .signup-guest .signup-actions { width: 100%; }
  ${panel} .signup-heading .signup-seats { justify-content: space-between; }
  ${panel} .signup-result-count { gap: 4px; }
  ${panel} .signup-result-count button { padding-inline: 6px; }
  ${panel} :is(.signup-hint, .signup-session p, .signup-seats, .signup-guest p, .signup-heading p, .signup-result-count) { font-size: 12px; }
  ${panel} .signup-guest > div:first-child { flex: 1 1 9rem; min-width: 0; }
}
@media (max-width: 370px) {
  ${panel} .signup-directory svg { display: none; }
  ${panel} .signup-actions button { padding-inline: 5px; }
  ${panel} .signup-guest .signup-actions { gap: 4px; }
  ${panel} [role=tab] span { padding-inline: 5px; }
  ${panel} .signup-filters { grid-template-columns: minmax(0, 1fr); }
}
`;
