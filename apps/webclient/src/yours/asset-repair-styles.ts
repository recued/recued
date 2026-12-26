export const ASSET_REPAIR_STYLES = `
[data-recued-yours] form[data-yours-repair] {container-type:inline-size;max-width:1060px;grid-template-columns:minmax(0,1fr);padding:0;border:0;background:transparent;gap:18px;overflow-wrap:anywhere;scroll-margin-top:12px}
[data-recued-yours] [data-yours-repair] h2 {font-size:clamp(23px,3vw,32px);letter-spacing:-.035em;padding:0;scroll-margin-top:14px}
[data-recued-yours] :is(.repair-identity,.repair-bookings) h3 {font-size:20px;letter-spacing:-.025em;padding:0}
[data-recued-yours] [data-yours-repair] button {min-height:44px;white-space:normal;overflow-wrap:anywhere}
[data-recued-yours] form[data-yours-repair] button.yours-primary {min-height:48px}
[data-recued-yours] .repair-body {display:grid;gap:16px;grid-template-columns:minmax(0,1fr);scroll-margin-top:14px}
[data-recued-yours] .repair-grid {display:grid;grid-template-columns:minmax(0,1.06fr) minmax(0,1fr);align-items:start;gap:20px}
[data-recued-yours] .repair-identity {display:flex;gap:14px;align-items:center}
[data-recued-yours] .repair-identity .kit-icon {display:grid;flex:none;width:50px;height:50px}
[data-recued-yours] .repair-identity code {font-size:15px;color:var(--accent);border:none;background:var(--accent-weak)}
[data-recued-yours] .repair-original {display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:12px 16px;background:var(--surface-sunk);border-radius:12px}
[data-recued-yours] .repair-original p {width:100%;white-space:pre-wrap}
[data-recued-yours] :is(.repair-fields,.repair-fields :where(label),:where(.repair-fields) .file-options,.repair-bookings,.repair-list,.repair-row,.repair-loan) {display:grid;grid-template-columns:minmax(0,1fr);gap:10px;min-width:0;padding:0;border:none;margin:0}
[data-recued-yours] .repair-fields label,[data-recued-yours] .repair-loan legend {font-size:16px;font-weight:600;color:var(--fg);padding:0}
[data-recued-yours] .repair-fields textarea {font-size:16px;font-weight:400;line-height:1.5;width:100%;resize:vertical;min-height:80px}
[data-recued-yours] .repair-fields .file-actions {display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px}
[data-recued-yours] .repair-fields .file-actions button:first-child {background:transparent;border-color:transparent;color:var(--accent);display:flex;align-items:center;gap:7px;padding-inline:0}
[data-recued-yours] .repair-fields .file-actions button:first-child svg {flex:none}
[data-recued-yours] .repair-fields .file-actions span:empty {display:none}
[data-recued-yours] .repair-loan {gap:7px}
[data-recued-yours] .repair-loan .repair-option {display:flex;align-items:center;gap:12px;cursor:pointer;border:1px solid var(--border);border-radius:12px;padding:10px 14px;color:var(--fg);font-size:15px}
[data-recued-yours] .repair-option:has(:checked) {background:var(--accent-weak);border-color:var(--accent)}
[data-recued-yours] .repair-option input[type=radio] {flex:none;margin:0;min-height:0;height:18px;width:18px;accent-color:var(--accent)}
[data-recued-yours] .repair-option strong {display:block}
[data-recued-yours] .repair-option .yours-muted {font-size:14px;font-weight:400}
[data-recued-yours] .repair-title {display:flex;align-items:center;flex-wrap:wrap;gap:4px 9px}
[data-recued-yours] .repair-title .yours-muted {margin-inline-start:auto;font-size:13px;font-weight:450;letter-spacing:0}
[data-recued-yours] .repair-title svg {display:block;color:var(--accent)}
[data-recued-yours] .repair-list {gap:0;list-style:none}
[data-recued-yours] .repair-row {grid-template-columns:72px minmax(0,1fr);border-top:1px solid var(--border);padding-block:12px;gap:6px 12px;align-items:center}
[data-recued-yours] .repair-row .kit-details {display:grid;gap:2px}
[data-recued-yours] .repair-row .kit-bar {gap:4px 8px;font-size:15px}
[data-recued-yours] .repair-row .yours-muted {font-size:13px}
[data-recued-yours] .repair-row:last-child {padding-bottom:0}
[data-recued-yours] .repair-dates {display:grid;place-items:center;background:var(--surface-sunk);border:1px solid var(--border);border-radius:10px;padding:5px 3px;font-variant-numeric:tabular-nums;font-size:14px}
[data-recued-yours] .repair-dates>span {font-size:10px;letter-spacing:.035em;text-transform:uppercase;color:var(--accent);font-weight:650}
[data-recued-yours] .repair-range {grid-column:1/-1;justify-content:start;background:transparent;border:none;padding:0}
[data-recued-yours] .repair-range+.kit-details {grid-column:1/-1}
[data-recued-yours] .repair-badge {background:var(--accent-weak);color:var(--accent);font-size:13px;font-weight:600;border-radius:20px;padding:3px 10px}
[data-recued-yours] :is(.repair-warn,.repair-alert,.repair-conflict) {background:color-mix(in srgb,var(--warn) 10%,var(--surface))}
[data-recued-yours] .repair-warn {color:var(--warn)}
[data-recued-yours] :is(.repair-conflict,.repair-tip) {padding:10px 12px;border-radius:9px;font-size:14px}
[data-recued-yours] .repair-conflict {grid-column:1/-1}
[data-recued-yours] .repair-tip {background:var(--accent-weak)}
[data-recued-yours] .repair-actions {display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;align-items:center}
[data-recued-yours] .repair-alert {display:grid;gap:8px;border-inline-start:4px solid var(--warn);border-radius:12px;padding:16px 20px;scroll-margin-top:14px}
[data-recued-yours] .repair-alert strong {font-size:17px}
[data-recued-yours] .repair-alert:has(button) {max-width:620px}
@container (max-width:700px) {
 [data-recued-yours] .repair-grid {grid-template-columns:minmax(0,1fr);gap:12px}
 [data-recued-yours] .repair-grid .kit-panel {padding:12px 14px;gap:12px}
 [data-recued-yours] .repair-grid :is(.repair-identity,.repair-bookings) h3 {font-size:18px}
 [data-recued-yours] .repair-identity {gap:10px}
 [data-recued-yours] .repair-grid .repair-row {padding-top:9px}
 [data-recued-yours] .repair-grid .repair-row:not(:last-child) {padding-bottom:9px}
}
@container (max-width:310px) {
 [data-recued-yours] .repair-actions {grid-template-columns:minmax(0,1fr);gap:6px}
 [data-recued-yours] .repair-row {grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] .repair-dates {display:flex;gap:6px;justify-content:start;background:none;border:0;padding:0}
 [data-recued-yours] .repair-title .yours-muted {margin-inline-start:0}
}
`;
