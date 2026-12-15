import { parseRecipeRegressionCases, parseRecipeRegressionAssertion, RECIPE_REGRESSION_LIMITS,
  type RecipeDefinition, type RecipeRegressionAssertion, type RecipeRegressionAssertionResult,
  type RecipeRegressionCaseResult, type RecipeRegressionRead, type RecipeRegressionResult,
  type RecipeRegressionSave, type RecipeRegressionDelete, type RecipeRegressionStepChange, type RecipeRegressionSuite, type RegressionPhase } from '@recued/contracts';
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import type { RecipeRegressionCaller } from './recipe-regression-caller.js';
import { RECIPE_EDITOR_DESKTOP_MEDIA, RECIPE_EDITOR_REGRESSION_MIN_WIDTH, RECIPE_REGRESSION_FAILURE_PICKER_PINNED_ATTR,
  scrollBelowRecipeEditorTopbar, syncRecipeRegressionCaseList, syncRecipeRegressionFailurePicker,
  type RecipeRegressionCaseListLayout } from './editor-panels.js';

interface CheckDraft { kind: 'step_status' | 'value' | 'exists'; phase: RegressionPhase; step_id: string; field: 'input' | 'output'; path: string; expected: string }
interface CaseDraft { id: string; name: string; sample: string; expected: 'passed' | 'failed' | 'gated'; checks: CheckDraft[] }
type CheckJumpTarget = CheckDraft | 'run_status';
type DraftJsonField =
  | { caseId: string; field: 'sample'; check?: never }
  | { caseId: string; field: 'path' | 'expected'; check: CheckDraft };
const unsavedTestEdits = 'Test edits are unsaved. Save a version before running the suite.';
const casePickerLabels = (names: readonly string[]): string[] => {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return names.map((name, index) => counts.get(name)! > 1 ? `${name} (case ${index + 1})` : name);
};
interface CheckDisclosure {
  check: CheckDraft;
  details: HTMLDetailsElement;
  summary: HTMLElement;
  fieldset: HTMLFieldSetElement;
  checkType: HTMLSelectElement;
}
interface ComparisonReturnLocation {
  control: HTMLElement;
  region: HTMLDivElement;
  actions: HTMLDivElement;
  disclosure?: HTMLDetailsElement;
  preview?: HTMLElement;
}
interface StepComparison {
  caseResult: RecipeRegressionCaseResult;
  caseDetail: HTMLDetailsElement;
  change: RecipeRegressionStepChange;
  heading: HTMLHeadingElement;
  snapshots: HTMLPreElement[];
  disclosure?: { details: HTMLDetailsElement; summary: HTMLElement };
  full?: { fields: HTMLTableElement; details: HTMLDetailsElement; summary: HTMLElement };
  goToWorkingStep?: HTMLButtonElement;
  rerun?: { row: HTMLDivElement; message: HTMLSpanElement; button: HTMLButtonElement };
}
interface StepComparisonTarget {
  caseId: string;
  phase: RegressionPhase;
  stepId: string;
}
interface StepReviewFocus {
  target: StepComparisonTarget;
  previousTop?: number;
  snapshot?: { index: number; scrollTop: number };
}
const stepTarget = ({ caseResult, change }: StepComparison): StepComparisonTarget => ({
  caseId: caseResult.case_id, phase: change.phase, stepId: change.step_id,
});
const matchesStepComparison = ({ caseResult, change }: StepComparison, target: StepComparisonTarget): boolean =>
  caseResult.case_id === target.caseId && change.phase === target.phase && change.step_id === target.stepId;
const stepComparisonKey = (caseId: string, change: RecipeRegressionStepChange): string =>
  JSON.stringify([caseId, change.phase, change.step_id]);

