/** D-145 PA6 — work-entity page CSS.
 *
 *  Scoped under `work-entity-*` so it doesn't collide with form-renderer
 *  (`form-renderer-*`), variable-widgets (`var-row`), connection-schemas,
 *  or any pre-PA6 page CSS.
 *
 *  Per project convention: rendering primitives ship a self-contained
 *  CSS string the host concatenates into the page stylesheet. The
 *  styling is intentionally minimal — visual polish is host
 *  responsibility; PA6 supplies enough structure for the
 *  composition to work without further config.
 */

import { WORK_ENTITY_DIALOG_DISCARD_GUARD_ATTR } from './dialog.js';
import { TASK_DUE_STYLES } from '../task-due.js';

export const WORK_ENTITY_PAGE_STYLES = `
${TASK_DUE_STYLES}
.work-entity-dialog.work-entity-task-reader { width:min(760px,100%); overflow:hidden; }
.work-entity-task-reader .work-entity-dialog-header { flex-shrink:0; }
.work-entity-task-reader .work-entity-dialog-title { min-width:0; overflow-wrap:anywhere; }
.work-entity-task-reader .work-entity-dialog-close { flex-shrink:0; min-width:44px; min-height:44px; }
.work-entity-task-reader-content { flex:1; min-height:0; overflow:auto; padding:20px; display:flex; flex-direction:column; gap:16px; }
.work-entity-task-reader-content h3, .work-entity-task-reader-content p { margin:0; }
.work-entity-task-reader-content section { display:grid; gap:10px; min-width:0; }
.work-entity-task-meta { display:flex; flex-wrap:wrap; gap:12px 24px; margin:0; }
.work-entity-task-meta div { min-width:0; }
.work-entity-task-meta dt { color:var(--rx-muted,var(--fg-muted)); font-size:12px; }
.work-entity-task-meta dd { margin:4px 0 0; overflow-wrap:anywhere; }
.work-entity-task-notes { white-space:pre-wrap; overflow-wrap:anywhere; line-height:1.65; }
.work-entity-completion-list { display:grid; gap:12px; margin:0; padding-inline-start:24px; overflow-wrap:anywhere; }
.work-entity-completion-list li > * + * { margin-top:4px; }
.work-entity-task-reader .work-entity-dialog-actions { flex-shrink:0; flex-wrap:wrap; padding:12px 20px; }
.work-entity-task-reader .work-entity-dialog-actions button { min-height:44px; }
.work-entity-task-reader button[aria-disabled="true"] { opacity:.6; cursor:default; }
.work-entity-task-reader.work-entity-reader--inline > .work-entity-dialog-header {
  display:grid; grid-template-columns:minmax(0,1fr) auto auto; align-items:center; gap:8px; padding:6px 16px;
}
.work-entity-task-reader.work-entity-reader--inline .work-entity-dialog-close { grid-area:1 / 3; }
.work-entity-task-tools { grid-area:1 / 2; min-width:0; }
.work-entity-task-tools[open] { grid-area:2 / 1 / auto / -1; }
.work-entity-task-tools .work-entity-note-display { margin:8px 0 2px; max-width:100%; }
.work-entity-task-tools > summary, .work-entity-task-due-choices > summary {
  box-sizing:border-box; width:max-content; max-width:100%; min-height:36px; align-content:center;
  padding:6px 10px; border:1px solid var(--border); border-radius:var(--wc-radius,9px);
  background:var(--surface); color:var(--fg); font-size:13px; cursor:pointer;
}
.work-entity-task-tools > summary { margin-inline-start:auto; }
.work-entity-task-tools > summary:focus-visible, .work-entity-task-due-choices > summary:focus-visible {
  outline:2px solid var(--rx-accent,var(--accent)); outline-offset:2px;
}
.work-entity-task-reader.work-entity-reader--inline .work-entity-task-reader-content { gap:10px; padding-block:12px; }
.work-entity-task-status, .work-entity-task-dates { display:flex; flex-wrap:wrap; align-items:baseline; gap:6px 12px; }
.work-entity-task-status [data-task-dependency-summary] { color:var(--fg-muted); }
.work-entity-task-dates { align-items:center; }
.work-entity-task-dates .work-entity-task-meta { gap:8px 16px; }
.work-entity-task-due-choices[open] { flex-basis:100%; }
.work-entity-task-due-choices > section { margin-top:8px; }
.work-entity-task-reader.work-entity-reader--inline .work-entity-task-reader-content > :is(section[aria-label="Task notes"], .work-entity-task-checklist) {
  border-block-start:1px solid var(--border); padding-block-start:8px; gap:6px;
}
.work-entity-task-reader.work-entity-reader--inline .work-entity-task-checklist { grid-template-columns:minmax(0,1fr) auto; }
.work-entity-task-reader.work-entity-reader--inline .work-entity-task-checklist ul { grid-column:1 / -1; }
.work-entity-task-reader.work-entity-reader--inline .work-entity-task-checklist > p { color:var(--fg-muted); font-size:13px; }
.work-entity-task-repeat-actions { display:flex; flex-wrap:wrap; gap:8px; }
.work-entity-task-repeat ul { display:grid; gap:8px; margin:0; padding-left:1.4em; }
.work-entity-task-repeat a { color:var(--rx-accent,var(--accent)); }
.work-entity-task-repeat small { color:var(--rx-muted,var(--fg-muted)); font-size:inherit; }
@media(max-width:540px) { .work-entity-task-reader-content { padding:16px; } .work-entity-task-reader .work-entity-dialog-actions { padding:12px 16px; } }
.work-entity-dialog[data-kind="note"] { width:min(760px,100%); overflow:hidden; }
.work-entity-dialog[data-kind="note"] .work-entity-dialog-header { flex-shrink:0; }
.work-entity-dialog[data-kind="note"] .work-entity-dialog-title { min-width:0; overflow-wrap:anywhere; }
.work-entity-dialog[data-kind="note"] .work-entity-dialog-close { flex-shrink:0; min-width:44px; min-height:44px; }
.work-entity-dialog[data-kind="note"] .work-entity-dialog-form { min-height:0; overflow:hidden; padding:0; gap:0; }
.work-entity-note-content { flex:1; min-height:0; overflow:auto; padding:20px; display:flex; flex-direction:column; gap:16px; }
.work-entity-dialog[data-kind="note"] .work-entity-dialog-actions { flex-shrink:0; flex-wrap:wrap; padding:12px 20px; }
.work-entity-dialog[data-kind="note"] .work-entity-dialog-actions button { min-height:44px; }
.work-entity-note-meta { display:flex; flex-wrap:wrap; gap:6px 14px; color:var(--rx-muted,var(--fg-muted)); font-size:12px; }
.work-entity-note-meta > span { min-width:0; overflow-wrap:anywhere; }
.work-entity-note-related { list-style:none; padding:0; display:grid; gap:12px; }
.work-entity-note-related li { display:grid; justify-items:start; gap:4px; }
.work-entity-note-related small { color:var(--rx-muted,var(--fg-muted)); }
.work-entity-note-related p { margin:0; font-size:13px; }
.work-entity-note-body { white-space:pre-wrap; overflow-wrap:anywhere; min-width:0; font-size:15px; line-height:1.65; color:var(--rx-fg,var(--fg)); }
.work-entity-note-display { display:flex; flex-wrap:wrap; flex-shrink:0; gap:4px; align-self:flex-start; max-width:calc(100% - 40px); margin:12px 20px 0; padding:3px; border:1px solid var(--rx-divider,var(--border)); border-radius:8px; }
:is(.work-entity-note-display, .work-entity-note-reading-tools) button { min-height:40px; padding:6px 12px; border:0; border-radius:5px; background:transparent; color:var(--rx-muted,var(--fg-muted)); cursor:pointer; font:inherit; font-size:13px; }
:is(.work-entity-note-display, .work-entity-note-reading-tools) button[aria-pressed="true"] { background:var(--rx-accent-soft,var(--surface)); color:var(--rx-fg,var(--fg)); font-weight:600; }
:is(.work-entity-note-display, .work-entity-note-reading-tools) button:focus-visible, .work-entity-note-outline button:focus-visible, .work-entity-note-markdown :focus-visible { outline:2px solid var(--rx-accent,var(--accent)); outline-offset:2px; }
.work-entity-note-reader.work-entity-reader--inline > .work-entity-dialog-header {
  flex-wrap:wrap; gap:4px 12px; padding:6px 16px;
}
.work-entity-note-reader.work-entity-reader--inline .work-entity-dialog-title { flex:1 1 10rem; }
.work-entity-note-reader.work-entity-reader--inline .work-entity-note-heading-actions {
  flex-wrap:wrap; gap:6px; min-width:0; max-width:100%; margin-inline-start:auto;
}
.work-entity-note-heading-actions :is(.work-entity-dialog-submit, .work-entity-dialog-cancel) { min-height:36px; font-size:13px; }
.work-entity-note-reading {
  display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:4px 8px;
  padding:6px 16px; border-bottom:1px solid var(--border); flex-shrink:0;
}
.work-entity-note-reading-tools { display:flex; flex-wrap:wrap; gap:2px; min-width:0; }
.work-entity-note-reading-tools button { min-height:36px; padding-inline:8px; }
.work-entity-note-reader.work-entity-reader--inline > .work-entity-note-content { padding:12px 16px; gap:10px; }
.work-entity-note-reader.work-entity-reader--inline .work-entity-note-meta { align-items:center; gap:6px 10px; }
.work-entity-note-actions { min-width:0; max-width:100%; }
.work-entity-note-actions[open] { flex-basis:100%; }
:is(.work-entity-note-actions,.work-entity-commitment-more) > summary, .work-entity-note-reader.work-entity-reader--inline [data-note-focus="files"] {
  box-sizing:border-box; min-height:36px; width:max-content; max-width:100%; padding:6px 10px;
  border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface);
  color:var(--fg); font-size:13px; align-content:center; cursor:pointer;
}
:is(.work-entity-note-actions,.work-entity-commitment-more) > summary:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.work-entity-note-actions .work-entity-note-display { max-width:100%; margin:6px 0 0; }
.work-entity-note-actions :is(.work-entity-note-display button, .work-entity-note-display a) {
  box-sizing:border-box; min-height:36px; padding:6px 10px; font-size:13px;
}
.work-entity-note-actions .work-entity-note-display a { align-content:center; }
.work-entity-note-find { display:grid; flex-shrink:0; gap:6px; margin:12px 20px 0; min-width:0; }
.work-entity-note-find input { box-sizing:border-box; width:100%; min-width:0; min-height:44px; padding:8px 10px; font:inherit; border:1px solid var(--rx-divider,var(--border)); border-radius:6px; color:var(--rx-fg,var(--fg)); background:var(--rx-bg,var(--surface)); }
.work-entity-note-find-controls { display:flex; align-items:center; gap:6px; min-width:0; }
.work-entity-note-find button { flex:none; min-height:44px; min-width:44px; padding:6px 10px; font:inherit; font-size:13px; cursor:pointer; border:1px solid var(--rx-divider,var(--border)); border-radius:6px; color:var(--rx-fg,var(--fg)); background:var(--rx-bg,var(--surface)); }
.work-entity-note-find button:disabled { opacity:.5; cursor:default; }
.work-entity-note-find-everywhere { justify-self:start; }
.work-entity-note-find :focus-visible { outline:2px solid var(--rx-accent,var(--accent)); outline-offset:2px; }
.work-entity-note-find [role="status"] { flex:1; min-width:0; font-size:12px; color:var(--rx-muted,var(--fg-muted)); overflow-wrap:anywhere; }
.work-entity-note-body mark[data-note-find-match], .work-entity-task-reader mark[data-task-find-match] { padding:0; color:inherit; background:color-mix(in srgb,var(--rx-accent,var(--accent)) 25%,transparent); }
.work-entity-note-body mark[data-note-find-current], .work-entity-task-reader mark[data-task-find-current] { color:var(--on-accent); background:var(--rx-accent,var(--accent)); outline:1px solid var(--rx-accent,var(--accent)); }
.work-entity-note-outline { border:1px solid var(--rx-divider,var(--border)); border-radius:8px; font-size:13px; }
.work-entity-note-outline summary { cursor:pointer; min-height:44px; padding:12px; box-sizing:border-box; font-weight:600; }
.work-entity-note-outline summary span { margin-left:8px; font-weight:400; color:var(--rx-muted,var(--fg-muted)); }
.work-entity-note-outline nav { max-height:240px; overflow:auto; padding:0 8px 8px; }
.work-entity-note-outline ol { margin:0; padding:0; list-style:none; }
.work-entity-note-outline li[data-level="2"] { padding-left:12px; }
.work-entity-note-outline li[data-level="3"] { padding-left:24px; }
.work-entity-note-outline li[data-level="4"], .work-entity-note-outline li[data-level="5"], .work-entity-note-outline li[data-level="6"] { padding-left:36px; }
.work-entity-note-outline button { display:block; width:100%; min-height:44px; padding:8px; border:0; border-radius:4px; text-align:left; background:transparent; color:var(--rx-accent,var(--accent)); font:inherit; overflow-wrap:anywhere; cursor:pointer; }
.work-entity-note-markdown { white-space:normal; }
.work-entity-note-markdown > :first-child { margin-top:0; }
.work-entity-note-markdown > :last-child { margin-bottom:0; }
.work-entity-note-markdown h1, .work-entity-note-markdown h2, .work-entity-note-markdown h3, .work-entity-note-markdown h4, .work-entity-note-markdown h5, .work-entity-note-markdown h6 { margin:1.5em 0 .6em; line-height:1.3; overflow-wrap:anywhere; }
.work-entity-note-markdown h1 { font-size:1.6em; }
.work-entity-note-markdown h2 { font-size:1.35em; }
.work-entity-note-markdown h3 { font-size:1.15em; }
.work-entity-note-markdown h4, .work-entity-note-markdown h5, .work-entity-note-markdown h6 { font-size:1em; }
.work-entity-note-markdown p, .work-entity-note-markdown ul, .work-entity-note-markdown ol, .work-entity-note-markdown blockquote, .work-entity-note-markdown pre { margin:0 0 1em; }
.work-entity-note-markdown ul, .work-entity-note-markdown ol { padding-left:1.5em; }
.work-entity-note-markdown li > ul, .work-entity-note-markdown li > ol { margin-bottom:0; }
.work-entity-note-markdown a { color:var(--rx-accent,var(--accent)); text-decoration:underline; }
.work-entity-note-markdown pre { padding:12px; overflow:auto; border-radius:6px; background:var(--rx-bg,var(--surface)); white-space:pre; }
.work-entity-note-markdown code { font-family:var(--font-mono,monospace); font-size:.9em; }
.work-entity-note-markdown :not(pre) > code { padding:2px 4px; border-radius:4px; background:var(--rx-bg,var(--surface)); overflow-wrap:anywhere; }
.work-entity-note-markdown blockquote { margin-left:0; padding-left:14px; border-left:3px solid var(--rx-divider,var(--border)); color:var(--rx-muted,var(--fg-muted)); }
.work-entity-note-markdown table { display:block; max-width:100%; overflow:auto; border-collapse:collapse; margin-bottom:1em; }
.work-entity-note-markdown th, .work-entity-note-markdown td { padding:8px 12px; border:1px solid var(--rx-divider,var(--border)); text-align:left; }
.work-entity-note-plain { white-space:pre-wrap; }
.work-entity-note-warning, .work-entity-note-notice { margin:0; padding:10px 12px; border:1px solid var(--rx-divider,var(--border)); border-radius:6px; font-size:13px; line-height:1.5; }
.work-entity-note-notice[role="alert"] { color:var(--danger,var(--fg)); }
.work-entity-note-reader .work-entity-note-notice, .work-entity-task-reader .work-entity-note-notice { flex-basis:100%; }
.work-entity-note-reader button[aria-disabled="true"] { opacity:.6; cursor:default; }
.work-entity-note-secondary { border-top:1px solid var(--rx-divider,var(--border)); padding-top:12px; font-size:13px; }
.work-entity-note-secondary summary { cursor:pointer; min-height:44px; padding:12px 0; box-sizing:border-box; }
.work-entity-note-form { display:flex; flex-direction:column; gap:16px; }
.work-entity-note-form > [data-form-row="title"] input { font-size:17px; font-weight:600; }
.work-entity-dialog[data-kind="note"] .work-entity-note-form > [data-form-row="body"] textarea { min-height:240px; resize:vertical; }
.work-entity-note-form > .work-entity-task-details-toggle { align-self:flex-start; }
.work-entity-note-form[data-note-details-open="false"] > [data-form-row]:not([data-form-row="title"]):not([data-form-row="body"]) { display:none; }
@media(max-width:540px) { .work-entity-note-content { padding:16px; } .work-entity-dialog[data-kind="note"] .work-entity-dialog-actions { padding:12px 16px; } }
.work-entity-dialog[data-kind="task"] { overflow:hidden; }
.work-entity-dialog[data-kind="task"] .work-entity-dialog-header { flex-shrink:0; }
.work-entity-dialog[data-kind="task"] .work-entity-dialog-form { min-height:0; overflow:hidden; padding:0; gap:0; }
.work-entity-task-content { min-height:0; overflow:auto; padding:16px; display:flex; flex-direction:column; gap:12px; }
.work-entity-dialog[data-kind="task"] .work-entity-dialog-actions { flex-shrink:0; padding:12px 16px; }
.work-entity-task-form { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:16px; }
.work-entity-task-form > * { grid-column:1 / -1; min-width:0; }
.work-entity-task-form > [data-form-row="priority"],
.work-entity-task-form > [data-form-row="due_at"] { grid-column:auto; }
.work-entity-task-form > [data-form-row="title"] input { font-size:17px; font-weight:600; }
.work-entity-task-form > [data-form-row="body"] textarea { min-height:112px; resize:vertical; }
.work-entity-task-form[data-task-details-open="false"] > [data-form-row]:not([data-form-row="title"]):not([data-form-row="body"]):not([data-form-row="priority"]):not([data-form-row="due_at"]):not([data-form-row="event_deadline_minutes"]):not([data-task-checklist-editor]) { display:none; }
.work-entity-task-checklist h3, .work-entity-task-checklist p { margin:0 0 8px; }
.work-entity-task-checklist ul { list-style:none; padding:0; margin:0; }
.work-entity-task-checklist li label { display:flex; align-items:flex-start; gap:8px; padding:8px 0; overflow-wrap:anywhere; }
.work-entity-task-checklist li input { flex:none; }
.work-entity-checklist-item { flex:1 1 auto; min-width:0; }
.work-entity-task-date-hint { margin:8px 0 0; color:var(--rx-muted, var(--fg-muted)); font-size:12px; line-height:1.5; }
.work-entity-task-repeat-form label { display:grid; gap:6px; }
.work-entity-task-repeat-form [data-task-repeat-options] { margin-top:12px; }
.work-entity-task-details-toggle { justify-self:start; padding:8px 0; min-height:44px; border:0; background:transparent; color:var(--rx-accent, var(--accent)); font:inherit; font-size:13px; cursor:pointer; }
.work-entity-task-completion { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; padding:10px 12px; border:1px solid var(--rx-divider, var(--border)); border-radius:8px; }
.work-entity-task-completion p { margin:0; font-size:13px; color:var(--rx-muted, var(--fg-muted)); }
@media(max-width:540px) { .work-entity-task-form { grid-template-columns:minmax(0,1fr); } }
.work-entity-page {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px;
}

.work-entity-page-header {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.work-entity-page-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}
.work-entity-page-source-row {
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.work-entity-page-create {
  margin-left: auto;
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--rx-accent, var(--accent));
  border-radius: 6px;
  background: var(--rx-accent, var(--accent));
  color: var(--on-accent);
  cursor: pointer;
  font: inherit;
}
.work-entity-page-create:hover {
  filter: brightness(1.05);
}
.work-entity-page-create-disabled {
  margin: 0 0 0 auto;
  font-size: 13px;
  color: var(--rx-muted, var(--fg-muted));
}
.work-entity-page-body {
  min-width: 0;
}
.work-entity-page--external-header { padding:0; gap:12px; }
.work-entity-page--external-header .work-entity-page-source-row { align-items:end; gap:8px; }
.work-entity-page--external-header .work-entity-page-source-row .work-entity-source-dropdown { display:grid; flex:1 1 15rem; gap:4px; max-width:28rem; }
.work-entity-page--external-header .work-entity-page-source-row .work-entity-source-dropdown-label { font-size:12px; }
.work-entity-page--external-header .work-entity-page-source-row .work-entity-source-dropdown-select { width:100%; min-width:0; min-height:var(--wc-control-h,40px); }

.work-entity-project-link-header {
  position:sticky; inset-block-start:0; z-index:2;
  display:grid; grid-template-columns:auto minmax(0,1fr) minmax(0,1.2fr) minmax(0,.75fr);
  align-items:end; gap:var(--wc-space-sm,8px) var(--wc-space-md,16px);
  padding:var(--wc-space-sm,8px) var(--wc-space-md,16px);
  border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface);
}
.work-entity-project-link-header > p { align-self:center; margin:0; min-width:0; overflow-wrap:anywhere; }
.work-entity-project-link-header .work-entity-source-dropdown { display:grid; gap:4px; }
.work-entity-project-link-header .work-entity-source-dropdown-label { font-size:12px; }
.work-entity-project-link-header :is(button,input,select) { box-sizing:border-box; min-height:var(--wc-control-h,40px); }
.work-entity-project-link-header ~ .work-entity-page-body :is(button,input,select) {
  scroll-margin-block-start:calc(var(--project-link-header-height,72px) + var(--wc-space-sm,8px));
}

.work-entity-page--compact-task { padding:0; gap:8px; }
.work-entity-page--compact-task .work-entity-list-view,.work-entity-task-tools { gap:8px; }
.work-entity-task-tools { display:grid; min-width:0; }
.work-entity-task-search-row { display:flex; align-items:center; justify-content:flex-end; gap:8px; min-width:0; }
.work-entity-task-search-row > .work-entity-list-search { flex:1; min-width:0; }
:is(.work-entity-task-filter-toggle,.work-entity-note-tool-toggle,.work-entity-commitment-filter-toggle,.work-entity-project-filter-toggle,.work-entity-booking-filter-toggle) { display:inline-flex; align-items:center; justify-content:center; gap:6px; min-width:0; min-height:var(--wc-control-h,40px); padding:6px 8px; border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface); color:var(--fg); font:inherit; font-size:13px; white-space:nowrap; cursor:pointer; }
:is(.work-entity-task-filter-toggle,.work-entity-note-tool-toggle,.work-entity-commitment-filter-toggle,.work-entity-project-filter-toggle,.work-entity-booking-filter-toggle)[aria-expanded="true"] { border-color:var(--accent); color:var(--accent); }
.work-entity-task-filter-toggle { flex:none; padding-inline:12px; }
.work-entity-task-filter-toggle:disabled { opacity:.55; cursor:default; }
.work-entity-task-filter-panel { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,8.5rem),1fr)); align-items:end; gap:8px; padding:8px 0; border-bottom:1px solid var(--border); }
.work-entity-task-filter-panel[hidden] { display:none; }
.work-entity-task-filter-panel > :is(label,.work-entity-source-dropdown,.data-sphere-picker) {
  min-width:0; display:grid; gap:4px; margin:0; font-size:12px; color:var(--fg-muted);
}
.work-entity-task-filter-panel .work-entity-source-dropdown-label { font:inherit; }
.work-entity-task-filter-panel select { box-sizing:border-box; min-width:0; width:100%; min-height:var(--wc-control-h,40px); }
.work-entity-task-filter-panel > p { grid-column:1 / -1; margin:0; font-size:12px; color:var(--fg-muted); }
@media (380px <= width <= 720px) {
  .work-entity-task-filter-panel { grid-template-columns:repeat(6,minmax(0,1fr)); }
  .work-entity-task-filter-panel > :is(.work-entity-source-dropdown,.data-sphere-picker) { grid-column:span 3; }
  .work-entity-task-filter-panel > .work-entity-list-filter-label { grid-column:span 2; }
}
.work-entity-task-active-filters { display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 10px; min-width:0; overflow-wrap:anywhere; color:var(--fg-muted); font-size:12px; }
.work-entity-task-active-filters .work-entity-source-chip { min-width:0; }
.work-entity-task-row-heading { display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 12px; width:100%; }
.work-entity-task-row-heading .work-entity-list-row-primary { flex:1 1 8rem; }
.work-entity-task-row-heading time { color:var(--fg-muted); font-size:12px; white-space:nowrap; }

.work-entity-page--compact-note .work-entity-list-view { gap:8px; }
.work-entity-note-tools { display:grid; gap:8px; min-width:0; }
.work-entity-note-search-row { display:flex; align-items:center; gap:8px; min-width:0; }
.work-entity-note-search-row .work-entity-list-search { flex:1; min-width:0; }
.work-entity-note-tool-toggle { flex-shrink:0; padding-inline:12px; }
.work-entity-note-filters {
  display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr)); align-items:start;
  gap:8px 12px; padding:8px 0; max-width:35rem; border-bottom:1px solid var(--border);
}
.work-entity-note-filters[hidden], .work-entity-note-more[hidden] { display:none; }
.work-entity-note-source-filter { display:grid; gap:6px; min-width:0; }
.work-entity-note-tools .work-entity-note-filters :is(.work-entity-source-dropdown,.data-sphere-picker) {
  display:grid; gap:4px; min-width:0; max-width:none; margin:0; font-size:12px; color:var(--fg-muted);
}
.work-entity-note-filters .work-entity-source-dropdown-label { font-size:12px; }
.work-entity-note-tools .work-entity-note-filters select { width:100%; min-width:0; min-height:var(--wc-control-h,44px); }
.work-entity-note-more { display:flex; justify-content:flex-end; }
.work-entity-note-tools > p { margin:0; min-width:0; overflow-wrap:anywhere; color:var(--fg-muted); font-size:12px; }

:is(.work-entity-page--compact-commitment,.work-entity-page--compact-project,.work-entity-page--compact-booking) { gap:8px; }
:is(.work-entity-commitment-list-tools,.work-entity-project-list-tools,.work-entity-booking-list-tools) { display:grid; gap:8px; min-width:0; }
:is(.work-entity-commitment-search-row,.work-entity-project-search-row,.work-entity-booking-search-row) { display:flex; align-items:center; gap:8px; min-width:0; }
:is(.work-entity-commitment-search-row,.work-entity-project-search-row,.work-entity-booking-search-row) > .work-entity-list-search { flex:1; min-width:0; }
:is(.work-entity-commitment-filter-toggle,.work-entity-project-filter-toggle,.work-entity-booking-filter-toggle) { flex:none; padding-inline:12px; }
:is(.work-entity-commitment-filter-panel,.work-entity-project-filter-panel,.work-entity-booking-filter-panel) {
  display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px 12px;
  align-items:end; padding:8px 12px; max-width:36rem;
  border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface-subtle);
}
:is(.work-entity-commitment-filter-panel,.work-entity-project-filter-panel,.work-entity-booking-filter-panel)[hidden] { display:none; }
:is(.work-entity-commitment-filter-panel,.work-entity-project-filter-panel,.work-entity-booking-filter-panel) > label {
  display:grid; gap:4px; min-width:0; font-size:12px; color:var(--fg-muted);
}
:is(.work-entity-commitment-source-filter,.work-entity-project-source-filter,.work-entity-booking-source-filter) { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:4px; min-width:0; }
:is(.work-entity-commitment-source-filter,.work-entity-project-source-filter,.work-entity-booking-source-filter) .work-entity-source-dropdown { display:contents; }
:is(.work-entity-commitment-source-filter,.work-entity-project-source-filter,.work-entity-booking-source-filter) label { color:var(--fg-muted); font-size:12px; }
:is(.work-entity-commitment-source-filter,.work-entity-project-source-filter,.work-entity-booking-source-filter) select { grid-area:2 / 1 / auto / -1; }
:is(.work-entity-commitment-source-filter,.work-entity-project-source-filter,.work-entity-booking-source-filter) .work-entity-source-chips { grid-area:1 / 2; }
:is(.work-entity-commitment-filter-panel,.work-entity-project-filter-panel,.work-entity-booking-filter-panel) select {
  box-sizing:border-box; width:100%; min-width:0; min-height:var(--wc-control-h,40px); border-radius:var(--wc-radius,9px);
}
:is(.work-entity-commitment-filter-panel,.work-entity-project-filter-panel,.work-entity-booking-filter-panel) > p { grid-column:1/-1; margin:0; font-size:12px; color:var(--fg-muted); }
:is(.work-entity-commitment-active-filters,.work-entity-project-active-filters,.work-entity-booking-active-filters) {
  display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 8px; min-width:0; font-size:12px; color:var(--fg-muted);
  overflow-wrap:anywhere;
}
@media (max-width:319px) {
  :is(.work-entity-commitment-filter-panel,.work-entity-project-filter-panel,.work-entity-booking-filter-panel) { grid-template-columns:minmax(0,1fr); }
}
.work-entity-page--compact-commitment .work-entity-page-body { container-type:inline-size; }
.work-entity-page--compact-commitment .work-entity-list-row-button {
  display:grid; grid-template-columns:minmax(0,1fr) minmax(0,auto);
  grid-template-areas:"title status" "context deadline";
  align-items:center; gap:3px 12px; padding:7px 12px;
}
.work-entity-page--compact-commitment .work-entity-list-row-primary { grid-area:title; }
.work-entity-page--compact-commitment .work-entity-list-row-footer { grid-area:context; gap:3px 10px; overflow-wrap:anywhere; }
.work-entity-commitment-row-status {
  grid-area:status; justify-self:end; padding:1px 7px; border-radius:999px;
  color:var(--fg-muted); background:var(--surface-sunk); font-size:12px; font-weight:650;
}
.work-entity-commitment-row-status[data-due="overdue"] { color:var(--danger); background:var(--danger-weak); }
.work-entity-commitment-row-status[data-due="due_soon"] { color:var(--accent); background:var(--accent-weak); }
.work-entity-commitment-row-deadline {
  grid-area:deadline; min-width:0; text-align:end; overflow-wrap:anywhere; font-size:12px; color:var(--fg-muted);
}
@container (max-width:480px) {
  .work-entity-page--compact-commitment .work-entity-list-row-button {
    grid-template-areas:"title status" "context context" "deadline deadline";
  }
  .work-entity-commitment-row-deadline { text-align:start; }
}

/* The project columns follow the list width, including when navigation is pinned. */
.work-entity-project-directory {
  container: project-directory / inline-size;
  --project-columns: minmax(0,1fr) minmax(5.5rem,.24fr) minmax(6.5rem,.23fr);
}
.work-entity-project-columns {
  display:grid; grid-template-columns:var(--project-columns); gap:12px;
  padding:0 14px 6px; color:var(--fg-muted); font-size:12px; font-weight:600;
}
.work-entity-project-directory .work-entity-list-row-button {
  display:grid; grid-template-columns:var(--project-columns);
  grid-template-areas:"name status target" "context status target";
  align-items:center; gap:3px 12px; padding:7px 12px; min-height:44px;
}
.work-entity-project-row-name { grid-area:name; min-width:0; }
.work-entity-project-row-name .work-entity-list-row-secondary {
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
}
.work-entity-project-directory .work-entity-list-row-footer { grid-area:context; gap:3px 8px; }
.work-entity-project-row-status {
  grid-area:status; justify-self:start; padding:1px 7px; border-radius:999px;
  color:var(--fg-muted); background:var(--surface-sunk); font-size:12px; font-weight:650;
}
.work-entity-project-row-status[data-on-hold] { color:var(--fg); box-shadow:inset 0 0 0 1px var(--border-strong); }
.work-entity-project-row-target { grid-area:target; color:var(--fg-muted); font-size:12px; overflow-wrap:anywhere; }
.work-entity-project-target-label { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
@container project-directory (max-width: 520px) {
  .work-entity-project-columns { display:none; }
  .work-entity-project-directory .work-entity-list-row-button {
    grid-template-columns:auto minmax(0,1fr);
    grid-template-areas:"name name" "status target" "context context";
  }
  .work-entity-project-target-label { position:static; width:auto; height:auto; overflow:visible; clip-path:none; white-space:normal; }
}

/* Keep booking tools aligned when the calendar check is available. */
.work-entity-booking-list-tools { container: booking-tools / inline-size; }
.work-entity-booking-filter-panel { grid-template-columns:repeat(auto-fit,minmax(min(100%,8rem),1fr)); }
.work-entity-booking-conflicts-short { display:none; }
@container booking-tools (max-width: 460px) {
  .work-entity-booking-conflicts-full { display:none; }
  .work-entity-booking-conflicts-short { display:inline; }
}

.work-entity-booking-roster {
  container: booking-roster / inline-size;
  --booking-columns: minmax(0,1fr) minmax(12rem,.67fr) minmax(5.5rem,.25fr);
}
.work-entity-booking-columns {
  display:grid; grid-template-columns:var(--booking-columns); gap:12px;
  padding:0 14px 6px; color:var(--fg-muted); font-size:12px; font-weight:600;
}
.work-entity-booking-roster .work-entity-list-row-button {
  display:grid; grid-template-columns:var(--booking-columns);
  grid-template-areas:"name slot status" "context slot status";
  align-items:center; gap:3px 12px; padding:7px 12px; min-height:44px;
}
.work-entity-booking-row-name { grid-area:name; min-width:0; }
.work-entity-booking-row-name .work-entity-list-row-secondary {
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
}
.work-entity-booking-roster .work-entity-list-row-footer { grid-area:context; gap:3px 8px; }
.work-entity-booking-row-slot { grid-area:slot; min-width:0; color:var(--fg); font-size:13px; overflow-wrap:anywhere; }
.work-entity-booking-row-status {
  grid-area:status; justify-self:start; padding:1px 7px; border-radius:999px;
  color:var(--fg-muted); background:var(--surface-sunk); font-size:12px; font-weight:650;
}
.work-entity-booking-row-status[data-status="pending"] { color:var(--fg); box-shadow:inset 0 0 0 1px var(--border-strong); }
@container booking-roster (max-width: 550px) {
  .work-entity-booking-columns { display:none; }
  .work-entity-booking-roster .work-entity-list-row-button {
    grid-template-columns:minmax(0,1fr) auto;
    grid-template-areas:"name name" "slot status" "context context";
  }
}

.work-entity-source-dropdown {
  min-width: 0;
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.work-entity-source-dropdown-label {
  font-size: 13px;
  color: var(--rx-muted, var(--fg-muted));
}
.work-entity-source-dropdown-select {
  min-width: 0;
  max-width: 100%;
  padding: 4px 8px;
  border: 1px solid var(--rx-divider, var(--border));
  border-radius: 4px;
  background: var(--rx-input-bg, var(--surface));
  color: var(--rx-fg, var(--fg));
  font: inherit;
}

.work-entity-source-chips {
  display: inline-flex;
  gap: 4px;
}
.work-entity-source-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 9px;
  font-size: 11px;
  font-weight: 500;
  background: var(--rx-chip-bg, var(--surface-sunk));
  color: var(--rx-fg, var(--fg));
}
.work-entity-source-chip-write {
  background: var(--surface-sunk);
  color: var(--fg);
}
.work-entity-source-chip-readonly {
  background: var(--surface-sunk);
  color: var(--fg-muted);
}
.work-entity-source-chip-mcp {
  background: var(--accent-weak);
  color: var(--accent);
}

.work-entity-list-view {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.work-entity-list-search-input {
  min-width: 0;
  width: 100%;
  padding: 6px 10px;
  border: 1px solid var(--rx-divider, var(--border));
  border-radius: 4px;
  background: var(--rx-input-bg, var(--surface));
  color: var(--rx-fg, var(--fg));
  font: inherit;
}
.work-entity-list-search {
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: end;
}
.work-entity-list-filter-label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 150px;
  font-size: 12px;
  color: var(--rx-muted, var(--fg-muted));
}
.work-entity-list-filter {
  padding: 6px 8px;
  border: 1px solid var(--rx-divider, var(--border));
  border-radius: 4px;
  background: var(--rx-input-bg, var(--surface));
  color: var(--rx-fg, var(--fg));
  font: inherit;
}
.work-entity-task-filters .work-entity-list-filter {
  min-height: 36px;
  max-width: 100%;
}

.work-entity-list {
  min-width: 0;
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.work-entity-list-row {
  min-width: 0;
  margin: 0;
}
.work-entity-list-row-button {
  min-width: 0;
  width: 100%;
  text-align: left;
  border: 1px solid var(--rx-divider, var(--border));
  border-radius: 6px;
  background: var(--rx-input-bg, var(--surface));
  padding: 10px 12px;
  cursor: pointer;
  font: inherit;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.work-entity-list-row-button:hover {
  border-color: var(--rx-accent, var(--accent));
}
.work-entity-list-row-button[aria-busy="true"] {
  cursor: wait;
  border-color: var(--rx-accent, var(--accent));
}
.work-entity-list-row-primary {
  min-width: 0;
  overflow-wrap: anywhere;
  font-weight: 500;
  font-size: 14px;
}
.work-entity-list-row-secondary {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 13px;
  color: var(--rx-muted, var(--fg-muted));
}
.work-entity-list-row-footer {
  min-width: 0;
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--rx-muted, var(--fg-muted));
}
.work-entity-list-row-opening {
  margin-left: auto;
  color: var(--rx-accent, var(--accent));
  font-weight: 600;
}
.work-entity-list-row-source {
  min-width: 0;
  overflow-wrap: anywhere;
  background: var(--surface-sunk);
  padding: 1px 6px;
  border-radius: 9px;
  font-weight: 500;
}
/* D-267 follow-on — boundary badges. Same chip shape as the Source label they
   sit beside; the warning tone is a stroke + weight, never a fill, per I-7's
   fill budget (state is glyph/label/weight, danger the one surviving hue). */
.work-entity-list-row-badge {
  min-width: 0;
  overflow-wrap: anywhere;
  padding: 1px 6px;
  border-radius: 9px;
  background: var(--surface-sunk);
  color: var(--fg-muted);
  font-weight: 500;
}
.work-entity-list-row-badge[data-warning] {
  outline: 1px solid var(--border-strong);
  color: var(--fg);
  font-weight: 600;
}
.work-entity-list-row-meta {
  min-width: 0;
  overflow-wrap: anywhere;
}
.work-entity-list-empty {
  padding: 24px;
  text-align: center;
  color: var(--rx-muted, var(--fg-muted));
}

.work-entity-booking-detail {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 16px;
}
.work-entity-booking-detail-nav {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
.work-entity-booking-detail-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
.work-entity-booking-detail--inline { padding: 0; gap: 0; overflow: hidden; }
.work-entity-booking-toolbar {
  display: grid; min-width: 0; gap: 8px; padding: 10px 16px; flex-shrink: 0;
  border-bottom: 1px solid var(--rx-divider,var(--border));
}
.work-entity-booking-heading-row {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px;
}
.work-entity-booking-heading-row > :first-child { flex: 1 1 10rem; min-width: 0; }
.work-entity-booking-heading-row h2 { font-size: 19px; line-height: 1.3; overflow-wrap: anywhere; }
.work-entity-booking-heading-row .work-entity-booking-state { margin-top: 4px; font-size: 12px; text-transform: capitalize; }
.work-entity-booking-heading-row .work-entity-booking-detail-actions { gap: 6px; margin-inline-start: auto; }
.work-entity-booking-toolbar button { min-height: 36px; font-size: 13px; }
.work-entity-booking-toolbar p { margin: 0; overflow-wrap: anywhere; }
.work-entity-booking-content {
  display: grid; align-content: start; gap: 10px; min-width: 0; min-height: 0; overflow: auto; padding: 12px 16px;
}
.work-entity-booking-content > p { margin: 0; }
.work-entity-booking-content h2 { margin: 0; overflow-wrap: anywhere; }
.work-entity-booking-content .work-entity-booking-facts { grid-template-columns: repeat(auto-fit,minmax(min(100%,9rem),1fr)); }
.work-entity-booking-schedule { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.work-entity-booking-slot {
  flex: 1 1 15rem; display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px 14px;
  min-width: 0; margin: 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--wc-radius,9px);
}
.work-entity-booking-slot dt, .work-entity-booking-host dt { color: var(--fg-muted); font-size: 12px; }
.work-entity-booking-slot dd { margin: 2px 0 0; font-size: 13px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.work-entity-booking-tools { max-width: 100%; margin-inline-start: auto; }
.work-entity-booking-tools[open] { flex-basis: 100%; }
.work-entity-booking-tools > summary {
  box-sizing: border-box; width: max-content; max-width: 100%; margin-inline-start: auto;
  min-height: 36px; padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--wc-radius,9px);
  background: var(--surface); color: var(--fg); font-size: 13px; align-content: center; cursor: pointer;
}
.work-entity-booking-tools > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.work-entity-booking-tools .work-entity-booking-detail-actions { margin-top: 8px; gap: 6px; }
.work-entity-booking-host { margin: 0; padding: 0 2px; }
.work-entity-booking-host > div, .work-entity-booking-host dd { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
.work-entity-booking-host dd { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.work-entity-booking-host p { margin: 0; color: var(--fg-muted); }
.work-entity-booking-context { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,12rem),1fr)); gap: 8px; }
.work-entity-booking-context-card {
  display: flex; flex-direction: column; gap: 6px; min-width: 0; margin: 0; padding: 8px 10px;
  border: 1px solid var(--border); border-radius: var(--wc-radius,9px); overflow-wrap: anywhere;
}
.work-entity-booking-context-card > div, .work-entity-booking-context-card dd {
  display: flex; flex: 1; flex-direction: column; gap: 6px;
}
.work-entity-booking-context-card dt, .work-entity-booking-context-card h2 { font-size: 13px; font-weight: 600; }
.work-entity-booking-context-card dd, .work-entity-booking-context-card p { margin: 0; font-size: 13px; }
.work-entity-booking-context-card button { align-self: flex-start; min-height: 36px; }
.work-entity-booking-context-card button:last-child { margin-top: auto; }
.work-entity-booking-back,
.work-entity-booking-manage,
.work-entity-booking-edit {
  border: 1px solid var(--rx-divider, var(--border));
  border-radius: 6px;
  padding: 7px 11px;
  background: var(--rx-input-bg, var(--surface));
  color: var(--rx-fg, var(--fg));
  cursor: pointer;
  font: inherit;
}
.work-entity-booking-toolbar .work-entity-booking-close {
  width: 36px; padding: 0; border-color: transparent; background: transparent;
  color: var(--fg-muted); font-size: 21px;
}
.work-entity-booking-edit {
  border-color: var(--rx-accent, var(--accent));
  background: var(--rx-accent, var(--accent));
  color: var(--on-accent);
}
.work-entity-booking-manage:disabled {
  cursor: wait;
  opacity: .7;
}
.work-entity-booking-manage-notice {
  margin: -8px 0 0;
  overflow-wrap: anywhere;
  color: var(--rx-muted, var(--fg-muted));
}
.work-entity-booking-manage-notice--error {
  color: var(--rx-danger, var(--danger));
}
.work-entity-booking-detail h1,
.work-entity-booking-detail h2,
.work-entity-booking-kicker { margin: 0; }
.work-entity-booking-kicker {
  color: var(--rx-muted, var(--fg-muted));
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: .08em;
}
.work-entity-booking-state {
  display: inline-block;
  margin-top: 8px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--surface-sunk);
}
.work-entity-booking-facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  margin: 0;
}
.work-entity-booking-facts div {
  padding: 10px;
  border: 1px solid var(--rx-divider, var(--border));
  border-radius: 6px;
}
.work-entity-booking-facts dt {
  color: var(--rx-muted, var(--fg-muted));
  font-size: 12px;
}
.work-entity-booking-facts dd { margin: 4px 0 0; overflow-wrap: anywhere; }
.work-entity-booking-history-section { display: flex; flex-direction: column; gap: 10px; }
.work-entity-booking-history { list-style: none; margin: 0; padding: 0; }
.work-entity-booking-history li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 10px;
  padding: 9px 0;
  border-bottom: 1px solid var(--rx-divider, var(--border));
}
.work-entity-booking-history-action { grid-column:1 / -1; display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.work-entity-booking-history-action > p { flex-basis:100%; margin:0; }
.work-entity-booking-history-empty { color: var(--rx-muted, var(--fg-muted)); }

.work-entity-dialog-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  z-index: 100;
}
.work-entity-dialog {
  background: var(--rx-input-bg, var(--surface));
  border-radius: 8px;
  width: min(560px, 100%);
  box-sizing: border-box;
  max-height: calc(100vh - 32px);
  max-height: calc(100dvh - 32px);
  overflow: hidden;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.2);
  display: flex;
  flex-direction: column;
}
.work-entity-dialog-header {
  flex-shrink: 0;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px;
  border-bottom: 1px solid var(--rx-divider, var(--border));
}
.work-entity-dialog-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}
.work-entity-dialog-close {
  background: transparent;
  border: 0;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
  color: var(--rx-muted, var(--fg-muted));
}
.work-entity-dialog-form {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.work-entity-dialog-body { min-height:0; overflow:auto; overscroll-behavior:contain; scroll-padding:16px; padding:16px; display:flex; flex-direction:column; gap:12px; overflow-wrap:anywhere; }
.work-entity-dialog-body > * { flex-shrink:0; }
@media (min-width: 1280px) and (hover: hover) and (pointer: fine) {
  .work-entity-dialog[data-kind="booking"] { width:min(50rem,100%); }
  .work-entity-dialog[data-kind="booking"] .form-renderer-form[data-form-kind="booking"] {
    display:grid;
    grid-template-columns:repeat(2,minmax(0,1fr));
    gap:var(--wc-space-md,16px);
  }
  .work-entity-dialog[data-kind="booking"] .form-renderer-form[data-form-kind="booking"] > [data-form-row] {
    grid-column:1 / -1;
    min-width:0;
  }
  .work-entity-dialog[data-kind="booking"] .form-renderer-form[data-form-kind="booking"] > :is([data-form-row="slot_start_at"],[data-form-row="monetary_amount"]) {
    grid-column:1;
  }
  .work-entity-dialog[data-kind="booking"] .form-renderer-form[data-form-kind="booking"] > :is([data-form-row="slot_end_at"],[data-form-row="monetary_currency"]) {
    grid-column:2;
  }
  /* Place wrapping guidance below the inputs to keep each pair aligned. */
  .work-entity-dialog[data-kind="booking"] .form-renderer-form[data-form-kind="booking"] > :is([data-form-row="slot_start_at"],[data-form-row="slot_end_at"],[data-form-row="monetary_amount"],[data-form-row="monetary_currency"]) > .form-renderer-help {
    order:1;
  }
  .work-entity-commitment-editor { width:min(50rem,100%); }
  .work-entity-commitment-edit-status {
    display:flex;
    flex-wrap:wrap;
    align-items:center;
    gap:var(--wc-space-sm,8px);
    padding:var(--wc-space-sm,8px);
    border:1px solid var(--rx-divider,var(--border));
    border-radius:var(--wc-radius,8px);
    background:var(--surface-sunk);
  }
  .work-entity-commitment-edit-status > [data-commitment-status] {
    margin:0;
    margin-inline-end:auto;
    padding-inline:var(--wc-space-sm,8px);
    font-weight:600;
    text-transform:capitalize;
  }
  .work-entity-commitment-edit-status > button {
    min-height:var(--wc-control-h,40px);
    padding:6px 12px;
    border:1px solid var(--rx-divider,var(--border));
    border-radius:var(--wc-radius,8px);
    background:var(--rx-input-bg,var(--surface));
    color:inherit;
    cursor:pointer;
    font:inherit;
  }
  .work-entity-commitment-edit-status > button:disabled { opacity:.6; cursor:default; }
  .work-entity-commitment-editor .form-renderer-form {
    display:grid;
    grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);
    align-items:start;
    gap:var(--wc-space-md,16px) var(--wc-space-lg,24px);
  }
  .work-entity-commitment-editor .form-renderer-form > [data-form-row] {
    grid-column:1 / -1;
    min-width:0;
  }
  .work-entity-commitment-editor .form-renderer-form > :is([data-form-row="direction"],[data-form-row="statement"],[data-form-row="counterparty_contact"]) {
    grid-column:1;
  }
  .work-entity-commitment-editor .form-renderer-form > :is([data-form-row="promised_for_at"],[data-form-row="expiry_policy"],[data-form-row="derivation"]) {
    grid-column:2;
  }
  .work-entity-commitment-editor .form-renderer-form > :is([data-form-row="direction"],[data-form-row="promised_for_at"]) { grid-row:1; }
  .work-entity-commitment-editor .form-renderer-form > :is([data-form-row="statement"],[data-form-row="expiry_policy"]) { grid-row:2; }
  .work-entity-commitment-editor .form-renderer-form > :is([data-form-row="counterparty_contact"],[data-form-row="derivation"]) { grid-row:3; }
  /* An edit asks neither who owes nor where it came from. */
  .work-entity-commitment-editor[data-mode="edit"] .form-renderer-form > [data-form-row="statement"] { grid-row:1; }
  .work-entity-commitment-editor[data-mode="edit"] .form-renderer-form > [data-form-row="counterparty_contact"] { grid-row:2; }
  .work-entity-commitment-editor .form-renderer-form::before {
    content:"";
    grid-column:1 / -1;
    grid-row:4;
    border-top:1px solid var(--rx-divider,var(--border));
  }
  .work-entity-commitment-editor .form-renderer-form > :is(
    [data-form-row="monetary_amount"], [data-form-row="monetary_currency"],
    [data-form-row="derived_from_mail_thread"], [data-form-row="derived_from_meeting"],
    [data-form-row="blocks_task"], [data-form-row="blocks_project"]
  ) { grid-column:auto; }
  .work-entity-commitment-editor .form-renderer-form > :is([data-form-row="monetary_amount"],[data-form-row="monetary_currency"]) > .form-renderer-help {
    order:1;
  }
  .work-entity-project-editor { width:min(50rem,100%); }
  .work-entity-project-editor .form-renderer-form {
    display:grid;
    grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);
    align-items:start;
    gap:var(--wc-space-md,16px) var(--wc-space-lg,24px);
  }
  .work-entity-project-editor .form-renderer-form > [data-form-row] {
    grid-column:1 / -1;
    min-width:0;
  }
  .work-entity-project-editor .form-renderer-form > :is([data-form-row="title"],[data-form-row="description"],[data-form-row="related_contacts"]) {
    grid-column:1;
  }
  .work-entity-project-editor .form-renderer-form > :is([data-form-row="state"],[data-form-row="target_completion_at"],[data-form-row="parent_project"]) {
    grid-column:2;
  }
  .work-entity-project-editor .form-renderer-form > :is([data-form-row="title"],[data-form-row="state"]) { grid-row:1; }
  .work-entity-project-editor .form-renderer-form > :is([data-form-row="description"],[data-form-row="target_completion_at"]) { grid-row:2; }
  .work-entity-project-editor .form-renderer-form::before {
    content:"";
    grid-column:1 / -1;
    grid-row:3;
    border-top:1px solid var(--rx-divider,var(--border));
  }
  .work-entity-project-editor .form-renderer-form > :is([data-form-row="related_contacts"],[data-form-row="parent_project"]) { grid-row:4; }
  .work-entity-project-editor [data-form-row="related_contacts"] .form-renderer-array:has(> .form-renderer-array-empty) {
    flex-direction:row;
    align-items:center;
    justify-content:space-between;
  }
}
.work-entity-dialog-source-picker,
.work-entity-dialog-source-static {
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.work-entity-dialog-source-select {
  min-width: 0;
  max-width: 100%;
}
.work-entity-dialog-source-value {
  min-width: 0;
  overflow-wrap: anywhere;
}
.work-entity-dialog-source-readonly {
  background: var(--surface-sunk);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px 12px;
  font-size: 13px;
  color: var(--rx-fg, var(--fg));
}
.work-entity-dialog-actions {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
  padding: 12px 16px;
  border-top: 1px solid var(--rx-divider, var(--border));
}
.work-entity-dialog-cancel,
.work-entity-dialog-submit {
  padding: 6px 12px;
  border-radius: 6px;
  cursor: pointer;
  font: inherit;
}
.work-entity-dialog-cancel {
  border: 1px solid var(--rx-divider, var(--border));
  background: var(--rx-input-bg, var(--surface));
  color: var(--rx-fg, var(--fg));
}
.work-entity-dialog-submit {
  border: 1px solid var(--rx-accent, var(--accent));
  background: var(--rx-accent, var(--accent));
  color: var(--on-accent);
}
.work-entity-dialog-submit[disabled] {
  opacity: 0.6;
  cursor: not-allowed;
}
.work-entity-dialog-submit-error {
  background: var(--danger-weak);
  border: 1px solid var(--danger);
  border-radius: 6px;
  padding: 8px 12px;
  color: var(--danger);
  font-size: 13px;
  overflow-wrap: anywhere;
}
[${WORK_ENTITY_DIALOG_DISCARD_GUARD_ATTR}] {
  display: grid;
  gap: 10px;
  margin: 16px;
  padding: 14px;
  border: 1px solid var(--danger);
  border-radius: 8px;
  background: var(--danger-weak);
}
[${WORK_ENTITY_DIALOG_DISCARD_GUARD_ATTR}] h3,
[${WORK_ENTITY_DIALOG_DISCARD_GUARD_ATTR}] p {
  margin: 0;
}
.work-entity-dialog-discard-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.work-entity-dialog-discard-actions button {
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--rx-divider, var(--border));
  border-radius: 6px;
  background: var(--rx-input-bg, var(--surface));
  color: var(--rx-fg, var(--fg));
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.work-entity-commitment-reader { overflow: hidden; }
.work-reader-copy-fallback { display: grid; gap: 8px; min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: 8px; }
.work-reader-copy-fallback label { font-weight: 600; }
.work-reader-copy-fallback textarea { box-sizing: border-box; width: 100%; min-height: 120px; resize: vertical; padding: 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--rx-input-bg, var(--surface)); color: var(--rx-fg, var(--fg)); font: inherit; }
.work-reader-copy-fallback button { justify-self: start; min-height: 44px; padding: 8px 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--rx-input-bg, var(--surface)); color: var(--rx-fg, var(--fg)); font: inherit; cursor: pointer; }
.work-entity-commitment-reader .work-entity-dialog-header { padding: 20px; flex-shrink: 0; }
.work-entity-commitment-reader button[aria-disabled="true"] { opacity: .6; cursor: default; }
.work-entity-commitment-content { padding: 20px; display: grid; gap: 16px; min-width: 0; min-height: 0; overflow: auto; }
.work-entity-commitment-content p { margin: 0; }
.work-entity-commitment-statement { font-size: 20px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.work-entity-commitment-status { font-weight: 600; color: var(--fg-muted); }
.work-entity-commitment-status.is-overdue { color: var(--danger,#b42318); }
.work-entity-commitment-meta { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 16px; margin: 0; }
.work-entity-commitment-meta dt { font-size: 12px; color: var(--fg-muted); margin-bottom: 4px; }
.work-entity-commitment-meta dd { margin: 0; overflow-wrap: anywhere; }
.work-entity-commitment-reader.work-entity-reader--inline .work-entity-commitment-toolbar {
  position: sticky; inset-block-start: 0; z-index: 1; display: grid; grid-template-columns: minmax(0,1fr); gap: 6px;
  margin-inline: -16px; padding: 0 16px 8px; background: var(--rx-input-bg,var(--surface));
}
.work-entity-reader--inline .work-entity-commitment-statement { min-width: 0; font-size: 19px; line-height: 1.3; }
.work-entity-commitment-toolbar .work-entity-dialog-close { flex: 0 0 36px; min-height: 36px; }
.work-entity-commitment-toolbar-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.work-entity-commitment-heading-context {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; color: var(--fg-muted); font-size: 13px;
}
.work-entity-commitment-heading-context .work-entity-commitment-status {
  margin: 0; padding: 2px 8px; border-radius: 999px; background: var(--surface-sunk);
}
.work-entity-commitment-reader .work-entity-commitment-toolbar .work-entity-dialog-actions {
  gap: 6px; margin-inline-start: auto; padding: 0; border: 0;
}
.work-entity-commitment-toolbar .work-entity-dialog-actions button { min-height: 36px; padding-inline: 10px; font-size: 13px; }
.work-entity-commitment-toolbar .work-entity-note-notice { margin: 0; }
.work-entity-commitment-reader.work-entity-reader--inline > .work-entity-commitment-content {
  align-content: start; gap: 10px; padding: 12px 16px; scroll-padding-block-start: 64px;
}
.work-entity-commitment-overview { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; min-width: 0; }
.work-entity-commitment-overview .work-entity-commitment-meta {
  flex: 1 1 20rem; min-width: 0; grid-template-columns: repeat(auto-fit,minmax(min(100%,7.25rem),1fr)); gap: 6px 10px;
  padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--wc-radius,9px);
}
.work-entity-commitment-overview .work-entity-commitment-meta dt { margin-bottom: 2px; }
.work-entity-commitment-overview .work-entity-commitment-meta dd { font-size: 13px; }
.work-entity-commitment-more { max-width: 100%; margin-inline-start: auto; }
.work-entity-commitment-more[open] { flex-basis: 100%; }
.work-entity-commitment-more > summary { margin-inline-start: auto; }
.work-entity-commitment-more-buttons { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.work-entity-commitment-more-buttons button {
  min-height: 36px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px;
  background: var(--surface); color: var(--fg); font: inherit; font-size: 13px; cursor: pointer;
}
.work-entity-commitment-context {
  display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,13rem),1fr)); align-items: start; gap: 8px;
}
.work-entity-commitment-context:has(> details[open]) { grid-template-columns: minmax(0,1fr); }
.work-entity-commitment-context > details {
  padding: 0 10px; border: 1px solid var(--border); border-radius: var(--wc-radius,9px);
}
.work-entity-commitment-context > details[open] { padding-bottom: 10px; }
.work-entity-commitment-context > details > summary { font-size: 13px; font-weight: 600; }
.work-entity-commitment-evidence { min-width: 0; border-top: 1px solid var(--border); padding-top: 8px; }
.work-entity-commitment-evidence > summary { display: list-item; cursor: pointer; min-height: 44px; padding: 10px 0; box-sizing: border-box; font-weight: 600; }
.work-entity-commitment-evidence > summary span { font-weight: 400; color: var(--fg-muted); }
.commitment-evidence-list { display: grid; gap: 16px; margin: 12px 0 0; padding: 0; list-style: none; }
.commitment-evidence-entry { display: grid; gap: 10px; min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: 8px; }
.commitment-evidence-entry h3 { margin: 0; font-size: 15px; }
.commitment-evidence-kind, .commitment-evidence-unavailable { color: var(--fg-muted); font-size: 13px; }
.commitment-evidence-text, .commitment-evidence-values dd { white-space: pre-wrap; overflow-wrap: anywhere; }
.commitment-evidence-entry blockquote { margin: 0; padding-left: 12px; border-left: 3px solid var(--border); }
.commitment-evidence-values, .commitment-evidence-meta { display: grid; gap: 10px; margin: 0; min-width: 0; }
.commitment-evidence-values dt, .commitment-evidence-meta dt { color: var(--fg-muted); font-size: 12px; }
.commitment-evidence-values dd, .commitment-evidence-meta dd { margin: 4px 0 0; overflow-wrap: anywhere; }
.commitment-evidence-entry a { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 4px; min-height: 44px; justify-self: start; overflow-wrap: anywhere; }
.work-entity-commitment-reader .work-entity-dialog-actions { flex-wrap: wrap; flex-shrink: 0; padding: 16px 20px; }
.work-entity-commitment-related { min-width: 0; border-top: 1px solid var(--border); padding-top: 8px; }
.work-entity-commitment-related > summary { min-height: 44px; box-sizing: border-box; padding: 10px 0; cursor: pointer; font-weight: 600; }
.commitment-related-list { display: grid; gap: 12px; margin: 8px 0; padding: 0; list-style: none; }
.commitment-related-row { display: grid; gap: 8px; min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: 8px; overflow-wrap: anywhere; }
.commitment-related-row h3, .commitment-related-preview h4 { margin: 0; font-size: 15px; }
.commitment-related-meta { color: var(--fg-muted); font-size: 13px; }
.commitment-related-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.commitment-related-row button { min-height: 44px; white-space: normal; overflow-wrap: anywhere; }
.commitment-related-preview { display: grid; gap: 10px; min-width: 0; border-top: 1px solid var(--border); padding-top: 10px; }
.commitment-related-preview dl { display: grid; gap: 10px; margin: 0; }
.commitment-related-preview dt { color: var(--fg-muted); font-size: 12px; }
.commitment-related-preview dd { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
@media(max-width:600px) {
  .work-entity-commitment-meta { grid-template-columns: minmax(0,1fr); }
  .work-entity-commitment-reader .work-entity-dialog-actions button { min-height: 44px; }
  .work-entity-commitment-filters { flex-wrap: wrap; }
}
@media (max-width: 360px) {
  .work-entity-list-search {
    align-items: stretch;
    flex-direction: column;
  }
  .work-entity-list-filter-label {
    width: 100%;
    min-width: 0;
  }
}
`;
