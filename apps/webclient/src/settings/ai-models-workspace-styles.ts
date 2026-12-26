import { AI_ACCOUNT_STYLES } from '../connections/ai-account-styles.js';

const page = '[data-recued-ai-models-page].ai-models-page';
const workspace = `${page}:has(.ai-models-tabs)`;
const setup = `${page} [data-recued-ai-models-chat-setup]`;

export const AI_MODELS_WORKSPACE_STYLES = `
[data-recued-settings-section="ai-models"] { --wc-control-h: 40px; gap: 16px; font-size: 13px; line-height: 1.5; }
[data-recued-settings-section="ai-models"] > h2 { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.3; }
${page} { gap: 16px; }
${workspace} {
  --wc-control-h: 40px;
  gap: 16px;
  min-width: 0;
  max-width: 100%;
  color: var(--fg);
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
${workspace} :where(*) { box-sizing: border-box; min-width: 0; max-width: 100%; }
${workspace} [hidden] { display: none !important; }
${workspace} .ai-models-tabs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; margin: 0 0 16px; padding: 4px; border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 14px); background: var(--surface-subtle); }
${workspace} button.ai-models-tab { min-height: var(--wc-control-h, 40px); margin: 0; padding: 6px 10px; border: 1px solid transparent; border-radius: var(--wc-radius, 9px); font-size: 12px; line-height: 1.4; white-space: normal; }
${workspace} button.ai-models-tab[data-active="true"] { border-color: var(--border); background: var(--surface); color: var(--fg); }
${workspace} .ai-models-sources { display: flex; flex-wrap: wrap; gap: 6px; container-type: inline-size; scroll-margin-block-start: 6px; }
${workspace} button.ai-models-source {
  flex: 1 1 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: center;
  justify-content: stretch;
  gap: 2px;
  margin: 0;
  padding: 9px 8px;
  text-align: start;
  border-color: var(--border);
}
${workspace} .ai-models-source > span {
  color: var(--fg-muted);
  font-weight: 400;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
${workspace} button.ai-models-source[aria-selected="true"] { border-color: var(--accent); background: var(--accent-weak); }
${workspace} .ai-models-source:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${workspace} .ai-models-tabpanel > section > .ai-models-slot { padding: 0; border: 0; background: transparent; }
@container (max-width: 569px) {
  ${workspace} button.ai-models-source { flex-basis: 40%; padding: 7px 8px; }
}
@container (min-width: 316px) and (max-width: 569px) {
  ${workspace} button.ai-models-source:nth-child(n+3) { flex-basis: 30%; }
}
@container (max-width: 315px) {
  ${workspace} button.ai-models-source { padding-block: 3px; }
}
${workspace} .ai-models-tabpanel { gap: 16px; }
${workspace} .ai-models-tabpanel[data-active="false"] { display: none; }
${workspace} .ai-models-tabpanel > section,
${workspace} .ai-models-tabpanel > .ai-models-slot {
  display: grid;
  align-content: start;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${workspace} h3 { margin: 0; font-size: 16px; font-weight: 600; line-height: 1.4; }
${workspace} h4 { margin: 0; font-size: 14px; line-height: 1.4; }
${workspace} .ai-budget-usage :is(p,dl,ol) { margin: 0; }
${workspace} .ai-budget-usage dl { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 16px; }
${workspace} .ai-budget-usage dd { margin: 0; text-align: end; font-variant-numeric: tabular-nums; }
${workspace} .ai-budget-usage ol { padding-inline-start: 22px; }
${workspace} .ai-budget-usage li + li { margin-top: 6px; }
${workspace} :is(.ai-models-slot, .ai-models-pool-row, .ai-models-add-pool) { display: grid; align-content: start; gap: 12px; padding: 12px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface-subtle); }
${workspace} .ai-models-slot > span { color: var(--fg-muted); font-size: 13px; }
${workspace} .ai-models-pool-row > span { font-weight: 600; }
${workspace} .ai-models-add-pool h4 { margin: 0; }
${workspace} .ai-models-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 12px 16px; align-items: start; }
:is(${workspace}, ${setup}) .ai-account-budget { display: flex; align-items: center; gap: 8px; min-height: 32px; margin: 0; cursor: pointer; }
:is(${workspace}, ${setup}) .ai-account-budget input[type=checkbox] { width: 17px; min-height: 17px; height: 17px; margin: 0; }
${setup} .ai-models-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 12px 0; }
${workspace} .ai-models-field { gap: 6px; margin: 0; font-size: 12px; line-height: 1.5; }
${workspace} :is(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]), select, textarea) { width: 100%; max-width: 100%; min-height: var(--wc-control-h, 40px); padding: 6px 10px; border-radius: var(--wc-radius, 9px); font: inherit; font-size: 13px; }
${workspace} select { height: var(--wc-control-h, 40px); overflow: hidden; text-overflow: ellipsis; }
${workspace} .ai-models-prompt-text { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.5; padding: 10px; }
${workspace} button:where(:not(.ai-models-tab)) { display: inline-flex; align-items: center; justify-content: center; min-height: var(--wc-control-h, 40px); margin: 0 8px 0 0; padding: 6px 12px; border: 1px solid var(--border-strong); border-radius: var(--wc-radius, 9px); background: var(--surface); color: var(--fg); font: inherit; font-size: 12px; font-weight: 600; line-height: 1.4; white-space: normal; overflow-wrap: anywhere; cursor: pointer; }
${workspace} button:disabled,
${workspace} button[aria-disabled="true"] { opacity: .65; cursor: default; }
${workspace} button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-weak); }
${workspace} .ai-models-choice-row { gap: 8px; margin: 0; }
${workspace} .ai-models-choice-row button { min-height: var(--wc-control-h, 40px); margin: 0; }
${workspace} .ai-models-choice-row button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
${workspace} :is([data-recued-ai-models-slot-save], [data-recued-ai-models-pool-add], [data-recued-ai-models-pool-save], [data-recued-ai-models-prompt-save], [data-recued-ai-models-budget-save]) { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
${workspace} :is([data-recued-ai-models-slot-clear], [data-recued-ai-models-pool-remove]) { border-color: color-mix(in srgb, var(--danger) 45%, var(--border)); color: var(--danger); }
${workspace} :is([data-recued-ai-models-slot-clear-confirm], [data-recued-ai-models-pool-remove-confirm], .rx-btn-danger) { border-color: var(--danger); background: var(--danger); color: var(--on-danger, #fff); }
${workspace} :is(.ai-models-actions, .ai-models-confirm-actions) { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
${workspace} :is(.ai-models-actions, .ai-models-confirm-actions) > button { margin: 0; }
${workspace} .ai-models-actions > :is(.ai-models-probe, .ai-models-form-error) { flex: 1 1 100%; width: 100%; margin: 0; }
${workspace} .ai-models-actions:empty { display: none; }
${workspace} .ai-models-probe { display: grid; gap: 8px; padding: 12px; }
${workspace} :is(.ai-models-probe-verdict, .ai-models-probe-facts, .ai-models-probe-detail, .ai-models-pool-data-use, .ai-models-usage) { margin: 0; line-height: 1.5; }
${workspace} .ai-models-probe-detail { white-space: pre-wrap; overflow-wrap: anywhere; }
${workspace} .ai-models-hint { margin-top: 6px; line-height: 1.5; }
${workspace} a { display: inline-flex; align-items: center; min-height: var(--wc-control-h, 40px); white-space: normal; overflow-wrap: anywhere; }
${workspace} summary { min-height: var(--wc-control-h, 40px); padding: 10px 0; cursor: pointer; }
${workspace} label:has(input:is([type="checkbox"], [type="radio"])) { min-height: var(--wc-control-h, 40px); }
${workspace} .ai-models-prompt-policy { margin: 0; padding-top: 12px; }
${workspace} .ai-models-confirm-dialog { max-width: min(100%, 520px); padding: 16px; }
${workspace} .housekeeping-cache-card-rollup { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px 12px; padding: 12px; border-radius: var(--wc-radius, 9px); }
${setup} { min-width: 0; padding: 16px; border-radius: var(--wc-radius-lg, 14px); font-size: 13px; line-height: 1.5; }
${setup} h3 { font-size: 16px; font-weight: 600; line-height: 1.4; }
${setup} .ai-models-chat-setup-intro { margin-bottom: 16px; line-height: 1.5; }
${setup} .ai-models-field { min-width: 0; gap: 6px; margin-top: 12px; font-size: 12px; line-height: 1.5; }
${setup} :is(input, select) { min-width: 0; height: var(--wc-control-h, 40px); min-height: var(--wc-control-h, 40px); padding: 6px 10px; border-radius: var(--wc-radius, 9px); font-family: inherit; font-size: 13px; font-weight: 400; line-height: 1.4; }
${setup} select { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
${setup} .rx-btn { min-width: 0; max-width: 100%; min-height: var(--wc-control-h, 40px); padding: 6px 12px; border-radius: var(--wc-radius, 9px); font-size: 12px; line-height: 1.4; white-space: normal; }
${setup} .ai-models-chat-setup-submit.rx-btn { margin-top: 16px; }
${setup} .ai-models-chat-setup-actions { gap: 8px; margin-top: 16px; }
${setup} .ai-models-chat-setup-back { display: inline-flex; align-items: center; justify-content: center; min-height: var(--wc-control-h, 40px); font-size: 12px; }
${setup} [data-recued-ai-models-chat-setup-status]:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: var(--wc-radius, 9px); }
${AI_ACCOUNT_STYLES}
:is(${workspace}, ${setup}) .rq-ai :is(.ai-models-field, button) { margin: 0; }
:is(${workspace}, ${setup}) .rq-ai button.rx-btn-primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
${workspace} .rq-ai button.rq-ai-remove { margin-inline-end: auto; background: transparent; color: var(--danger); border-color: transparent; }
${workspace} .rq-ai button.rq-ai-remove:hover { border-color: currentColor; }
@media (max-width: 640px) {
  [data-recued-settings-section="ai-models"], ${workspace} { --wc-control-h: 44px; }
  ${workspace} .ai-models-tabpanel > section, ${workspace} .ai-models-tabpanel > .ai-models-slot, ${setup}, ${workspace} .ai-models-confirm-dialog { padding: 12px; }
  ${workspace} :is(.ai-models-actions, .ai-models-confirm-actions) > button, ${setup} .rx-btn, ${setup} .ai-models-chat-setup-back { width: 100%; }
  ${workspace} .housekeeping-cache-card-rollup { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 560px) {
  ${workspace} .ai-models-tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 360px) {
  ${workspace} .ai-models-tabs { margin-bottom: 8px; }
  ${workspace} [data-recued-ai-models-tab-panel="providers"],
  ${workspace} [data-recued-ai-models-tab-panel="providers"] .ai-models-slot { gap: 8px; }
}
`;
