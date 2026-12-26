export const ASSET_BLOCK_STYLES = `
[data-recued-yours] form[data-yours-block] {container-type:inline-size;grid-template-columns:minmax(0,1fr) auto;align-items:center;max-width:1100px;gap:18px 8px;padding:0;border:0;background:transparent;overflow-wrap:anywhere}
[data-recued-yours] [data-yours-block]>:is(.kit-status,.kit-panel,.kit-grid,.block-jump) {grid-column:1/-1}
[data-recued-yours] [data-yours-block] :is(h2,h3) {scroll-margin-top:14px;padding:0}
[data-recued-yours] [data-yours-block] h2 {font-size:clamp(22px,3vw,30px);letter-spacing:-.035em}
[data-recued-yours] [data-yours-block] .move-facts {grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr))}
[data-recued-yours] [data-yours-block] .move-fact {min-height:44px}
[data-recued-yours] :is([data-yours-block],[data-yours-block-receipt]) button {min-height:44px;white-space:normal;overflow-wrap:anywhere}
[data-recued-yours] [data-yours-block] button.yours-quiet {color:var(--accent);padding-inline:6px}
[data-recued-yours] [data-yours-block] button.yours-primary {min-height:48px}
[data-recued-yours] .block-fields {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}
[data-recued-yours] .block-fields label {display:grid;grid-template-columns:minmax(0,1fr);gap:6px;min-width:0;color:var(--fg-muted);font-size:14px;font-weight:550}
[data-recued-yours] form[data-yours-block] .block-fields label :is(input[type],select) {min-width:0;max-width:100%;width:100%;box-sizing:border-box;min-height:46px;font-size:16px;padding:8px 10px;text-overflow:ellipsis}
[data-recued-yours] .block-fields input[type=date] {-webkit-appearance:none;appearance:none}
[data-recued-yours] .block-fields input[type=date]::-webkit-date-and-time-value {text-align:left}
[data-recued-yours] .block-wide {grid-column:1/-1}
[data-recued-yours] .block-fields small {margin-top:-7px;font-size:13px}
[data-recued-yours] .block-calendar:not(:empty),[data-recued-yours] [data-yours-block] .kit-actions {border-top:1px solid var(--border);padding-top:16px}
[data-recued-yours] .block-calendar {display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
[data-recued-yours] .block-calendar:empty {display:none}
[data-recued-yours] .block-tools {display:flex;gap:6px;flex-wrap:wrap}
[data-recued-yours] .block-days {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px 4px}
[data-recued-yours] .block-day {display:grid;justify-items:center;gap:3px;align-content:center;border:1px solid var(--border);border-radius:8px;min-height:56px;line-height:1.1;font-size:16px;font-weight:650;font-variant-numeric:tabular-nums}
[data-recued-yours] .block-day small {color:inherit;font-weight:500;font-size:12px}
[data-recued-yours] .block-calendar .add {background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
[data-recued-yours] .block-calendar .kept {background:var(--accent-weak);color:var(--accent);border:1.5px solid var(--accent)}
[data-recued-yours] .block-calendar .release {border:1.5px dashed var(--accent);color:var(--accent);background:var(--surface)}
[data-recued-yours] .block-entry .move-state {display:inline-flex;gap:6px;align-items:center}
[data-recued-yours] .block-entry .move-state svg {flex:none}
[data-recued-yours] .block-calendar .other,[data-recued-yours] .block-entry .block-wait {background:color-mix(in srgb,var(--warn) 11%,var(--surface));color:var(--warn)}
[data-recued-yours] .block-calendar .other {border:1px solid var(--warn);background-image:repeating-linear-gradient(135deg,transparent,transparent 5px,color-mix(in srgb,var(--warn) 12%,transparent) 5px,color-mix(in srgb,var(--warn) 12%,transparent) 7px)}
[data-recued-yours] .block-key {display:flex;gap:8px 16px;flex-wrap:wrap;font-size:13px;color:var(--fg-muted)}
[data-recued-yours] .block-key>span {display:flex;gap:6px;align-items:center}
[data-recued-yours] .block-key i {width:15px;height:15px;flex:none;border-radius:4px}
[data-recued-yours] :is(.block-impact,.block-entry) {display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
[data-recued-yours] .block-entry {gap:6px}
[data-recued-yours] .block-entry+.block-entry {border-top:1px solid var(--border);padding-top:16px}
[data-recued-yours] .block-entry .kit-name {font-size:14px}
[data-recued-yours] .block-person {display:flex;gap:8px;align-items:center;font-size:16px;letter-spacing:-.012em}
[data-recued-yours] .block-person .move-avatar {height:34px;width:34px;flex:none;font-size:13px;background:var(--surface-sunk);color:var(--fg-muted)}
[data-recued-yours] .block-entry p {color:var(--fg-muted);font-size:14px}
[data-recued-yours] .block-link {display:flex;align-items:center;min-height:44px;overflow-wrap:anywhere}
[data-recued-yours] [data-yours-block] button.block-jump {display:none}
[data-recued-yours] [data-yours-block] [hidden] {display:none!important}
@container (max-width:820px) {
 [data-recued-yours] [data-yours-block] .move-facts {grid-template-columns:repeat(2,minmax(0,1fr))}
 [data-recued-yours] [data-yours-block] .move-fact:first-child {grid-column:1/-1}
 [data-recued-yours] [data-yours-block] .move-fact .kit-icon {display:none}
 [data-recued-yours] [data-yours-block] button.block-jump:not([hidden]) {display:grid;grid-template-columns:minmax(0,1fr);gap:4px;justify-items:start;text-align:left;padding:10px 14px;background:var(--accent-weak);border:0}
}
@container (max-width:510px) {
 [data-recued-yours] .block-fields {grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] .block-day {font-size:15px;min-height:48px}
 [data-recued-yours] .block-day small {font-size:11px}
 [data-recued-yours] .block-person .move-avatar {display:none}
}
@container (max-width:340px) {
 [data-recued-yours] [data-yours-block] .move-facts,[data-recued-yours] [data-yours-block] .move-change {grid-template-columns:minmax(0,1fr);gap:6px}
 [data-recued-yours] .block-days {gap:3px 2px}
 [data-recued-yours] .block-day {font-size:14px;min-height:44px}
 [data-recued-yours] .block-day small {font-size:10px}
 [data-recued-yours] [data-yours-block] .kit-panel {padding:12px}
 [data-recued-yours] [data-yours-block] .move-step {grid-column:1/-1;justify-self:start}
}
`;
