export const RECEPTION_SCHEDULING_DESKTOP_MEDIA = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';

/** Quiet canvas spacing for the owner inventory and endpoint detail. */
export const RECEPTION_ENDPOINT_WORKSPACE_STYLES = `
/* The list shares the outer route navigation. Leave the visitor and authoring pages alone. */
[data-recued-reception-route]:has(.endpoint-header) .reception-route-subtitle { display: none; }
[data-recued-reception-route]:has(.endpoint-header) :is(.reception-route-header, [data-recued-reception-route-tabs], .customer-work-tabs) {
  margin-bottom: 10px;
}
[data-recued-reception-route]:has(.endpoint-header) .customer-work-tabs { padding-block: 0; }
.reception-page[data-view="list"] { gap: 12px; --endpoint-control: var(--wc-control-h, 40px); }
.endpoint-heading, .endpoint-utilities, .endpoint-options, .endpoint-create-options,
.reception-row-head, .endpoint-safety, .endpoint-results {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
}
.endpoint-header { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 8px; }
.endpoint-heading .reception-status-title { font-size: 19px; }
.endpoint-header .reception-status-nav-link { min-height: var(--endpoint-control); }
.endpoint-header .reception-compose-link { padding-inline: 16px; }
.endpoint-tools, .endpoint-actions { position: relative; }
.endpoint-utilities { justify-content: flex-end; padding-inline-end: 92px; }
.endpoint-actions > .rx-action-bar { padding-inline-end: 78px; }
[data-inventory-menu] > summary {
  position: absolute; inset-block-start: 0; inset-inline-end: 0; width: 72px; min-height: var(--endpoint-control);
  display: flex; align-items: center; justify-content: center; gap: 8px;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  background: var(--surface); font-size: 12px; font-weight: 600; cursor: pointer; list-style: none;
}
[data-inventory-menu] > summary::-webkit-details-marker { display: none; }
[data-inventory-menu] > summary::after {
  content: ""; width: 6px; height: 6px; border-inline-end: 1.5px solid; border-block-end: 1.5px solid;
  transform: translateY(-2px) rotate(45deg);
}
[data-inventory-menu][open] > summary::after { transform: translateY(2px) rotate(225deg); }
[data-inventory-menu][open] > summary, [data-inventory-menu] > summary:hover { background: var(--surface-sunk); }
[data-inventory-menu="server"] > summary { width: 84px; }
.endpoint-options { padding-block-start: 8px; justify-content: flex-end; gap: 6px; }
.endpoint-options .reception-status-url { white-space: normal; overflow-wrap: anywhere; align-self: center; }
.endpoint-filters { display: grid; grid-template-columns: 1fr minmax(10rem, 22%) minmax(9rem, 18%); gap: 8px; }
.endpoint-filters :is(input, select) {
  width: 100%; min-height: var(--endpoint-control); padding: 8px 12px;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  font: inherit; font-size: 14px; color: var(--fg); background-color: var(--surface);
}
.endpoint-filters :is(input, select):focus-visible, [data-inventory-menu] > summary:focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.endpoint-results { font-size: 13px; color: var(--fg-muted); }
.endpoint-results [data-inventory-clear] { background: none; border: none; color: var(--accent); }
[data-endpoint-inventory] [hidden] { display: none !important; }
.reception-sections { margin-block-start: 10px; }
.reception-row {
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 0.85fr) 21rem;
  align-items: center; gap: 10px 16px; padding: 13px 10px; border-block-start: 1px solid var(--border);
}
.reception-row:last-child { border-block-end: 1px solid var(--border); }
.reception-row:is(:hover, :focus-within) { background: var(--surface-sunk); }
.endpoint-identity { display: grid; gap: 3px; line-height: 1.4; }
.reception-row-head { flex-wrap: nowrap; align-items: flex-start; }
.reception-row-head .rx-badge { flex: none; font-size: 11px; }
.reception-row-name { margin: 0; font-size: 14px; font-weight: 650; overflow-wrap: anywhere; }
.endpoint-safety { gap: 6px; }
.endpoint-safety .reception-safety-labels { display: contents; }
.reception-page[data-view] .reception-row .rx-action-bar { justify-content: flex-end; gap: 6px; }
.reception-page[data-view="list"] .reception-row .rx-btn { padding-inline: 9px; }
.endpoint-create { display: grid; gap: 10px; }
.endpoint-create h3 { margin: 0; font-size: 14px; }
.endpoint-create-options > div { flex: 1 1 18rem; align-self: flex-start; display: grid; justify-items: start; gap: 8px; }
@media (max-width: 960px) {
  .reception-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .reception-row > :is(.endpoint-actions, .rx-action-bar) { grid-column: 1 / -1; }
  .reception-page[data-view] .reception-row .rx-action-bar { justify-content: flex-start; }
}
@media (min-width: 641px) and (max-width: 960px) {
  .endpoint-actions { justify-self: start; max-width: 100%; }
}
@media (max-width: 760px) {
  .endpoint-header { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .endpoint-utilities .reception-status-counts { margin-inline-end: auto; }
  .endpoint-heading :is(.reception-compose-link, .reception-compose-fab) { margin-inline-start: auto; }
}
@media (max-width: 640px) {
  [data-recued-reception-route]:has(.endpoint-header) :is([data-recued-reception-route-tabs], .customer-work-tabs) {
    width: 100%; gap: 2px;
  }
  [data-recued-reception-route]:has(.endpoint-header) :is(.reception-route-tab, .customer-work-tabs a) {
    display: flex; align-items: center; justify-content: center; text-align: center;
    padding: 4px; min-height: 44px; flex: 1 0 min-content; white-space: normal;
    overflow-wrap: normal; font-size: 12px; line-height: 1.3;
  }
  .reception-page[data-view="list"] { gap: 8px; --endpoint-control: 44px; }
  .endpoint-heading, .endpoint-utilities { gap: 6px; }
  .endpoint-heading .reception-compose-fab { padding-inline: 12px; min-height: 44px; }
  .endpoint-heading .reception-compose-fab::after { content: "New"; }
  .endpoint-utilities { padding-inline-end: 82px; }
  .endpoint-tools .reception-status-nav-link { padding-inline: 5px; }
  [data-inventory-menu="server"] > summary { width: 76px; }
  .endpoint-filters { grid-template-columns: 1fr 1fr; gap: 6px; }
  .endpoint-filters input { grid-column: 1 / -1; }
  .endpoint-filters :is(input, select) { padding-inline: 8px; font-size: 16px; }
  .reception-row { grid-template-columns: minmax(0, 1fr); padding: 12px 2px; gap: 8px; }
  .reception-page[data-view="list"] .reception-row .rx-btn { flex: 1 1 auto; padding-inline: 6px; white-space: normal; }
}
@media (max-width: 345px) {
  [data-recued-reception-route]:has(.endpoint-header) :is(.reception-route-header, [data-recued-reception-route-tabs], .customer-work-tabs) {
    margin-bottom: 6px;
  }
  .reception-row { padding-block: 9px; }
  [data-recued-reception-route]:has(.endpoint-header) :is(.reception-route-tab, .customer-work-tabs a) {
    font-size: 11px; padding-inline: 2px;
  }
  .endpoint-heading .rx-badge { order: 1; }
  .endpoint-heading .reception-status-title { flex: 1 1 50%; }
  .endpoint-utilities { justify-content: space-between; }
  .endpoint-utilities .reception-status-counts { flex-basis: 100%; line-height: 16px; }
  [data-inventory-menu="server"] > summary { inset-block-start: 22px; }
  .endpoint-actions:has([data-action="reception-preview-as-visitor"]) .rx-action-bar {
    display: grid; grid-template-columns: 1fr 1fr 72px; padding: 0;
  }
  .endpoint-actions [data-action="reception-preview-as-visitor"] { grid-column: 1 / -1; }
  .endpoint-actions:has([data-action="reception-preview-as-visitor"]) summary { inset-block-start: calc(var(--endpoint-control) + 6px); }
}
.reception-page[data-view] :is(.reception-detail, .reception-detail-section) { min-width: 0; }
.reception-page[data-view] :is(.reception-row-meta, .reception-row-revocation, .reception-detail-title) { overflow-wrap: anywhere; }
.reception-page[data-view] .reception-detail .rx-action-bar { gap: 8px; align-items: center; }
.reception-page[data-view] .rx-btn { min-height: var(--wc-control-h, 40px); border-radius: var(--wc-radius, 9px); font-size: 12px; font-weight: 600; }
.reception-page[data-view] .reception-detail { gap: 16px; scroll-margin-block-start: 12px; }
.reception-page[data-view] .reception-detail-head { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: center; }
.reception-page[data-view] .reception-detail-title { margin: 0; font-size: 18px; font-weight: 650; line-height: 1.4; }
.reception-page[data-view] .reception-detail-section { gap: 12px; padding: 16px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface); }
.reception-page[data-view] .reception-detail-section > :is(p, h4) { margin: 0; }
.reception-page[data-view] .reception-detail-section > h4 { font-size: 14px; font-weight: 650; line-height: 1.5; }
.reception-page[data-view] .reception-detail-section > p { line-height: 1.6; }
.reception-page[data-view] .reception-detail-section .rx-panel { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; box-shadow: none; background: var(--surface-sunk); }
.reception-page[data-view] .reception-detail-section .rx-panel > .rx-btn { justify-self: start; }
.reception-page[data-view] :is(.reception-share-cards, .reception-share-card) { gap: 12px; min-width: 0; }
.reception-page[data-view] .reception-share-snippet { padding: 12px; font-size: 12px; line-height: 1.6; }
.reception-page[data-view] .reception-access-log-scroll { min-width: 0; max-width: 100%; overflow: auto; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); }
.reception-page[data-view] .reception-access-log { min-width: 620px; }
.reception-page[data-view] .reception-access-log :is(th, td) { padding: 10px 12px; white-space: nowrap; overflow-wrap: normal; word-break: normal; line-height: 1.5; }
.reception-page[data-view] .reception-access-log th { background: var(--surface-sunk); font-size: 11px; }
.reception-page[data-view] :is(.reception-access-log-scroll, .reception-detail-title):focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.reception-page[data-view="view_as_visitor"] .reception-vav { scroll-margin-block-start: var(--wc-space-md, 16px); }
.reception-page[data-view="view_as_visitor"] .reception-vav-head { flex-wrap: wrap; }
.reception-page[data-view="view_as_visitor"] .reception-vav-title:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
@media (min-width: 1280px) and (hover: hover) and (pointer: fine) {
  .reception-page[data-view="detail"] .reception-scheduling-detail { gap: 12px; }
  .reception-page[data-view="detail"] .reception-scheduling-detail .reception-detail-head {
    display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
  }
  .reception-page[data-view="detail"] .reception-scheduling-detail .reception-detail-title {
    flex: 1 1 12rem; min-width: 0; font-size: 22px; line-height: 1.3;
  }
  .reception-scheduling-detail :is(.reception-scheduling-identity, .reception-scheduling-status, .reception-scheduling-status-actions,
      .reception-scheduling-actions, .reception-scheduling-availability-actions) {
    display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; min-width: 0;
  }
  .reception-scheduling-identity { font-size: 12px; color: var(--fg-muted); overflow-wrap: anywhere; }
  .reception-scheduling-status { padding-block: 4px; border-block-start: 1px solid var(--border); }
  .reception-scheduling-status-actions { margin-inline-start: auto; }
  .reception-scheduling-status .reception-status-url { margin: 0; }
  .reception-scheduling-detail .reception-scheduling-disclosure { min-width: 0; max-width: 100%; }
  .reception-scheduling-detail .reception-scheduling-disclosure > summary {
    box-sizing: border-box; width: fit-content; min-height: var(--wc-control-h, 40px);
    padding: 9px 12px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
    color: var(--fg); cursor: pointer; font-size: 13px; line-height: 20px;
  }
  .reception-scheduling-detail .reception-scheduling-disclosure > summary:hover { background: var(--surface-sunk); }
  .reception-scheduling-detail .reception-scheduling-disclosure > summary:focus-visible {
    outline: 2px solid var(--accent); outline-offset: 3px;
  }
  .reception-scheduling-detail .reception-scheduling-disclosure[open] { flex-basis: 100%; }
  .reception-scheduling-detail .reception-scheduling-disclosure[open] > :nth-child(2) { margin-block-start: 8px; }
  .reception-scheduling-columns, .reception-scheduling-intake-share {
    display: grid; gap: 12px; min-width: 0; align-items: start;
  }
  .reception-scheduling-columns--with-availability { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 16px; }
  .reception-page[data-view] .reception-scheduling-detail .reception-detail-section { padding: 12px 16px; gap: 8px; }
  .reception-scheduling-detail .reception-scheduling-availability-actions p { margin: 0 0 4px; }
  .reception-scheduling-detail .reception-scheduling-rule {
    display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 12px;
    padding-block-start: 8px; border-block-start: 1px solid var(--border);
  }
  .reception-scheduling-rule p { flex: 1 1 12rem; margin: 0; }
  .reception-scheduling-detail .reception-scheduling-selector { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
  .reception-scheduling-detail .reception-scheduling-outlook { padding-block-start: 8px; border-block-start: 1px solid var(--border); }
  .reception-scheduling-detail .reception-scheduling-selector label { flex: 1 1 12rem; min-width: 0; font-weight: 650; }
  .reception-scheduling-detail .reception-scheduling-selector select { width: 100%; }

  .reception-page[data-view="view_as_visitor"] .reception-vav { gap: var(--wc-space-lg, 24px); }
  .reception-page[data-view="view_as_visitor"] .reception-vav-top {
    grid-template-columns: minmax(0, 1fr) minmax(0, 22rem); align-items: center; gap: var(--wc-space-md, 16px);
  }
  .reception-page[data-view="view_as_visitor"] .reception-vav-head > .rx-btn { order: 0; margin-inline-start: auto; }
  .reception-page[data-view="view_as_visitor"] .reception-vav-title { font-size: 20px; line-height: 1.3; }
  .reception-page[data-view="view_as_visitor"] .reception-vav-workspace {
    grid-template: "preview workflow" auto "preview review" 1fr / minmax(0, 3fr) minmax(0, 2fr);
    align-items: start; row-gap: 0; column-gap: var(--wc-space-lg, 24px);
  }
  .reception-page[data-view="view_as_visitor"] .reception-vav-preview { grid-area: preview; }
  .reception-page[data-view="view_as_visitor"] .reception-vav-workflow { grid-area: workflow; margin-block-end: 12px; }
  .reception-page[data-view="view_as_visitor"] .reception-vav-review { grid-area: review; }
  .reception-page[data-view="view_as_visitor"] .reception-vav-frame {
    display: block; height: clamp(18rem, calc(100dvh - 13rem), 44rem); border-radius: var(--wc-radius, 9px);
  }
  .reception-page[data-view="view_as_visitor"] .reception-vav-panel {
    display: grid; gap: var(--wc-space-md, 16px); padding: var(--wc-space-md, 16px);
    border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
  }
  .reception-page[data-view="view_as_visitor"] .reception-vav-fieldsplit { display: grid; }
  .reception-page[data-view="view_as_visitor"] .reception-vav-fieldsplit > div { min-width: 0; }
  .reception-page[data-view="view_as_visitor"] .reception-vav-posture,
  .reception-page[data-view="view_as_visitor"] .reception-vav-invariants { padding-block-start: 12px; border-block-start: 1px solid var(--border); }
}
@media (min-width: 1280px) and (min-height: 680px) and (hover: hover) and (pointer: fine) {
  .reception-page[data-view="view_as_visitor"] .reception-vav-preview { position: sticky; inset-block-start: var(--wc-space-md, 16px); }
}
@media (max-width: 640px) {
  .reception-page[data-view] .reception-detail-section { padding: 12px; }
  .reception-page[data-view] .reception-detail-head { grid-template-columns: minmax(0, 1fr) auto; }
  .reception-page[data-view] .reception-detail-head > .rx-btn { grid-column: 1 / -1; justify-self: start; }
  .reception-page[data-view] .reception-detail-title { font-size: 16px; }
}
`;
