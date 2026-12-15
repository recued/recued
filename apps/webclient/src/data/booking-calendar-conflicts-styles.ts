export const BOOKING_CONFLICTS_WIDE = '(min-width: 1024px) and (hover: hover) and (pointer: fine)';

export const BOOKING_CALENDAR_CONFLICT_STYLES = `
.booking-conflict-dialog {
  width: min(660px, calc(100vw - 20px)); max-width: none; max-height: calc(100dvh - 20px);
  box-sizing: border-box; padding: 0; overflow: hidden; overflow-wrap: anywhere;
  background: var(--surface); color: var(--fg); border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 12px); font: 14px/1.45 system-ui, sans-serif;
}
.booking-conflict-dialog[open] { display: flex; flex-direction: column; }
.booking-conflict-dialog[data-conflict-has-entries] { height: min(720px, calc(100dvh - 20px)); }
.booking-conflict-dialog::backdrop { background: #0006; }
.booking-conflict-dialog [hidden] { display: none !important; }
.booking-conflict-dialog :is(h2,h3,p,ul) { margin: 0; }
.booking-conflict-dialog :is(button, a, summary):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.booking-conflict-dialog :is(h2,h3):focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.booking-conflict-header { flex: none; padding: 12px 16px 8px; }
.booking-conflict-header h2 { font-size: 18px; margin-bottom: 6px; }
.booking-conflict-summary { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 4px 14px; }
.booking-conflict-summary [role="status"] { font-weight: 600; }
.booking-conflict-muted, .booking-conflict-summary [data-conflict-checked], .booking-conflict-coverage small {
  color: var(--fg-muted); font-size: 12px;
}
.booking-conflict-summary [data-conflict-checked] { display: flex; flex-wrap: wrap; gap: 1px 8px; }
.booking-conflict-summary time { color: var(--fg); }
.booking-conflict-coverage {
  margin-top: 8px; padding: 5px 10px; border: 1px solid var(--border);
  border-radius: var(--wc-radius, 8px); background: var(--surface-sunk); font-size: 13px;
}
.booking-conflict-coverage summary { cursor: pointer; font-weight: 600; }
.booking-conflict-coverage ul { padding-inline-start: 16px; max-height: 18dvh; overflow: auto; }
.booking-conflict-limit { font-weight: 600; }
.booking-conflict-body {
  flex: 1; min-height: 0; min-width: 0; padding: 0 16px 8px; overflow: hidden;
  display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); gap: 12px;
}
.booking-conflict-body > section {
  min-width: 0; min-height: 0; border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px);
}
.booking-conflict-list-pane, .booking-conflict-detail-scroll {
  overflow: auto; overscroll-behavior: contain; min-width: 0; min-height: 0;
}
.booking-conflict-dialog .booking-conflict-list, .booking-conflict-dialog .booking-conflict-events {
  padding: 0; list-style: none;
}
.booking-conflict-list > li + li { border-top: 1px solid var(--border); }
.booking-conflict-list > li > button {
  display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; gap: 1px 6px;
  width: 100%; min-height: 43px; padding: 5px 10px; border: 0; background: var(--surface); color: var(--fg);
  font: inherit; text-align: start; cursor: pointer;
}
.booking-conflict-list > li > button:hover { background: var(--surface-sunk); }
.booking-conflict-list > li > button:focus-visible { outline-offset: -2px; }
.booking-conflict-list > li > button[aria-current="true"] {
  background: var(--accent-weak); box-shadow: inset 3px 0 var(--accent);
}
.booking-conflict-row-name { grid-column: 1; font-weight: 600; }
.booking-conflict-row-time { grid-column: 1; color: var(--fg-muted); font-size: 12px; }
.booking-conflict-count { grid-column: 2; grid-row: 1 / span 2; color: var(--fg-muted); font-size: 12px; white-space: nowrap; }
.booking-conflict-detail { display: flex; flex-direction: column; overflow: hidden; }
.booking-conflict-detail > [data-conflict-back] { flex: none; align-self: flex-start; margin: 8px 12px 0; }
.booking-conflict-detail-scroll { flex: 1; padding: 12px 14px; }
.booking-conflict-booking { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 2px 10px; align-items: center; }
.booking-conflict-booking h3 { grid-column: 1; font-size: 16px; }
.booking-conflict-booking p { grid-column: 1; color: var(--fg-muted); }
.booking-conflict-booking > a { grid-column: 2; grid-row: 1 / span 2; }
.booking-conflict-dialog a { color: var(--accent); text-underline-offset: 3px; }
.booking-conflict-dialog a.work-entity-dialog-cancel { text-decoration: none; display: inline-flex; align-items: center; }
.booking-conflict-dialog .booking-conflict-events { margin-top: 10px; }
.booking-conflict-events > li { padding: 8px 0; border-top: 1px solid var(--border); }
.booking-conflict-events a { font-weight: 600; }
.booking-conflict-events p { color: var(--fg-muted); font-size: 13px; }
.booking-conflict-dialog footer {
  flex: none; display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap;
  gap: 8px; padding: 10px 16px 12px; border-top: 1px solid var(--border);
}
.booking-conflict-dialog footer button, .booking-conflict-detail button { min-height: 40px; }
.booking-conflict-dialog [aria-disabled="true"] { opacity: .6; cursor: default; }
.booking-conflict-feedback { flex: 1 1 15rem; min-width: 0; max-height: 26dvh; overflow: auto; font-size: 13px; }
.booking-conflict-feedback [role="alert"] { color: var(--danger,var(--fg)); }
@media ${BOOKING_CONFLICTS_WIDE} {
  .booking-conflict-dialog[data-conflict-has-entries] {
    width: min(1080px,calc(100vw - 40px)); height: min(720px,calc(100dvh - 36px));
    max-height: calc(100dvh - 36px);
  }
  .booking-conflict-body { grid-template-columns: minmax(290px, 40fr) minmax(0, 60fr); }
}
@media (max-width: 480px) {
  .booking-conflict-header { padding: 10px 12px 8px; }
  .booking-conflict-body { padding-inline: 12px; }
  .booking-conflict-dialog footer { padding: 8px 12px; }
  .booking-conflict-dialog footer button, .booking-conflict-detail button { min-height: 44px; }
  .booking-conflict-feedback { flex-basis: 100%; }
  .booking-conflict-booking { grid-template-columns: minmax(0,1fr); }
  .booking-conflict-booking > a { grid-column: 1; grid-row: auto; justify-self: start; margin-top: 4px; }
}
`;
