/** Follow-up queues share the Reminder editor and keep its mutations in the existing owner view. */
const followups = '[data-customer-followups-workspace]';
const editor = `${followups} :is([data-signoff-reminder-editor], [data-completion-reminder-editor], [data-payment-reminder-editor], [data-account-payment-reminder-editor])`;
const form = `${editor} form[aria-label$="follow-up"]`;
export const CUSTOMER_FOLLOWUP_WORKSPACE_STYLES = `
${followups} { display: grid; gap: 10px; min-width: 0; max-width: 1100px; font-size: 13px; line-height: 1.5; }
${followups} [hidden] { display: none !important; }
${followups} :is(h2, h3, h4, p) { margin: 0; overflow-wrap: anywhere; }
${followups} h2 { font-size: 18px; width: fit-content; }
${followups} h3 { font-size: 16px; }
${followups} h4 { font-size: 14px; }
${followups} [role=tablist] { display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 1px solid var(--border); }
${followups} [role=tab] {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  box-sizing: border-box; min-width: 0; min-height: var(--wc-control-h, 40px);
  padding: 5px 12px; border: 1px solid transparent; border-radius: 6px 6px 0 0;
  background: var(--surface); color: var(--fg-muted); font: inherit; font-weight: 600;
  text-align: center; line-height: 1.25;
}
${followups} [role=tab][aria-selected=true] {
  border-bottom-color: var(--accent); background: var(--surface-sunk); color: var(--accent);
}
${followups} [data-followup-tab-indicator] { flex-shrink: 0; color: var(--accent); }
${followups} [data-followup-tab-error] {
  box-sizing: border-box; flex-basis: 14px; height: 14px; border: 1px solid var(--danger, var(--fg));
  border-radius: 50%; color: var(--danger, var(--fg)); font-weight: 700; font-size: 11px;
  line-height: 12px;
}
${followups} [data-customer-followup-group],
${followups} [data-followup-queue-panel],
${followups} [data-followup-queue-view] { display: grid; align-items: start; gap: 10px; min-width: 0; }
${followups} [data-followup-toolbar] {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px;
}
${followups} [data-followup-toolbar] > [role=status] { flex: 1 1 10ch; min-width: 0; color: var(--fg-muted); }
${followups} [data-followup-toolbar] > .request-actions { flex-shrink: 0; }
${followups} :is([data-signoff-reminder-queue], [data-completion-reminder-queue], [data-payment-reminder-queue], [data-account-payment-reminder-queue]) {
  display: grid; min-width: 0; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
}
${followups} :is([data-signoff-reminder-queue], [data-completion-reminder-queue], [data-payment-reminder-queue], [data-account-payment-reminder-queue]):empty { display: none; }
${followups} [data-followup-queue-view] > div > p:only-child { padding: 10px 12px; }
${followups} [data-reminder-request-id] {
  display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px;
  box-sizing: border-box; min-width: 0; padding: 8px 12px;
}
${followups} [data-reminder-request-id] + [data-reminder-request-id] { border-top: 1px solid var(--border); }
${followups} [data-reminder-request-id][data-followup-selected] { background: var(--surface-sunk); }
${followups} [data-followup-row-identity] { display: grid; gap: 2px; min-width: 0; }
${followups} [data-followup-row-identity] > p { color: var(--fg-muted); }
${followups} [data-followup-row-identity] > [data-followup-delivery] { color: var(--fg); }
${followups} .request-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
${followups} :is(button:where(:not([role=tab])), [data-followup-row-menu] > summary) {
  box-sizing: border-box; min-height: var(--wc-control-h, 40px); max-width: 100%; width: fit-content;
  padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  background: var(--surface); color: var(--fg); font: inherit; font-size: 12px; line-height: 1.45;
}
${followups} button:disabled { opacity: .6; cursor: default; }
${followups} [data-followup-primary][data-reminder-action$=":draft"] {
  background: var(--accent); color: var(--on-accent, #fff); border-color: var(--accent); font-weight: 600;
}
${followups} [data-followup-row-menu] { position: relative; }
${followups} [data-followup-row-menu] > summary { align-content: center; cursor: pointer; }
${followups} [data-followup-row-menu] > div {
  position: absolute; inset-inline-end: 0; inset-block-start: calc(100% + 4px); z-index: 2;
  display: grid; gap: 4px; min-width: max-content; padding: 5px;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
}
${followups} [data-followup-menu-above] > div { inset-block: auto calc(100% + 4px); }
${followups} [data-followup-row-menu] > div > button { width: 100%; text-align: start; }
${editor} {
  display: grid; gap: 12px; min-width: 0; padding: 12px;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
}
${followups} [data-followup-editor-header] {
  display: flex; justify-content: space-between; align-items: start; gap: 8px;
}
${followups} [data-followup-editor-header] > button { flex-shrink: 0; }
${form} { display: grid; gap: 10px; min-width: 0; }
${form} :is(label, .reminder-account-field) {
  display: grid; gap: 6px; min-width: 0; font-size: 12px; overflow-wrap: anywhere;
}
${form} :is(input, select) {
  box-sizing: border-box; width: 100%; min-width: 0; min-height: var(--wc-control-h, 40px);
  padding: 8px 11px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  background: var(--surface); color: var(--fg); font: inherit; font-size: 13px;
}
${form} select { overflow: hidden; text-overflow: ellipsis; }
${form} [data-account-contact-default-status]:empty { display: none; }
${followups} [data-followup-mail-host], ${followups} [data-followup-mail-host] > div { display: contents; }
${followups} :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${followups} [role=tab]:focus-visible { outline-offset: -3px; }
@media (min-width: 960px) and (hover: hover) and (pointer: fine) {
  ${followups} [data-followup-editing] { grid-template-columns: minmax(0, 1.25fr) minmax(290px, 1fr); }
}
@media (max-width: 959px), (hover: none), (pointer: coarse) {
  ${followups} [data-followup-editing] > [data-followup-queue-view] { display: none; }
}
@media (max-width: 640px) {
  ${followups} [role=tablist] { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
  ${followups} [role=tab] { width: 100%; padding: 4px 2px; font-size: 12px; overflow-wrap: anywhere; }
  ${followups} [data-reminder-request-id] { grid-template-columns: minmax(0, 1fr); }
  ${followups} [data-followup-row-menu] > div { inset-inline-start: 0; inset-inline-end: auto; }
}
@media (max-width: 360px) {
  ${followups} [role=tab] { font-size: 11px; }
}
`;

