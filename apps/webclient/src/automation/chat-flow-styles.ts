/** The message box under a conversation while it is folded: one line to write in, and the button that opens the rest. */
export const foldedMessageBox = (thread: string): string => `
  ${thread} .chat-composer[data-flow-quiet=true] {padding:7px;margin-block:6px;gap:5px}
  ${thread} [data-flow-quiet=true] .chat-composer-footer {display:none}
  ${thread} [data-flow-quiet=true] .chat-flow-write {
    display:block;align-self:center;color:var(--fg);background:var(--surface);
    border:1px solid var(--border);border-radius:8px;min-height:44px;padding:6px 10px;flex-shrink:0
  }
  ${thread} [data-flow-quiet=true] textarea[data-recued-chat-route-input] {min-height:44px;height:44px;resize:none}
`;

// The message row can be much narrower than the window on a paired phone.
export const chatFlowStyles = `
.private-checks .chat-flow,.private-review.chat-flow-editor {
  --flow-tint:color-mix(in srgb,var(--accent) 7%,var(--surface));color:var(--fg);
  width:100%;max-width:39rem;min-width:0;text-align:start;white-space:normal;overflow-wrap:anywhere;
  border:1px solid var(--border);border-radius:14px;background:var(--surface);box-shadow:none
}
.private-checks .chat-flow {display:grid;gap:12px;padding:14px;margin:8px 0}
.chat-flow .flow-heading {display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;justify-content:space-between}
.chat-flow .flow-state {font-size:12px;font-weight:600;background:var(--flow-tint);border-radius:6px;padding:3px 8px}
.chat-flow .flow-sequence,.chat-flow-editor .flow-sequence {
  margin:0;padding:0;list-style:none;counter-reset:step;display:grid;gap:0
}
.chat-flow .flow-sequence>li.flow-line {list-style:none;counter-increment:step;position:relative;padding:0 0 12px 34px;min-height:25px}
.flow-sequence>li.flow-line:last-child {padding-bottom:0}
.chat-flow .flow-line:before {content:counter(step);position:absolute;inset-inline-start:0;top:0;width:23px;height:23px;
  line-height:23px;text-align:center;border:1px solid var(--border);background:var(--flow-tint);border-radius:50%;font-size:12px}
.chat-flow .flow-line:not(:last-child):after {content:"";position:absolute;inset-inline-start:12px;top:25px;bottom:0;border-inline-start:1px solid var(--border)}
.chat-flow .flow-line strong {display:block;font-size:13px}
.chat-flow .flow-changes,.chat-flow-editor .flow-changes,.chat-flow .flow-sample:not(:empty),.chat-flow-editor .flow-sample:not(:empty) {border-inline-start:3px solid var(--accent);padding:10px 12px;background:var(--flow-tint);border-radius:5px}
.chat-flow .flow-details {border-top:1px solid var(--border);padding-top:8px}
.chat-flow .flow-sample:empty,.chat-flow [role=alert]:empty {display:none}
.private-checks .chat-flow button,.private-review.chat-flow-editor button {min-height:40px;white-space:normal}
.private-checks .chat-flow button.primary,.private-review.chat-flow-editor button.primary {border-color:var(--accent);background:var(--flow-tint)}
.private-checks dialog.private-review.chat-flow-editor {position:static;inset:auto;margin:8px 0;max-height:none;overflow:visible}
.chat-flow-editor footer.check-actions {position:static}
.chat-flow-editor .flow-sample,.chat-flow .flow-sample {max-height:50vh;overflow:auto}
.private-checks .flow-step button {display:inline;color:var(--accent);font-size:13px;font-weight:650;margin-inline-end:6px;
  min-height:30px;padding:2px 6px;background:var(--flow-tint);border:1px solid var(--border);border-radius:7px}
.private-checks .chat-flow [data-create-question] {display:grid;grid-template-columns:minmax(0,1fr);padding:12px;gap:10px;border-radius:9px;background:var(--flow-tint);box-shadow:none}
.private-checks [data-create-question] label {display:grid;gap:5px;max-width:100%}
.private-checks [data-create-question] :is(textarea,input),.private-review textarea[name=skips] {
  color:var(--fg);background:var(--surface);border-radius:8px;border:1px solid var(--border);min-height:40px;
  padding:8px;font:inherit;font-size:16px;max-width:100%}
.chat-flow [role=status]:empty,.chat-flow [data-calendars]:empty,.chat-flow .check-actions:empty {display:none}
.chat-flow .flow-playbook {font-size:13px;padding-block:8px;text-decoration:underline;color:var(--fg)}
.chat-flow .flow-heading:focus {outline-offset:3px}
.chat-flow-editor h2 {font-size:1.15em}
.chat-flow-editor [data-later],.chat-flow-editor .guided-choices:empty {display:none!important}
.private-checks .chat-flow [role=alert] {border-inline-start:3px solid var(--accent);padding-inline-start:8px}
.chat-flow summary,.chat-flow-editor summary {cursor:pointer;font-weight:550}
@media (max-width:600px), (max-height:650px) {
  .private-checks .chat-flow {gap:9px;padding:11px}
  .chat-flow .flow-line strong {display:inline;margin-inline-end:5px}
  .chat-flow .flow-sequence>li.flow-line:not(:last-child) {padding-bottom:8px}
  ${foldedMessageBox('[data-recued-chat-route-thread]:has(.chat-thread-messages [data-current-chat-flow]:not([hidden]))')}
}
`;
