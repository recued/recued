export const ASSET_WRITER_STYLES = `
[data-recued-yours] form[data-yours-writer] {container-type:inline-size;grid-template-columns:minmax(0,1fr);max-width:980px;padding:0;gap:16px;border:0;background:transparent;box-shadow:none;scroll-margin-top:12px}
[data-recued-yours] [data-yours-writer] h2 {font-size:clamp(22px,3vw,28px);line-height:1.16;letter-spacing:-.035em;padding:0}
[data-recued-yours] .writer-grid {display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);align-items:start;gap:18px}
[data-recued-yours] [data-writer-receipt] {display:grid;gap:6px;overflow-wrap:anywhere}
[data-recued-yours] [data-writer-receipt] strong {font-size:14px}
[data-recued-yours] :is(.writer-card,.writer-pending) {display:grid;grid-template-columns:minmax(0,1fr);padding:clamp(14px,3cqi,22px);min-width:0;gap:16px;overflow-wrap:anywhere;background:var(--surface);border:1px solid var(--border);border-radius:var(--wc-radius,12px)}
[data-recued-yours] .writer-card h3 {font-size:19px;line-height:1.25;letter-spacing:-.024em;scroll-margin-block:14px}
[data-recued-yours] .writer-identity {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:6px 12px}
[data-recued-yours] .writer-icon {grid-row:1/3;background:var(--accent-weak);color:var(--accent);width:44px;height:44px;border-radius:12px;display:grid;place-items:center}
[data-recued-yours] .writer-row {display:flex;gap:6px 10px;justify-content:space-between;align-items:center;flex-wrap:wrap}
[data-recued-yours] .writer-identity .writer-row {justify-content:start}
[data-recued-yours] .writer-serial {font-size:13px;font-weight:600;background:var(--surface-sunk);border:1px solid var(--border);padding:3px 7px;border-radius:6px}
[data-recued-yours] .writer-group {border-top:1px solid var(--border);padding-top:14px;display:grid;grid-template-columns:minmax(0,1fr);gap:5px}
[data-recued-yours] .writer-group strong {font-size:17px}
[data-recued-yours] [data-yours-writer] .writer-group label {overflow:hidden;padding:6px;margin:-6px;display:grid;grid-template-columns:minmax(0,1fr);gap:6px;font-weight:600;font-size:14px}
[data-recued-yours] [data-yours-writer] .writer-group select {font-weight:400;min-width:0;width:100%;min-height:44px;font-size:16px}
[data-recued-yours] .writer-caption {text-transform:uppercase;font-size:12px;letter-spacing:.065em;font-weight:650;color:var(--fg-muted)}
[data-recued-yours] .writer-card small {font-size:14px;line-height:1.4}
[data-recued-yours] .writer-tag {font-size:12px;font-weight:650;background:var(--surface-sunk);color:var(--fg-muted);padding:4px 8px;border-radius:14px}
[data-recued-yours] .writer-enabled {background:var(--accent-weak);color:var(--accent)}
[data-recued-yours] .writer-remove {color:var(--danger);background:var(--surface)}
[data-recued-yours] [data-yours-writer] .writer-history {margin-top:0;padding-top:0;font-size:14px}
[data-recued-yours] [data-yours-writer] .writer-history summary {padding:12px 0 4px;color:var(--accent);min-height:38px}
[data-recued-yours] :is(.writer-body,.writer-list,.writer-copy) {display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
[data-recued-yours] .writer-copy {gap:2px}
[data-recued-yours] .writer-list {gap:8px}
[data-recued-yours] [data-yours-writer] label.writer-field {display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:6px 12px;align-items:center;min-height:56px;padding:12px;border:1px solid var(--border);border-radius:10px;font-size:16px;cursor:pointer}
[data-recued-yours] [data-yours-writer] label.writer-field:has(:checked) {background:color-mix(in srgb,var(--accent) 6%,var(--surface));border-color:var(--accent)}
[data-recued-yours] [data-yours-writer] .writer-field input {margin:0;width:20px;height:20px;min-height:20px;accent-color:var(--accent)}
[data-recued-yours] .writer-priority {display:flex;align-items:flex-start;gap:9px;font-size:14px;color:var(--fg-muted);line-height:1.45}
[data-recued-yours] .writer-priority svg {color:var(--accent);margin-top:1px}
[data-recued-yours] .writer-line {display:flex;justify-content:space-between;gap:6px 20px;flex-wrap:wrap;border-top:1px solid var(--border);padding-top:12px}
[data-recued-yours] :is(.writer-warning,.writer-pending) {background:var(--warn-bg,var(--surface-sunk));padding:12px;border-radius:9px;line-height:1.45}
[data-recued-yours] .writer-card button {min-height:44px;white-space:normal;max-width:100%}
[data-recued-yours] [data-yours-writer] .writer-card [data-yours-editor-actions] {position:static;padding:14px 0 0;gap:8px;box-shadow:none;justify-content:flex-end}
[data-recued-yours] [data-yours-writer] .writer-card button[hidden] {display:none}
@container (max-width:680px) {
  [data-recued-yours] .writer-grid {grid-template-columns:minmax(0,1fr);gap:12px}
  [data-recued-yours] .writer-card {gap:12px}
  [data-recued-yours] .writer-group {padding-top:10px}
  [data-recued-yours] .writer-card [data-yours-editor-actions] button {flex:1 1 auto}
}
@container (max-width:320px) {
  [data-recued-yours] [data-yours-writer] label.writer-field {grid-template-columns:auto minmax(0,1fr);padding:10px}
  [data-recued-yours] .writer-field .writer-tag {grid-column:2;justify-self:start}
}
`;
