export const MAIL_WORK_LIST_STYLES = `
.mail-work--list {
  box-sizing: border-box; width: 100%; max-width: 1060px; margin: 0 auto;
  padding: 14px clamp(10px, 3vw, 32px) 26px; color: var(--fg); overflow-wrap: anywhere;
  container-type: inline-size;
}
.mail-work--list :is(a, button, input, select) { box-sizing: border-box; }
.mail-work--list a { color: var(--accent); }
.mail-work--list .work-mail { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; text-decoration: none; }
.mail-work--list .work-mail:hover { text-decoration: underline; }
.mail-work--list header {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; margin: 3px 0;
}
.mail-work--list h1 { margin: 0; font-size: clamp(21px, 4cqi, 26px); line-height: 1.25; }
.mail-work--list :is(button, input, select) {
  min-width: 0; max-width: 100%; min-height: var(--wc-control-h, 40px); padding: 7px 11px;
  border-radius: var(--wc-radius, 9px); border: 1px solid var(--border); font: inherit; color: var(--fg);
  background: var(--surface);
}
.mail-work--list button { cursor: pointer; font-weight: 550; }
.mail-work--list button[aria-disabled=true] { cursor: wait; color: var(--muted); }
.mail-work--list button:hover, .mail-work--list .work-card a:hover { background: var(--surface-sunk); }
.mail-work--list :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.mail-work--list .work-tools {
  display: flex; gap: 6px 14px; align-items: center; flex-wrap: wrap; padding: 10px 0 8px;
  position: sticky; top: 0; z-index: 1; background: var(--surface);
}
.mail-work--list .work-filters:not([hidden]) {
  display: flex; align-items: center; gap: 8px; flex: 1 1 390px; max-width: 560px; min-width: 0;
}
.mail-work--list input { flex: 1; width: 0; }
.mail-work--list select { cursor: pointer; }
.mail-work--list .work-status {
  display: flex; align-items: center; flex-wrap: wrap; gap: 5px 10px; font-size: 13px; color: var(--muted);
}
.mail-work--list .work-status:has([role=alert]) { flex-basis: 100%; color: var(--fg); }
.mail-work--list [role=alert] { flex: 1 1 140px; line-height: 1.4; }
.mail-work--list [role=alert] strong { color: var(--danger); }
.mail-work--list .work-group {
  margin: 0 0 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface);
}
.mail-work--list h2 {
  margin: 0; padding: 9px 14px; font-size: 14px; line-height: 1.35; background: var(--surface-sunk);
  border-radius: 11px 11px 0 0;
}
.mail-work--list .work-card { border-top: 1px solid var(--border); }
.mail-work--list .work-card a {
  display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) 154px 270px 10px;
  grid-template-areas: 'title state updated arrow'; gap: 4px 14px; min-height: 54px; padding: 10px 14px;
  color: var(--fg); text-decoration: none; line-height: 1.4; scroll-margin-block-start: 74px;
}
.mail-work--list .work-card:last-child a { border-radius: 0 0 11px 11px; }
.mail-work--list .work-card a:focus { background: var(--accent-weak); box-shadow: inset 3px 0 var(--accent); }
.mail-work--list .work-card a:focus-visible { outline-offset: -2px; }
.mail-work--list .work-card a::after {
  content: ''; grid-area: arrow; width: 6px; height: 6px; color: var(--muted);
  border-top: 1.5px solid; border-right: 1.5px solid; transform: rotate(45deg);
}
.mail-work--list .work-card strong { grid-area: title; font-size: 14px; font-weight: 600; }
.mail-work--list .work-card code { color: var(--muted); font-size: 12px; font-weight: 500; }
.mail-work--list .work-state {
  grid-area: state; justify-self: start; font-size: 12px; font-weight: 600; color: var(--muted);
  background: var(--surface-sunk); padding: 3px 8px; border-radius: 6px;
}
.mail-work--list .work-state[data-review] { color: var(--accent); background: var(--accent-weak); }
.mail-work--list time { grid-area: updated; color: var(--muted); text-wrap: balance; font-size: 12px; font-variant-numeric: tabular-nums; }
.mail-work--list footer { text-align: center; }
.mail-work--list .work-empty {
  padding: 14px 18px 24px; line-height: 1.5; background: var(--surface-sunk); border-radius: 12px;
}
.mail-work--list .work-empty p:first-child { font-weight: 600; margin-top: 4px; }
@container (max-width: 760px) {
  .mail-work--list .work-card a {
    grid-template-columns: minmax(0, 1fr) auto 10px; grid-template-areas: 'title state arrow' 'updated updated arrow';
  }
}
@container (max-width: 485px) {
  .mail-work--list .work-card a {
    grid-template-columns: minmax(0, 1fr) 8px; grid-template-areas: 'title arrow' 'state arrow' 'updated arrow';
    padding: 10px; column-gap: 6px; scroll-margin-block-start: 100px;
  }
  .mail-work--list h2 { padding: 8px 10px; }
  .mail-work--list :is(button, input, select) { min-height: 44px; padding-inline: 8px; }
  .mail-work--list :is(input, select) { font-size: 16px; }
}
@container (max-width: 315px) {
  .mail-work--list .work-filters:not([hidden]) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; }
  .mail-work--list input { width: 100%; }
  .mail-work--list .work-card a { scroll-margin-block-start: 145px; }
}
`;
