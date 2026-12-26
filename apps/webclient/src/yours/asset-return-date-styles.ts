export const ASSET_RETURN_DATE_STYLES = `
[data-recued-yours] form[data-yours-return-date] {container-type:inline-size;grid-template-columns:minmax(0,1fr);max-width:1080px;gap:16px;padding:0;border:0;background:transparent;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;--return-wash:color-mix(in srgb,var(--warn) 11%,var(--surface))}
[data-recued-yours] [data-yours-return-date] h2 {font-size:clamp(22px,3vw,30px);letter-spacing:-.035em}
[data-recued-yours] [data-yours-return-date] h3 {font-size:21px;letter-spacing:-.025em}
[data-recued-yours] [data-yours-return-date] button {min-width:0;min-height:44px;white-space:normal}
[data-recued-yours] [data-yours-return-date] button.yours-quiet {color:var(--accent)}
[data-recued-yours] [data-yours-return-date] button.yours-primary {min-height:48px}
[data-recued-yours] .return-grid {grid-template-columns:minmax(0,1.2fr) minmax(360px,1fr)}
[data-recued-yours] .return-grid .kit-panel {gap:18px}
[data-recued-yours] .return-picker {container-type:inline-size}
[data-recued-yours] .return-picker .return-field {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;font-size:15px;font-weight:600}
[data-recued-yours] .return-picker input[type=date] {width:178px;min-width:0;max-width:100%;min-height:46px;font-size:16px}
[data-recued-yours] .return-picker>.kit-bar {border-top:1px solid var(--border);padding-top:10px;gap:4px}
[data-recued-yours] .return-picker>.kit-bar button {padding-inline:2px}
[data-recued-yours] .return-calendar {display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
[data-recued-yours] .return-month {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px clamp(2px,(100cqi - 309px)/6,5px);text-align:center}
[data-recued-yours] .return-month>span {font-size:13px;font-weight:600;color:var(--fg-muted)}
[data-recued-yours] .return-month button {position:relative;padding:2px;line-height:1;border:2px solid transparent;background:var(--surface-sunk);min-height:clamp(44px,10cqi,50px)}
[data-recued-yours] .return-month .in-loan {background:var(--accent-weak);color:var(--accent)}
[data-recued-yours] .return-month .held {color:var(--warn);background:repeating-linear-gradient(135deg,transparent 0 5px,color-mix(in srgb,var(--warn) 6%,transparent) 5px 7px),var(--return-wash)}
[data-recued-yours] .return-month :is(.current,button:hover) {border-color:var(--accent)}
[data-recued-yours] .return-month [aria-pressed=true] {background:var(--accent);color:var(--on-accent,#fff);font-weight:700}
[data-recued-yours] .return-month :is(.held,[aria-current=date])::after {content:'';position:absolute;bottom:4px;left:calc(50% - 5px);width:10px;height:3px;border-radius:3px;background:currentColor}
[data-recued-yours] .return-month [aria-current=date]:not(.held)::after {left:calc(50% - 2px);width:4px;height:4px}
[data-recued-yours] .return-key {display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:6px 14px;font-size:13px;color:var(--fg-muted)}
[data-recued-yours] .return-key span {display:inline-flex;align-items:center;gap:6px}
[data-recued-yours] .return-key span::before {content:'';display:block;box-sizing:border-box;width:13px;height:13px;border-radius:4px;background:var(--accent)}
[data-recued-yours] .return-key .current::before {background:transparent;border:2px solid var(--accent)}
[data-recued-yours] .return-key .held::before {background:linear-gradient(var(--warn),var(--warn)) center/6px 2px no-repeat,var(--return-wash);border:1px solid color-mix(in srgb,var(--warn) 40%,transparent)}
[data-recued-yours] .return-identity {display:flex;align-items:flex-start;gap:12px;border-bottom:1px solid var(--border);padding-bottom:16px}
[data-recued-yours] .return-identity .kit-name {font-size:18px}
[data-recued-yours] .return-identity .kit-icon {flex:none}
[data-recued-yours] .return-comparison {display:grid;grid-template-columns:1fr auto 1fr;gap:10px;align-items:center}
[data-recued-yours] .return-comparison>div {display:grid;gap:4px}
[data-recued-yours] .return-comparison strong {font-size:clamp(18px,2.1cqi,22px);line-height:1.25;letter-spacing:-.025em}
[data-recued-yours] .return-comparison>div:last-child {text-align:right;color:var(--accent)}
[data-recued-yours] .return-arrow {font-size:22px;line-height:1;font-weight:400}
[data-recued-yours] .return-notice {padding:14px;border-radius:var(--wc-radius,9px);font-size:14px}
[data-recued-yours] .return-notice strong {display:flex;align-items:center;gap:8px;font-size:16px}
[data-recued-yours] .return-symbol {display:flex;flex:none}
[data-recued-yours] .return-notice p {margin-top:4px}
[data-recued-yours] [data-yours-return-date] [data-tone=neutral] {background:var(--surface-sunk);color:var(--fg)}
[data-recued-yours] [data-yours-return-date] [data-tone=clear] {background:var(--accent-weak);color:var(--accent)}
[data-recued-yours] [data-yours-return-date] [data-tone=warning] {background:var(--return-wash);color:var(--warn)}
[data-recued-yours] .return-parts {margin:0;padding:0;list-style:none;display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
[data-recued-yours] .return-parts li+li {padding-top:12px;border-top:1px solid var(--border)}
[data-recued-yours] .return-parts .kit-name {font-size:15px}
[data-recued-yours] .return-actions {display:grid;gap:6px}
[data-recued-yours] button.return-jump {display:none;border:0;text-align:left;justify-content:space-between;gap:8px;padding:12px 14px;align-items:center}
[data-recued-yours] .return-jump .kit-details {font-size:13px;gap:2px}
[data-recued-yours] .return-jump strong {font-size:15px}
[data-recued-yours] .return-pending {max-width:540px;justify-self:center;width:100%}
@container (max-width:780px) {
 [data-recued-yours] .kit-grid.return-grid {grid-template-columns:minmax(0,1fr);gap:14px}
 [data-recued-yours] button.return-jump {display:flex}
}
/* A 390px phone with a non-overlay scrollbar can leave only 343px for the card.
   Keep 320px for seven 44px days and six gaps before falling back to the date field. */
@container (min-width:334px) and (max-width:351px) {
 [data-recued-yours] .return-grid .return-picker {padding-inline:max(6px,(100cqi - 324px)/2)}
}
@container (max-width:335px) {
 [data-recued-yours] .return-field input[type=date] {width:100%}
 [data-recued-yours] .return-comparison {grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] .return-comparison>div {display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between}
 [data-recued-yours] .return-comparison .return-arrow {display:none}
}
@container (max-width:319px) {
 [data-recued-yours] .return-calendar {display:none}
}
`;
