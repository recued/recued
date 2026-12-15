export const BOOKING_WAITLIST_STYLES = `
  dialog[data-booking-waitlist] { max-height:calc(100dvh - 24px); }
  [data-booking-waitlist] .file-picker-body { scrollbar-gutter:stable; }
  [data-booking-waitlist] .file-picker-actions { border-block-start:1px solid var(--border); padding-block-start:12px; }
  [data-booking-waitlist] .file-picker-body > :is([role=status],[role=alert]) { margin-block:0 12px; }
  [data-booking-waitlist] [role=alert] { color:var(--danger); }
  [data-booking-waitlist] button { margin:0; }
  .booking-waitlist-layout, .booking-waitlist-offer, .booking-waitlist-queue { display:grid; gap:12px; min-width:0; }
  .booking-waitlist-offer {
    align-self:start; padding:14px; border:1px solid var(--border); border-radius:10px; background:var(--surface-sunk);
  }
  .booking-waitlist-layout :is(h3,p) { margin:0; }
  .booking-waitlist-layout h3 { font-size:1rem; }
  .booking-waitlist-offer label { display:grid; gap:4px; }
  [data-booking-waitlist] :is(select,input) {
    width:100%; min-width:0; min-block-size:40px; box-sizing:border-box; padding:8px;
    border:1px solid var(--border); border-radius:6px; background:var(--surface); color:var(--fg); font:inherit;
  }
  .booking-waitlist-offer button { justify-self:start; }
  [data-booking-waitlist] .booking-waitlist-primary:not(:disabled) {
    background:var(--accent); border-color:var(--accent); color:var(--on-accent); font-weight:600;
  }
  .booking-waitlist-recipient { padding-block-start:8px; border-block-start:1px solid var(--border); }
  .booking-waitlist-recipient strong { display:block; }
  .booking-waitlist-meta { color:var(--fg-muted); font-size:.875em; }
  .booking-waitlist-queue summary { cursor:pointer; font-weight:600; }
  .booking-waitlist-queue ul { list-style:none; padding:0; margin:0; }
  .booking-waitlist-queue :is(summary,li) { padding-block:8px; border-block-end:1px solid var(--border); }
  .booking-waitlist-held li { display:grid; gap:8px; }
  .booking-waitlist-held li > input { grid-column:1 / -1; }
  .booking-waitlist-row-actions { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
  .booking-waitlist-management { display:grid; justify-items:start; gap:8px; }
  [data-booking-waitlist] :is(button,input,select,[tabindex="-1"]) { scroll-margin-block:8px; }
  @media (pointer:coarse) {
    [data-booking-waitlist] :is(button,input,select,summary) { min-block-size:44px; }
    .booking-waitlist-queue summary { box-sizing:border-box; padding-block:12px; }
  }
  @media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
    dialog[data-booking-waitlist][data-waitlist-planning] { width:min(64rem,calc(100vw - 48px)); max-height:calc(100dvh - 48px); }
    [data-waitlist-planning] .booking-waitlist-layout { grid-template-columns:minmax(0,4fr) minmax(0,5fr); gap:20px; }
    [data-waitlist-planning] .booking-waitlist-offer { position:sticky; inset-block-start:0; }
    [data-waitlist-planning] .booking-waitlist-held li { grid-template-columns:minmax(0,1fr) auto; align-items:center; }
    [data-waitlist-planning] .booking-waitlist-row-actions { justify-content:end; }
  }
`;
