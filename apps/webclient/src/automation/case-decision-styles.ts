export const DECISION_STYLES = `
.cd-queue{color:var(--text);background:var(--surface);border-radius:14px;border:1px solid var(--border);margin:12px 0 20px;padding:clamp(12px,2vw,20px);overflow-wrap:anywhere;line-height:1.5;min-width:0}
.cd-heading,.cd-case>button,.cd-actions{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap}
.cd-heading,.cd-case>button{justify-content:space-between}
.cd-heading h2{font-size:17px;margin:0;letter-spacing:-.02em}
.cd-case{padding:10px 14px 12px;margin:8px 0;border-radius:10px;border:1px solid var(--border)}
.cd-case[data-active=true]{background:color-mix(in srgb,var(--accent) 6%,var(--surface));border-color:color-mix(in srgb,var(--accent) 46%,var(--border))}
.cd-queue p{margin:2px 0 8px;font-size:14px}
.cd-case small{color:var(--muted);font-weight:400;white-space:nowrap}
.cd-queue button,.cd-actions button,.cd-actions a{cursor:pointer;font:inherit;font-size:14px;color:var(--accent);background:none;border:none;min-height:36px;text-align:left;padding:4px 0;text-decoration:none}
.cd-case>button{width:100%;font-size:15px;color:inherit}
.cd-actions a{display:inline-flex;align-items:center}
.cd-actions{margin-top:10px}
.cd-actions .cd-primary{background:var(--accent);color:var(--on-accent,#fff);padding:9px 14px;border-radius:9px;font-weight:600}
.cd-body{min-width:0;overflow-wrap:anywhere;margin-top:10px}
.cd-text,.cd-body textarea{display:block;white-space:pre-wrap;line-height:1.55;font-size:15px;background:var(--surface);color:inherit;border:1px solid var(--border);border-radius:9px;padding:14px;margin:10px 0}
.cd-body textarea{width:100%;box-sizing:border-box;font-family:inherit}
@media(max-width:610px){.cd-actions .cd-primary{width:100%;text-align:center;justify-content:center;min-height:44px}.cd-queue button,.cd-actions button,.cd-actions a{min-height:44px}.cd-actions{gap:4px 13px}.cd-case>button{gap:2px}}
`;
