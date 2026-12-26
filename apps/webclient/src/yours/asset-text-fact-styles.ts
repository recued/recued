export const ASSET_TEXT_FACT_STYLES = `
[data-recued-yours] form[data-yours-text-fact] {max-width:940px;container-type:inline-size;grid-template-columns:minmax(0,1fr);gap:16px;padding:0;background:transparent;border:0;scroll-margin-top:16px}
[data-recued-yours] [data-yours-text-fact] h2 {font-size:clamp(22px,3vw,28px);letter-spacing:-.035em;padding:0}
[data-recued-yours] .text-fact-grid {display:grid;grid-template-columns:minmax(0,4fr) minmax(0,6fr);align-items:start;gap:18px}
[data-recued-yours] .text-fact-card {display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0;overflow-wrap:anywhere;padding:clamp(14px,3cqi,20px);background:var(--surface);border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px);font-size:15px;line-height:1.45}
[data-recued-yours] .text-fact-identity {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;justify-items:start;gap:6px 12px}
[data-recued-yours] .text-fact-icon {grid-row:1/3;width:44px;height:44px;display:grid;place-items:center;color:var(--accent);background:var(--accent-weak);border-radius:12px}
[data-recued-yours] .text-fact-identity h3 {font-size:19px;line-height:1.25;letter-spacing:-.02em}
[data-recued-yours] .text-fact-number {font-size:13px;max-width:100%;font-weight:600;background:var(--surface-sunk);padding:3px 7px;border-radius:6px;border:1px solid var(--border)}
[data-recued-yours] .text-fact-saved {display:grid;gap:6px;border-top:1px solid var(--border);padding-top:15px}
[data-recued-yours] .text-fact-caption {text-transform:uppercase;letter-spacing:.08em;color:var(--fg-muted);font-size:12px;font-weight:650}
[data-recued-yours] .text-fact-value {white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%;min-width:0}
[data-recued-yours] .text-fact-saved strong {font-size:18px}
[data-recued-yours] .text-fact-card label {font-size:15px;font-weight:600;display:grid;gap:5px;grid-template-columns:minmax(0,1fr)}
[data-recued-yours] [data-yours-text-fact] .text-fact-card :is(input,textarea,select) {min-width:0;width:100%;font-size:16px;min-height:44px;font-weight:400}
[data-recued-yours] .text-fact-card :is(input,textarea):read-only {background:var(--surface-sunk)}
[data-recued-yours] [data-yours-text-fact] .text-fact-card textarea {min-height:90px;line-height:1.45;resize:vertical}
[data-recued-yours] .text-fact-card small {font-size:14px;line-height:1.45}
[data-recued-yours] .text-fact-card .yours-disclosure {border:0;padding:0;margin:-5px 0}
[data-recued-yours] .text-fact-card .yours-disclosure summary {line-height:44px;color:var(--accent)}
[data-recued-yours] :is(.text-fact-match,.text-fact-feedback) {display:grid;grid-template-columns:minmax(0,1fr);justify-items:start;gap:7px;padding:14px;border-radius:var(--wc-radius,10px);background:var(--accent-weak);color:var(--fg)}
[data-recued-yours] .text-fact-feedback {background:var(--warn-bg,var(--surface-sunk));scroll-margin-block:16px}
[data-recued-yours] .text-fact-card button {min-height:44px;max-width:100%;white-space:normal}
[data-recued-yours] [data-yours-text-fact] .text-fact-card [data-yours-editor-actions] {position:static;padding:16px 0 0;gap:8px;box-shadow:none;justify-content:flex-end;border-top:1px solid var(--border)}
[data-recued-yours] .text-fact-card [data-yours-editor-actions] button {flex:1 1 auto}
[data-recued-yours] .yours-fact .text-fact-role {color:var(--accent);font-weight:600}
[data-recued-yours] [data-yours-facts]:focus-visible {outline:2px solid var(--accent);outline-offset:2px}
@container (max-width:660px) {
  [data-recued-yours] .text-fact-grid {grid-template-columns:minmax(0,1fr);gap:12px}
  [data-recued-yours] .text-fact-saved {padding-top:10px;gap:3px}
  [data-recued-yours] .text-fact-icon {width:40px;height:40px}
}
`;
