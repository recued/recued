export const PROMPT_DETAIL_STYLES = `
[data-prompt-detail]{container:prompt-detail / inline-size;--prompt-line:var(--border,#dfe3e8);--prompt-soft:var(--surface-subtle,#f3f4f6);--prompt-gap:clamp(16px,2.3vw,28px)}
[data-prompt-detail] .prompt-schedule-toolbar{gap:6px;margin-bottom:14px}
[data-prompt-detail] .prompt-schedule-toolbar>h1{font-size:18px;letter-spacing:-.02em;margin:0 auto 0 4px}
[data-prompt-detail] .prompt-schedule-toolbar>span{font-size:13px;font-weight:550;margin:0 auto 0 4px;color:var(--fg-muted,#606873);border-left:1px solid var(--prompt-line);padding-left:14px}
[data-prompt-detail] .prompt-schedule-toolbar button{border-color:transparent;background:transparent;padding-inline:6px;color:var(--accent,#087e96);font-size:13px}
[data-prompt-detail] [data-prompt-detail-back]::before{content:'';width:7px;height:7px;transform:rotate(45deg);border:solid currentColor;border-width:0 0 1.5px 1.5px}
[data-prompt-detail] article[data-schedule-id]{padding:0;overflow-wrap:anywhere}
[data-prompt-detail] .prompt-detail-header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:var(--prompt-gap)}
[data-prompt-detail] .prompt-schedule-heading{justify-content:flex-start;gap:8px 14px}
[data-prompt-detail] .prompt-schedule-heading h1{margin:0;font-weight:650;overflow-wrap:anywhere;font-size:clamp(21px,2.4vw,28px);line-height:1.2;letter-spacing:-.03em;text-wrap:pretty}
[data-prompt-detail] .prompt-schedule-status{font-size:12px;padding:4px 10px;line-height:1.4}
[data-prompt-detail] .prompt-schedule-cadence{font-size:14px;margin:7px 0 0}
[data-prompt-detail] .prompt-detail-primary{flex-shrink:0;max-width:45%;justify-content:flex-end}
[data-prompt-detail] :is(button,a){scroll-margin-block:14px;box-sizing:border-box;max-width:100%}
[data-prompt-detail] :is(.prompt-detail-primary,.prompt-detail-attention) a,[data-prompt-detail] .prompt-detail-primary button:first-child{border-radius:8px;background:var(--accent,#087e96);color:var(--on-accent,#fff);border-color:transparent;padding-inline:18px}
[data-prompt-detail] .prompt-detail-primary button{padding-inline:16px}
[data-prompt-detail] :is(.prompt-detail-primary button:first-child,.prompt-detail-attention a):hover{filter:brightness(.93)}
[data-prompt-detail] button:disabled{cursor:default}
[data-prompt-detail] .prompt-detail-attention{padding:12px var(--prompt-gap);display:flex;align-items:center;flex-wrap:wrap;gap:6px 14px;background:var(--accent-weak,#e6f4f7);border-top:1px solid var(--prompt-line)}
[data-prompt-detail] .prompt-detail-attention p{font-size:13px;margin:0}
[data-prompt-detail] .prompt-detail-attention a{margin-left:auto}
[data-prompt-detail] .prompt-detail-columns{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);border-top:1px solid var(--prompt-line)}
[data-prompt-detail] .prompt-detail-columns>section{min-width:0;padding:var(--prompt-gap)}
[data-prompt-detail] .prompt-detail-columns>section+section{border-left:1px solid var(--prompt-line)}
[data-prompt-detail] .prompt-detail-columns>section>h2{display:flex;align-items:center;gap:8px;font-size:16px;letter-spacing:-.015em;margin-bottom:12px}
[data-prompt-detail] .prompt-detail-columns>section>h2 svg{color:var(--accent,#087e96)}
[data-prompt-detail] .prompt-detail-columns>section:first-child{background:color-mix(in srgb,var(--prompt-soft) 52%,transparent)}
[data-prompt-detail] .prompt-detail-columns .prompt-schedule-request{margin:0;line-height:1.6;white-space:pre-wrap}
[data-prompt-detail] .prompt-schedule-request:has(span[hidden])::after{content:'…'}
[data-prompt-detail] button.prompt-detail-expand{color:var(--accent,#087e96);background:transparent;border-color:transparent;padding:4px 0}
[data-prompt-detail] .prompt-schedule-facts,[data-prompt-detail] .prompt-detail-settings{display:grid;margin:0;gap:14px}
[data-prompt-detail] dt{font-size:12px;margin:0 0 2px}
[data-prompt-detail] dd{font-size:14px;white-space:pre-line}
[data-prompt-detail] .prompt-detail-settings{grid-template-columns:repeat(auto-fit,minmax(min(165px,100%),1fr));margin:18px 0 0}
[data-prompt-detail] .prompt-detail-settings:empty{display:none}
[data-prompt-detail] :is(.prompt-detail-timing-actions,.prompt-detail-links,.prompt-detail-manage):not(:empty){margin-top:16px;gap:6px 10px}
[data-prompt-detail] :is(.prompt-detail-links,.prompt-detail-manage){border-top:1px solid var(--prompt-line);padding-top:12px}
[data-prompt-detail] [data-prompt-schedule-actions] a,[data-prompt-detail] .prompt-detail-attention a{display:inline-flex;align-items:center;min-height:36px;font-size:13px;font-weight:600;text-decoration:none}
[data-prompt-detail] .prompt-detail-links a{color:var(--accent,#087e96);margin-right:6px}
[data-prompt-detail] .prompt-detail-links a:hover,[data-prompt-detail] button.prompt-detail-expand:hover{text-decoration:underline}
[data-prompt-detail] .prompt-schedule-remove{margin-left:auto}
[data-prompt-detail] article[data-schedule-id]>details{border-top:1px solid var(--prompt-line);padding:4px var(--prompt-gap);margin:0}
[data-prompt-detail] article[data-schedule-id]>details[open]{padding-bottom:var(--prompt-gap)}
[data-prompt-detail] .prompt-run-history [role=alert],[data-prompt-detail] .prompt-schedule-content>[role=alert]{padding:12px 16px;border-radius:8px;background:color-mix(in srgb,var(--danger,#b42318) 7%,var(--surface,#fff));font-size:13px}
[data-prompt-detail] .prompt-schedule-content>[role=alert]{margin:0 0 14px}
[data-prompt-detail] .prompt-detail-receipt{padding:var(--prompt-gap);border-radius:12px;border:1px solid var(--prompt-line);background:var(--surface,#fff)}
[data-prompt-detail] .prompt-detail-receipt h1{margin:0;font-size:20px;overflow-wrap:anywhere}
[data-prompt-detail] .prompt-detail-receipt+[role=alert]{margin-top:12px}
[data-prompt-detail] .prompt-detail-receipt a{font-weight:600;color:var(--accent,#087e96)}
@container prompt-detail (max-width:740px){
  [data-prompt-detail] .prompt-detail-header{display:grid;gap:12px}
  [data-prompt-detail] .prompt-detail-primary{justify-content:flex-start;max-width:none}
  [data-prompt-detail] .prompt-detail-columns{grid-template-columns:minmax(0,1fr)}
  [data-prompt-detail] .prompt-detail-columns>section+section{border-left:none;border-top:1px solid var(--prompt-line)}
  [data-prompt-detail] .prompt-schedule-facts{grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr))}
  [data-prompt-detail] .prompt-detail-attention a{margin-left:0}
  [data-prompt-detail] .prompt-schedule-toolbar{margin-bottom:7px}
  [data-prompt-detail] button,[data-prompt-detail] [data-prompt-schedule-actions] a,[data-prompt-detail] .prompt-detail-attention a{min-height:44px}
}
@container prompt-detail (max-width:450px){
  [data-prompt-detail] .prompt-schedule-toolbar>span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  [data-prompt-detail] .prompt-schedule-cadence{font-size:13px}
  [data-prompt-detail] .prompt-schedule-remove{margin-left:0}
}
@container prompt-detail (max-width:300px){
  [data-prompt-detail] .prompt-detail-primary button:first-child,[data-prompt-detail] .prompt-detail-primary button{padding-inline:10px}
}
`;
