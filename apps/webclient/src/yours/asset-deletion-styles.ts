export const ASSET_DELETION_STYLES = `
[data-recued-yours] [data-yours-delete] .pickup-line code {width:fit-content;max-width:100%;background:var(--accent-weak);padding:2px 7px;border-radius:6px}
[data-recued-yours] [data-yours-delete] .kit-details {min-width:0;gap:4px}
[data-recued-yours] [data-yours-delete] .kit-panel {gap:16px}
[data-recued-yours] :is(.deletion-section,.deletion-loan,.deletion-end) {display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
[data-recued-yours] :is(.deletion-section,.deletion-end,.deletion-loan+.deletion-loan) {padding-top:16px;border-top:1px solid var(--border)}
[data-recued-yours] .deletion-section>strong {font-size:16px}
[data-recued-yours] .deletion-section button {justify-self:start}
[data-recued-yours] .deletion-end strong {color:var(--danger)}
[data-recued-yours] [data-yours-delete] button.deletion-confirm {min-height:48px;color:var(--on-danger);background:var(--danger);border-color:var(--danger);font-weight:650}
[data-recued-yours] [data-yours-delete] button.deletion-confirm:hover {filter:brightness(.95)}
[data-recued-yours] .deletion-result {width:100%;max-width:580px;margin:8px auto;gap:12px}
[data-recued-yours] .deletion-result button {min-height:44px}
[data-recued-yours] [data-yours-delete-pending] {border-inline-start-color:var(--warn)}
@container (max-width:540px) {
 [data-recued-yours] [data-yours-delete] .kit-panel {gap:12px}
 [data-recued-yours] [data-yours-delete] .pickup-line {gap:10px}
 [data-recued-yours] [data-yours-delete] .pickup-line .kit-icon {width:42px;height:42px}
}
`;
