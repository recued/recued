export const ASSET_MOVE_STYLES = `
[data-recued-yours] form[data-yours-move] {container-type:inline-size;grid-template-columns:minmax(0,1fr) auto;align-items:center;max-width:1100px;gap:18px 8px;padding:0;border:0;background:transparent;overflow-wrap:anywhere}
[data-recued-yours] [data-yours-move]>:is(.kit-status,.kit-panel,.kit-grid) {grid-column:1/-1}
[data-recued-yours] [data-yours-move] h2 {font-size:clamp(22px,3vw,30px);letter-spacing:-.035em;scroll-margin-top:14px;padding:0}
[data-recued-yours] .move-title {display:flex;align-items:center;gap:10px;font-size:20px;letter-spacing:-.03em;line-height:1.25}
[data-recued-yours] .move-icon {display:flex;color:var(--accent)}
[data-recued-yours] .move-grid {grid-template-columns:minmax(0,1.35fr) minmax(0,1fr)}
[data-recued-yours] .move-grid .kit-panel {gap:18px}
[data-recued-yours] .move-facts {grid-template-columns:minmax(0,.85fr) minmax(0,1.38fr) minmax(0,1.35fr);padding-block:18px;gap:0}
[data-recued-yours] .move-fact {display:flex;align-items:center;gap:12px;min-width:0;padding-inline-end:16px}
[data-recued-yours] .move-fact+.move-fact {padding-inline-start:clamp(14px,2cqi,24px);border-inline-start:1px solid var(--border)}
[data-recued-yours] .move-fact:last-child {padding-inline-end:0}
[data-recued-yours] .move-fact .kit-icon {flex-shrink:0}
[data-recued-yours] .move-avatar {border-radius:50%;font-weight:700}
[data-recued-yours] .move-fact strong {font-size:15px}
[data-recued-yours] [data-yours-move] button {min-height:44px;white-space:normal;overflow-wrap:anywhere}
[data-recued-yours] [data-yours-move] button.yours-primary {min-height:48px}
[data-recued-yours] [data-yours-move] button.yours-quiet {color:var(--accent);padding-inline:6px}
[data-recued-yours] [data-yours-move] button.move-change-destination {display:none}
[data-recued-yours] form[data-yours-move] .kit-panel input[type=search] {width:100%;min-width:0;min-height:48px;padding-inline:14px;font-size:16px}
[data-recued-yours] .move-list {display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
[data-recued-yours] label.move-option {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:12px;padding:15px;border:1px solid var(--border);border-radius:12px;cursor:pointer;color:var(--fg);font-weight:400;font-size:14px}
[data-recued-yours] label.move-option:hover:not(:has(:disabled)) {border-color:var(--accent)}
[data-recued-yours] .move-option:has(:checked) {border-color:var(--accent);background:var(--accent-weak);box-shadow:inset 0 0 0 .5px var(--accent)}
[data-recued-yours] .move-option:has(:focus-visible) {outline:2px solid var(--accent);outline-offset:2px}
[data-recued-yours] .move-option:has(:disabled) {background:var(--surface-sunk);cursor:default;color:var(--fg-muted)}
[data-recued-yours] .move-option input[type=radio] {width:18px;height:18px;min-width:0;min-height:0;margin:0;padding:0;accent-color:var(--accent)}
[data-recued-yours] .move-option strong {font-size:16px;letter-spacing:-.015em}
[data-recued-yours] :is(.move-step,.move-state) {font-size:13px;line-height:1.45;font-weight:650;color:var(--accent);border-radius:16px;background:var(--accent-weak);padding:5px 11px}
[data-recued-yours] .move-option:has(:disabled) .move-state {color:var(--fg-muted);background:var(--surface);border:1px solid var(--border)}
[data-recued-yours] .move-change {display:grid;grid-template-columns:minmax(90px,1fr) minmax(0,2.5fr);align-items:baseline;gap:12px}
[data-recued-yours] .move-change+.move-change {border-top:1px solid var(--border);padding-top:16px}
[data-recued-yours] .move-recovery {display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
[data-recued-yours] .move-grid .kit-bar:empty {display:none}
@container (max-width:820px) {
 [data-recued-yours] .move-grid {grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] .move-facts {grid-template-columns:minmax(0,1fr);gap:12px}
 [data-recued-yours] .move-fact+.move-fact {border:0;padding:0}
 [data-recued-yours] [data-yours-move] .kit-panel:has(.move-option input[name=destination]:checked) :is(input[type=search],.move-hint,.kit-bar>[aria-live],.move-list label:not(:has(:checked)),.move-list+.kit-bar) {display:none}
 [data-recued-yours] [data-yours-move] .kit-panel:has(.move-option input[name=destination]:checked) button.move-change-destination {display:block}
}
@container (max-width:490px) {
 [data-recued-yours] .move-grid .kit-panel {gap:12px}
 [data-recued-yours] .move-change {grid-template-columns:minmax(0,1fr);gap:6px}
 [data-recued-yours] label.move-option {gap:8px;padding:12px}
 [data-recued-yours] .move-recovery {display:grid;grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] .move-option .kit-bar {display:grid;justify-items:start}
 [data-recued-yours] .move-title {font-size:18px}
}
@container (max-width:320px) {
 [data-recued-yours] .move-icon {display:none}
 [data-recued-yours] .move-step {grid-column:1/-1;justify-self:start}
 [data-recued-yours] label.move-option {padding:10px 8px}
 [data-recued-yours] .move-option strong {font-size:14px}
}
`;