const abuse = '[data-recued-reception-abuse-section]';
const abuseRoute = `[data-recued-reception-route]:has(${abuse})`;
export const RECEPTION_ABUSE_WORKSPACE_STYLES = `
${abuseRoute} .reception-route-subtitle { display: none; }
${abuseRoute} :is(.reception-route-header, [data-recued-reception-route-tabs], .customer-work-tabs) { margin-bottom: 10px; }
${abuseRoute} .customer-work-tabs { padding-block: 0; }
${abuse} {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; min-width: 0;
  max-width: 1100px; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere;
}
${abuse} [hidden] { display: none !important; }
${abuse} :is(h2, h3, p, ul) { margin: 0; }
${abuse} h2 { font-size: 19px; line-height: 1.3; }
${abuse} h3 { font-size: 14px; line-height: 1.4; }
${abuse} :is(button, select) {
  box-sizing: border-box; min-height: var(--wc-control-h, 40px); max-width: 100%;
  padding: 7px 12px; border-radius: var(--wc-radius, 9px); font: inherit; font-weight: 600;
}
${abuse} button:disabled { opacity: .6; cursor: default; }
${abuse} :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${abuse} :is(.abuse-header, .abuse-tools, .abuse-title, .abuse-meta, .abuse-actions, [role=tablist]) {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
}
${abuse} :is(.abuse-header, .abuse-tools) { justify-content: space-between; }
${abuse} .abuse-header button { display: inline-flex; align-items: center; gap: 6px; }
${abuse} [role=tablist] {
  padding: 3px; gap: 3px; border-radius: 11px; border: 1px solid var(--border); background: var(--surface-sunk);
}
${abuse} [role=tab] {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  border: none; color: var(--fg-muted); background: transparent;
}
${abuse} [role=tab][aria-selected=true] {
  color: var(--fg); background: var(--surface); box-shadow: 0 1px 3px rgb(0 0 0 / 10%);
}
${abuse} [role=tab] span, ${abuse} .abuse-count {
  color: var(--fg-muted); background: var(--surface-sunk); font-size: 12px;
  line-height: 1.6; font-weight: 600; font-variant-numeric: tabular-nums; border-radius: 6px; padding: 1px 7px;
}
${abuse} [aria-selected=true] span { background: var(--accent-weak); color: var(--accent); }
${abuse} select {
  min-width: 0; width: min(260px, 100%); color: var(--fg); background: var(--surface);
  border: 1px solid var(--border); overflow: hidden; text-overflow: ellipsis; font-weight: 500;
}
${abuse} .abuse-summary { color: var(--fg-muted); font-size: 12px; margin: 0 0 9px; }
${abuse} .abuse-list {
  list-style: none; padding: 0; border: 1px solid var(--border); border-radius: 12px; background: var(--surface);
}
${abuse} li {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px;
  align-items: center; padding: 12px 16px;
}
${abuse} li > [role=alert] { grid-column: 1 / -1; scroll-margin-bottom: 10px; }
${abuse} li + li { border-top: 1px solid var(--border); }
${abuse} .abuse-description { display: grid; min-width: 0; gap: 5px; }
${abuse} .abuse-meta { color: var(--fg-muted); font-size: 12px; gap: 3px 14px; }
${abuse} .abuse-endpoint { color: var(--fg); font-weight: 550; }
${abuse} code { font: 12px var(--font-mono, monospace); }
${abuse} .abuse-guidance {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  background: transparent; border: none; color: var(--fg-muted);
}
${abuse} .abuse-guidance::after {
  content: ""; width: 6px; height: 6px; border: solid currentColor;
  border-width: 0 1.5px 1.5px 0; transform: translateY(-2px) rotate(45deg);
}
${abuse} .abuse-guidance:is(:hover, [aria-expanded=true]) { color: var(--accent); background: var(--accent-weak); }
${abuse} .abuse-guidance[aria-expanded=true]::after { transform: translateY(1px) rotate(225deg); }
${abuse} .abuse-advice {
  grid-column: 1 / -1; display: grid; gap: 5px; padding: 12px;
  border-radius: 8px; background: var(--surface-sunk); scroll-margin-bottom: 12px;
}
${abuse} .abuse-advice p:first-child { color: var(--fg-muted); }
@media (max-width: 800px) {
  ${abuse} .reception-abuse-row { grid-template-columns: minmax(0, 1fr); padding: 12px; }
  ${abuse} .abuse-actions { gap: 4px; justify-content: space-between; }
  ${abuse} .abuse-actions button { padding-inline: 9px; }
}
@media (max-width: 640px) {
  ${abuseRoute} :is([data-recued-reception-route-tabs], .customer-work-tabs) { width: 100%; gap: 2px; }
  ${abuseRoute} :is([data-recued-reception-route-tabs] .reception-route-tab, .customer-work-tabs a) {
    display: flex; align-items: center; justify-content: center; flex: auto; min-width: min-content;
    min-height: 44px; padding: 5px clamp(3px, 1.3vw, 8px); font-size: 12px; line-height: 1.25;
    text-align: center; white-space: normal; overflow-wrap: normal;
  }
  ${abuse} :is(button, select) { min-height: 44px; }
  ${abuse} [role=tablist], ${abuse} select { width: 100%; box-sizing: border-box; }
  ${abuse} [role=tab] { flex: auto; padding-inline: 8px; }
  ${abuse} .abuse-meta { gap: 2px 10px; }
  ${abuse} .reception-abuse-blocked-row { padding: 12px; }
}
`;
