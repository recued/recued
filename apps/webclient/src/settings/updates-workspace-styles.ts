/** Settings → Updates presentation. The page retains its connected controls,
 * pending-state ownership, update gates and recovery lifecycle. */
const updates = '[data-recued-settings-section="updates"]';

export const UPDATES_WORKSPACE_STYLES = `
${updates} {
  --wc-control-h: 40px;
  min-width: 0;
  gap: 16px;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
${updates} :where(*) { box-sizing: border-box; min-width: 0; }
${updates} > h2 { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.3; }
${updates} [data-recued-updates-page] {
  container: updates / inline-size;
  gap: 16px;
}
${updates} :is(.updates-version-card, .updates-policy-card, .updates-recovery-card) {
  display: grid;
  align-items: start;
  gap: 10px 20px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 14px);
  background: var(--surface);
}
${updates} .updates-version-card { padding: 0; gap: 0; }
${updates} h3 {
  margin: 0;
  font-size: 16px;
  line-height: 1.4;
  font-weight: 600;
  letter-spacing: -0.01em;
}
${updates} p { margin: 0; line-height: 1.5; }
${updates} .updates-installed {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 16px;
}
${updates} .updates-versions {
  display: flex;
  flex: 1 1 310px;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 14px;
}
${updates} [data-recued-updates-version] { flex-basis: 100%; font-variant-numeric: tabular-nums; }
${updates} :is([data-recued-updates-webapp-version], .updates-last-check, [data-recued-updates-mode-note]) {
  color: var(--fg-muted);
  font-size: 12px;
}
${updates} :is(.updates-last-check, [data-recued-updates-status]):empty { display: none; }
${updates} :is([data-recued-updates-status], [data-recued-updates-error], [data-recued-updates-apply-result]) {
  padding: 12px 16px;
  border-top: 1px solid var(--border);
  border-radius: 0 0 var(--wc-radius-lg, 14px) var(--wc-radius-lg, 14px);
  background: var(--surface-sunk);
}
${updates} [data-recued-updates-error] { color: var(--fail); }
${updates} :is(button, a) {
  min-width: 0;
  min-height: var(--wc-control-h, 40px);
  max-width: 100%;
  padding: 6px 12px;
  height: auto;
  border-radius: var(--wc-radius, 9px);
  font-size: 12px;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
}
${updates} button { justify-self: start; }
${updates} a {
  display: inline-flex;
  align-items: center;
  padding-inline: 0;
  color: var(--accent);
  text-underline-offset: 3px;
}
${updates} :is(button, a, select, h3):focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
${updates} .updates-policy-card > label {
  display: grid;
  gap: 6px;
  max-width: 30rem;
  color: var(--fg-muted);
  font-size: 12px;
  font-weight: 600;
}
${updates} [data-recued-updates-mode] {
  width: 100%;
  max-width: 30rem;
  min-width: 0;
  height: var(--wc-control-h, 40px);
  min-height: var(--wc-control-h, 40px);
  padding: 6px 10px;
  border-radius: var(--wc-radius, 9px);
  font-weight: 400;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 13px;
}
${updates} [data-recued-updates-available] {
  display: grid;
  gap: 10px;
  padding: 12px 16px 16px;
  background: var(--accent-weak);
  border-top: 1px solid var(--border);
  border-radius: 0 0 var(--wc-radius-lg, 14px) var(--wc-radius-lg, 14px);
  scroll-margin-block: 12px;
}
${updates} :is(.updates-offer-header, .updates-actions) {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
${updates} .updates-offer-header { justify-content: space-between; }
${updates} .updates-offer-header h3 { font-size: 18px; font-weight: 650; }
${updates} .updates-warning {
  padding: 10px 12px;
  border-inline-start: 3px solid var(--accent);
  background: var(--surface);
  border-radius: var(--wc-radius, 9px);
}
${updates} .updates-recovery-card { scroll-margin-block: 12px; }
${updates} .updates-recovery-card .updates-warning {
  border-color: var(--danger);
  background: var(--danger-weak);
}
${updates} [data-recued-updates-rollback-result] { font-weight: 500; }
@container updates (min-width: 530px) {
  ${updates} [data-recued-updates-available][data-compact] {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    padding-top: 16px;
  }
  ${updates} .updates-offer-header { justify-content: flex-start; gap: 16px; }
  ${updates} .updates-policy-card {
    grid-template-columns: minmax(0, 1fr) minmax(180px, 36%);
    gap: 6px 24px;
  }
  ${updates} .updates-policy-card > label { grid-column: 2; grid-row: 1 / 3; }
  ${updates} .updates-policy-help { grid-column: 1; grid-row: 2; }
  ${updates} [data-recued-updates-mode-note] { grid-column: 2; }
}
${updates} [data-update-docker-pull-ref] {
  padding: 10px 12px;
  border-radius: var(--wc-radius, 9px);
  background: var(--bg);
  font-size: 13px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
${updates} :is([data-recued-updates-credential-retry],
  [data-recued-updates-tab-progress], [data-recued-updates-receipt-recovery]) {
  gap: 12px;
  padding: 16px;
  border-radius: var(--wc-radius-lg, 14px);
  font-size: 13px;
  line-height: 1.5;
}
${updates} :is([data-recued-updates-credential-retry], [data-recued-updates-receipt-recovery]) > h3 {
  margin: 0;
  font-size: 16px;
}
${updates} :is([data-recued-updates-tab-progress], [data-recued-updates-receipt-recovery]) > strong {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
}
${updates} :is(.updates-credential-retry-privacy,
  [data-recued-updates-tab-progress-privacy], [data-recued-updates-receipt-recovery] pre) {
  font-size: 12px;
  line-height: 1.5;
}
${updates} [data-recued-updates-receipt-recovery] pre { white-space: pre-wrap; overflow-wrap: anywhere; }
${updates} :is([data-recued-updates-receipt-closure-review], [data-recued-updates-receipt-baseline]) { gap: 8px; padding: 12px; border-radius: var(--wc-radius, 9px); }
/* A card's layout must not expose recovery or policy states that are hidden. */
${updates} [hidden] { display: none; }
@media (max-width: 640px) {
  ${updates} { --wc-control-h: 44px; }
  /* A deep link is positioned while the offer and policy are still loading.
     Reserve space for those rows so their arrival cannot push the primary
     action below the viewport. Never scroll a reader after a reply. */
  ${updates} [data-recued-updates-page] {
    min-block-size: min(26rem, 100svh);
  }
}
@container updates (max-width: 529px) {
  ${updates} :is(.updates-installed, .updates-policy-card, .updates-recovery-card,
    [data-recued-updates-available], [data-recued-updates-credential-retry],
    [data-recued-updates-tab-progress], [data-recued-updates-receipt-recovery]) { padding: 12px; }
  ${updates} .updates-installed { gap: 10px; }
  ${updates} .updates-installed button { width: 100%; }
  ${updates} .updates-actions button { flex: 1 1 auto; }
  ${updates} .updates-offer-header { gap: 0 8px; }
  ${updates} .updates-offer-header h3 { font-size: 16px; }
  ${updates} .updates-policy-card { gap: 8px; }
}
@container updates (max-width: 300px) {
  ${updates} .updates-actions button { flex-basis: 100%; }
}
`;
