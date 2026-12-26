export const ASSET_PARENT_STYLES = `
[data-recued-yours] form[data-yours-parent] {max-width:960px;grid-template-columns:minmax(0,1fr);container-type:inline-size;gap:16px;padding:0;border:0;background:transparent;scroll-margin-top:16px}
[data-recued-yours] .parent-title {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:2px 12px}
[data-recued-yours] .parent-icon {grid-row:1/3;display:grid;place-items:center;color:var(--accent);background:var(--accent-weak);width:46px;height:46px;border-radius:13px}
[data-recued-yours] .parent-title h2 {font-size:clamp(21px,3vw,26px);letter-spacing:-.035em}
[data-recued-yours] .parent-title p {font-size:15px}
[data-recued-yours] .parent-card {display:grid;grid-template-columns:minmax(0,1fr);--pad:clamp(15px,3cqi,28px);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);background:var(--surface)}
[data-recued-yours] [data-yours-status].parent-saved {padding:8px 12px;background:var(--accent-weak);margin:0}
[data-recued-yours] .parent-card>* {min-width:0;padding:var(--pad)}
[data-recued-yours] .parent-card :is(input,button) {min-width:0;min-height:44px;max-width:100%}
[data-recued-yours] [data-yours-parent] .parent-card input.ref-picker-input {font-size:16px;min-height:46px}
[data-recued-yours] :is(.parent-choice-panel,.parent-entry,.parent-pair,.parent-overview) {display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:12px}
[data-recued-yours] .parent-entry label {font-size:15px;font-weight:600}
[data-recued-yours] .parent-entry>button {justify-self:start;color:var(--accent);padding-inline:6px}
[data-recued-yours] .parent-overview {background:var(--surface-sunk);border-top:1px solid var(--border);gap:16px}
[data-recued-yours] .parent-overview h3 {font-weight:600;font-size:15px}
[data-recued-yours] .parent-entry:not([hidden])+.parent-pair {border-top:1px solid var(--border);padding-top:14px}
[data-recued-yours] .parent-pair {gap:16px}
[data-recued-yours] .parent-label {display:block;font-weight:550;font-size:13px;color:var(--fg-muted)}
[data-recued-yours] .parent-slot {display:grid;gap:3px}
[data-recued-yours] .parent-slot strong {font-size:17px;letter-spacing:-.02em}
[data-recued-yours] .parent-choice {margin-inline:calc(-.4 * var(--pad));padding:10px calc(.4 * var(--pad));background:var(--accent-weak);border-radius:9px}
[data-recued-yours] .parent-choice .parent-label {color:var(--accent)}
[data-recued-yours] .parent-fact,[data-recued-yours] .parent-parts {padding-top:12px;border-top:1px solid var(--border)}
[data-recued-yours] .parent-delivery {margin-top:-10px;font-size:13px}
[data-recued-yours] .parent-card :is(.parent-notice,.parent-kits) {grid-column:1/-1;display:grid;gap:4px;padding-block:16px}
[data-recued-yours] .parent-notice {background:var(--warn-bg,var(--accent-weak));border-radius:var(--wc-radius-lg,14px) var(--wc-radius-lg,14px) 0 0;border-bottom:1px solid var(--border)}
[data-recued-yours] .parent-notice:focus-visible {outline:2px solid var(--accent);outline-offset:-2px}
[data-recued-yours] .parent-notice strong {font-size:16px}
[data-recued-yours] .parent-error {color:var(--danger)}
[data-recued-yours] .parent-kits {border-top:1px solid var(--border)}
[data-recued-yours] [data-yours-parent] .parent-card [data-yours-editor-actions] {grid-column:1/-1;position:static;box-shadow:none;justify-content:flex-end;padding:14px var(--pad) max(14px,env(safe-area-inset-bottom,0px));border-radius:0 0 var(--wc-radius-lg,14px) var(--wc-radius-lg,14px)}
@container (min-width:660px) {
 [data-recued-yours] .parent-card {grid-template-columns:minmax(0,1.1fr) minmax(0,1fr)}
 [data-recued-yours] .parent-overview {border-left:1px solid var(--border);border-top:0;border-top-right-radius:var(--wc-radius-lg,14px)}
 [data-recued-yours] .parent-notice:not([hidden])~.parent-overview {border-radius:0}
}
@container (max-width:420px) {
 [data-recued-yours] .parent-card [data-yours-editor-actions] button {flex:1 1 auto}
}
`;
