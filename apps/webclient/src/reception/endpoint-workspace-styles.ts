export const RECEPTION_SCHEDULING_DESKTOP_MEDIA = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';

/** Quiet canvas spacing for the owner inventory and endpoint detail. */
export const RECEPTION_ENDPOINT_WORKSPACE_STYLES = `
.reception-page[data-view] :is(.reception-sections, .reception-section, .reception-section-rows, .reception-row, .reception-detail, .reception-detail-section) { min-width: 0; }
.reception-page[data-view] .reception-sections { gap: 16px; }
.reception-page[data-view] .reception-section { gap: 12px; padding: 20px; border-radius: var(--wc-radius, 9px); }
.reception-page[data-view] .reception-section-head { flex-wrap: wrap; gap: 12px; align-items: center; }
.reception-page[data-view] .reception-section-title { font-size: 16px; line-height: 1.4; }
.reception-page[data-view] .reception-section-rows { gap: 12px; }
.reception-page[data-view] .reception-row { gap: 12px; padding: 16px; border-radius: var(--wc-radius, 9px); }
.reception-page[data-view] .reception-row-head { gap: 8px 12px; }
.reception-page[data-view] .reception-row-name { flex-basis: 100%; min-width: 0; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.reception-page[data-view] :is(.reception-row-meta, .reception-row-revocation, .reception-detail-title) { overflow-wrap: anywhere; }
.reception-page[data-view] :is(.reception-row, .reception-detail) .rx-action-bar { gap: 8px; align-items: center; }
.reception-page[data-view] .reception-row > .rx-action-bar { padding-top: 12px; }
.reception-page[data-view] .rx-btn { min-height: var(--wc-control-h, 40px); border-radius: var(--wc-radius, 9px); font-size: 12px; font-weight: 600; }
.reception-page[data-view] .reception-detail { gap: 16px; }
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
  .reception-page[data-view] .reception-section { padding: 14px; }
  .reception-page[data-view] .reception-row, .reception-page[data-view] .reception-detail-section { padding: 12px; }
  .reception-page[data-view] .reception-section-head > .rx-btn { flex: 1 1 100%; }
  .reception-page[data-view] .reception-row > .rx-action-bar { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .reception-page[data-view] .reception-row > .rx-action-bar .rx-btn { width: 100%; white-space: normal; }
  .reception-page[data-view] .reception-detail-head { grid-template-columns: minmax(0, 1fr) auto; }
  .reception-page[data-view] .reception-detail-head > .rx-btn { grid-column: 1 / -1; justify-self: start; }
  .reception-page[data-view] .reception-detail-title { font-size: 16px; }
}
`;
