export const ASSET_PICKUP_STYLES = `
[data-recued-yours] form:is([data-yours-pickup],[data-yours-transfer],[data-yours-return],[data-yours-delete]) {container-type:inline-size;max-width:1060px;grid-template-columns:minmax(0,1fr);background:transparent;padding:0;border:0;gap:18px;overflow-wrap:anywhere;scroll-margin-top:12px;--pickup-tint:color-mix(in srgb,var(--warn) 10%,var(--surface))}
[data-recued-yours] :is([data-yours-pickup],[data-yours-transfer],[data-yours-return],[data-yours-delete]) h2 {font-size:clamp(23px,3vw,32px);letter-spacing:-.035em;padding:0;scroll-margin-top:14px}
[data-recued-yours] :is([data-yours-pickup],[data-yours-transfer],[data-yours-return],[data-yours-delete]) h3 {font-size:20px;letter-spacing:-.025em;padding:0}
[data-recued-yours] :is([data-yours-pickup],[data-yours-transfer],[data-yours-return],[data-yours-delete]) button {min-height:44px;white-space:normal}
[data-recued-yours] :is([data-yours-pickup],[data-yours-transfer],[data-yours-return],[data-yours-delete]) button.yours-primary {min-height:48px}
[data-recued-yours] :is([data-yours-pickup],[data-yours-transfer],[data-yours-return],[data-yours-delete]) button.yours-quiet {color:var(--accent);padding-inline:6px}
[data-recued-yours] .pickup-body {display:grid;gap:15px;grid-template-columns:minmax(0,1fr);scroll-margin-top:14px}
[data-recued-yours] .pickup-grid {display:grid;grid-template-columns:minmax(0,1.22fr) minmax(318px,1fr);grid-template-rows:auto 1fr;grid-template-areas:"gear person" "gear decision";gap:16px 20px;align-items:start}
[data-recued-yours] .pickup-person {grid-area:person}
[data-recued-yours] .pickup-gear {grid-area:gear}
[data-recued-yours] .pickup-decision {grid-area:decision;gap:9px}
[data-recued-yours] .pickup-ok {display:flex;align-items:center;gap:8px;color:var(--accent);font-size:16px}
[data-recued-yours] .pickup-ok svg {display:block}
[data-recued-yours] .pickup-count {background:var(--accent-weak);color:var(--accent);border-radius:20px;font-weight:600;font-size:13px;padding:4px 10px}
[data-recued-yours] .pickup-line {display:flex;align-items:center;gap:14px}
[data-recued-yours] .pickup-line .kit-icon {flex:none;height:54px;width:54px}
[data-recued-yours] .pickup-line .pickup-avatar {height:46px;width:46px;border-radius:50%;font-size:17px;font-weight:650}
[data-recued-yours] .pickup-line strong {font-size:20px;letter-spacing:-.025em}
[data-recued-yours] .pickup-gear code {font:600 15px/1.4 ui-monospace,monospace;white-space:normal;overflow-wrap:anywhere}
[data-recued-yours] .pickup-line code {color:var(--accent)}
[data-recued-yours] .pickup-dates {display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:10px;align-items:center;font-variant-numeric:tabular-nums}
[data-recued-yours] :is(.pickup-tools,.pickup-dates) {padding-top:14px;border-top:1px solid var(--border)}
[data-recued-yours] .pickup-parts {list-style:none;padding:0;margin:0;display:grid;gap:10px}
[data-recued-yours] [data-yours-pickup] .pickup-part {display:flex;gap:10px;align-items:center;border:1px solid var(--border);padding:13px 15px;border-radius:12px;min-height:58px;font-size:15px;color:var(--fg)}
[data-recued-yours] .pickup-part .kit-bar {flex:1;min-width:0}
[data-recued-yours] .pickup-part code {background:var(--surface-sunk);color:var(--fg);padding:4px 8px;border-radius:6px}
[data-recued-yours] .pickup-part:has(input:not([hidden])) {cursor:pointer}
[data-recued-yours] .pickup-part:has(input:checked) {border-color:var(--accent);background:var(--accent-weak)}
[data-recued-yours] .pickup-part input {flex:none}
[data-recued-yours] .pickup-part .kit-bar > * {min-width:0;max-width:100%}
[data-recued-yours] .pickup-note {color:var(--warn);margin-top:8px;font-size:14px}
[data-recued-yours] .pickup-notice {display:grid;gap:6px;border-inline-start:3px solid var(--warn);background:var(--pickup-tint);padding:14px 18px;border-radius:12px}
[data-recued-yours] .pickup-notice strong {font-size:17px}
[data-recued-yours] .pickup-actions {display:grid;gap:6px;margin-top:8px}
[data-recued-yours] .pickup-actions.pickup-ready {grid-template-columns:auto minmax(0,1fr);gap:12px}
[data-recued-yours] .pickup-attention {max-width:690px;border-inline-start:4px solid var(--warn);gap:10px}
[data-recued-yours] .pickup-attention>strong {font-size:18px}
[data-recued-yours] .transfer-grid {display:grid;grid-template-columns:minmax(0,1fr) minmax(320px,1fr);grid-template-areas:"gear borrowers";align-items:start;gap:20px}
[data-recued-yours] .transfer-grid .kit-panel {gap:20px}
[data-recued-yours] .transfer-people {grid-area:borrowers}
[data-recued-yours] .transfer-grid .pickup-dates {padding:14px 16px;border:0;border-radius:12px;background:var(--surface-sunk);font-size:16px}
[data-recued-yours] .transfer-grid .pickup-dates .yours-muted {font-size:14px}
[data-recued-yours] .transfer-grid .pickup-dates .kit-details:last-child {text-align:end}
[data-recued-yours] .transfer-grid .kit-part {display:grid;gap:6px;grid-template-columns:minmax(0,1fr)}
[data-recued-yours] .transfer-grid .kit-part:has(:checked) {border-color:var(--accent);background:var(--accent-weak)}
[data-recued-yours] .transfer-grid .kit-bar > * {max-width:100%;min-width:0}
[data-recued-yours] .transfer-grid label.transfer-check {justify-content:start;gap:10px;min-height:44px;font-size:15px;cursor:pointer}
[data-recued-yours] .transfer-check input {flex:none}
[data-recued-yours] .transfer-flow {display:grid;gap:18px;grid-template-columns:minmax(0,1fr)}
[data-recued-yours] .transfer-person {line-height:1.34}
[data-recued-yours] .transfer-person .kit-details {min-width:0;gap:3px}
[data-recued-yours] .transfer-caption {font-size:13px;font-weight:600;color:var(--accent)}
[data-recued-yours] .transfer-flow .transfer-person:first-child .transfer-caption {color:var(--fg-muted)}
[data-recued-yours] .transfer-flow .transfer-person:first-child .pickup-avatar {background:var(--surface-sunk);color:var(--fg-muted)}
[data-recued-yours] .transfer-flow .transfer-person + .transfer-person {border-top:1px solid var(--border);padding-top:18px}
[data-recued-yours] .transfer-context {padding:12px 14px;background:var(--accent-weak);border-radius:10px;font-size:14px}
[data-recued-yours] .transfer-blocked {color:var(--warn)}
[data-recued-yours] .transfer-pending {border-inline-start-color:var(--warn)}
[data-recued-yours] .transfer-grid .pickup-actions {margin-top:0}
[data-recued-yours] .return-top {display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap}
[data-recued-yours] .return-top button {margin-inline-start:auto}
[data-recued-yours] .return-due {padding-top:14px;border-top:1px solid var(--border);font-variant-numeric:tabular-nums}
[data-recued-yours] .return-booking {display:grid;grid-template-columns:minmax(0,1fr);gap:10px;background:var(--surface-sunk);padding:14px 16px;border-radius:12px}
[data-recued-yours] .return-booking .pickup-line strong {font-size:17px}
[data-recued-yours] .return-booking button {background:var(--surface);border:1px solid var(--border)}
[data-recued-yours] [data-yours-return] .pickup-gear>.transfer-person {padding-top:16px;border-top:1px solid var(--border)}
[data-recued-yours] [data-yours-return] .pickup-gear code {width:fit-content;max-width:100%;background:var(--accent-weak);padding:2px 7px;border-radius:6px}
[data-recued-yours] [data-yours-return] .pickup-attention button {max-width:100%}
[data-recued-yours] [data-yours-return-receipt] button {min-height:44px;white-space:normal;color:var(--accent);background:var(--surface);border:1px solid var(--border)}
[data-recued-yours] :is([data-yours-return-receipt],[data-yours-return]) .transfer-person+.transfer-person {padding-top:10px;border-top:1px solid var(--border)}
[data-recued-yours] :is([data-yours-return-receipt],[data-yours-return] .pickup-attention) .transfer-person:first-of-type .transfer-caption {color:var(--fg-muted)}
@container (max-width:720px) {
 [data-recued-yours] .transfer-grid {grid-template-columns:minmax(0,1fr);grid-template-areas:"gear" "borrowers";gap:12px}
 [data-recued-yours] .transfer-grid .kit-panel {gap:12px;padding:14px}
 [data-recued-yours] .transfer-grid .pickup-dates {padding:10px 12px;font-size:15px}
 [data-recued-yours] .transfer-flow {gap:12px}
 [data-recued-yours] .return-booking {gap:8px;padding:10px 12px}
 [data-recued-yours] .return-due,[data-recued-yours] [data-yours-return] .pickup-gear>.transfer-person {padding-top:10px}
 [data-recued-yours] [data-yours-return] .return-top h2 {font-size:22px}
 [data-recued-yours] [data-yours-return] .pickup-notice {padding:10px 12px}
 [data-recued-yours] .transfer-flow .transfer-person + .transfer-person {padding-top:12px}
 [data-recued-yours] .transfer-context {padding:9px 12px}
 [data-recued-yours] .transfer-grid .kit-icon {height:42px;width:42px}
 [data-recued-yours] .transfer-person .pickup-avatar {height:38px;width:38px;font-size:15px}
 [data-recued-yours] .pickup-grid {grid-template-columns:minmax(0,1fr);grid-template-rows:auto;grid-template-areas:"person" "gear" "decision";gap:12px}
 [data-recued-yours] .pickup-grid .kit-panel {padding:12px 14px;gap:9px}
 [data-recued-yours] .pickup-line {gap:11px}
 [data-recued-yours] .pickup-line :is(strong,h3),[data-recued-yours] [data-yours-pickup] h3 {font-size:18px}
 [data-recued-yours] :is(.pickup-tools,.pickup-dates) {padding-top:10px}
 [data-recued-yours] .pickup-tools {margin-bottom:-4px;padding-top:5px}
 [data-recued-yours] .pickup-grid .pickup-decision {gap:4px}
 [data-recued-yours] .pickup-grid .pickup-line .kit-icon {height:42px;width:42px}
 [data-recued-yours] .pickup-grid .pickup-actions {margin-top:5px}
 [data-recued-yours] .pickup-parts {gap:7px}
 [data-recued-yours] [data-yours-pickup] .pickup-part {padding:9px 11px;min-height:54px}
 [data-recued-yours] .pickup-grid .yours-muted {font-size:14px}
}
@container (max-width:330px) {
 [data-recued-yours] .transfer-grid .kit-panel {padding:12px}
 [data-recued-yours] .transfer-grid .pickup-dates {font-size:14px;gap:4px;padding:8px}
 [data-recued-yours] .transfer-grid .kit-part {padding:8px 10px}
 [data-recued-yours] .pickup-grid .kit-panel {padding:12px}
 [data-recued-yours] .pickup-dates {gap:6px;font-size:14px}
 [data-recued-yours] .pickup-line .pickup-avatar {display:none}
 [data-recued-yours] .pickup-tools {font-size:14px}
 [data-recued-yours] .pickup-actions.pickup-ready {grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] .pickup-ready .yours-primary {grid-row:1}
}
`;
