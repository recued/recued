/** A correction is about learning. Keep the outcome visible, and leave any change of permission to the owner. */
import {
  canCorrectAiAutomationAction, type AiAutomationCaseAction, type AiAutomationWrongCallRequest,
  type AiAutomationWrongCallResult, type GridDecision,
} from '@recued/contracts';
import { serializeAiAutomationLogAddress } from '../shell/route.js';

export type CorrectAction = (request: AiAutomationWrongCallRequest) => Promise<AiAutomationWrongCallResult>;

export const correctionControl = (
  doc: Document, automation_id: string, action: AiAutomationCaseAction, label: string,
  options: { readonly surface: 'chat' | 'log'; readonly correct?: CorrectAction | undefined;
    readonly review?: ((grid: GridDecision) => void) | undefined },
): HTMLElement | undefined => {
  const grid = action.grid;
  if (!grid || !canCorrectAiAutomationAction(action)) return;
  const box = doc.createElement('div');
  box.className = 'ai-action-correction';
  box.tabIndex = -1;
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', `Correction for ${label}`);
  box.setAttribute('aria-live', 'polite');
  const button = (label: string, run: () => void): HTMLButtonElement => {
    const element = doc.createElement('button');
    element.type = 'button';
    element.className = options.surface === 'chat' ? 'wc-button' : 'automation-button';
    element.textContent = label;
    element.addEventListener('click', run);
    box.appendChild(element);
    return element;
  };
  const done = (): HTMLElement => {
    box.textContent = 'Marked as wrong. ';
    const review = options.review;
    if (review) return button('Review this cell', () => review(grid));
    if (options.surface === 'log') return box;
    const link = doc.createElement('a');
    link.href = serializeAiAutomationLogAddress(automation_id);
    link.textContent = 'Review in the log';
    box.appendChild(link);
    return link;
  };
  const correct = options.correct;
  if (action.corrected_at !== undefined) done();
  else if (correct) {
    let pending = false;
    const offer = (): HTMLButtonElement => {
      box.textContent = '';
      return button('Wrong call', () => {
        box.textContent = 'Reset learning for this action? This won’t undo what happened. ';
        const send = button('Reset learning', () => {
          if (pending) return;
          pending = true;
          // Keep keyboard focus on the pending button. A native disabled button drops focus to the page.
          send.setAttribute('aria-disabled', 'true');
          send.textContent = 'Resetting…';
          cancel.disabled = true;
          void correct({ automation_id, action_id: action.action_id }).then(() => {
            const focus = doc.activeElement === send;
            const next = done();
            if (focus && box.isConnected) next.focus();
          }, () => {
            pending = false;
            send.removeAttribute('aria-disabled');
            cancel.disabled = false;
            send.textContent = 'Couldn’t confirm. Try again';
          });
        });
        const cancel = button('Cancel', () => { if (!pending) offer().focus(); });
        cancel.focus();
      });
    };
    offer();
  } else return;
  return box;
};

export const AI_ACTION_CORRECTION_STYLES = `
.ai-action-correction { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; overflow-wrap: anywhere; }
.ai-action-correction button[aria-disabled="true"] { cursor: wait; opacity: .75; }
.ai-action-correction a { display: inline-flex; align-items: center; }
@media (max-width: 640px) {
  .ai-action-correction :is(button, a) { min-height: 44px; }
}
`;
