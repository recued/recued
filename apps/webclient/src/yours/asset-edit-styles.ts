/** The date, task and actual recipients travel together across viewport changes. */
export const ASSET_EDIT_STYLES = `
[data-recued-yours] .yours-editor[data-yours-asset-edit] {max-width:960px;padding:18px 20px 0;gap:16px 24px;grid-template-columns:minmax(0,1fr);align-items:start}
[data-recued-yours] [data-yours-asset-edit]>h2 {padding:0;letter-spacing:-.03em}
[data-recued-yours] [data-yours-asset-edit] :is(input,select,textarea) {min-width:0;max-width:100%;min-height:44px}
[data-recued-yours] [data-yours-asset-edit] select {text-overflow:ellipsis}
[data-recued-yours] [data-yours-asset-edit] :is(.yours-asset-edit-identity,.yours-edit-priority,.yours-edit-dates,.yours-asset-edit-record,.yours-asset-edit-identifiers,.yours-asset-edit-facts,.yours-asset-details,.yours-asset-edit-date-entry) {display:grid;min-width:0;grid-template-columns:minmax(0,1fr);gap:12px;align-content:start}
[data-recued-yours] [data-yours-asset-edit] :is(.yours-asset-edit-sharing,.yours-edit-summary) {display:grid;gap:5px;min-width:0}
[data-recued-yours] [data-yours-asset-edit] :is(.yours-asset-edit-sharing,.yours-edit-summary) p {font-size:13px;line-height:1.45;color:var(--fg-muted)}
[data-recued-yours] [data-yours-asset-edit] .yours-edit-priority {background:var(--surface-sunk);border:1px solid var(--border);border-radius:var(--wc-radius,10px);padding:14px}
[data-recued-yours] [data-yours-asset-edit] .yours-edit-summary {padding-bottom:10px;border-bottom:1px solid var(--border);line-height:1.4}
[data-recued-yours] [data-yours-asset-edit] .yours-edit-lead {display:flex;align-items:center;flex-wrap:wrap;justify-content:space-between;gap:4px 8px}
[data-recued-yours] [data-yours-asset-edit] .yours-edit-lead strong {font-size:17px;letter-spacing:-.02em}
[data-recued-yours] [data-yours-asset-edit] .yours-edit-tag {font-size:12px;line-height:1.5;padding:2px 8px;background:var(--accent-soft,var(--surface));border-radius:12px;color:var(--accent);font-weight:650}
[data-recued-yours] [data-yours-asset-edit] .yours-edit-change::first-letter {text-transform:uppercase}
[data-recued-yours] [data-yours-asset-edit] label:has(>[data-date-field]) {display:block}
[data-recued-yours] [data-yours-asset-edit] label:has(>[data-date-field])::first-letter {text-transform:uppercase}
[data-recued-yours] [data-yours-asset-edit] [data-date-field] {display:block;margin-top:5px}
[data-recued-yours] [data-yours-asset-edit] .yours-asset-details {gap:20px}
[data-recued-yours] [data-yours-asset-edit] summary small {display:block;color:var(--fg-muted);font-weight:400;font-size:13px}
[data-recued-yours] [data-yours-asset-edit] .yours-edit-review {min-width:0;scroll-margin-top:12px;display:grid;gap:12px;outline:none}
[data-recued-yours] [data-yours-asset-edit] .yours-edit-review h3 {font-size:18px}
[data-recued-yours] [data-yours-asset-edit] :is(.yours-edit-effect,.yours-edit-conflict) {border-inline-start:3px solid var(--accent);background:var(--surface-sunk);padding:10px 14px;border-radius:4px}
[data-recued-yours] [data-yours-asset-edit] .yours-edit-conflict strong {text-transform:capitalize}
[data-recued-yours] [data-yours-asset-edit][data-edit-reviewing]>:not(h2,.yours-edit-review,[data-yours-editor-actions]) {display:none}
[data-recued-yours] [data-yours-asset-edit]>[data-yours-editor-actions] {justify-content:flex-end}
@media(min-width:380px) and (max-width:767px) {
 [data-recued-yours] [data-yours-asset-edit] .yours-edit-dates {grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
 [data-recued-yours] [data-yours-asset-edit] .yours-edit-dates>label:only-child {grid-column:1/-1}
}
@media(min-width:360px) {
 [data-recued-yours] [data-yours-asset-edit] .yours-asset-edit-identity {grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}
 [data-recued-yours] [data-yours-asset-edit] .yours-asset-edit-identity>:is(.yours-asset-edit-sharing,.yours-asset-edit-visa) {grid-column:1/-1}
}
@media(min-width:768px) {
 [data-recued-yours] [data-yours-asset-edit] :is(.yours-edit-dates,.yours-asset-edit-facts,.yours-asset-edit-identifiers,.yours-asset-edit-record>fieldset) {grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 16px}
 [data-recued-yours] [data-yours-asset-edit] .yours-edit-dates>label:only-child,
 [data-recued-yours] [data-yours-asset-edit] .yours-asset-edit-facts>:is(p,fieldset:first-of-type),
 [data-recued-yours] [data-yours-asset-edit] .yours-asset-edit-identifiers>label:has([name=exact_address]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-asset-edit] .yours-asset-edit-date-entry {grid-template-columns:minmax(0,1fr) auto;align-items:end}
}
@media(min-width:1060px) {
 [data-recued-yours] .yours-editor[data-yours-asset-edit] {grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);padding:20px 24px 0;gap:12px 22px}
 [data-recued-yours] [data-yours-asset-edit]>:is(h2,.yours-edit-review,details,[data-yours-editor-actions]) {grid-column:1/-1}
 [data-recued-yours] [data-yours-asset-edit] .yours-edit-priority {grid-column:2;grid-row:2/span 2}
 [data-recued-yours] [data-yours-asset-edit] .yours-asset-edit-identity {grid-column:1}
 [data-recued-yours] [data-yours-asset-edit] .yours-asset-edit-record {padding:0;border:0}
}
@media(max-width:640px),(max-height:540px) {
 [data-recued-yours] .yours-editor[data-yours-asset-edit] {gap:12px;padding:12px 14px 0}
 [data-recued-yours] [data-yours-asset-edit] .yours-edit-priority {padding:10px 12px;gap:10px}
 [data-recued-yours] [data-yours-asset-edit] .yours-edit-dates {gap:8px}
 [data-recued-yours] [data-yours-asset-edit] .yours-edit-summary {gap:3px;padding-bottom:8px}
 [data-recued-yours] [data-yours-asset-edit]>[data-yours-editor-actions] {padding:9px 0 max(9px,env(safe-area-inset-bottom));margin:0}
 [data-recued-yours] [data-yours-asset-edit] .yours-actions button {flex:1 1 auto}
}
`;
