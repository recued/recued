const panel = '.reception-polls';
const route = `[data-recued-reception-route]:has(${panel})`;

export const AVAILABILITY_POLL_STYLES = `
${route} .reception-route-subtitle { display: none; }
${route} :is(.reception-route-header, [data-recued-reception-route-tabs], .customer-work-tabs) { margin-bottom: 10px; }
${route} .customer-work-tabs { padding-block: 0; }
${panel} {
  --poll-control: var(--wc-control-h, 40px);
  color: var(--fg); overflow-wrap: anywhere; font-size: 14px; line-height: 1.4;
  container: poll / inline-size;
}
${panel}, ${panel} :is(.poll-stack, .poll-list, .poll-field) {
  display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 12px;
}
${panel} :is(h2,h3,p,fieldset,ul) { margin: 0; }
${panel} h2 { font-size: 20px; line-height: 1.3; }
${panel} h3 { font-size: 15px; }
${panel} :is(fieldset, ul) { padding: 0; border: 0; list-style: none; }
${panel} :is(.poll-actions, .poll-heading, .poll-row) {
  display: flex; flex-wrap: wrap; align-items: center; min-width: 0; gap: 8px;
}
${panel} .poll-heading { justify-content: space-between; }
${panel} .poll-muted { color: var(--fg-muted); font-size: 13px; }
${panel} [role=alert] { color: var(--fail); }
${panel} :is(.poll-card, .poll-options, .poll-directory, .poll-responses, .poll-decision) {
  border-radius: 12px; padding: 14px; border: 1px solid var(--border); background: var(--surface);
}
${panel} .poll-field { gap: 5px; }
${panel} .poll-row > .poll-field { flex: 1 1 180px; }
${panel} :is(button, .poll-button, input:not([type=radio]), textarea, select) {
  color: inherit; background: var(--surface); border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  min-height: var(--poll-control); padding: 7px 10px; font: inherit; box-sizing: border-box; max-width: 100%; min-width: 0;
}
${panel} :is(.poll-field, .poll-filters) :is(input, select, textarea) { width: 100%; }
${panel} :is(button, .poll-button, .poll-back) {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  font-weight: 600; font-size: 13px; text-decoration: none;
}
${panel} .poll-back { color: var(--accent); min-height: var(--poll-control); }
${panel} .poll-back:hover { text-decoration: underline; }
${panel} :is(button:enabled, label.poll-time) { cursor: pointer; }
${panel} button:enabled:hover, ${panel} label.poll-time:hover { background: var(--surface-sunk); }
${panel} button:disabled { opacity: .6; }
${panel} :is(button, a).poll-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent, #fff); }
${panel} :is(button:enabled, a).poll-primary:hover { background: var(--accent); filter: brightness(.92); }
${panel} :is(button,a,input,textarea,select):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${panel} :is([data-poll-action=guests], [data-poll-action=times], [data-poll-action=clear]) {
  color: var(--accent); border: none; background: transparent; padding-inline: 6px;
}
${panel} [data-poll-create] { max-width: 740px; }
${panel} .poll-filters { display: grid; grid-template-columns: minmax(0, 1fr) minmax(13rem, 24%); gap: 8px; }
${panel} .poll-filters label { display: flex; align-items: center; min-width: 0; position: relative; }
${panel} .poll-filters svg { position: absolute; left: 10px; pointer-events: none; color: var(--fg-muted); }
[data-recued-webclient-content] ${panel} .poll-filters input[type=search] { padding-inline-start: 36px; }
${panel} .poll-result-count { color: var(--fg-muted); font-size: 13px; margin-bottom: 8px; }
${panel} [data-poll-action=more] { margin-inline-start: auto; color: var(--fg); }
${panel} :is(.poll-directory, .poll-options, .poll-responses, .poll-responses ul) { gap: 0; padding: 0; }
${panel} .poll-directory li {
  display: grid; grid-template-columns: minmax(0,1fr) auto auto 18px; align-items: center;
  position: relative; gap: 3px 18px; border: 0; border-radius: 0; background: none; padding: 12px 16px;
}
${panel} :is(.poll-directory li + li, .poll-time + .poll-time, .poll-responses li) { border-top: 1px solid var(--border); }
${panel} .poll-directory h3 a { color: var(--fg); text-decoration: none; }
${panel} .poll-directory h3 a::after { content: ''; position: absolute; inset: 0; }
${panel} .poll-directory li:is(:hover,:focus-within) h3 a { color: var(--accent); text-decoration: underline; }
${panel} .poll-directory p { grid-column: 1; }
${panel} .poll-directory span.poll-muted { grid-area: 1 / 2 / 3; }
${panel} .poll-directory svg { color: var(--fg-muted); grid-area: 1 / 4 / 3; }
${panel} .poll-state {
  grid-area: 1 / 3 / 3; border-radius: 16px; padding: 4px 10px; min-width: 9rem; text-align: center;
  font-weight: 600; font-size: 12px; background: var(--surface-sunk); color: var(--fg-muted);
}
${panel} [data-state=open] { color: var(--accent); background: var(--accent-weak); }
${panel} .poll-detail-heading { display: grid; gap: 6px; }
${panel} :is(.poll-detail-times, .poll-detail-guests) { gap: 6px; }
${panel} .poll-time {
  display: flex; align-items: center; gap: 8px; min-height: 46px; padding: 5px 10px;
  line-height: 1.3; font-size: 13px; box-sizing: border-box;
}
${panel} .poll-time:first-child { border-radius: 11px 11px 0 0; }
${panel} .poll-time:last-child { border-radius: 0 0 11px 11px; }
${panel} .poll-time:is(:has(input:checked), .poll-chosen) {
  background: var(--accent-weak); box-shadow: inset 3px 0 var(--accent);
}
${panel} .poll-time input { flex: none; accent-color: var(--accent); margin: 0; }
${panel} .poll-time-copy { font-weight: 550; }
${panel} .poll-number {
  font-weight: 650; color: var(--fg-muted); background: var(--surface-sunk); border-radius: 5px;
  display: grid; place-items: center; width: 21px; height: 21px; flex: none; font-size: 12px;
}
${panel} .poll-time:is(:has(input:checked), .poll-chosen) .poll-number { background: var(--accent); color: var(--on-accent, #fff); }
${panel} .poll-tally { display: grid; text-align: center; margin-inline-start: auto; min-width: 3em; font-variant-numeric: tabular-nums; }
${panel} [data-leading] { font-weight: 650; color: var(--accent); }
${panel} .poll-decision { gap: 7px; padding: 10px; margin-top: 4px; }
${panel} .poll-decision-copy { display: grid; gap: 2px; }
${panel} [data-poll-decision-time] { font-weight: 650; }
${panel} .poll-decision-calendar .poll-row { align-items: end; }
${panel} .poll-decision-calendar .poll-field {
  grid-template-columns: auto minmax(0,1fr); align-items: center; font-size: 13px;
}
${panel} .poll-decision-calendar .poll-field span { max-width: 7em; }
${panel} .poll-detail-heading h2:focus { outline: none; }
${panel} .poll-guest-copy p { line-height: 1.35; }
${panel} .poll-decision .poll-actions button { width: 100%; }
${panel} [data-poll-response-summary]:empty { display: none; }
${panel} .poll-responses { --slot: 42px; --link: 0px; }
${panel} .poll-responses[data-open] { --link: var(--poll-control); }
${panel} .poll-guest {
  display: grid; grid-template-columns: minmax(0,1fr) auto var(--link); gap: 6px;
  align-items: center; padding: 6px 10px; font-size: 13px;
}
${panel} .poll-guest-header { font-size: 12px; color: var(--fg-muted); font-weight: 600; }
${panel} .poll-guest-header > span:last-child { text-align: center; }
${panel} .poll-guest .poll-guest-link { grid-column: 1 / -1; padding-block: 6px; }
${panel} .poll-guest-copy [data-availability=available] { color: var(--accent); font-weight: 600; }
${panel} .poll-slots { display: grid; grid-auto-flow: column; grid-auto-columns: var(--slot); justify-items: center; }
${panel} .poll-slots > :is(span, button) {
  display: grid; place-items: center; font-weight: 650; width: 100%; min-height: 32px;
  border-radius: 6px; padding: 0; background: transparent; border: 0;
}
${panel} .poll-slots > button { color: var(--accent); background: var(--surface-sunk); width: calc(100% - 3px); }
${panel} .poll-slots > span { color: var(--fg-muted); font-size: 15px; }
${panel} .poll-slots > [data-answer=available] { color: var(--accent); }
${panel} .poll-slots > button[aria-pressed=true]:enabled { color: var(--on-accent,#fff); background: var(--accent); }
${panel} .poll-slots > button:enabled:hover { border: 1px solid var(--accent); }
${panel} .poll-slots > [data-selected] { background: var(--accent-weak); }
@container poll (min-width: 850px) {
  ${panel} .poll-detail-heading { grid-template-columns: auto minmax(0,1fr) auto; align-items: center; gap: 18px; }
  ${panel} .poll-detail-heading .poll-heading { display: contents; }
  ${panel} .poll-detail-heading button { grid-area: 1 / 3; }
  ${panel} .poll-detail-heading > div:last-child { padding-inline-start: 18px; border-inline-start: 1px solid var(--border); }
  ${panel} .poll-detail-workspace { grid-template-columns: minmax(0, .86fr) minmax(0, 1.14fr); align-items: start; gap: 16px 20px; }
  ${panel} .poll-detail-guests { grid-area: 1 / 2; }
  ${panel} :is([data-poll-action=guests], [data-poll-action=times], .poll-detail-guests [data-poll-decision-time]) { display: none; }
  @media (min-height: 600px) {
    ${panel} .poll-detail-times { position: sticky; top: 10px; }
  }
}
@container poll (max-width: 970px) {
  ${panel} .poll-responses { --slot: 36px; }
}
@container poll (max-width: 640px) {
  ${panel} .poll-directory li { grid-template-columns: minmax(0,1fr) auto; gap: 4px; padding: 10px; }
  ${panel} .poll-directory svg { display: none; }
  ${panel} .poll-directory span.poll-muted { grid-area: 2 / 2; justify-self: end; }
  ${panel} .poll-state { grid-area: 1 / 2; min-width: 0; justify-self: end; padding: 3px 7px; }
  ${panel} .poll-detail-heading { grid-template-columns: auto minmax(0,1fr) auto; align-items: center; gap: 3px 8px; }
  ${panel} .poll-detail-heading > div { display: contents; }
  ${panel} .poll-detail-heading :is(.poll-back,button) span { display: none; }
  ${panel} .poll-detail-heading .poll-back { width: var(--poll-control); border: 1px solid var(--border); border-radius: 9px; }
  ${panel} .poll-detail-heading button { grid-area: 1 / 3; width: var(--poll-control); }
  ${panel} .poll-detail-heading p { grid-column: 1 / -1; }
  ${panel} .poll-detail-heading h2 { font-size: 18px; }
  ${panel} .poll-filters { grid-template-columns: minmax(0,1fr) minmax(0,40%); gap: 6px; }
  ${panel} .poll-filters select { padding-inline: 5px; }
  ${panel} .poll-directory p { text-wrap: pretty; }
  ${panel} :is(.poll-result-count,.poll-time,.poll-heading,.poll-actions) { gap: 5px; }
  ${panel} :is(.poll-muted, button, .poll-back, .poll-button, .poll-guest, .poll-result-count) { font-size: 12px; }
  ${panel} button { padding-inline: 7px; }
  ${panel} :is(input:not([type=radio]), select, textarea) { font-size: 16px; }
  ${panel} :is(.poll-detail, .poll-detail-workspace, .poll-decision) { gap: 8px; }
  ${panel} .poll-time { min-height: 44px; padding: 4px 8px; }
  ${panel} .poll-guest { padding: 5px 7px; }
  ${panel} .poll-responses { --slot: clamp(27px, calc((100cqi - 201px) / 5), 44px); }
  ${panel} .poll-responses .poll-slots button { min-height: var(--poll-control); }
  ${panel} .poll-decision { padding: 9px; margin-top: 0; gap: 6px; font-size: 13px; }
}
@media (max-width: 640px) {
  ${route} :is(.reception-route-header, [data-recued-reception-route-tabs], .customer-work-tabs) { margin-bottom: 7px; }
  ${route} :is([data-recued-reception-route-tabs], .customer-work-tabs) { width: 100%; gap: 2px; }
  ${route} :is(.reception-route-tab, .customer-work-tabs a) {
    display: flex; align-items: center; justify-content: center; flex: 1 0 min-content; min-height: 44px;
    padding: 4px; font-size: 12px; line-height: 1.3; text-align: center; white-space: normal; overflow-wrap: normal;
  }
  ${panel} { --poll-control: 44px; gap: 8px; }
}
`;
