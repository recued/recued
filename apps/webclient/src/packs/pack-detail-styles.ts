const detail = '[data-recued-packs-panel].packs-panel:has(> [data-recued-packs-detail-section="identity"])';
const needs = '[data-recued-packs-detail-section="needs"]';
const desktopDetail = `${detail}:has(> ${needs} + .packs-detail-content):not(:has([data-pack-ready]:only-child))`;
const installReview = `${detail} > .packs-dialog`;
const updateControls = `${installReview} > .packs-dialog-decision > .packs-update-controls`;
const removalWorkspace = '[data-recued-packs-panel].packs-panel > .packs-removal-workspace';
const removalReview = `${removalWorkspace} > [data-pack-removal-review]`;
const releaseHistory = '[data-recued-packs-panel].packs-panel > .packs-release-history';
const releaseHistoryPanel = `${releaseHistory} > [data-pack-update-tests]`;
const splitReleaseHistory = `${releaseHistoryPanel}:has(> [data-pack-release-list])`;

export const PACK_REVIEW_MEDIA = '(min-width: 1280px) and (min-height: 560px) and (hover: hover) and (pointer: fine)';

export const PACK_DETAIL_STYLES = `
${detail} {
  --wc-control-h: 44px;
  gap: 16px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  font-size: 14px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
${detail} :where(*) { box-sizing: border-box; min-width: 0; max-width: 100%; }
${detail} [hidden] { display: none !important; }
${detail} > .packs-detail-back { align-self: flex-start; width: auto; margin: 0; }
${detail} :is([data-recued-packs-detail-section="identity"], [data-recued-packs-detail-section="needs"], .packs-detail-content) {
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 10px);
  background: var(--surface);
}
${detail} ${needs} { padding: clamp(14px, 2vw, 20px); }
${detail} [data-recued-packs-detail-section="identity"] {
  display: grid;
  /* Not \`auto\`: the sentence under the buttons made their column as wide as the sentence, and the name kept 130 of 950 pixels. */
  grid-template-columns: minmax(0, 1fr) fit-content(50%);
  align-items: start;
  gap: 16px;
  padding: clamp(14px, 2vw, 20px);
}
${detail} .packs-detail-overview { display: grid; align-content: start; gap: 8px; }
${detail} .packs-detail-name { font-size: 22px; line-height: 1.3; }
${detail} .packs-detail-facts { font-size: 13px; font-variant-numeric: tabular-nums; }
${detail} .packs-detail-overview > a { justify-self: start; }
${detail} .packs-detail-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
${detail} .packs-detail-actions:empty { display: none; }
${detail} .packs-detail-actions:has([data-recued-packs-row-delete-confirm]) { grid-column: 1 / -1; }
${detail} .packs-detail-actions > :not(button) { flex: 1 1 100%; }
${detail} .packs-detail-actions > .packs-row-footer { flex: 0 1 auto; }
${detail} .packs-detail-actions:has([data-recued-packs-row-delete-confirm]) > .packs-row-footer { flex-basis: 100%; }
${detail} .packs-detail-actions > button { flex: 0 1 auto; width: auto; }
${detail} .packs-detail-content { overflow: visible; }
${detail} [data-recued-packs-detail-tabs] { gap: 4px; margin: 0; padding: 4px; background: var(--surface-subtle); }
${detail} [data-recued-packs-detail-tabs]:first-child { border-radius: var(--wc-radius-lg, 10px) var(--wc-radius-lg, 10px) 0 0; }
${detail} [data-recued-packs-detail-tabs].packs-detail-tabs-nested { padding: 6px clamp(14px, 2vw, 20px); background: var(--surface); }
${detail} [data-recued-packs-detail-tab] { min-height: 44px; border: 1px solid transparent; border-radius: var(--wc-radius, 6px); font-size: 13px; }
${detail} [data-recued-packs-detail-tab][aria-selected="true"] { border-color: var(--border); background: var(--surface); color: var(--fg); }
${detail} .packs-detail-tabs-nested [data-recued-packs-detail-tab][aria-selected="true"] { border-color: transparent; background: var(--surface-subtle); }
${detail} .packs-detail-pin { min-height: 44px; border-radius: var(--wc-radius, 6px); }
${detail} [data-recued-packs-detail-tab-panel] { gap: 16px; padding: clamp(14px, 2vw, 20px); }
${detail} [data-recued-packs-detail-tab-panel] > .packs-detail-section { gap: 12px; padding: 14px; border: 1px solid var(--border); border-radius: var(--wc-radius, 6px); background: var(--surface-subtle); }
${detail} .packs-detail-heading { font-size: 15px; line-height: 1.4; color: var(--fg); text-transform: none; letter-spacing: normal; }
${detail} :is(.packs-detail-counts, .packs-detail-desc, .packs-detail-tags, .packs-detail-note) { font-size: 13px; line-height: 1.5; }
/* A web address in a result has the styles of the result, on this page as on any other: breaking anywhere, its column shrank to a letter. */
${detail} :is(button, a, summary):where(:not(.web-link)) { min-height: 44px; white-space: normal; overflow-wrap: anywhere; }
${detail} :is(button[class], a[class]):where(:not(.web-link)) { white-space: normal; overflow-wrap: anywhere; }
${detail} :is(button, a, select, input, textarea, summary, [tabindex]):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${detail} :is(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]), select, textarea) { min-height: 44px; }
${detail} select { height: 44px; overflow: hidden; text-overflow: ellipsis; }
${detail} label:has(input:is([type="checkbox"], [type="radio"])) { min-height: 44px; }
${detail} [data-recued-owner-operation-row] { gap: 10px; padding: 14px; border-radius: var(--wc-radius, 6px); background: var(--surface); }
${detail} .pa-contract { border-radius: var(--wc-radius, 6px); background: var(--surface); }
${detail} .pa-cell { padding-top: 8px; padding-bottom: 8px; }
${detail} :is(.pa-scope, .pa-contract-body) { gap: 10px; }
${releaseHistory} > .packs-release-history-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
}
${releaseHistory} .packs-release-history-header > h4 { flex: 1 1 16rem; }
${releaseHistory} .packs-release-history-header > button { min-height: 44px; }
${releaseHistoryPanel} > .packs-restore-review { display: contents; }
${releaseHistory} { scroll-margin-block-start: 16px; }
${installReview} [data-pack-update-ack-label] { scroll-margin-block: 8px; }
@media (min-width: 1280px) and (hover: hover) and (pointer: fine) {
  ${desktopDetail} {
    display: grid;
    grid-template-columns: minmax(0, 30%) minmax(0, 1fr);
    align-items: start;
  }
  ${desktopDetail} > * { grid-column: 1 / -1; }
  ${desktopDetail} > .packs-detail-back { justify-self: start; }
  ${desktopDetail} > ${needs} { grid-column: 1; }
  ${desktopDetail} > .packs-detail-content { grid-column: 2; }
}
@media ${PACK_REVIEW_MEDIA} {
  ${installReview}, ${removalWorkspace} { scroll-margin-block-start: 16px; }
  ${releaseHistory} > .packs-release-history-header {
    position: sticky;
    inset-block-start: 0;
    z-index: 1;
    padding-block: 8px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }
  ${splitReleaseHistory} {
    display: grid;
    grid-template-columns: minmax(0, 296px) minmax(0, 1fr);
    align-items: start;
    gap: 24px;
  }
  ${splitReleaseHistory} > [data-pack-release-list] {
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius-lg, 10px);
    background: var(--surface-subtle);
  }
  ${releaseHistoryPanel} [data-pack-release-list] > h4 { margin: 0 0 8px; }
  ${releaseHistoryPanel} [data-pack-release-list] > [data-pack-release] {
    padding: 10px 8px;
    border-top: 1px solid var(--border);
  }
  ${releaseHistoryPanel} [data-pack-release] > :is(p, ul) { margin: 0 0 8px; }
  ${releaseHistoryPanel} [data-pack-release-staged] { background: var(--accent-weak); }
  ${splitReleaseHistory} > .packs-restore-review { display: block; }
  ${splitReleaseHistory} [data-pack-update-status] { margin-top: 0; }
  ${splitReleaseHistory} .packs-restore-review > h3 { margin: 14px 0 0; }
  ${removalWorkspace} {
    padding: clamp(18px, 3vw, 26px);
    border: 1px solid var(--border);
    border-radius: var(--wc-radius-lg, 10px);
    background: var(--surface);
  }
  ${removalReview} > .packs-removal-impact > h4 { margin: 0; font-size: 21px; line-height: 1.2; }
  ${installReview}, ${removalReview} {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 296px);
    align-items: start;
    gap: 24px;
  }
  ${installReview} > .packs-dialog-decision,
  ${removalReview} > .packs-removal-decision {
    position: sticky;
    inset-block-start: 16px;
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius-lg, 10px);
    background: var(--surface-subtle);
  }
  ${installReview} .packs-dialog-decision-note,
  ${removalReview} .packs-removal-guidance:not([hidden]) {
    display: block;
    margin: 0 0 12px;
    color: var(--fg-muted);
  }
  ${installReview} .packs-dialog-actions,
  ${removalReview} .packs-removal-actions {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    margin: 0;
    padding: 0;
    border: 0;
  }
  ${installReview} > .packs-dialog-decision:has(> .packs-update-controls) {
    display: grid;
    gap: 12px;
  }
  ${updateControls} {
    display: grid;
    gap: 8px;
    font-size: 13px;
  }
  ${updateControls} > p { margin: 0; }
  ${updateControls} > [role="alert"] { color: var(--danger); }
  ${updateControls} > [data-pack-update-qualified] { color: var(--ok); font-weight: 650; }
  ${updateControls} > [data-pack-update-ack-label] {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 8px;
  }
  ${updateControls} .packs-update-actions > button { flex: 1 1 115px; }
  ${updateControls} ~ .packs-dialog-decision-note { margin: 0; }
  ${updateControls} ~ .packs-dialog-actions .packs-dialog-cancel { grid-column: 2; }
  ${updateControls}:has([data-pack-update-apply]) ~ .packs-dialog-actions .packs-dialog-install {
    display: none;
  }
  ${removalReview} .packs-removal-cancel { align-self: start; }
}
@media (max-width: 760px) {
  ${detail} [data-recued-packs-detail-section="identity"] { grid-template-columns: minmax(0, 1fr); }
  ${detail} .packs-detail-actions { justify-content: flex-start; }
  ${detail} .packs-row-footer { justify-content: flex-start; }
  ${detail} .packs-removal-cancel { align-self: flex-start; }
}
`;
