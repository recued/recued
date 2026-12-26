export const LIVE_STYLES = `
.automation-flow .lc-grid{display:grid;grid-template-columns:minmax(0, .94fr) minmax(0, 1.06fr);gap:20px;align-items:start;margin-top:18px}
.automation-flow .lc-panel{padding:clamp(15px,2.2vw,24px);border:1px solid var(--border);background:var(--surface);border-radius:15px}
.automation-flow .lc-panel h2{font-size:20px;letter-spacing:-.03em;margin-bottom:10px}
.automation-flow .lc-panel h3{font-size:16px;margin:0 0 4px}
.automation-flow .lc-panel p{color:var(--af-muted);margin:5px 0 8px}
.automation-flow .lc-panel small{display:block;color:var(--af-muted);font-size:13px;font-weight:420}
.automation-flow .lc-label{font-size:12px;color:var(--accent);font-weight:650;text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px}
.automation-flow .lc-panel button{font-size:14px}
.automation-flow .lc-wash{border-radius:11px;background:var(--af-wash);padding:14px;margin:12px 0}
.automation-flow .lc-wash p{white-space:pre-wrap}
.automation-flow .lc-wash:last-child{margin-bottom:0}
.automation-flow .lc-main{font-weight:600;border:1px solid var(--border);border-radius:10px;background:var(--af-wash);padding:12px}
.automation-flow .lc-path{margin-left:20px}
.automation-flow .lc-path>li{padding:12px 0 0 22px;position:relative}
.automation-flow .lc-path>li:before,.automation-flow .lc-path>li:after{content:"";position:absolute;left:0;top:0;width:2px;height:100%;background:var(--af-line)}
.automation-flow .lc-path>li:after{width:22px;height:2px;top:calc(50% + 6px)}
.automation-flow .lc-path>li:last-child:before{height:calc(50% + 6px)}
.automation-flow .lc-panel .lc-branch{padding:12px;display:flex;width:100%;gap:12px;align-items:center;text-align:left;line-height:1.45}
.automation-flow .lc-panel .lc-branch:after{content:"›";margin-left:auto;color:var(--af-muted);font-size:18px}
.automation-flow .lc-panel .lc-branch[aria-pressed=true]{outline:2px solid var(--accent);outline-offset:-2px;background:var(--af-soft)}
.automation-flow .lc-branch b{font-size:17px;border-radius:10px;min-width:35px;padding:6px;flex:none;text-align:center;color:var(--fg);
 background:color-mix(in srgb, var(--tone) 18%,var(--surface))}
.automation-flow .lc-strip{display:flex;gap:3px;border-radius:6px;overflow:hidden;margin:12px 0;height:8px}
.automation-flow .lc-strip i{background:var(--tone)}
.automation-flow .lc-list li{display:flex;align-items:baseline;gap:12px;padding:7px 0;font-size:14px}
.automation-flow .lc-list time{font-variant-numeric:tabular-nums;font-size:12px;color:var(--af-muted);flex:0 0 30%}
.automation-flow .lc-line{margin-top:16px;padding-top:15px;border-top:1px solid var(--border)}
.automation-flow .lc-panel .lc-link{border:none;background:transparent;text-align:left;padding:6px 2px;color:var(--accent)}
.automation-flow .lc-panel select,.automation-flow .lc-panel input{display:block;width:100%;margin:6px 0 12px;min-height:40px}
.automation-flow .lc-panel input{background:var(--surface);font:inherit;color:inherit;padding:9px;border:1px solid var(--af-line);border-radius:9px}
.automation-flow .lc-panel li+li{margin-top:3px}
.automation-flow .lc-panel summary{cursor:pointer;color:var(--accent);font-weight:600}
.automation-flow .lc-panel .af-row{margin-top:10px}
.automation-flow .lc-panel .lc-choice{margin-top:10px}
.automation-flow .lc-top{margin:0 0 12px}
.automation-flow .lc-panel:focus{outline:none}
@container(max-width:760px){
  .automation-flow .lc-grid{grid-template-columns:minmax(0,1fr);gap:14px}
  .automation-flow .lc-path{margin-left:12px}
  .automation-flow .lc-path>li{padding:8px 0 0 16px}
  .automation-flow .lc-path>li:after{width:16px;top:calc(50% + 4px)}
  .automation-flow .lc-panel .lc-branch{padding:9px}
  .automation-flow .lc-panel :is(button,input,select){min-height:42px}
}
`;
