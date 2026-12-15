import { readBrowserFailure } from '@recued/contracts';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { canonicalJson } from './recipe-adopt.js';

export interface TrialStepError {
  code?: string;
  message?: string;
  source?: { recipe_id?: string; step_id?: string; ingredient_slug?: string | null };
  details?: { batch_progress?: unknown };
}

const revealSelection = (editor: HTMLTextAreaElement, start: number, end: number): void => {
  const doc = editor.ownerDocument;
  const view = doc.defaultView;
  if (!view || editor.clientWidth === 0) return;

  const style = view.getComputedStyle(editor);
  // The native selection doesn't scroll the editor to its wrapped line.
  const mirror = doc.createElement('div');
  mirror.setAttribute('aria-hidden', 'true');
  Object.assign(mirror.style, {
    boxSizing: 'border-box', width: `${editor.clientWidth}px`, position: 'fixed',
    top: '0', left: '0', visibility: 'hidden', pointerEvents: 'none',
  });
  for (const property of [
    'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
    'word-spacing', 'tab-size', 'text-transform', 'text-indent', 'white-space', 'overflow-wrap', 'word-break',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'direction',
  ]) {
    mirror.style.setProperty(property, style.getPropertyValue(property));
  }
  const text = doc.createTextNode(editor.value);
  mirror.appendChild(text);
  doc.body.appendChild(mirror);
  try {
    const range = doc.createRange();
    range.setStart(text, start);
    range.setEnd(text, Math.max(start + 1, end));
    const paddingTop = Number.parseFloat(style.paddingTop) || 0;
    const paddingBottom = Number.parseFloat(style.paddingBottom) || 0;
    const viewportTop = editor.scrollTop + paddingTop;
    const viewportBottom = editor.scrollTop + editor.clientHeight - paddingBottom;
    const selection = range.getBoundingClientRect();
    const anchor = selection.height > viewportBottom - viewportTop
      ? range.getClientRects()[0] ?? selection
      : selection;
    const mirrorTop = mirror.getBoundingClientRect().top;
    const top = anchor.top - mirrorTop;
    const bottom = anchor.bottom - mirrorTop;
    if (top < viewportTop) editor.scrollTop = Math.floor(top - paddingTop);
    else if (bottom > viewportBottom) editor.scrollTop = Math.ceil(bottom - editor.clientHeight + paddingBottom);
  } finally {
    mirror.remove();
  }
};

export const selectRecordedTrialSelector = (
  editor: HTMLTextAreaElement,
  error: TrialStepError,
  trialActions: string | undefined,
): void => {
  const failure = readBrowserFailure({
    code: error.code,
    browser_failure: {
      slug: error.source?.ingredient_slug,
      details: { batch_progress: error.details?.batch_progress },
    },
  });
  const progress = failure?.details.batch_progress;
  if (progress === undefined || trialActions === undefined) return;

  let workingActions: unknown;
  try {
    workingActions = JSON.parse(editor.value);
  } catch {
    return;
  }
  if (!Array.isArray(workingActions) || workingActions.length !== progress.total_steps
    || canonicalJson(workingActions) !== trialActions) return;

  const root = parseTree(editor.value);
  if (!root) return;
  const action = findNodeAtLocation(root, [progress.failed_step - 1]);
  if (action?.type !== 'object') return;
  // JSON.parse uses the last value when an object repeats a key.
  const selector = action.children?.filter(property => property.children?.[0]?.value === 'selector')
    .at(-1)?.children?.[1];
  if (selector?.type !== 'string') return;

  const start = selector.offset + 1;
  const end = selector.offset + selector.length - 1;
  editor.setSelectionRange(start, end);
  revealSelection(editor, start, end);
};
