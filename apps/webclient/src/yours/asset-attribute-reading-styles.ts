export const ATTRIBUTE_READING_STYLES = `
[data-recued-yours] form[data-yours-attribute-reading] {container-type:inline-size;grid-template-columns:minmax(0,1fr);max-width:1020px;gap:16px;padding:0;border:0;background:transparent;box-shadow:none;scroll-margin-top:12px}
[data-recued-yours] [data-yours-attribute-reading] h2 {font-size:clamp(22px,3vw,28px);line-height:1.18;letter-spacing:-.035em;padding:0}
[data-recued-yours] .reading-grid {display:grid;grid-template-columns:minmax(0,3fr) minmax(0,5fr);gap:20px;align-items:start}
[data-recued-yours] :is(.reading-panel,.reading-receipt) {display:grid;grid-template-columns:minmax(0,1fr);gap:16px;min-width:0;overflow-wrap:anywhere;line-height:1.5;padding:clamp(14px,3cqi,24px);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);background:var(--surface);scroll-margin-block:14px}
[data-recued-yours] .reading-receipt {gap:8px;padding:16px;border-color:var(--accent);justify-items:start}
[data-recued-yours] .reading-receipt [data-yours-status] {margin:0;padding:0}
[data-recued-yours] .reading-tasks {display:grid;gap:4px;justify-items:start;padding:12px;background:var(--surface-sunk);border-radius:var(--wc-radius,10px)}
[data-recued-yours] .reading-tasks a {padding-block:4px}
[data-recued-yours] .reading-identity {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;column-gap:12px;padding-bottom:16px;border-bottom:1px solid var(--border)}
[data-recued-yours] .reading-identity strong {font-size:18px;line-height:1.25;letter-spacing:-.02em}
[data-recued-yours] .reading-icon {grid-row:1/3;display:grid;place-items:center;width:44px;height:44px;border-radius:12px;background:var(--accent-weak);color:var(--accent)}
[data-recued-yours] .reading-panel .reading-caption {font-size:12px;letter-spacing:.07em;text-transform:uppercase;font-weight:650;color:var(--fg-muted)}
[data-recued-yours] .reading-heading .reading-caption {color:var(--accent);margin-bottom:5px}
[data-recued-yours] .reading-heading h3 {font-size:20px;line-height:1.25;letter-spacing:-.025em}
[data-recued-yours] .reading-note blockquote {margin:0;padding:2px 0 2px 12px;border-inline-start:3px solid var(--accent);font-size:18px;font-weight:600;line-height:1.45;white-space:pre-wrap}
[data-recued-yours] :is(.reading-details,.reading-controls) {display:grid;grid-template-columns:minmax(0,1fr);gap:16px;min-width:0}
[data-recued-yours] .reading-details:empty {display:none}
[data-recued-yours] .reading-controls {container-type:inline-size}
[data-recued-yours] .reading-controls :is(input,select) {font-size:16px;width:100%}
[data-recued-yours] .reading-summary {display:grid;grid-template-columns:minmax(0,1fr);gap:5px;padding:16px;border-radius:var(--wc-radius,10px);border:1px solid var(--border)}
[data-recued-yours] .reading-line {display:flex;gap:4px 12px;align-items:baseline;justify-content:space-between;flex-wrap:wrap}
[data-recued-yours] .reading-line strong {font-size:16px}
[data-recued-yours] .reading-amount {font-size:30px;font-weight:700;letter-spacing:-.04em;line-height:1.21}
[data-recued-yours] .reading-amount span {font-size:21px;letter-spacing:-.02em}
[data-recued-yours] .reading-callout {display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 10px;padding:14px 16px;border-radius:var(--wc-radius,10px);background:var(--accent-weak);color:var(--accent)}
[data-recued-yours] .reading-callout span {grid-row:1/3;padding-top:2px}
[data-recued-yours] .reading-callout p {color:var(--fg);white-space:pre-wrap}
[data-recued-yours] .reading-callout.reading-warning {color:var(--fg);background:var(--surface-sunk);border-inline-start:3px solid var(--accent)}
[data-recued-yours] .reading-panel [data-yours-editor-actions] {position:static;justify-content:flex-end;padding:16px 0 0;gap:8px;border-top:1px solid var(--border);box-shadow:none}
[data-recued-yours] .reading-panel [type=submit] {order:1}
@container(max-width:700px) {
 [data-recued-yours] .reading-grid {grid-template-columns:minmax(0,1fr);gap:12px}
 [data-recued-yours] .reading-panel {gap:12px}
 [data-recued-yours] .reading-note {gap:8px}
 [data-recued-yours] .reading-note blockquote {font-size:16px}
 [data-recued-yours] .reading-identity {padding-bottom:10px}
 [data-recued-yours] .reading-summary {padding:12px}
 [data-recued-yours] .reading-panel [data-yours-editor-actions] button {flex:1 1 auto;white-space:normal}
}
@media(max-height:680px) {
 [data-recued-yours] :is(.reading-details,.reading-panel,.reading-controls) {gap:10px}
 [data-recued-yours] .reading-panel {padding:12px}
 [data-recued-yours] .reading-heading h3 {font-size:18px}
 [data-recued-yours] .reading-summary {gap:3px;padding:10px}
 [data-recued-yours] .reading-callout {gap:3px 8px;padding:10px}
 [data-recued-yours] .reading-panel [data-yours-editor-actions] {padding-top:10px}
}
`;