const stepChangeLabels: Record<RecipeRegressionStepChange['fields'][number], string> = {
  operation: 'Operation',
  status: 'Status',
  input: 'Input',
  output: 'Output',
  message: 'Message',
  mocked: 'Mocked',
  position: 'Position',
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const sparseStepPropertyChanges = (before: unknown, after: unknown) => {
  if (!isRecord(before) || !isRecord(after)) return undefined;
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changes: { key: string; before: unknown; after: unknown }[] = [];
  for (const key of keys) {
    const beforeValue = Object.hasOwn(before, key) ? before[key] : undefined;
    const afterValue = Object.hasOwn(after, key) ? after[key] : undefined;
    if (beforeValue === afterValue || (beforeValue !== undefined && afterValue !== undefined
      && canonicalJSONStringify(beforeValue) === canonicalJSONStringify(afterValue))) continue;
    changes.push({ key, before: beforeValue, after: afterValue });
    if (changes.length > 4 || changes.length * 2 >= keys.size) return undefined;
  }
  return changes.length ? changes : undefined;
};

interface ExpandedResults {
  caseIds: ReadonlySet<string>;
  unchangedGroupOpen: boolean;
  openPassingChecks: ReadonlySet<string>;
}
interface CheckResultContent {
  listItem: HTMLLIElement;
  nodes: Node[];
  result: RecipeRegressionAssertionResult;
  cell?: HTMLTableCellElement;
  stepJump?: HTMLButtonElement;
  placeEvidence?: (wide: boolean) => void;
}
const sameFailure = (baseline: RecipeRegressionAssertionResult, working: RecipeRegressionAssertionResult): boolean =>
  !baseline.passed && !working.passed && baseline.present === working.present && baseline.message === working.message
  && canonicalJSONStringify(baseline.actual) === canonicalJSONStringify(working.actual);
class DraftJsonError extends Error {
  constructor(readonly field: DraftJsonField, cause: SyntaxError) {
    super(cause.message, { cause });
  }
}
const parseDraftJson = (text: string, field: DraftJsonField): unknown => {
  try {
    return JSON.parse(text);
  } catch (cause) {
    if (cause instanceof SyntaxError) throw new DraftJsonError(field, cause);
    throw cause;
  }
};
const checkFieldLabel = (assertion: Exclude<RecipeRegressionAssertion, { kind: 'run_status' }>): string => {
  if (assertion.kind === 'step_status') return 'Step status';
  const path = assertion.path.length ? ` ${JSON.stringify(assertion.path)}` : '';
  const field = `${assertion.field}${path}`;
  return assertion.kind === 'exists' ? `${field} exists` : field;
};
const blankCase = (): CaseDraft => ({ id: crypto.randomUUID(),name: 'New case',sample: '{}',expected: 'passed',checks: [] });
const checkDraft = (check: Exclude<RecipeRegressionAssertion,{ kind: 'run_status' }>): CheckDraft => ({
  kind: check.kind,phase: check.phase,step_id: check.step_id,field: check.kind === 'step_status' ? 'output' : check.field,
  path: check.kind === 'step_status' ? '[]' : JSON.stringify(check.path),expected: check.kind === 'step_status' ? check.expected : JSON.stringify(check.expected),
});
const fromSuite = (suite: RecipeRegressionSuite, savedCheckIndices: WeakMap<CheckDraft, number>): CaseDraft[] => suite.cases.map(test => ({ id: test.id,name: test.name,
  sample: JSON.stringify(test.sample,null,2),expected: test.assertions.find(check => check.kind === 'run_status')?.expected ?? 'passed',
  checks: test.assertions.flatMap((assertion, index) => {
    if (assertion.kind === 'run_status') return [];
    const check = checkDraft(assertion);
    savedCheckIndices.set(check, index);
    return [check];
  }) }));

/** Retains its DOM/model across editor repaints. Fixtures persist only after an
 * explicit save; unsaved case edits join the editor's existing leave guard. */
export const createRecipeRegressionPanel = (options: { document: Document; recipeId: string; caller: RecipeRegressionCaller;
  getRecipe(): RecipeDefinition; changed?(): void; confirm?: (message: string) => boolean;
  announce?(message: string): void;
  revealResult?(target: HTMLElement, block: 'start' | 'nearest'): void;
  workingStep?: {
    exists(change: RecipeRegressionStepChange): boolean;
    reveal(change: RecipeRegressionStepChange, back: HTMLButtonElement): boolean;
  };
}) => {
  const doc = options.document, root = doc.createElement('details');
  root.className = 'recipe-editor-section'; root.setAttribute('data-recipe-regression','');
  root.style.cssText = 'min-width:0;max-width:100%;overflow-wrap:anywhere';
  const summary = doc.createElement('summary'); summary.textContent = 'Saved recipe tests'; root.append(summary);
  const body = doc.createElement('div'); body.className = 'recipe-editor-panel-body'; body.style.minWidth = '0'; root.append(body);
  let title = 'Recipe tests', baseline: RecipeDefinition | undefined, cases = [blankCase()], selected = cases[0]!.id;
  let saved: RecipeRegressionRead = { head_revision: 0,versions: [],version: null };
  let expectedRevision = 0;
  let dirty = false, busy = false, disposed = false, loaded = false, generation = 0, draftEpoch = 0, recipeEpoch = 0;
  let error = '', message = 'Load saved tests or make a new suite.', result: RecipeRegressionResult | undefined, stale = false;
  let invalidJson: DraftJsonField | undefined;
  let rerunCheck: { caseId: string; target: CheckDraft } | undefined;
  let stepRerun: { target: StepComparisonTarget; failure?: string } | undefined;
  let controller: AbortController | undefined, pendingSave: RecipeRegressionSave | undefined, pendingDelete: RecipeRegressionDelete | undefined;
  const revealResult = options.revealResult;
  const view = doc.defaultView;
  const desktop = revealResult ? view?.matchMedia?.(RECIPE_EDITOR_DESKTOP_MEDIA) : undefined;
  let sectionWidth = 0;
  let desktopLayout = false;
  let layoutFrame: number | undefined;
  let placeActions: (() => void) | undefined;
  let placeResults: (() => void) | undefined;
  let comparisonOrigin: {
    caseResult: RecipeRegressionCaseResult;
    check?: { index: number; target: CheckJumpTarget; showWorkingPass?: boolean };
  } | undefined;
  let resumeComparison: { caseResult: RecipeRegressionCaseResult; checkIndex?: number } | undefined;
  let stepCheckOrigin: {
    caseResult: RecipeRegressionCaseResult;
    change: RecipeRegressionStepChange;
    check: RecipeRegressionAssertionResult;
  } | undefined;
  let workingStepReturn: {
    caseResult: RecipeRegressionCaseResult;
    change: RecipeRegressionStepChange;
    button: HTMLButtonElement;
    recipeEpoch: number;
    returnedAfterEdit: boolean;
  } | undefined;
  let readExpandedResults: ((source?: RecipeRegressionResult) => ExpandedResults | undefined) | undefined;
  // A saved index belongs to its original draft check through insertions and removals.
  const savedCheckIndices = new WeakMap<CheckDraft, number>();
  const openChecks = new WeakSet<CheckDraft>();
  let checkDisclosures: CheckDisclosure[] = [];
  const openStepComparisons = new WeakSet<RecipeRegressionStepChange>();
  const openStepDetails = new WeakSet<RecipeRegressionStepChange>();
  let stepComparisons: StepComparison[] = [];
  const findStepComparison = (target: StepComparisonTarget): StepComparison | undefined =>
    stepComparisons.find(step => matchesStepComparison(step, target));
  const readSnapshotFocus = (): StepReviewFocus | undefined => {
    const active = doc.activeElement;
    if (active?.tagName !== 'PRE') return;
    for (const step of stepComparisons) {
      const index = step.snapshots.findIndex(snapshot => snapshot === active);
      if (index !== -1) return {
        target: stepTarget(step),
        previousTop: active.getBoundingClientRect().top,
        snapshot: { index, scrollTop: active.scrollTop },
      };
    }
  };
  let caseList: RecipeRegressionCaseListLayout | undefined;
  let failurePicker: HTMLLabelElement | undefined;
  let topbar: HTMLElement | undefined;
  let scrollport: Element | null = null;
  let controlIndex = 0;
  const focusKey = (element: HTMLElement): void => { element.setAttribute('data-regression-control',String(controlIndex++)); };
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag); if (text !== undefined) element.textContent = text; return element;
  };
  const setLabel = (element: HTMLElement, label: string, compactLabel?: string): void => {
    if (!desktop || !compactLabel) {
      element.textContent = label;
      return;
    }
    const normal = node('span', label);
    normal.className = 'recipe-editor-regression-normal-label';
    const compact = node('span', compactLabel);
    compact.className = 'recipe-editor-regression-compact-label';
    element.replaceChildren(normal, compact);
  };
  const setActionLabel = (button: HTMLButtonElement, label: string, compactLabel?: string): void => {
    setLabel(button, label, compactLabel);
    if (desktop && compactLabel) button.setAttribute('aria-label', label);
  };
  const layoutGroup = (className: string): HTMLDivElement => {
    const group = node('div');
    group.className = className;
    // Pack reviews use the panel without the Recipe Editor stylesheet.
    if (!revealResult) group.style.display = 'contents';
    return group;
  };
  const confirm = (text: string): boolean => options.confirm?.(text) ?? doc.defaultView?.confirm(text) ?? false;
  const statusText = (): string => {
    if (error) return error;
    if (busy) return controller ? 'Running test suite…' : 'Loading or saving tests…';
    if (desktopLayout && result && !stale) {
      return `${result.passed} passed · ${result.failed} failed · ${result.changed} changed`;
    }
    return message;
  };
  const setStatusText = (state: HTMLElement, text = statusText()): void => {
    setLabel(state, text, text === unsavedTestEdits ? 'Save to run.' : undefined);
  };
  const rememberOpenChecks = (): void => {
    if (!desktopLayout) return;
    // Compact layouts show every check. Only remember the desktop disclosure state.
    for (const { check, details } of checkDisclosures) {
      if (details.open) openChecks.add(check);
      else openChecks.delete(check);
    }
  };
  const rememberStepDisclosures = (): void => {
    if (!desktopLayout) return;
    for (const { change, disclosure, full } of stepComparisons) {
      if (disclosure?.details.open) openStepComparisons.add(change);
      else openStepComparisons.delete(change);
      if (full?.details.open) openStepDetails.add(change);
      else openStepDetails.delete(change);
    }
  };
  const syncWorkingStepButton = ({ change, goToWorkingStep }: StepComparison): void => {
    if (goToWorkingStep) goToWorkingStep.hidden = !desktopLayout || !options.workingStep?.exists(change);
  };
  const syncWorkingStepReturn = (): void => {
    if (!workingStepReturn) return;
    const { caseResult, change, button } = workingStepReturn;
    const valid = result?.cases.includes(caseResult) && options.workingStep?.exists(change);
    if ((!desktopLayout || !valid) && doc.activeElement === button) {
      button.closest('details')?.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
    }
    if (!valid) {
      button.remove();
      workingStepReturn = undefined;
    } else button.hidden = !desktopLayout;
  };
  const syncStepComparisons = (focused: HTMLElement | null): HTMLElement | undefined => {
    let nextFocus: HTMLElement | undefined;
    for (const step of stepComparisons) {
      const { change, heading, disclosure, full, goToWorkingStep } = step;
      if (disclosure) {
        const { details, summary } = disclosure;
        if (desktopLayout && details.contains(focused) && focused !== summary && focused !== heading) {
          openStepComparisons.add(change);
        }
        details.open = !desktopLayout || openStepComparisons.has(change);
        heading.hidden = desktopLayout;
        summary.hidden = !desktopLayout;
        if (desktopLayout && focused === heading) nextFocus = summary;
        if (!desktopLayout && focused === summary) nextFocus = heading;
      }
      syncWorkingStepButton(step);
      if (goToWorkingStep?.hidden && focused === goToWorkingStep) {
        nextFocus = desktopLayout ? disclosure?.summary ?? heading : heading;
      }
      syncStepRerun(step);
      if (step.rerun?.row.hidden && (focused === step.rerun.button || focused === step.rerun.message)) {
        nextFocus = focused.hasAttribute('data-regression-inline-cancel')
          ? body.querySelector<HTMLButtonElement>('[data-regression-cancel]') ?? heading
          : desktopLayout ? disclosure?.summary ?? heading : heading;
      }
      if (!full) continue;
      const { fields, details, summary } = full;
      if (desktopLayout && details.contains(focused) && focused !== summary) openStepDetails.add(change);
      details.open = !desktopLayout || openStepDetails.has(change);
      if (!desktopLayout && (focused === summary || fields.contains(focused))) nextFocus = heading;
      fields.hidden = !desktopLayout;
      summary.hidden = !desktopLayout;
    }
    return nextFocus;
  };
  const syncCheckDisclosures = (): void => {
    const active = doc.activeElement;
    for (const { check, details, summary, fieldset, checkType } of checkDisclosures) {
      if (desktopLayout && fieldset.contains(active)) openChecks.add(check);
      details.open = !desktopLayout || openChecks.has(check);
      const focus = !desktopLayout && active === summary ? (checkType.disabled ? fieldset : checkType) : null;
      focus?.focus({ preventScroll: true });
      summary.hidden = !desktopLayout;
      if (focus) revealResult?.(focus, 'nearest');
    }
  };
  const syncDesktopLayout = (): void => {
    const wide = desktop?.matches === true && sectionWidth >= RECIPE_EDITOR_REGRESSION_MIN_WIDTH;
    if (wide !== desktopLayout) {
      rememberOpenChecks();
      rememberStepDisclosures();
      desktopLayout = wide;
      syncWorkingStepReturn();
      const state = body.querySelector<HTMLElement>('[data-regression-status]');
      const button = body.querySelector<HTMLButtonElement>('[data-regression-view-results]');
      if (state && button) {
        setStatusText(state);
        if (!wide && doc.activeElement === button) state.focus({ preventScroll: true });
        button.hidden = !wide;
      }
      placeActions?.();
      syncCheckDisclosures();
      placeResults?.();
      const focused = doc.activeElement as HTMLElement | null;
      if (focused?.getAttribute('aria-invalid') === 'true' && body.contains(focused)) {
        revealEditorField(focused, focused.parentElement ?? focused);
      }
    }
    if (caseList && topbar && scrollport) syncRecipeRegressionCaseList(caseList, topbar, scrollport, wide);
    if (failurePicker && topbar && scrollport) {
      syncRecipeRegressionFailurePicker(failurePicker, topbar, scrollport);
      revealCoveredResultFocus();
    }
  };
  const scheduleDesktopLayout = (): void => {
    // Moving actions can change the observed panel's height.
    if (!view) return;
    layoutFrame ??= view.requestAnimationFrame(() => {
      layoutFrame = undefined;
      syncDesktopLayout();
    });
  };
  const resize = desktop && typeof ResizeObserver === 'function'
    ? new ResizeObserver(entries => {
      sectionWidth = entries.find(entry => entry.target === root)?.contentRect.width ?? sectionWidth;
      scheduleDesktopLayout();
    })
    : undefined;
  const status = (): void => {
    const target = body.querySelector<HTMLElement>('[role=alert], [data-regression-status]');
    if (target && revealResult && desktopLayout && result) {
      target.focus({ preventScroll: true });
      revealResult(target, 'nearest');
    } else target?.focus();
  };
  const focusCase = (reveal = false): void => {
    const target = body.querySelector<HTMLInputElement>('[aria-label="Case name"]');
    if (target && reveal && desktopLayout && revealResult) {
      target.focus({ preventScroll: true });
      revealResult(target, 'nearest');
    } else target?.focus();
  };
  const focusAfterLayout = (target: HTMLElement, reveal: () => void): void => {
    target.focus({ preventScroll: true });
    // Let the panel settle before revealing a control that moved.
    view?.requestAnimationFrame(() => {
      if (!disposed && doc.activeElement === target) reveal();
    });
  };
  const focusAndRevealAfterLayout = (
    target: HTMLElement, block: 'start' | 'nearest' = 'nearest', revealTarget = target,
  ): void => focusAfterLayout(target, () => {
    const detail = target.closest('details');
    if (topbar && detail && failurePicker?.parentElement?.contains(detail)
      && failurePicker.hasAttribute(RECIPE_REGRESSION_FAILURE_PICKER_PINNED_ATTR)) {
      scrollBelowRecipeEditorTopbar(topbar, revealTarget, block, failurePicker.offsetHeight);
    } else revealResult?.(revealTarget, block);
  });
  const keepResultPosition = (target: HTMLElement, previousTop?: number): void => {
    if (scrollport && previousTop !== undefined) {
      scrollport.scrollTop += target.getBoundingClientRect().top - previousTop;
    }
  };
  const focusStepRerun = ({ row, button, message }: NonNullable<StepComparison['rerun']>, previousTop?: number): void => {
    keepResultPosition(row, previousTop);
    focusAndRevealAfterLayout(button.disabled ? message : button, 'nearest', row);
  };
  const revealCoveredResultFocus = (): void => {
    const picker = failurePicker;
    const target = doc.activeElement as HTMLElement | null;
    const detail = target?.closest('details');
    if (!target || !detail || !picker?.parentElement?.contains(detail)
      || !picker.hasAttribute(RECIPE_REGRESSION_FAILURE_PICKER_PINNED_ATTR)) return;

    view?.requestAnimationFrame(() => {
      if (disposed || doc.activeElement !== target || !topbar
        || !picker.hasAttribute(RECIPE_REGRESSION_FAILURE_PICKER_PINNED_ATTR)) return;
      const bounds = target.getBoundingClientRect();
      const bar = picker.getBoundingClientRect();
      if (bounds.top < bar.bottom && bounds.bottom > bar.top) {
        scrollBelowRecipeEditorTopbar(topbar, target, 'start', picker.offsetHeight);
      }
    });
  };
  const revealEditorField = (control: HTMLElement, region: HTMLElement): void => {
    if (view && topbar && scrollport && desktopLayout) {
      const gap = 4;
      const viewport = scrollport.getBoundingClientRect();
      const top = Math.max(0, viewport.top, topbar.getBoundingClientRect().bottom) + gap;
      const bottom = Math.min(view.innerHeight, viewport.bottom) - gap;
      const bounds = region.getBoundingClientRect();
      if (bounds.height > 0 && bounds.height <= bottom - top) {
        scrollport.scrollTop += bounds.top < top ? bounds.top - top : Math.max(0, bounds.bottom - bottom);
        return;
      }
    }
    revealResult?.(control.parentElement ?? control, 'nearest');
  };
  const focusCheck = (index: number): void => {
    const checks = body.querySelectorAll<HTMLElement>('[data-regression-check]');
    const currentIndex = Math.min(index, checks.length - 1);
    const disclosure = checkDisclosures[currentIndex];
    if (disclosure) {
      openChecks.add(disclosure.check);
      disclosure.details.open = true;
    }
    const target = disclosure?.checkType
      ?? checks[currentIndex]?.querySelector<HTMLSelectElement>('[aria-label="Check type"]')
      ?? body.querySelector<HTMLButtonElement>('[data-regression-add-check]');
    if (disclosure && desktopLayout && revealResult) {
      disclosure.checkType.focus({ preventScroll: true });
      revealResult(disclosure.checkType, 'nearest');
    } else target?.focus();
  };
  const markStale = (): void => {
    if (!result) return; stale = true;
    const note = body.querySelector<HTMLElement>('[data-regression-result-note]');
    if (note && !note.textContent?.includes('changed since')) note.textContent += ' Recipe or tests changed since this run.';
  };
  const setDirty = (): void => {
    const retryingComparisonSave = pendingSave !== undefined && result !== undefined;
    rerunCheck = undefined;
    dirty = true; draftEpoch++; pendingSave = undefined; pendingDelete = undefined; markStale(); error = '';
    message = unsavedTestEdits;
    options.changed?.();
    const state = body.querySelector<HTMLElement>('[data-regression-status]');
    if (state) {
      setStatusText(state, message);
      state.setAttribute('data-state', 'stale');
      if (retryingComparisonSave) state.setAttribute('role', 'status');
    }
    const run = body.querySelector<HTMLButtonElement>('[data-regression-run]'); if (run) run.disabled = true;
    for (const step of stepComparisons) syncStepRerun(step);
    const save = body.querySelector<HTMLButtonElement>('[data-regression-save]');
    if (save) {
      save.disabled = busy;
      if (retryingComparisonSave) setActionLabel(save, 'Save test version', 'Save');
    }
  };
  const recipe = (): RecipeDefinition => {
    const value = structuredClone(options.getRecipe());
    if (value.recipe_id !== options.recipeId) throw new Error('The recipe id changed. Save and reopen it before using saved tests.');
    return value;
  };
  const suite = (working: RecipeDefinition): RecipeRegressionSuite => ({
    title,
    baseline: structuredClone(baseline ?? working),
    cases: parseRecipeRegressionCases(cases.map(test => ({
      id: test.id,
      name: test.name,
      sample: parseDraftJson(test.sample, { caseId: test.id, field: 'sample' }),
      assertions: [{ kind: 'run_status', expected: test.expected }, ...test.checks.map(check =>
        parseRecipeRegressionAssertion(check.kind === 'step_status'
          ? { kind: check.kind, phase: check.phase, step_id: check.step_id, expected: check.expected }
          : {
              kind: check.kind, phase: check.phase, step_id: check.step_id, field: check.field,
              path: parseDraftJson(check.path, { caseId: test.id, field: 'path', check }),
              expected: check.kind === 'value'
                ? parseDraftJson(check.expected, { caseId: test.id, field: 'expected', check })
                : JSON.parse(check.expected),
            }))],
    }))),
  });
  const accept = (value: RecipeRegressionRead, expected = value.head_revision): void => {
    expectedRevision = expected;
    invalidJson = undefined;
    rerunCheck = undefined;
    stepRerun = undefined;
    saved = value; baseline = structuredClone(value.version?.suite.baseline ?? recipe());
    title = value.version?.suite.title ?? 'Recipe tests'; cases = value.version ? fromSuite(value.version.suite, savedCheckIndices) : [blankCase()];
    selected = cases[0]!.id; dirty = false; result = undefined; stale = false; pendingSave = undefined; pendingDelete = undefined; loaded = true;
  };
  const action = (label: string, callback: () => void, disabled = false, compactLabel?: string): HTMLButtonElement => {
    const button = node('button'); button.type = 'button'; button.disabled = busy || disabled;
    setActionLabel(button, label, compactLabel);
    button.className = 'recipe-editor-btn'; button.style.cssText = 'max-width:100%;white-space:normal'; button.onclick = callback; return button;
  };
  const field = (parent: HTMLElement,label: string,value: string,onInput: (value: string) => void,multiline = false): HTMLInputElement | HTMLTextAreaElement => {
    const group = node('label',label); group.style.cssText = 'display:flex;flex-direction:column;gap:4px;min-width:0;max-width:100%;margin:8px 0';
    let control: HTMLInputElement | HTMLTextAreaElement;
    if (multiline) { const area = node('textarea'); area.rows = 6; control = area; } else control = node('input');
    control.value = value; control.setAttribute('aria-label',label); focusKey(control);
    control.style.cssText = 'box-sizing:border-box;max-width:100%;min-width:0;width:100%;font:inherit'; control.disabled = busy;
    control.disabled = busy && !controller;
    control.oninput = () => onInput(control.value); group.append(control); parent.append(group); return control;
  };
  const showJsonError = (control: HTMLInputElement | HTMLTextAreaElement, invalid: DraftJsonField): void => {
    const label = control.parentElement!;
    const caption = label.firstChild!;
    const line = node('span');
    line.style.cssText = 'display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px';
    const feedback = node('span', 'Enter valid JSON.');
    feedback.className = 'recipe-editor-field-error';
    feedback.id = `recipe-regression-json-error-${crypto.randomUUID()}`;
    feedback.setAttribute('role', 'alert');
    line.append(caption, feedback);
    label.prepend(line);

    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', feedback.id);
    const clearWhenValid = (): void => {
      try { JSON.parse(control.value); } catch { return; }
      if (invalidJson === invalid) invalidJson = undefined;
      control.removeAttribute('aria-invalid');
      control.removeAttribute('aria-describedby');
      line.replaceWith(caption);
      control.removeEventListener('input', clearWhenValid);
    };
    control.addEventListener('input', clearWhenValid);
  };
  const select = (parent: HTMLElement,label: string,value: string,values: readonly string[],onChange: (value: string) => void): HTMLSelectElement => {
    const group = node('label',label), control = node('select'); group.style.cssText = 'display:flex;flex-direction:column;min-width:0;max-width:100%;margin:8px 0';
    control.setAttribute('aria-label',label); focusKey(control); control.style.cssText = 'max-width:100%;min-width:0;font:inherit'; control.disabled = busy;
    for (const item of values) { const option = node('option',item); option.value = item; control.append(option); }
    control.value = value; control.disabled = busy && !controller;
    control.onchange = () => onChange(control.value); group.append(control); parent.append(group); return control;
  };
  const pre = (parent: HTMLElement,value: unknown): HTMLPreElement => {
    const text = node('pre',JSON.stringify(value,null,2) ?? 'No value');
    text.style.cssText = 'max-width:100%;max-height:24rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere'; text.tabIndex = 0; parent.append(text);
    return text;
  };
  const syncStepRerun = (step: StepComparison): void => {
    const ownsComparison = (): boolean => workingStepReturn?.caseResult === step.caseResult
      && workingStepReturn.change === step.change && workingStepReturn.returnedAfterEdit;
    const ownsRerun = (): boolean => stepRerun !== undefined && matchesStepComparison(step, stepRerun.target);
    const attempt = ownsRerun() ? stepRerun : undefined;
    const pendingHere = attempt !== undefined && controller !== undefined;
    const failure = attempt?.failure;
    const visible = desktopLayout && (attempt !== undefined || stale && ownsComparison());
    if (visible && !step.rerun) {
      const row = node('div');
      row.className = 'recipe-editor-regression-step-rerun';
      const message = node('span');
      message.tabIndex = -1;
      const button = action('Rerun test suite', () => {
        if (!desktopLayout) return;
        if (ownsRerun() && controller) {
          button.focus({ preventScroll: true });
          controller.abort();
        } else if ((ownsRerun() || stale && ownsComparison()) && result?.cases.includes(step.caseResult)) void run(step);
      });
      button.className = 'rx-btn rx-btn-secondary rx-btn-xs';
      row.append(message, button);
      step.heading.after(row);
      step.rerun = { row, message, button };
    }
    if (step.rerun) {
      const { row, message, button } = step.rerun;
      row.hidden = !visible;
      message.textContent = pendingHere ? 'Rerunning… · Showing last run'
        : failure !== undefined ? `${failure} · Showing last run` : 'Recipe changed since this run.';
      setActionLabel(button, pendingHere ? 'Cancel suite' : failure !== undefined ? 'Retry suite' : 'Rerun test suite');
      button.toggleAttribute('data-regression-inline-cancel', pendingHere);
      button.disabled = !pendingHere && (busy || dirty || !saved.version);
    }
  };
  const appendStepComparison = (
    detail: HTMLDetailsElement, item: RecipeRegressionCaseResult, change: RecipeRegressionStepChange,
  ): StepComparison => {
    const title = `${change.phase} · ${change.step_id} · ${change.kind}: ${change.fields.join(', ')}`;
    const heading = node('h4', title);
    const entry: StepComparison = { caseResult: item, caseDetail: detail, change, heading, snapshots: [] };
    if (desktop) {
      if (item.changes.length > 1) {
        const details = node('details');
        details.className = 'recipe-editor-regression-step';
        const summary = node('summary', title);
        details.append(summary);
        detail.append(details);
        entry.disclosure = { details, summary };
      }
      heading.tabIndex = -1;
      stepComparisons.push(entry);
    }
    const content = entry.disclosure?.details ?? detail;
    content.append(heading);
    const workingStep = options.workingStep;
    if (desktop && workingStep) {
      const go = action('Go to working step', () => {
        if (!desktopLayout || busy || !result?.cases.includes(item)) return;
        const back = action('Back to step comparison', () => {
          const trip = workingStepReturn;
          if (trip?.button !== back || !result?.cases.includes(item)) return;
          const step = stepComparisons.find(candidate => candidate.caseResult === item && candidate.change === change);
          if (!step) return;
          if (recipeEpoch !== trip.recipeEpoch) trip.returnedAfterEdit = true;
          syncStepRerun(step);
          root.open = true;
          step.caseDetail.open = true;
          if (step.disclosure) step.disclosure.details.open = true;
          focusAndRevealAfterLayout((desktopLayout ? step.disclosure?.summary : undefined) ?? step.heading, 'start');
        });
        back.className = 'rx-btn rx-btn-secondary rx-btn-xs recipe-editor-working-step-return';
        if (workingStep.reveal(change, back)) {
          const previous = workingStepReturn;
          previous?.button.remove();
          workingStepReturn = {
            caseResult: item, change, button: back, recipeEpoch,
            returnedAfterEdit: previous?.caseResult === item && previous.change === change && previous.returnedAfterEdit,
          };
          for (const step of stepComparisons) syncStepRerun(step);
        }
      });
      go.className = 'rx-btn rx-btn-secondary rx-btn-xs recipe-editor-regression-go-working-step';
      entry.goToWorkingStep = go;
      syncWorkingStepButton(entry);
      content.append(go);
    }
    const comparison = node('div');
    comparison.className = 'recipe-editor-regression-comparison';
    comparison.style.display = 'contents';
    const snapshots = ([['Before', item.baseline], ['After', item.candidate]] as const).map(([label, side]) => {
      const steps = side.simulation.steps.filter(step => step.phase === change.phase);
      const index = steps.findIndex(step => step.id === change.step_id);
      const column = node('div');
      column.style.display = 'contents';
      column.append(node('strong', index >= 0 ? `${label} · position ${index + 1}` : `${label} · step missing`));
      entry.snapshots.push(pre(column, steps[index]));
      comparison.append(column);
      return { step: steps[index], position: index >= 0 ? index + 1 : undefined };
    });
    if (!desktop || change.kind !== 'changed' || !change.fields.length || snapshots.some(({ step }) => !step)) {
      content.append(comparison);
      return entry;
    }

    const fields = node('table');
    fields.className = 'recipe-editor-regression-check-results recipe-editor-regression-step-fields';
    fields.setAttribute('aria-label', 'Changed step values');
    const columns = fields.createTHead().insertRow();
    for (const label of ['Field', 'Before', 'After']) {
      const header = node('th', label);
      header.scope = 'col';
      columns.append(header);
    }
    const rows = fields.createTBody();
    const appendRow = (name: string, before: unknown, after: unknown): void => {
      const row = rows.insertRow();
      const label = node('th', name);
      label.scope = 'row';
      row.append(label);
      for (const value of [before, after]) {
        const text = JSON.stringify(value, null, 2) ?? 'No value';
        const code = node('code', text);
        if (text.length > 160 || text.includes('\n')) code.tabIndex = 0;
        row.insertCell().append(code);
      }
    };
    for (const field of change.fields) {
      const [before, after] = snapshots.map(({ step, position }) => field === 'position' ? position : step?.[field]);
      const properties = field === 'input' || field === 'output' ? sparseStepPropertyChanges(before, after) : undefined;
      const label = stepChangeLabels[field];
      if (!properties) {
        appendRow(label, before, after);
        continue;
      }
      fields.classList.add('recipe-editor-regression-step-fields--properties');
      for (const property of properties) {
        const name = /^[\w$-]+$/.test(property.key) ? property.key : JSON.stringify(property.key);
        appendRow(`${label} · ${name}`, property.before, property.after);
      }
    }
    const details = node('details');
    const summary = node('summary', 'Full step details');
    details.append(summary, comparison);
    content.append(fields, details);
    entry.full = { fields, details, summary };
    return entry;
  };
  const comparisonReturnLocation = (control: HTMLElement, removeCheck?: HTMLButtonElement): ComparisonReturnLocation => {
    const label = control.parentElement!;
    const region = layoutGroup('recipe-editor-regression-check-expectation');
    const actions = layoutGroup('recipe-editor-regression-check-actions');
    label.before(region);
    region.append(label, actions);
    if (removeCheck) actions.append(removeCheck);
    return { control, region, actions };
  };
  const evidenceValues = (check: RecipeRegressionAssertionResult, assertion: RecipeRegressionAssertion): HTMLSpanElement => {
    const values = node('span');
    values.className = 'recipe-editor-regression-evidence-values';
    const actual = check.present ? JSON.stringify(check.actual, null, 2) : 'Missing';
    for (const [label, value] of [['Expected', JSON.stringify(assertion.expected, null, 2)], ['Actual', actual]]) {
      const entry = node('span');
      entry.append(node('strong', `${label} `), node('code', value));
      values.append(entry);
    }
    return values;
  };
  const lastRunEvidence = (
    item: RecipeRegressionCaseResult, index: number, assertion: RecipeRegressionAssertion, showWorkingPass = false,
  ): HTMLElement | undefined => {
    const failed = (outcome: RecipeRegressionAssertionResult) => outcome.index === index && !outcome.passed;
    const working = item.candidate.assertions.find(outcome => outcome.index === index && (showWorkingPass || !outcome.passed));
    const outcome = working ?? item.baseline.assertions.find(failed);
    if (!outcome) return;
    const preview = node('aside');
    preview.className = 'recipe-editor-regression-last-run';
    preview.setAttribute('aria-label', 'Last run evidence');
    preview.hidden = true;
    const side = working ? 'Working recipe' : 'Baseline';
    const passed = working?.passed ? ' · Passed' : '';
    preview.append(node('strong', `Last run · ${side}${passed}`), evidenceValues(outcome, assertion));
    return preview;
  };
  const placeFailureEvidence = (
    evidence: HTMLPreElement, check: RecipeRegressionAssertionResult, assertion: RecipeRegressionAssertion,
    stepJump?: HTMLButtonElement,
  ) => {
    const compactText = evidence.textContent;
    let desktopContent: HTMLElement[] | undefined;
    return (wide: boolean): void => {
      evidence.classList.toggle('recipe-editor-regression-expected-actual', wide);
      if (!wide) {
        evidence.textContent = compactText;
        return;
      }
      if (!desktopContent) {
        const target = node('span');
        target.className = 'recipe-editor-regression-evidence-target';
        if (assertion.kind === 'run_status') target.textContent = 'Recipe status';
        else target.append(`${assertion.phase} · `, stepJump ?? assertion.step_id, ` · ${checkFieldLabel(assertion)}`);
        desktopContent = [target, evidenceValues(check, assertion)];
      }
      evidence.replaceChildren(...desktopContent);
    };
  };
  const appendCheckResults = (
    detail: HTMLDetailsElement,
    item: RecipeRegressionCaseResult,
    passingChecksOpen: boolean,
    assertions?: readonly RecipeRegressionAssertion[],
    checkJump?: (index: number) => HTMLButtonElement | undefined,
    revealStepChange?: (change: RecipeRegressionStepChange, check: RecipeRegressionAssertionResult) => void,
  ) => {
    const columns = ([['Baseline', item.baseline], ['Working recipe', item.candidate]] as const).map(([label, side]) => {
      const heading = node('h4', `${label} checks`);
      const list = node('ul');
      const outcomes = new Map<number, CheckResultContent>();
      for (const check of side.assertions) {
        const listItem = node('li', `Check ${check.index + 1}: `);
        const status = doc.createTextNode(check.passed ? 'passed' : check.message);
        listItem.append(status);
        const outcome: CheckResultContent = { listItem, nodes: [status], result: check };
        if (!check.passed) {
          const evidence = pre(listItem, { present: check.present, actual: check.actual });
          outcome.nodes.push(evidence);
          const assertion = assertions?.[check.index];
          if (assertion) {
            if (revealStepChange && assertion.kind !== 'run_status') {
              const change = item.changes.find(step => step.phase === assertion.phase && step.step_id === assertion.step_id);
              if (change) {
                const button = action(assertion.step_id, () => revealStepChange(change, check));
                button.className = 'recipe-editor-regression-step-jump';
                button.setAttribute('aria-label', `View step change for Check ${check.index + 1} · ${assertion.step_id}`);
                outcome.stepJump = button;
              }
            }
            outcome.placeEvidence = placeFailureEvidence(evidence, check, assertion, outcome.stepJump);
          }
        }
        outcomes.set(check.index, outcome);
        list.append(listItem);
      }
      return { label, heading, list, outcomes };
    });
    const stacked = columns.flatMap(({ heading, list }) => [heading, list]);
    detail.append(...stacked);
    const failedRows = new Map<number, { row: HTMLTableRowElement; jump: HTMLButtonElement | undefined }>();
    const sharedFailures = new Map<number, {
      baseline: CheckResultContent;
      working: CheckResultContent;
      cell: HTMLTableCellElement;
    }>();
    const [baselineColumn, workingColumn] = columns;
    const createTable = (indices: readonly number[], name: string): HTMLTableElement => {
      const paired = node('table');
      paired.className = 'recipe-editor-regression-check-results';
      paired.setAttribute('aria-label', name);
      const heading = paired.createTHead().insertRow();
      for (const label of ['Check', ...columns.map(column => column.label)]) {
        const cell = node('th', label);
        cell.scope = 'col';
        heading.append(cell);
      }
      const rows = paired.createTBody();
      for (const index of indices) {
        const row = rows.insertRow();
        const label = node('th', `Check ${index + 1}`);
        label.scope = 'row';
        const baseline = baselineColumn!.outcomes.get(index);
        const working = workingColumn!.outcomes.get(index);
        if (baseline?.result.passed === false || working?.result.passed === false) {
          const jump = checkJump?.(index);
          if (jump) {
            label.setAttribute('aria-label', `Check ${index + 1}`);
            label.append(jump);
          }
          failedRows.set(index, { row, jump });
        }
        row.append(label);
        if (baseline && working && sameFailure(baseline.result, working.result)) {
          const cell = row.insertCell();
          cell.colSpan = 2;
          cell.className = 'recipe-editor-regression-shared-failure';
          cell.append(node('strong', 'Both runs · '));
          baseline.cell = working.cell = cell;
          sharedFailures.set(index, { baseline, working, cell });
          continue;
        }
        for (const outcome of [baseline, working]) {
          const cell = row.insertCell();
          if (outcome) outcome.cell = cell;
          else cell.textContent = 'No check result';
        }
      }
      return paired;
    };
    let paired: { table: HTMLTableElement; passingGroup?: HTMLDetailsElement } | undefined;
    const createPairedResults = () => {
      const indices = [...new Set(columns.flatMap(({ outcomes }) => [...outcomes.keys()]))].sort((a, b) => a - b);
      const workingFailures: number[] = [];
      const baselineFailures: number[] = [];
      const bothPassed: number[] = [];
      const incomplete: number[] = [];
      for (const index of indices) {
        const workingPassed = workingColumn!.outcomes.get(index)?.result.passed;
        const baselinePassed = baselineColumn!.outcomes.get(index)?.result.passed;
        if (workingPassed === false) workingFailures.push(index);
        else if (baselinePassed === false) baselineFailures.push(index);
        else if (workingPassed && baselinePassed) bothPassed.push(index);
        else incomplete.push(index);
      }
      const failures = [...workingFailures, ...baselineFailures];
      if (!failures.length) return { table: createTable(indices, 'Check results') };
      const table = createTable([...failures, ...incomplete], 'Check results');
      if (!bothPassed.length) return { table };
      const passingGroup = node('details');
      passingGroup.className = 'recipe-editor-regression-passing-checks';
      passingGroup.open = passingChecksOpen;
      const label = `${bothPassed.length} ${bothPassed.length === 1 ? 'check' : 'checks'} passed on both sides`;
      passingGroup.append(node('summary', label), createTable(bothPassed, 'Passed checks'));
      return { table, passingGroup };
    };
    return {
      place(wide: boolean): void {
        if (wide === (paired?.table.parentElement === detail)) return;
        const active = doc.activeElement;
        if (wide) {
          paired ??= createPairedResults();
          stacked[0]!.before(paired.table);
          if (paired.passingGroup) paired.table.after(paired.passingGroup);
        } else paired?.table.before(...stacked);
        // Move the evidence so focus stays with the same value across layouts.
        for (const { outcomes } of columns) {
          for (const [index, { listItem, nodes, cell, placeEvidence }] of outcomes) {
            if (wide && sharedFailures.has(index)) continue;
            (wide ? cell! : listItem).append(...nodes);
            placeEvidence?.(wide);
          }
        }
        if (wide) {
          for (const { baseline, working, cell } of sharedFailures.values()) {
            // Keep the focused evidence node when its two copies become one.
            const outcome = baseline.listItem.contains(active) ? baseline : working;
            cell.append(...outcome.nodes);
            outcome.placeEvidence?.(true);
          }
          for (const section of stacked) section.remove();
        } else {
          paired?.table.remove();
          paired?.passingGroup?.remove();
        }
      },
      passingOpen: () => paired?.passingGroup?.open ?? passingChecksOpen,
      returnTarget(index: number) {
        const entry = failedRows.get(index);
        if (!entry?.row.isConnected) return;
        const target = entry.jump
          ?? workingColumn!.outcomes.get(index)?.cell?.querySelector('pre')
          ?? baselineColumn!.outcomes.get(index)?.cell?.querySelector('pre');
        if (target) return { row: entry.row, target };
      },
      stepReturnTarget(check: RecipeRegressionAssertionResult) {
        const row = failedRows.get(check.index)?.row;
        if (!row?.isConnected) return;
        const baseline = baselineColumn?.outcomes.get(check.index);
        const working = workingColumn?.outcomes.get(check.index);
        const origin = (baseline?.result === check ? baseline : working)?.stepJump;
        // Shared failures can use either evidence node after a layout change.
        const target = origin && row.contains(origin) ? origin : row.querySelector<HTMLButtonElement>('.recipe-editor-regression-step-jump');
        if (target) return { row, target };
      },
    };
  };
  const suiteForResult = (run: RecipeRegressionResult | undefined): RecipeRegressionSuite | undefined => {
    const version = saved.version;
    if (run && version && version.recipe_id === run.recipe_id
      && version.revision === run.revision && version.digest === run.suite_digest) return version.suite;
  };
  const render = (
    jump?: CheckJumpTarget, focusJsonError = false,
    review?: { previous?: RecipeRegressionResult; focus?: StepReviewFocus },
  ): { target: HTMLElement; previousTop?: number } | undefined => {
    if (disposed) return;
    let resultFocus: { target: HTMLElement; previousTop?: number } | undefined;
    syncWorkingStepReturn();
    if (stepCheckOrigin && !result?.cases.includes(stepCheckOrigin.caseResult)) stepCheckOrigin = undefined;
    if (resumeComparison && !result?.cases.includes(resumeComparison.caseResult)) resumeComparison = undefined;
    if (comparisonOrigin) {
      const { caseResult, check } = comparisonOrigin;
      if (!result?.cases.includes(caseResult)) comparisonOrigin = undefined;
      else if (caseResult.case_id !== selected) {
        resumeComparison = { caseResult, checkIndex: check?.index };
        comparisonOrigin = undefined;
      }
    }
    const resultSuite = suiteForResult(result);
    const expandedResults = review?.previous || desktopLayout || stepRerun || comparisonOrigin || focusJsonError
      ? readExpandedResults?.(review?.previous) : undefined;
    const active = doc.activeElement, restore = active && root.contains(active) ? active.getAttribute('data-regression-control') : null;
    rememberOpenChecks();
    rememberStepDisclosures();
    const previousSteps = review?.previous && new Map(stepComparisons.map(({ caseResult, change }) =>
      [stepComparisonKey(caseResult.case_id, change), change] as const));
    checkDisclosures = [];
    stepComparisons = [];
    placeResults = undefined;
    readExpandedResults = undefined;
    if (failurePicker) resize?.unobserve(failurePicker);
    failurePicker = undefined;
    controlIndex = 0;
    const editing = layoutGroup('recipe-editor-regression-editing');
    body.replaceChildren(editing);
    const header = layoutGroup('recipe-editor-regression-header');
    const toolbar = layoutGroup('recipe-editor-regression-toolbar');
    const statusRow = layoutGroup('recipe-editor-regression-status-row');
    const fields = layoutGroup('recipe-editor-regression-fields');
    header.append(node('p','Save made-up inputs and expected results. Compare the saved baseline with your working recipe. Connected services are replaced by pretend results.'), toolbar, fields);
    editing.append(header);
    const state = node('p');
    setStatusText(state);
    state.setAttribute('role',error ? 'alert' : 'status'); state.setAttribute('data-regression-status',''); state.tabIndex = -1;
    state.setAttribute('data-state',busy ? 'running' : stale ? 'stale' : result ? result.failed ? 'failed' : 'passed' : 'ready');
    statusRow.append(state);
    const controls = node('div'); controls.className = 'recipe-editor-actions'; controls.style.flexWrap = 'wrap'; toolbar.append(statusRow,controls);
    controls.append(action('Load saved tests',() => { void load(); }));
    if (saved.versions.length) {
      const versions = select(fields,'Saved test version',String(saved.version?.revision ?? saved.versions[0]!.revision),saved.versions.map(item => String(item.revision)),value => { void load(Number(value)); });
      versions.setAttribute('data-regression-version','');
      const versionNote = node('p',`Viewing version ${saved.version?.revision ?? 'none'}. Latest version: ${saved.head_revision}. Each save creates a new version.`);
      versionNote.className = 'recipe-editor-regression-version-note';
      fields.append(versionNote);
    }
    field(fields,'Test suite name',title,value => { title = value; setDirty(); });
    controls.append(action('Use working recipe as baseline',() => {
      try { baseline = recipe(); setDirty(); message = 'The working recipe is now the draft baseline. Save a new test version to keep it.'; render(); status(); }
      catch (cause) { error = cause instanceof Error ? cause.message : String(cause); render(); status(); }
    }));
    const saveButton = action(pendingSave ? 'Retry saving version' : 'Save test version', () => { void save(); },
      !dirty && saved.version !== null, pendingSave ? 'Retry saving' : 'Save');
    saveButton.setAttribute('data-regression-save','');
    const runButton = action('Run test suite', () => { void run(); }, !saved.version || dirty, 'Run');
    runButton.setAttribute('data-regression-run','');
    const suiteButtons = [saveButton, runButton];
    if (controller) {
      const cancel = action('Cancel suite', () => controller?.abort(), false, 'Cancel');
      cancel.setAttribute('data-regression-cancel','');
      cancel.disabled = false;
      suiteButtons.push(cancel);
    }
    controls.append(...suiteButtons);
    const deleteButton = saved.version || pendingDelete
      ? action(pendingDelete ? 'Retry deleting tests' : 'Delete saved tests',() => { void remove(); })
      : null;
    if (deleteButton) controls.append(deleteButton);
    const choices = node('div');
    choices.className = 'recipe-editor-regression-cases';
    choices.setAttribute('role','group');
    choices.setAttribute('aria-label','Test cases');
    choices.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin:12px 0';
    const listActions = layoutGroup('recipe-editor-regression-case-list-actions');
    const suiteActions = layoutGroup('recipe-editor-regression-suite-actions');
    suiteActions.setAttribute('role', 'group');
    suiteActions.setAttribute('aria-label', 'Test suite actions');
    const buttonGroup = layoutGroup('recipe-editor-regression-case-button-group');
    const entries = layoutGroup('recipe-editor-regression-case-entries');
    const pickerLabel = node('label','Test case');
    pickerLabel.className = 'recipe-editor-regression-case-picker';
    pickerLabel.hidden = true;
    const picker = node('select');
    picker.disabled = busy;
    const chooseCase = (caseId: string, reveal = false): void => {
      if (selected !== caseId) rerunCheck = undefined;
      selected = caseId; render(); focusCase(reveal);
    };
    const caseOptions = cases.map(test => {
      const button = action(test.name,() => chooseCase(test.id));
      button.setAttribute('aria-pressed',String(test.id === selected));
      entries.append(button);
      const option = node('option');
      option.value = test.id;
      picker.append(option);
      return { test,button,option };
    });
    const updateCaseLabels = (): void => {
      const labels = casePickerLabels(caseOptions.map(({ test }) => test.name));
      caseOptions.forEach(({ test,button,option }, index) => {
        const label = labels[index]!;
        if (button.textContent !== test.name) button.textContent = test.name;
        if (option.textContent !== label) option.textContent = label;
      });
    };
    updateCaseLabels();
    picker.value = selected;
    picker.onchange = () => { if (picker.value) chooseCase(picker.value, true); };
    pickerLabel.append(picker);
    buttonGroup.append(entries);
    choices.append(listActions,buttonGroup,pickerLabel);
    const addCase = action('Add case',() => { const test = blankCase(); test.name = 'Case ' + (cases.length + 1); cases.push(test); selected = test.id; setDirty(); render(); focusCase(true); },cases.length >= RECIPE_REGRESSION_LIMITS.cases);
    editing.append(choices);
    if (caseList) {
      resize?.unobserve(caseList.list);
      resize?.unobserve(caseList.entries);
    }
    caseList = { list: choices, actions: listActions, buttonGroup, entries, pickerLabel, picker };
    resize?.observe(choices);
    resize?.observe(entries);
    const test = cases.find(item => item.id === selected)!;
    const editor = node('fieldset');
    editor.className = 'recipe-editor-regression-case';
    editor.style.cssText = 'min-width:0;max-width:100%;border:1px solid var(--border);padding:12px';
    const caseHeader = layoutGroup('recipe-editor-regression-case-header');
    const caseHeaderActions = layoutGroup('recipe-editor-regression-case-header-actions');
    editor.append(node('legend','Edit test case'), caseHeader);
    const caseName = field(caseHeader,'Case name',test.name,value => { test.name = value; updateCaseLabels(); setDirty(); });
    caseHeader.append(caseHeaderActions);
    const sample = field(editor,'Sample data (JSON)',test.sample,value => { test.sample = value; setDirty(); },true);
    const validation = invalidJson?.caseId === test.id ? invalidJson : undefined;
    let invalidControl = validation?.field === 'sample' ? sample : undefined;
    editor.append(node('p','Use config for settings, context for the event, data for sample values and mocks for pretend step results.'));
    const recipeStatus = select(editor,'Expected recipe status',test.expected,['passed','failed','gated'],value => { if (value === 'passed' || value === 'failed' || value === 'gated') test.expected = value; setDirty(); });
    const linkedCheck = comparisonOrigin?.check;
    let returnLocation = linkedCheck?.target === 'run_status' ? comparisonReturnLocation(recipeStatus) : undefined;
    let expectationToFocus: HTMLElement | undefined = jump === 'run_status' ? recipeStatus : undefined;
    test.checks.forEach((check,index) => {
      const invalidField = validation?.check === check ? validation.field : undefined;
      const label = `Check ${index + 1}`;
      const row = node('fieldset'); row.setAttribute('data-regression-check',''); row.style.cssText = 'min-width:0;margin:12px 0'; row.append(node('legend',label));
      const checkFields = layoutGroup('recipe-editor-regression-check-fields');
      const checkSummary = desktop && test.checks.length > 1 ? node('summary') : undefined;
      const updateSummary = (): void => {
        if (!checkSummary) return;
        const target = check.kind === 'step_status' ? 'Step status' : `${check.field} ${check.kind}`;
        checkSummary.textContent = `${label} · ${check.step_id.trim() || 'No step selected'} · ${target}`;
      };
      row.append(checkFields);
      const checkType = select(checkFields,'Check type',check.kind,['value','step_status','exists'],value => {
        if (value === 'value' || value === 'step_status' || value === 'exists') check.kind = value;
        check.expected = value === 'step_status' ? 'passed' : value === 'exists' ? 'true' : 'null';
        if (invalidJson?.check === check) invalidJson = undefined;
        setDirty(); render();
      });
      select(checkFields,'Step phase',check.phase,['trigger','prefetch','sequential'],value => { if (value === 'trigger' || value === 'prefetch' || value === 'sequential') check.phase = value; setDirty(); });
      field(checkFields,'Step id',check.step_id,value => { check.step_id = value; updateSummary(); setDirty(); });
      let expectation: HTMLElement;
      if (check.kind === 'step_status') expectation = select(checkFields,'Expected step status',check.expected,['passed','skipped','failed','blocked'],value => { check.expected = value; setDirty(); });
      else {
        select(checkFields,'Value to check',check.field,['input','output'],value => { if (value === 'input' || value === 'output') check.field = value; updateSummary(); setDirty(); });
        const path = field(row,'Value path (JSON array)',check.path,value => { check.path = value; setDirty(); });
        if (invalidField === 'path') invalidControl = path;
        if (check.kind === 'exists') expectation = select(row,'Value should exist',check.expected,['true','false'],value => { check.expected = value; setDirty(); });
        else {
          const expected = field(row,'Expected value (JSON)',check.expected,value => { check.expected = value; setDirty(); },true);
          expectation = expected;
          if (invalidField === 'expected') invalidControl = expected;
        }
      }
      if (check === jump) {
        openChecks.add(check);
        expectationToFocus = expectation;
      }
      if (focusJsonError && invalidField) openChecks.add(check);
      const removeCheck = action('Remove check', () => {
        test.checks.splice(index, 1);
        if (invalidJson?.check === check) invalidJson = undefined;
        setDirty(); render(); focusCheck(index);
      });
      row.append(removeCheck);
      const location = check === linkedCheck?.target
        ? comparisonReturnLocation(expectation, check.kind === 'step_status' ? undefined : removeCheck)
        : undefined;
      if (location) {
        returnLocation = location;
        if (comparisonOrigin && linkedCheck && check.kind === 'value') {
          const assertion = resultSuite?.cases.find(item => item.id === test.id)?.assertions[linkedCheck.index];
          const preview = assertion?.kind === 'value'
            ? lastRunEvidence(comparisonOrigin.caseResult, linkedCheck.index, assertion, linkedCheck.showWorkingPass) : undefined;
          if (preview) {
            location.preview = preview;
            location.actions.before(preview);
          }
        }
      }
      if (checkSummary) {
        const details = node('details');
        details.className = 'recipe-editor-regression-check-disclosure';
        row.tabIndex = -1;
        focusKey(checkSummary);
        updateSummary();
        details.append(checkSummary, row);
        checkDisclosures.push({ check, details, summary: checkSummary, fieldset: row, checkType });
        if (location) {
          location.disclosure = details;
          details.ontoggle = () => { if (details.isConnected) placeComparisonReturn(); };
        }
        editor.append(details);
      } else editor.append(row);
    });
    syncCheckDisclosures();
    const addCheck = action('Add check', () => {
      const check: CheckDraft = { kind: 'value',phase: 'sequential',step_id: baseline?.steps[0]?.id ?? 'step',field: 'output',path: '[]',expected: 'null' };
      test.checks.push(check);
      openChecks.add(check);
      setDirty();
      render();
      focusCheck(test.checks.length - 1);
    }, test.checks.length >= RECIPE_REGRESSION_LIMITS.assertions - 1);
    addCheck.setAttribute('data-regression-add-check','');
    const duplicateCase = action('Duplicate case',() => { const copy = structuredClone(test); copy.id = crypto.randomUUID(); copy.name += ' copy'; cases.push(copy); selected = copy.id; setDirty(); render(); focusCase(true); },cases.length >= RECIPE_REGRESSION_LIMITS.cases, 'Duplicate');
    const caseActions = layoutGroup('recipe-editor-regression-case-actions');
    caseActions.append(action('Remove case', () => {
      cases = cases.filter(item => item !== test);
      selected = cases[0]!.id;
      if (invalidJson?.caseId === test.id) invalidJson = undefined;
      setDirty(); render(); focusCase();
    }, cases.length === 1));
    editor.append(caseActions);
    editing.append(editor);
    let backToComparison: HTMLButtonElement | undefined;
    const placeComparisonReturn = (): void => {
      if (!backToComparison) return;
      const location = returnLocation;
      const actions = desktopLayout && location && (location.disclosure?.open ?? true)
        ? location.actions : caseHeaderActions;
      if (location?.preview) location.preview.hidden = actions !== location.actions;
      if (backToComparison.parentElement === actions) return;
      const focused = doc.activeElement === backToComparison;
      actions.prepend(backToComparison);
      if (focused && desktopLayout) focusAndRevealAfterLayout(backToComparison);
    };
    placeActions = () => {
      const active = doc.activeElement;
      const suiteFocus = statusRow.contains(active)
        ? active as HTMLElement
        : suiteButtons.find(button => button === active);
      const caseFocus = [addCase, duplicateCase, addCheck].find(button => button === active);
      const returnFocus = returnLocation?.actions.contains(active) ? returnLocation.control : caseName;
      caseHeaderActions.hidden = !desktopLayout;
      placeComparisonReturn();
      if (desktopLayout) {
        suiteActions.append(statusRow, ...suiteButtons);
        listActions.append(suiteActions, addCase, duplicateCase);
        caseHeaderActions.append(addCheck);
      } else {
        if (suiteActions.parentElement === listActions) {
          toolbar.prepend(statusRow);
          for (const button of suiteButtons) controls.insertBefore(button, deleteButton);
          suiteActions.remove();
        }
        choices.append(addCase);
        caseActions.prepend(addCheck, duplicateCase);
      }
      if (suiteFocus) focusAndRevealAfterLayout(suiteFocus);
      else if (backToComparison && (active === caseName || (active === backToComparison && !desktopLayout))) {
        focusAndRevealAfterLayout(returnFocus);
      }
      else if (caseFocus) {
        caseFocus.focus({ preventScroll: true });
        revealResult?.(caseFocus, 'nearest');
      }
    };
    if (result) {
      const results = node('section'); results.setAttribute('data-regression-results',''); results.style.minWidth = '0';
      const heading = node('h3',`${stepRerun ? 'Last run · ' : ''}Working recipe: ${result.passed} passed, ${result.failed} failed. ${result.changed} cases changed.`);
      results.append(heading);
      let headingTarget: HTMLElement = heading;
      if (revealResult) {
        heading.tabIndex = -1;
        const button = node('button', 'View results');
        button.type = 'button';
        button.className = 'rx-btn rx-btn-secondary rx-btn-xs';
        button.setAttribute('data-regression-view-results', '');
        button.hidden = !desktopLayout;
        button.onclick = () => focusAndRevealAfterLayout(heading, 'start', headingTarget);
        statusRow.append(button);
      }
      const note = node('p',`Test version ${result.revision}. Baseline: ${result.cases.filter(item => !item.baseline.passed).length} failed.${stale ? ' Recipe or tests changed since this run.' : ''}`);
      note.setAttribute('data-regression-result-note',''); results.append(note);
      const resultRows: Array<{
        caseId: string;
        detail: HTMLDetailsElement;
        summary: HTMLElement;
        checks: ReturnType<typeof appendCheckResults>;
      }> = [];
      const caseJumps: Array<{ button: HTMLButtonElement; row: HTMLDivElement; summary: HTMLElement }> = [];
      const failures: HTMLDetailsElement[] = [];
      const changed: HTMLDetailsElement[] = [];
      const unchanged: HTMLDetailsElement[] = [];
      let stepReturn: { button: HTMLButtonElement; heading: HTMLHeadingElement } | undefined;
      const placeStepReturn = (
        step: StepComparison, checks: ReturnType<typeof appendCheckResults>, check: RecipeRegressionAssertionResult,
      ): void => {
        stepReturn?.button.remove();
        const button = action('Back to check result', () => {
          if (!desktopLayout) return;
          const origin = checks.stepReturnTarget(check);
          if (origin) focusAndRevealAfterLayout(origin.target, 'start', origin.row);
        });
        button.className = 'rx-btn rx-btn-secondary rx-btn-xs recipe-editor-regression-back-to-check';
        button.hidden = !desktopLayout;
        (step.rerun?.row ?? step.heading).after(button);
        stepReturn = { button, heading: step.heading };
      };
      for (const item of result.cases) {
        const detail = node('details');
        const resultSummary = node('summary', `${item.name} · ${item.candidate.passed ? 'passed' : 'failed'} · ${item.changes.length ? 'changed' : 'unchanged'}`);
        detail.append(resultSummary);
        if (expandedResults?.caseIds.has(item.case_id)) detail.open = true;
        if (desktop && cases.some(test => test.id === item.case_id)) {
          const row = node('div');
          const button = action('Go to test case', () => {
            if (!desktopLayout || busy || !cases.some(test => test.id === item.case_id)) return;
            comparisonOrigin = { caseResult: item };
            chooseCase(item.case_id, true);
          });
          button.className = 'rx-btn rx-btn-secondary rx-btn-xs';
          row.append(button);
          detail.append(row);
          caseJumps.push({ button, row, summary: resultSummary });
        }
        const assertions = resultSuite?.cases.find(test => test.id === item.case_id)?.assertions;
        const resolveCheck = (index: number): CheckJumpTarget | undefined => {
          const assertion = assertions?.[index];
          const draft = cases.find(test => test.id === item.case_id);
          if (!assertion || !draft || !result?.cases.includes(item)) return;
          if (assertion.kind === 'run_status') return 'run_status';
          return draft.checks.find(check => savedCheckIndices.get(check) === index && check.kind === assertion.kind);
        };
        const makeCheckJump = (index: number): HTMLButtonElement | undefined => {
          if (!resolveCheck(index)) return;
          const button = action('Go to check', () => {
            if (!desktopLayout || busy) return;
            const target = resolveCheck(index);
            if (!target) return;
            comparisonOrigin = { caseResult: item, check: { index, target } };
            selected = item.case_id;
            render(target);
          });
          button.className = 'rx-btn rx-btn-secondary rx-btn-xs recipe-editor-regression-check-jump';
          button.setAttribute('aria-label', `Go to check ${index + 1}`);
          return button;
        };
        const revealStepChange = (change: RecipeRegressionStepChange, check: RecipeRegressionAssertionResult): void => {
          if (!desktopLayout || busy || !result?.cases.includes(item)) return;
          const step = comparisons.find(entry => entry.change === change);
          if (!step) return;
          stepCheckOrigin = { caseResult: item, change, check };
          placeStepReturn(step, checks, check);
          if (step.disclosure) step.disclosure.details.open = true;
          focusAndRevealAfterLayout(step.disclosure?.summary ?? step.heading, 'start');
        };
        const checks = appendCheckResults(
          detail, item, expandedResults?.openPassingChecks.has(item.case_id) ?? false,
          assertions, makeCheckJump, desktop ? revealStepChange : undefined,
        );
        const comparisons = item.changes.map(change => {
          const previous = previousSteps?.get(stepComparisonKey(item.case_id, change));
          if (previous) {
            if (openStepComparisons.has(previous)) openStepComparisons.add(change);
            if (openStepDetails.has(previous)) openStepDetails.add(change);
          }
          return appendStepComparison(detail, item, change);
        });
        const origin = stepCheckOrigin;
        if (origin?.caseResult === item) {
          const step = comparisons.find(entry => entry.change === origin.change);
          if (step) placeStepReturn(step, checks, origin.check);
        }
        resultRows.push({ caseId: item.case_id, detail, summary: resultSummary, checks });
        if (!item.candidate.passed) failures.push(detail);
        else if (!item.baseline.passed || item.changes.length > 0) changed.push(detail);
        else unchanged.push(detail);
      }
      if (desktop && failures.length > 1) {
        failurePicker = node('label', 'Failed case');
        failurePicker.className = 'recipe-editor-regression-failure-picker';
        const jump = node('select');
        jump.disabled = busy;
        const placeholder = node('option', 'Choose a case');
        placeholder.value = '';
        placeholder.disabled = true;
        placeholder.selected = true;
        jump.append(placeholder);
        const labels = casePickerLabels(result.cases.map(item => item.name));
        const failedRows = new Map<string, (typeof resultRows)[number]>();
        resultRows.forEach((row, index) => {
          if (!failures.includes(row.detail)) return;
          failedRows.set(row.caseId, row);
          const option = node('option', labels[index]!);
          option.value = row.caseId;
          jump.append(option);
        });
        jump.onchange = () => {
          if (!desktopLayout || busy) return;
          const destination = failedRows.get(jump.value);
          jump.value = '';
          if (!destination) return;
          destination.detail.open = true;
          focusAndRevealAfterLayout(destination.summary, 'start');
        };
        failurePicker.append(jump);
        results.append(failurePicker);
        results.addEventListener('focusin', revealCoveredResultFocus);
      }
      const savedOrder = resultRows.map(({ detail }) => detail);
      const priority = [...failures, ...changed];
      const prioritize = !!desktop && priority.length > 0 && (unchanged.length > 0 || priority.some((detail, index) => detail !== savedOrder[index]));
      const group = prioritize && unchanged.length ? node('details') : null;
      if (group) {
        group.append(node('summary', `${unchanged.length} unchanged passing ${unchanged.length === 1 ? 'case' : 'cases'}`));
        if (expandedResults?.unchangedGroupOpen) group.open = true;
      }
      const displayedResult = result;
      readExpandedResults = (source = result) => {
        if (source !== displayedResult) return;
        return {
          caseIds: new Set(resultRows.filter(({ detail }) => detail.open).map(({ caseId }) => caseId)),
          unchangedGroupOpen: group?.open ?? false,
          openPassingChecks: new Set(resultRows.filter(({ checks }) => checks.passingOpen()).map(({ caseId }) => caseId)),
        };
      };
      const comparisonCase = comparisonOrigin?.caseResult ?? resumeComparison?.caseResult;
      const destination = resultRows.find(({ caseId }) => caseId === comparisonCase?.case_id);
      let resumeButton: HTMLButtonElement | undefined;
      if (destination) {
        const checkIndex = comparisonOrigin ? comparisonOrigin.check?.index : resumeComparison?.checkIndex;
        const button = action(comparisonOrigin ? 'Back to comparison' : 'Resume comparison', () => {
          if (!desktopLayout || busy) return;
          if (group?.contains(destination.detail)) group.open = true;
          destination.detail.open = true;
          const check = checkIndex === undefined ? undefined : destination.checks.returnTarget(checkIndex);
          if (check) focusAndRevealAfterLayout(check.target, 'start', check.row);
          else focusAndRevealAfterLayout(destination.summary, 'start');
        });
        button.className = 'rx-btn rx-btn-secondary rx-btn-xs';
        if (comparisonOrigin) {
          button.classList.add('recipe-editor-regression-return');
          backToComparison = button;
        } else {
          resumeButton = button;
          const headingRow = layoutGroup('recipe-editor-regression-results-heading');
          heading.replaceWith(headingRow);
          headingRow.append(heading, resumeButton);
          headingTarget = headingRow;
        }
      }
      if (!prioritize) results.append(...savedOrder);
      placeResults = () => {
        const active = doc.activeElement as HTMLElement | null;
        if (!desktopLayout && (active === resumeButton || failurePicker?.contains(active))) {
          focusAndRevealAfterLayout(heading);
        }
        if (resumeButton) resumeButton.hidden = !desktopLayout;
        if (failurePicker) failurePicker.hidden = !desktopLayout;
        const focused = active && results.contains(active) && active.closest('details') !== root ? active : null;
        const focusedCase = focused && resultRows.find(({ detail }) => detail.contains(focused));
        const hiddenJump = !desktopLayout ? caseJumps.find(({ button }) => button === focused) : undefined;
        const checkFocus = !desktopLayout && focused?.classList.contains('recipe-editor-regression-step-jump')
          ? focused.closest('pre') : undefined;
        const returnFocus = !desktopLayout && focused === stepReturn?.button ? stepReturn.heading : undefined;
        if (stepReturn) stepReturn.button.hidden = !desktopLayout;
        for (const { row } of caseJumps) row.hidden = !desktopLayout;
        for (const { checks } of resultRows) checks.place(desktopLayout);
        const focusFallback = syncStepComparisons(focused) ?? checkFocus ?? returnFocus ?? hiddenJump?.summary;
        if (prioritize) {
          if (desktopLayout) {
            results.append(...priority);
            if (group) {
              if (unchanged.some(detail => detail.contains(focused))) group.open = true;
              group.append(...unchanged);
              results.append(group);
            }
          } else {
            results.append(...savedOrder);
            group?.remove();
          }
        }
        if (focused && (prioritize || focusFallback || doc.activeElement !== focused)) {
          const target = focusFallback ?? (!desktopLayout && focused === group?.firstElementChild
            ? unchanged[0]?.querySelector('summary')
            : results.contains(focused) ? focused : focusedCase?.summary);
          if (target) focusAndRevealAfterLayout(target);
        }
      };
      placeResults();
      body.append(results);
      if (failurePicker) {
        resize?.observe(failurePicker);
        if (topbar && scrollport) syncRecipeRegressionFailurePicker(failurePicker, topbar, scrollport);
      }
      const focus = review?.focus;
      const rerunCase = focus && resultSuite ? resultRows.find(row => row.caseId === focus.target.caseId) : undefined;
      if (rerunCase && focus) {
        if (group?.contains(rerunCase.detail)) group.open = true;
        rerunCase.detail.open = true;
        const step = findStepComparison(focus.target);
        if (step?.disclosure) step.disclosure.details.open = true;
        const snapshot = focus.snapshot && step?.snapshots[focus.snapshot.index];
        if (snapshot && focus.snapshot) {
          if (step?.full) step.full.details.open = true;
          snapshot.scrollTop = focus.snapshot.scrollTop;
        }
        resultFocus = {
          target: snapshot ?? step?.disclosure?.summary ?? step?.heading ?? rerunCase.summary,
          previousTop: step && (!focus.snapshot || snapshot) ? focus.previousTop : undefined,
        };
      }
    }
    if (invalidControl && validation) showJsonError(invalidControl, validation);
    placeActions();
    if (focusJsonError && invalidControl) {
      const control = invalidControl;
      focusAfterLayout(control, () => revealEditorField(control, control.parentElement ?? control));
    } else if (expectationToFocus) {
      const control = expectationToFocus;
      const region = returnLocation?.region ?? control.parentElement ?? control;
      focusAfterLayout(control, () => revealEditorField(control, region));
    } else if (restore !== null) body.querySelector<HTMLElement>(`[data-regression-control="${restore}"]`)?.focus();
    return resultFocus;
  };
  const perform = async (
    operation: () => Promise<CheckJumpTarget | void>,
    focus: {
      preserve?: boolean;
      ownsPendingFocus?: () => boolean;
      checkOnSaveError?: CheckJumpTarget;
      reopenStep?: StepComparisonTarget;
    } = {},
  ): Promise<void> => {
    if (busy || disposed) return;
    const previousResult = focus.reopenStep ? result : undefined;
    const current = ++generation; busy = true; error = ''; render(); options.changed?.();
    const pendingFocus = doc.activeElement;
    let checkToRestore: CheckJumpTarget | void = undefined;
    try { checkToRestore = await operation(); }
    catch (cause) {
      if (!disposed && current === generation) {
        error = cause instanceof Error ? cause.message : String(cause);
        if (focus.reopenStep && result) {
          error ||= 'Rerun failed.';
          stepRerun = { target: focus.reopenStep, failure: error };
          stale = true;
        } else if (desktopLayout && focus.checkOnSaveError) checkToRestore = focus.checkOnSaveError;
        else {
          result = undefined;
          stepRerun = undefined;
        }
      }
    }
    finally {
      if (!disposed && current === generation) {
        busy = false;
        // A mouse save can leave focus on the scrollport when the button is removed.
        const ownsPendingFocus = focus.ownsPendingFocus?.() === true;
        const focusUnmoved = (!focus.reopenStep && pendingFocus !== null && doc.activeElement === pendingFocus
          && (pendingFocus === doc.body || pendingFocus === scrollport)) || ownsPendingFocus;
        const restore = checkToRestore && desktopLayout && root.open && focusUnmoved ? checkToRestore : undefined;
        const previous = !error && previousResult && result !== previousResult && suiteForResult(result)
          && result?.revision === previousResult.revision && result.suite_digest === previousResult.suite_digest
          ? previousResult : undefined;
        let reviewFocus = previous && desktopLayout && root.open ? readSnapshotFocus() : undefined;
        if (!reviewFocus && !error && !stale && desktopLayout && root.open && ownsPendingFocus && focus.reopenStep) {
          const step = findStepComparison(focus.reopenStep);
          reviewFocus = { target: focus.reopenStep };
          if (step && doc.activeElement === step.rerun?.button) {
            reviewFocus.previousTop = (step.disclosure?.summary ?? step.heading).getBoundingClientRect().top;
          }
        }
        const retryStep = desktopLayout && root.open && stepRerun?.failure !== undefined ? focus.reopenStep : undefined;
        const oldAction = retryStep && findStepComparison(retryStep)?.rerun;
        const retryTop = oldAction && oldAction.button === doc.activeElement ? oldAction.row.getBoundingClientRect().top : undefined;
        const resultFocus = render(restore, false, { previous, focus: reviewFocus });
        const retry = retryStep && retryTop !== undefined ? findStepComparison(retryStep)?.rerun : undefined;
        if (retry) {
          focusStepRerun(retry, retryTop);
        } else if (resultFocus) {
          const { target, previousTop } = resultFocus;
          keepResultPosition(target, previousTop);
          focusAndRevealAfterLayout(target, previousTop === undefined ? 'start' : 'nearest');
          options.announce?.(statusText());
        } else if (checkToRestore && !error) {
          const completion = statusText();
          options.announce?.(comparisonOrigin?.check?.showWorkingPass ? `Edited check passed. ${completion}` : completion);
        } else if (!checkToRestore && !focus.preserve && (!focus.ownsPendingFocus || focusUnmoved)) status();
        options.changed?.();
      }
    }
  };
  const load = async (revision?: number, preserveFocus = false): Promise<void> => {
    if (dirty && !confirm('Discard unsaved test edits and load saved tests?')) { render(); return; }
    await perform(async () => { recipe(); const value = await options.caller.get({ recipe_id: options.recipeId,...(revision === undefined ? {} : { revision }) });
      if (disposed) return; accept(value); message = value.version ? `Loaded test version ${value.version.revision}.` : 'No saved tests yet. Add cases and save a version.'; }, { preserve: preserveFocus });
  };
  const save = async (): Promise<void> => {
    if (busy || disposed) return;
    invalidJson = undefined;
    let request: RecipeRegressionSave;
    try {
      const working = recipe();
      request = pendingSave ?? {
        recipe_id: options.recipeId,
        expected_revision: expectedRevision,
        request_id: crypto.randomUUID(),
        suite: suite(working),
      };
    } catch (cause) {
      if (desktopLayout && cause instanceof DraftJsonError) {
        invalidJson = cause.field;
        error = '';
        selected = cause.field.caseId;
        render(undefined, true);
      } else await perform(async () => { throw cause; });
      return;
    }
    const draftCase = desktopLayout ? cases.find(test => test.id === selected) : undefined;
    const target = comparisonOrigin?.check?.target;
    const linkedCheck = draftCase && (target === 'run_status' || (target && draftCase.checks.includes(target)))
      ? target : undefined;
    await perform(async () => {
      pendingSave = request;
      const value = await options.caller.save(structuredClone(request));
      if (disposed) return;
      if (draftCase) rememberOpenChecks();
      // A later head can exist by the time our save reply arrives. It is not a
      // baseline we loaded, so it cannot become the next write's CAS token.
      accept(value,value.version!.revision);
      message = `Saved test version ${value.version!.revision}.${value.head_revision !== value.version!.revision ? ' Newer tests exist; load them before saving again.' : ''}`;
      const savedCase = cases.find(test => test.id === draftCase?.id);
      if (!draftCase || !savedCase) return;
      selected = savedCase.id;
      // Saving writes checks in draft order, even when a preceding check was removed.
      savedCase.checks.forEach((check, index) => {
        const draft = draftCase.checks[index];
        if (draft && openChecks.has(draft)) openChecks.add(check);
      });
      if (linkedCheck === 'run_status') return linkedCheck;
      if (linkedCheck && (draftCase.checks.length === 1 || openChecks.has(linkedCheck))) {
        const savedCheck = savedCase.checks[draftCase.checks.indexOf(linkedCheck)];
        if (savedCheck?.kind === 'value') rerunCheck = { caseId: savedCase.id, target: savedCheck };
        return savedCheck;
      }
    }, { checkOnSaveError: linkedCheck });
  };
  const remove = async (): Promise<void> => {
    if (!pendingDelete && !confirm('Delete every saved test version for this recipe? Unsaved test edits will also be discarded.')) return;
    await perform(async () => { pendingDelete ??= { recipe_id: options.recipeId,expected_revision: expectedRevision,request_id: crypto.randomUUID() };
      const value = await options.caller.remove(pendingDelete); if (disposed) return; accept(value); message = 'Saved tests deleted. The recipe was not changed.'; });
  };
  const run = async (fromStep?: StepComparison): Promise<void> => {
    if (!saved.version || dirty || busy || disposed) return;
    const reopenStep = fromStep && stepTarget(fromStep);
    const previousTop = fromStep?.rerun?.row.getBoundingClientRect().top;
    const revision = saved.version.revision, beforeRecipe = recipeEpoch, beforeDraft = draftEpoch;
    const followCheck = !reopenStep && desktopLayout && rerunCheck?.caseId === selected ? rerunCheck : undefined;
    rerunCheck = undefined;
    stepRerun = reopenStep ? { target: reopenStep } : undefined;
    if (!reopenStep) {
      result = undefined;
      stale = false;
    }
    controller = new AbortController();
    const signal = controller.signal;
    let cancel: HTMLButtonElement | null = null;
    await perform(async () => {
      if (desktopLayout) {
        const inline = reopenStep && findStepComparison(reopenStep)?.rerun;
        cancel = inline?.button ?? body.querySelector<HTMLButtonElement>('[data-regression-cancel]');
        if (inline) focusStepRerun(inline, previousTop);
        else if (cancel) focusAndRevealAfterLayout(cancel);
      }
      try {
        const value = await options.caller.run({ recipe_id: options.recipeId, revision, candidate: recipe() }, signal);
        signal.throwIfAborted();
        if (disposed) return;
        result = value;
        stepRerun = undefined;
        stale = beforeRecipe !== recipeEpoch || beforeDraft !== draftEpoch;
        message = stale ? 'Recipe changed since this suite started. Run it again.' : 'Suite finished. Review each case below.';

        if (!followCheck || stale || !desktopLayout || selected !== followCheck.caseId) return;
        const index = savedCheckIndices.get(followCheck.target);
        const test = suiteForResult(value)?.cases.find(test => test.id === followCheck.caseId);
        if (index === undefined || test?.assertions[index]?.kind !== 'value') return;
        const caseResult = value.cases.find(test => test.case_id === followCheck.caseId);
        const working = caseResult?.candidate.assertions.find(check => check.index === index);
        if (!caseResult || !working) return;
        if (working.passed && !value.cases.some(test => test.case_id !== followCheck.caseId && !test.candidate.passed)) return;
        comparisonOrigin = { caseResult, check: { index, target: followCheck.target, showWorkingPass: working.passed } };
        return followCheck.target;
      } catch (cause) {
        if (!reopenStep) stale = false;
        if (signal.aborted) throw new Error(reopenStep ? 'Rerun cancelled.' : 'Test suite cancelled. No passing result was recorded.');
        throw cause;
      } finally {
        controller = undefined;
      }
    }, {
      ownsPendingFocus: followCheck || reopenStep ? () => {
        const active = doc.activeElement;
        if (!active) return false;
        return active === cancel || (reopenStep !== undefined && body.contains(active)
          && active.matches('[data-regression-cancel], [data-regression-inline-cancel]'));
      } : undefined,
      reopenStep,
    });
  };
  root.ontoggle = () => { if (root.open && !loaded && !busy && !dirty) void load(undefined, desktop?.matches); };
  root.onkeydown = event => {
    if (!event.isComposing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault(); if (!busy && (dirty || !saved.version)) void save();
    }
  };
  const canOpenSavedCase = (caseId: string, minimumRevision: number): boolean =>
    !disposed && !busy && !dirty && saved.version?.revision === saved.head_revision
      && saved.head_revision >= minimumRevision && cases.some(test => test.id === caseId);
  const openSavedCase = (caseId: string, minimumRevision: number): void => {
    if (!canOpenSavedCase(caseId, minimumRevision)) return;
    rerunCheck = undefined;
    selected = caseId;
    root.open = true;
    render();
    summary.focus({ preventScroll: true });
    revealResult?.(summary, 'start');
  };
  render();
  desktop?.addEventListener('change', scheduleDesktopLayout);
  resize?.observe(root);
  if (resize) view?.addEventListener('resize', scheduleDesktopLayout);
  return { element: root, load, canOpenSavedCase, openSavedCase,
    setTopbar(value: HTMLElement) {
      if (!resize) return;
      if (topbar !== value) {
        if (topbar) resize.unobserve(topbar);
        topbar = value;
        resize.observe(topbar);
      }
      const nextScrollport = root.closest('[data-recued-webclient-content]') ?? doc.scrollingElement;
      if (scrollport !== nextScrollport) {
        if (scrollport) resize.unobserve(scrollport);
        scrollport = nextScrollport;
        if (scrollport) resize.observe(scrollport);
      }
      scheduleDesktopLayout();
    },
    savedRevision: () => loaded ? saved.head_revision : undefined, hasUnsavedChanges: () => dirty, hasInFlightWork: () => busy,
    recipeChanged() {
      recipeEpoch++;
      if (!result) return;
      syncWorkingStepReturn();
      markStale();
      for (const step of stepComparisons) {
        syncWorkingStepButton(step);
        syncStepRerun(step);
      }
      message = 'Recipe changed since this suite ran. Run it again.';
      const state = body.querySelector<HTMLElement>('[data-regression-status]');
      if (state) {
        setStatusText(state);
        state.setAttribute('data-state', busy ? 'running' : 'stale');
      }
    },
    dispose() {
      disposed = true; generation++; controller?.abort();
      workingStepReturn?.button.remove();
      workingStepReturn = undefined;
      desktop?.removeEventListener('change', scheduleDesktopLayout);
      view?.removeEventListener('resize', scheduleDesktopLayout);
      resize?.disconnect();
      if (layoutFrame !== undefined) view?.cancelAnimationFrame(layoutFrame);
      root.remove();
    } };
};
