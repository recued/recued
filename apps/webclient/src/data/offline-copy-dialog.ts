export const OFFLINE_COPY_DIALOG_STYLES = `
  [data-offline-copy-dialog] {
    width:min(440px, calc(100% - 24px)); max-height:calc(100dvh - 24px);
    box-sizing:border-box; padding:16px; overflow:hidden; color:var(--fg);
    background:var(--surface); border:1px solid var(--border); border-radius:12px;
  }
  [data-offline-copy-dialog][open] { display:flex; flex-direction:column; gap:12px; }
  [data-offline-copy-dialog]::backdrop { background:#0006; }
  [data-offline-copy-dialog] h2 { margin:0; font-size:1.2rem; }
  [data-offline-copy-dialog] p { overflow-wrap:anywhere; }
  [data-offline-copy-dialog] .offline-copy-save-body { min-height:0; overflow:auto; overscroll-behavior:contain; }
  [data-offline-copy-dialog] footer { display:flex; flex:none; flex-wrap:wrap; gap:8px; justify-content:flex-end; }
  [data-offline-copy-dialog] .data-button {
    display:inline-flex; align-items:center; min-height:44px; padding:6px 12px;
    border:1px solid var(--border); border-radius:var(--wc-radius, 9px);
    background:var(--surface); color:var(--fg); font:inherit; text-decoration:none; cursor:pointer;
  }
  [data-offline-copy-dialog] .data-button--primary { background:var(--accent); border-color:var(--accent); color:var(--on-accent); }
  [data-offline-copy-dialog] .data-button:disabled { opacity:.6; cursor:default; }
  [data-offline-copy-dialog] [hidden] { display:none !important; }
  [data-offline-copy-dialog] :is(button,a):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
`;
