export const READING_HISTORY_STYLES = `
[data-recued-yours] form[data-yours-reading-history] {container-type:inline-size;grid-template-columns:minmax(0,1fr) auto;max-width:1100px;gap:14px 8px;padding:0;border:0;background:transparent;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
[data-recued-yours] [data-yours-reading-history]>:is(.rh-header,.rh-notice,.rh-grid,.rh-jump) {grid-column:1/-1}
[data-recued-yours] [data-yours-reading-history] h2 {font-size:clamp(22px,3vw,30px);align-self:center;letter-spacing:-.035em;scroll-margin-top:14px}
[data-recued-yours] [data-yours-reading-history] button {min-height:44px;white-space:normal;overflow-wrap:anywhere;padding-inline:8px}
[data-recued-yours] [data-yours-reading-history] .yours-primary {min-height:48px}
[data-recued-yours] [data-yours-reading-history] .yours-quiet {color:var(--accent)}
[data-recued-yours] .rh-notice:not(:empty) {display:grid;gap:6px;border-inline-start:4px solid var(--accent);background:var(--accent-weak)}
[data-recued-yours] .rh-notice[role=alert], [data-recued-yours] .rh-effect.opens {border-color:var(--warn);background:color-mix(in srgb,var(--warn) 10%,var(--surface))}
[data-recued-yours] .rh-grid {grid-template-columns:minmax(0,1.3fr) minmax(328px,1fr)}
[data-recued-yours] .rh-chart {padding-bottom:14px;border-bottom:1px solid var(--border);display:grid;gap:10px}
[data-recued-yours] .rh-chart svg {display:block;width:100%;height:auto;max-height:220px}
[data-recued-yours] .rh-gridline {stroke:var(--border)}
[data-recued-yours] .rh-target {stroke:var(--fg-muted);stroke-width:1.5;stroke-dasharray:4 5}
[data-recued-yours] .rh-line {fill:none;stroke:var(--accent);stroke-width:3.5}
[data-recued-yours] .rh-dot {fill:var(--accent);stroke:var(--surface);stroke-width:3}
[data-recued-yours] .rh-off {fill:var(--surface);stroke:var(--warn);stroke-width:2;stroke-dasharray:4 3}
[data-recued-yours] .rh-chart text {text-anchor:middle;font-size:15px;fill:var(--fg-muted);paint-order:stroke;stroke:var(--surface);stroke-width:5px;stroke-linejoin:round}
[data-recued-yours] .rh-chart .rh-number {font-size:19px;font-weight:680;fill:var(--accent)}
[data-recued-yours] .rh-chart .rh-cross {fill:var(--warn);font-weight:680}
[data-recued-yours] .rh-legend {display:flex;align-items:center;justify-content:center;gap:5px 16px;flex-wrap:wrap;font-size:13px;color:var(--fg-muted)}
[data-recued-yours] .rh-legend span {display:inline-flex;align-items:center;gap:6px}
[data-recued-yours] .rh-legend span::before {content:'';width:10px;height:10px;background:var(--accent);border-radius:50%}
[data-recued-yours] .rh-legend .off::before {border:2px dashed var(--warn);background:transparent}
[data-recued-yours] .rh-legend .target::before {border-top:2px dotted currentColor;width:15px;height:0;border-radius:0;background:transparent}
[data-recued-yours] .rh-rows {list-style:none;padding:0;margin:0;border:1px solid var(--border);border-radius:var(--wc-radius-lg,14px)}
[data-recued-yours] .rh-rows:empty {display:none}
[data-recued-yours] .rh-row {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:6px 10px;padding:12px 14px 4px}
[data-recued-yours] .rh-row:first-child {border-start-start-radius:inherit;border-start-end-radius:inherit}
[data-recued-yours] .rh-row:last-child {border-end-start-radius:inherit;border-end-end-radius:inherit}
[data-recued-yours] .rh-row+.rh-row {border-top:1px solid var(--border)}
[data-recued-yours] .rh-row[data-selected] {background:var(--accent-weak);box-shadow:inset 3px 0 var(--accent)}
[data-recued-yours] .rh-actions {display:grid;gap:3px;justify-items:end}
[data-recued-yours] .rh-tag {border-radius:20px;font-size:12px;color:var(--fg-muted);font-weight:600;padding:3px 10px;background:var(--surface-sunk)}
[data-recued-yours] .rh-tag.current {color:var(--accent);background:var(--accent-weak)}
[data-recued-yours] .rh-tag.removed {color:var(--warn);background:color-mix(in srgb,var(--warn) 11%,var(--surface))}
[data-recued-yours] [data-yours-reading-history] :is(.rh-value,.rh-section,.rh-current strong) {font-size:17px;font-weight:650;letter-spacing:-.015em}
[data-recued-yours] .rh-time,[data-recued-yours] .rh-hint {display:block;font-size:13px;color:var(--fg-muted)}
[data-recued-yours] [data-yours-reading-history] details.yours-source {border:none;margin:0;padding:0;font-size:13px}
[data-recued-yours] [data-yours-reading-history] details.yours-source>summary {min-height:44px;line-height:1.45;padding-block:12px;font-size:13px}
[data-recued-yours] .rh-choice .kit-name {font-size:14px}
[data-recued-yours] .rh-notice button {justify-self:start}
[data-recued-yours] .rh-notice a {min-height:44px;display:inline-flex;align-items:center;justify-self:start}
[data-recued-yours] .rh-choice .rh-reading {display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px}
[data-recued-yours] .rh-current>div {text-align:right}
[data-recued-yours] .rh-impacts {display:grid;gap:10px}
[data-recued-yours] .rh-kicker {font-size:12px;letter-spacing:.065em;text-transform:uppercase;margin:0;color:var(--fg-muted)}
[data-recued-yours] .rh-effect {gap:3px;background:var(--accent-weak)}
[data-recued-yours] .rh-effect strong {color:var(--accent);font-size:16px}
[data-recued-yours] .rh-effect.opens strong {color:var(--warn)}
[data-recued-yours] [data-yours-reading-history] button.rh-jump {display:none}
@media (max-height:740px) {
 [data-recued-yours] .rh-panel {position:static}
}
@container (max-width:785px) {
 [data-recued-yours] .rh-grid {grid-template-columns:minmax(0,1fr);gap:14px}
 [data-recued-yours] .rh-panel {position:static}
 [data-recued-yours] [data-yours-reading-history] button.rh-jump {display:block;text-align:left;color:var(--accent);background:var(--accent-weak);padding:10px 14px}
}
@container (max-width:412px) {
 [data-recued-yours] .rh-row {grid-template-columns:minmax(0,1fr);padding:12px 12px 6px;gap:0}
 [data-recued-yours] .rh-actions {display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center}
 [data-recued-yours] .rh-notice .kit-bar {display:grid;grid-template-columns:minmax(0,1fr)}
 [data-recued-yours] .rh-current>div {text-align:left}
}
@container (max-width:330px) {
 [data-recued-yours] [data-yours-reading-history]>:is(h2,button) {grid-column:1/-1}
}
`;
