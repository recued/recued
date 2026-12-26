export const ASSET_RESERVATION_STYLES = `
[data-recued-yours] form[data-yours-reservation] {max-width:980px;padding:0;border:0;border-radius:0;background:transparent;grid-template-columns:minmax(0,1fr);gap:15px;scroll-margin-top:14px;container-type:inline-size}
[data-recued-yours] .booking-title {display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 12px;align-items:center}
[data-recued-yours] .booking-icon {grid-row:1/3;display:grid;place-items:center;color:var(--accent);background:var(--accent-weak);width:44px;height:44px;border-radius:13px}
[data-recued-yours] .booking-info {grid-row:1/3;align-self:start;color:var(--accent);margin-top:2px}
[data-recued-yours] .booking-title p {grid-column:2}
[data-recued-yours] .booking-card .booking-notice {display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 10px}
[data-recued-yours] .booking-notice p {grid-column:2}
[data-recued-yours] .booking-title h2 {font-size:clamp(21px,3vw,26px);letter-spacing:-.035em}
[data-recued-yours] .booking-title p {font-size:15px}
[data-recued-yours] .booking-card {border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);background:var(--surface);display:grid;grid-template-columns:minmax(0,1fr);--pad:clamp(14px,3cqi,26px)}
[data-recued-yours] .booking-card h3 {font-size:16px;letter-spacing:-.015em}
[data-recued-yours] .booking-card :is(input:not([type=checkbox]),button,label:has(input[type=checkbox])) {min-height:44px}
[data-recued-yours] .booking-card :is(input:not([type=checkbox]),button,label) {min-width:0;max-width:100%;scroll-margin-block:14px}
[data-recued-yours] .booking-card input:not([type=checkbox]) {font-size:16px}
[data-recued-yours] .booking-card label {font-weight:600;font-size:14px}
[data-recued-yours] .booking-notice {grid-column:1/-1;background:var(--accent-weak);border-bottom:1px solid var(--border);padding:14px var(--pad);border-radius:var(--wc-radius-lg,14px) var(--wc-radius-lg,14px) 0 0}
[data-recued-yours] .booking-notice.warning {background:var(--warn-bg,var(--surface-sunk))}
[data-recued-yours] .booking-notice.warning h3,[data-recued-yours] .booking-blocked {color:var(--warning-fg,var(--fg))}
[data-recued-yours] .booking-notice:focus-visible {outline:2px solid var(--accent);outline-offset:-2px}
[data-recued-yours] :is(.booking-entry,.booking-calendar,.booking-fields,.booking-borrower,.booking-days,.booking-compare,.booking-parts) {display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:16px;min-width:0}
[data-recued-yours] :is(.booking-entry,.booking-calendar) {padding:var(--pad)}
[data-recued-yours] .booking-borrower {gap:6px}
[data-recued-yours] .booking-compare {gap:9px}
[data-recued-yours] .booking-slot {display:grid;gap:3px;padding:12px 14px;border-radius:var(--wc-radius,9px);border:1px solid var(--border)}
[data-recued-yours] .booking-slot strong {font-size:16px;line-height:1.4;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
[data-recued-yours] .booking-slot.proposal {background:var(--accent-weak);border-color:transparent}
[data-recued-yours] .booking-parts {gap:8px}
[data-recued-yours] .booking-parts ul {list-style:none;display:grid;gap:6px;margin:0;padding:0}
[data-recued-yours] .booking-parts li {padding:9px 12px;border-radius:var(--wc-radius,9px);background:var(--surface-sunk)}
[data-recued-yours] .booking-entry [data-yours-editor-actions] {position:static;padding:16px 0 0;box-shadow:none}
[data-recued-yours] .booking-entry .booking-check[data-yours-editor-actions] {position:sticky;top:0;padding:8px 0;margin-block:-8px;z-index:2;border:0;box-shadow:0 4px 6px var(--surface)}
[data-recued-yours] .booking-entry .booking-check[data-yours-editor-actions] button {flex:0 1 auto;padding-inline:10px}
[data-recued-yours] .booking-entry .booking-check[data-yours-editor-actions] button.yours-primary {flex:1 1 auto}
[data-recued-yours] .booking-check~.booking-fields input {scroll-margin-block-start:92px}
[data-recued-yours] .booking-calendar {gap:14px;background:var(--surface-sunk);border-radius:0 0 var(--wc-radius-lg,14px) var(--wc-radius-lg,14px);border-top:1px solid var(--border)}
[data-recued-yours] .booking-month-bar {display:flex;align-items:center;gap:4px}
[data-recued-yours] .booking-month-bar h3 {flex:1;min-width:0}
[data-recued-yours] .booking-month-bar button {flex:none;font-size:24px;width:44px;line-height:1;padding:0}
[data-recued-yours] .booking-month {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px 2px;text-align:center;font-weight:550;font-variant-numeric:tabular-nums}
[data-recued-yours] .booking-month span {line-height:clamp(28px,5cqi,36px);border-radius:6px}
[data-recued-yours] .booking-month .weekday {font-size:12px;color:var(--fg-muted)}
[data-recued-yours] .booking-month .today {text-decoration:underline;text-underline-offset:4px}
[data-recued-yours] .booking-key {display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px}
[data-recued-yours] .booking-key span {display:flex;align-items:center;gap:6px}
[data-recued-yours] .booking-key span::before {content:'';height:14px;width:14px;border-radius:4px}
[data-recued-yours] .booking-month .held, [data-recued-yours] .booking-key .held::before {background:repeating-linear-gradient(135deg,var(--border) 0 2px,transparent 2px 5px)}
[data-recued-yours] .booking-month .booked, [data-recued-yours] .booking-key .booked::before {color:var(--on-accent,#fff);background:var(--accent)}
[data-recued-yours] .booking-month .proposed, [data-recued-yours] .booking-key .proposed::before {box-shadow:inset 0 0 0 2px var(--accent)}
[data-recued-yours] .booking-month .booked.proposed {box-shadow:inset 0 0 0 2px var(--accent),inset 0 0 0 4px var(--surface)}
[data-recued-yours] .booking-holds {display:grid;gap:6px;font-size:13px}
[data-recued-yours] .booking-holds:empty {display:none}
@container (min-width:420px) and (max-width:719px), (min-width:840px) {
 [data-recued-yours] .booking-days {grid-template-columns:repeat(2,minmax(0,1fr))}
}
@container (min-width:720px) {
 [data-recued-yours] .booking-card {grid-template-columns:minmax(0,1.32fr) minmax(0,1fr)}
 [data-recued-yours] .booking-calendar {border-radius:0 var(--wc-radius-lg,14px) var(--wc-radius-lg,14px) 0;border-top:0;border-inline-start:1px solid var(--border)}
}
@media (max-height:680px) {
 [data-recued-yours] .booking-entry {gap:10px}
 [data-recued-yours] .booking-notice {padding-block:10px}
 [data-recued-yours] .booking-entry .booking-slot {gap:1px;padding:8px 11px}
 [data-recued-yours] .booking-entry [data-yours-editor-actions] {padding-top:10px}
 [data-recued-yours] .booking-entry .booking-check[data-yours-editor-actions] {margin-block:-4px;padding-block:4px}
}
@container (max-width:310px) {
 [data-recued-yours] .booking-icon {display:none}
 [data-recued-yours] .booking-title {grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] .booking-title p {grid-column:1}
}
@container (max-width:380px) {
 [data-recued-yours] .booking-entry [data-yours-editor-actions] button {flex:1 1 auto}
 [data-recued-yours] .booking-entry [data-yours-editor-actions] button.yours-primary {flex-basis:100%}
}
`;
