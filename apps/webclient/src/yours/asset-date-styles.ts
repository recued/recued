export const ASSET_DATE_STYLES = `
[data-recued-yours] form[data-yours-date-editor] {max-width:960px;min-width:0;padding:0;border:0;background:transparent;grid-template-columns:minmax(0,1fr);gap:14px}
[data-recued-yours] .yours-date-title {display:flex;justify-content:space-between;align-items:baseline;gap:4px 16px;flex-wrap:wrap}
[data-recued-yours] .yours-date-card {display:grid;grid-template-columns:minmax(0,1fr);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);background:var(--surface);overflow:clip;container-type:inline-size}
[data-recued-yours] .yours-date-card [hidden] {display:none}
[data-recued-yours] .yours-date-card :is(.yours-muted,p) {font-size:14px;line-height:1.5}
[data-recued-yours] .yours-date-card :is(input,label,button) {min-width:0;max-width:100%;scroll-margin-block:12px}
[data-recued-yours] .yours-date-card :is(button,input) {min-height:44px}
[data-recued-yours] .yours-date-card label {font-size:15px;font-weight:600}
[data-recued-yours] .yours-date-card input {width:100%;font-size:16px}
[data-recued-yours] .yours-date-card input[readonly] {background:var(--surface-sunk)}
[data-recued-yours] .yours-date-notice {grid-column:1/-1;background:var(--accent-weak);padding:14px clamp(14px,3vw,26px);border-bottom:1px solid var(--border);scroll-margin:12px}
[data-recued-yours] .yours-date-notice:focus-visible {outline:2px solid var(--accent);outline-offset:-3px}
[data-recued-yours] .yours-date-notice strong {font-size:16px}
[data-recued-yours] .yours-date-notice p {margin-top:4px}
[data-recued-yours] :is(.yours-date-entry,.yours-date-context) {display:grid;grid-template-columns:minmax(0,1fr);gap:16px;padding:clamp(14px,3vw,26px);align-content:start}
[data-recued-yours] .yours-date-context {background:var(--surface-sunk);border-block-start:1px solid var(--border)}
[data-recued-yours] .yours-date-task {border-top:1px solid var(--border);padding-top:12px}
[data-recued-yours] .yours-date-task p {margin-top:4px}
[data-recued-yours] .yours-date-comparison {display:flex;flex-wrap:wrap;gap:12px 28px}
[data-recued-yours] .yours-date-value strong {font-size:20px;line-height:1.4;letter-spacing:-.02em}
[data-recued-yours] .yours-date-effects {border-inline-start:3px solid var(--warning-fg,var(--accent));background:var(--surface-sunk);border-radius:var(--wc-radius,9px);padding:12px}
[data-recued-yours] .yours-date-effects p+p {margin-top:6px}
[data-recued-yours] .yours-date-overdue {color:var(--warning-fg,var(--fg));font-weight:600}
[data-recued-yours] .yours-date-entry [data-yours-editor-actions] {position:static;box-shadow:none;padding:14px 0 0}
@media(min-width:920px) {
 [data-recued-yours] .yours-date-card {grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)}
 [data-recued-yours] .yours-date-context {border-block-start:0;border-inline-start:1px solid var(--border)}
}
@container (max-width:320px) {
 [data-recued-yours] .yours-date-entry [data-yours-editor-actions]>button {flex:1 1 100%}
}
`;
