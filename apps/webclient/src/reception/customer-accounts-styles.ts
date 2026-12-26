/** Account directory rows, toolbar, and the selected account workspace. */
export const CUSTOMER_ACCOUNTS_STYLES = `
[data-customer-accounts][data-customer-financial-workspace] { align-items: start; gap: 16px; }
[data-customer-accounts][data-customer-financial-workspace] :is([data-account-directory], [data-account-detail], [data-account-pane]) {
  display: grid; align-content: start; gap: 12px; min-width: 0;
}
[data-account-context], [data-account-paging], [data-account-view-tabs] {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; min-width: 0;
}
[data-account-directory] > header {
  display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 6px 10px;
  align-items: center; min-width: 0;
}
[data-account-directory] h2, [data-account-context] h2 {
  margin: 0; font-size: 1.15rem; line-height: 1.35; overflow-wrap: anywhere;
}
[data-account-directory] > header h2 { justify-self: start; }
[data-account-directory] > header [data-account-actions] { justify-content: end; }
[data-customer-accounts][data-customer-financial-workspace] [data-new-account] {
  background: var(--accent); color: var(--on-accent, #fff); border-color: var(--accent); font-weight: 600;
}
[data-account-directory] [data-account-paging] > [role=status] { flex: 1 1 auto; min-width: 0; color: var(--fg-muted); }
[data-account-paging] > button { flex-shrink: 0; }
[data-account-paging] > button:disabled { opacity: .55; }
[data-customer-accounts][data-customer-financial-workspace] [data-account-directory] > [data-customer-account-list] {
  display: block; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
}
[data-customer-accounts][data-customer-financial-workspace] [data-account-directory] > [data-customer-account-list]:empty { display: none; }
[data-customer-accounts][data-customer-financial-workspace] [data-customer-account-list] > p { padding: 12px; }
[data-customer-accounts][data-customer-financial-workspace] [data-customer-account-list] > article {
  display: block; padding: 0; border: 0; border-radius: 0; min-width: 0;
}
[data-customer-accounts][data-customer-financial-workspace] [data-customer-account-list] > article + article { border-top: 1px solid var(--border); }
[data-customer-accounts][data-customer-financial-workspace] [data-customer-account-list] h3 { font-size: inherit; font-weight: 600; }
[data-account-open] {
  display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center;
  box-sizing: border-box; gap: 10px; padding: 6px 12px; min-height: 48px;
  color: var(--fg); text-decoration: none; overflow-wrap: anywhere;
}
[data-account-open]:focus-visible { outline-offset: -3px; }
[data-account-open]::after { content: '›'; color: var(--fg-muted); font-size: 18px; line-height: 1; }
[data-account-job-count] { color: var(--fg-muted); font-size: 12px; font-weight: 400; }
[data-account-open][aria-current=page] {
  box-shadow: inset 3px 0 var(--accent); background: var(--surface-sunk);
}
[data-account-open][aria-disabled=true] { cursor: default; opacity: .65; }
@media (hover: hover) {
  [data-account-open]:hover { background: var(--surface-sunk); }
}
[data-account-detail] { border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); padding: 12px; }
[data-account-context] { justify-content: space-between; align-items: flex-start; }
[data-account-context] > div { min-width: 0; }
[data-account-context] p { color: var(--fg-muted); }
[data-account-detail] [data-account-back] {
  display: inline-flex; align-items: center; gap: 6px; min-height: var(--wc-control-h, 40px);
  width: fit-content; color: var(--accent);
}
[data-account-detail] [data-account-back]::before { content: '←'; }
[data-account-view-tabs] { border-bottom: 1px solid var(--border); }
[data-account-detail] [data-account-view-tabs] > button { border-color: transparent; border-radius: 6px 6px 0 0; }
[data-account-detail] [data-account-view-tabs] > button[aria-selected=true] {
  border-bottom-color: var(--accent); background: var(--surface-sunk); color: var(--accent); font-weight: 600;
}
[data-account-more] { position: relative; }
[data-account-more] > summary {
  box-sizing: border-box; min-height: var(--wc-control-h, 40px); padding: 8px 12px;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  background: var(--surface); color: var(--fg); cursor: pointer;
}
[data-account-more] > div {
  position: absolute; z-index: 2; inset-inline-end: 0; inset-block-start: calc(100% + 4px);
  display: grid; gap: 4px; min-width: max-content; padding: 6px;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
}
[data-account-more] > div > button { width: 100%; text-align: start; }
[data-account-detail] [data-account-feedback]:empty { display: none; }
[data-customer-accounts][data-customer-financial-workspace] [data-account-job-choices] > label, [data-customer-accounts][data-customer-financial-workspace] .account-confirmation {
  display: flex; align-items: flex-start; gap: 10px;
}
[data-customer-accounts][data-customer-financial-workspace] input[type=checkbox] { width: auto; flex-shrink: 0; margin-block-start: 3px; }
[data-account-detail] [data-account-pane] > h3 { overflow-wrap: anywhere; }
@media (min-width: 1100px) and (hover: hover) and (pointer: fine) {
  [data-customer-accounts][data-customer-financial-workspace][data-account-expanded] { grid-template-columns: minmax(16rem, 1fr) minmax(0, 2.35fr); }
  [data-account-expanded] [data-account-directory] {
    position: sticky; top: 0; max-height: max(20rem, calc(100dvh - 90px));
    overflow: auto; overscroll-behavior-y: contain; padding-inline-end: 5px;
  }
  [data-account-expanded] [data-account-directory] h2 { font-size: 1rem; }
  [data-account-expanded] [data-account-directory] > header { grid-template-columns: minmax(0, 1fr) auto; }
  [data-account-expanded] [data-account-paging] { grid-column: 1 / -1; }
}
@media (max-width: 760px), (hover: none), (pointer: coarse) {
  [data-account-directory] h2 { font-size: 1rem; }
  [data-account-directory] > header { grid-template-columns: minmax(0, 1fr) auto; }
  [data-account-paging] { grid-column: 1 / -1; }
}
@media (max-width: 1099px), (hover: none), (pointer: coarse) {
  [data-customer-accounts][data-customer-financial-workspace][data-account-expanded] > [data-account-directory] { display: none; }
}
`;
