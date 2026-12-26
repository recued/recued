import type { RecipeDefinition, VariableDefault } from '@recued/contracts';
import type { ParamDef } from '@recued/transforms';
import { valueEditorRows } from './value-editor.js';

export interface RecipePanelsContext {
  document: Document;
  recipe: RecipeDefinition;
  selectedInput: string | undefined;
  selectInput(name: string): void;
  revealField(target: HTMLElement): void;
  change(recipe: RecipeDefinition, rebuild?: boolean, focusInput?: string): void;
  value(label: string, key: string, value: unknown, schema: ParamDef | undefined,
    change: (value: unknown) => void): HTMLElement;
}
const text = (doc: Document, parent: HTMLElement, tag: string, value: string): HTMLElement => {
  const el = doc.createElement(tag); el.textContent = value; parent.appendChild(el); return el;
};
const button = (doc: Document, label: string, action: () => void): HTMLButtonElement => {
  const el = doc.createElement('button'); el.type = 'button'; el.textContent = label;
  el.className = 'rx-btn rx-btn-secondary rx-btn-sm'; el.addEventListener('click', action); return el;
};
const INPUT_SELECTOR_FIELD = 'variable_input_selector';
const INPUT_SELECTOR_MIN_WIDTH = 720;
const RECIPE_SETTINGS_WIDE_MIN_WIDTH = 760;
const RECIPE_OUTPUT_MAX_ROWS = 25;

/** Full definitions stay lossless: editing one setting never rebuilds a whitelist
 * of recipe fields or silently drops advanced variable/output declarations. */
export const renderRecipeSettings = (context: RecipePanelsContext) => {
  const { document: doc } = context;
  // Each callback reads the current recipe through this context, which the host
  // provides as a getter. Several fields can be edited without a full repaint.
  const section = doc.createElement('details');
  section.className = 'recipe-editor-section recipe-editor-settings';
  section.setAttribute('data-recued-recipe-settings', '');
  const summary = text(doc, section, 'summary', '');
  text(doc, summary, 'span', 'Recipe settings');
  text(doc, summary, 'span', 'What it does, what goes in, what comes out').className = 'recipe-editor-panel-hint';
  const body = doc.createElement('div'); body.className = 'recipe-editor-panel-body'; section.appendChild(body);
  const grid = doc.createElement('div');
  grid.className = 'recipe-editor-field-grid recipe-editor-settings-details';
  body.appendChild(grid);
  const value = (label: string, key: string, current: unknown, schema: ParamDef | undefined,
    change: (next: unknown) => void): void => { grid.appendChild(context.value(label, key, current, schema, change)); };
  value('Description', 'metadata.description', context.recipe.metadata.description, { type: 'string' }, next => {
    context.change({ ...context.recipe, metadata: { ...context.recipe.metadata, description: String(next ?? '') } });
  });
  value('Keep the answer for (seconds)', 'ttl', context.recipe.ttl, { type: 'number', required: true }, next => {
    context.change({ ...context.recipe, ttl: next as number });
  });
  const vars = doc.createElement('div'); vars.className = 'recipe-editor-settings-block';
  const inputsHeader = doc.createElement('div');
  inputsHeader.className = 'recipe-editor-settings-inputs-header';
  text(doc, inputsHeader, 'h3', 'Inputs');
  const picker = doc.createElement('select');
  picker.className = 'recipe-editor-settings-input-select';
  picker.hidden = true;
  picker.setAttribute('aria-label', 'Input to edit');
  picker.setAttribute('data-recued-recipe-editor-field', INPUT_SELECTOR_FIELD);
  inputsHeader.appendChild(picker);
  vars.appendChild(inputsHeader);
  text(doc, vars, 'p', 'Set what these start as. Use JSON to say which are needed, or to offer choices.');
  const inputs = new Map<string, {
    row: HTMLElement;
    control: HTMLElement | undefined;
    option: HTMLOptionElement;
  }>();
  let desktop = false;
  let usePicker = false;
  for (const [name, initial] of Object.entries(context.recipe.variables ?? {})) {
    // A connection and a mail template have their own sections (D-315 §5.2).
    if (initial && typeof initial === 'object' && !Array.isArray(initial)
      && 'type' in initial && (String(initial.type) === 'connection' || String(initial.type) === 'mail_template')) continue;
    const row = doc.createElement('div');
    row.className = 'recipe-editor-variable-row recipe-editor-settings-input-row';
    const field = context.value(name, `variables.${name}`, initial, { type: 'any' }, next => {
      const variables = { ...context.recipe.variables, [name]: (next ?? null) as VariableDefault };
      context.change({ ...context.recipe, variables });
    });
    row.appendChild(field);
    const remove = button(doc, 'Remove', () => {
      const variables = { ...context.recipe.variables }; delete variables[name];
      const names = [...inputs.keys()];
      const index = names.indexOf(name);
      const next = usePicker ? names[index + 1] ?? names[index - 1] : undefined;
      context.change({ ...context.recipe, variables }, true, next);
    });
    remove.setAttribute('aria-label', `Remove variable ${name}`);
    row.appendChild(remove);
    vars.appendChild(row);
    const option = doc.createElement('option');
    option.value = name;
    option.textContent = name;
    picker.appendChild(option);
    inputs.set(name, {
      row,
      control: field.querySelector?.<HTMLElement>('[data-recued-recipe-editor-field]') ?? undefined,
      option,
    });
  }
  let selectedInput = context.selectedInput !== undefined && inputs.has(context.selectedInput)
    ? context.selectedInput : inputs.keys().next().value;
  picker.value = selectedInput ?? '';
  const syncInputRows = (): void => {
    for (const [key, { row }] of inputs) row.hidden = usePicker && key !== selectedInput;
  };
  const selectInput = (key: string): void => {
    if (!inputs.has(key) || key === selectedInput) return;
    selectedInput = key;
    picker.value = key;
    context.selectInput(key);
    syncInputRows();
  };
  picker.addEventListener('change', () => selectInput(picker.value));
  const add = doc.createElement('div'); add.className = 'recipe-editor-variable-row';
  const name = doc.createElement('input'); name.placeholder = 'Input name'; name.setAttribute('aria-label', 'New input name'); name.setAttribute('data-recued-recipe-editor-field', 'variable_new_name');
  const error = doc.createElement('span'); error.setAttribute('role', 'status');
  error.className = 'recipe-editor-field-error';
  add.appendChild(name);
  add.appendChild(button(doc, 'Add input', () => {
    const key = name.value.trim();
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) {
      error.textContent = 'Use letters, numbers and underscores. Start with a letter.'; return;
    }
    if (Object.hasOwn(context.recipe.variables ?? {}, key)) { error.textContent = 'You already have an input with this name.'; return; }
    context.change({ ...context.recipe, variables: { ...context.recipe.variables, [key]: null } }, true);
  }));
  const inputEntry = doc.createElement('div');
  inputEntry.className = 'recipe-editor-settings-input-entry';
  inputEntry.appendChild(add);
  inputEntry.appendChild(error);
  vars.appendChild(inputEntry);
  body.appendChild(vars);

  const run = doc.createElement('div');
  run.className = 'recipe-editor-settings-block recipe-editor-settings-automatic-runs';
  text(doc, run, 'h3', 'Automatic runs');
  const enabled = doc.createElement('input'); enabled.type = 'checkbox'; enabled.checked = context.recipe.auto_run !== undefined;
  enabled.setAttribute('data-recued-recipe-auto-run', ''); enabled.setAttribute('data-recued-recipe-editor-field', 'auto_run_enabled');
  const label = doc.createElement('label'); label.appendChild(enabled); text(doc, label, 'span', 'Run every so often'); run.appendChild(label);
  enabled.addEventListener('change', () => {
    const next = { ...context.recipe };
    if (enabled.checked) next.auto_run = { interval_ms: 60_000 };
    else delete next.auto_run;
    context.change(next, true);
  });
  if (context.recipe.auto_run) {
    for (const [key, labelText, schema] of [
      ['interval_ms', 'Interval (milliseconds)', { type: 'number', required: true }],
      ['dynamic', 'Use the next run time the Recipe works out', { type: 'boolean' }],
      // D-319 — no "switch on at install": nothing runs until the owner
      // switches the Recipe on, with its settings.
    ] as const) {
      const current = context.recipe.auto_run[key] ?? false;
      run.appendChild(context.value(labelText, `auto_run.${key}`, current, schema, next => {
        context.change({ ...context.recipe, auto_run: { ...context.recipe.auto_run!, [key]: next } });
      }));
    }
  }
  if (context.recipe.trigger_steps?.length && !context.recipe.auto_run) {
    text(doc, run, 'p', 'Steps that set things off need this Recipe to run on its own. Turn that on, or remove those steps, before you save.');
  }
  body.appendChild(run);
  const output = doc.createElement('div'); output.className = 'recipe-editor-settings-block';
  const outputHeading = text(doc, output, 'h3', 'Output');
  text(doc, output, 'p', 'Say what this Recipe shows, or sends to somebody else.');
  output.appendChild(context.value('What it gives back (JSON)', 'output', context.recipe.output, { type: 'object', required: true }, next => {
    context.change({ ...context.recipe, output: next as RecipeDefinition['output'] });
  }));
  body.appendChild(output);
  const outputEditor = output.querySelector?.<HTMLTextAreaElement>('textarea');
  let outputLayout: ReturnType<typeof observeRecipeOutputLayout>;

  const selectedControl = (): HTMLElement | undefined =>
    selectedInput === undefined ? undefined : inputs.get(selectedInput)?.control;
  const syncInputLayout = (): HTMLElement | undefined => {
    const next = desktop && inputs.size > 1 && vars.getBoundingClientRect().width >= INPUT_SELECTOR_MIN_WIDTH;
    if (next === usePicker) return undefined;
    const focused = doc.activeElement as HTMLElement | null;
    const focusedInput = focused && [...inputs].find(([, { row }]) => row.contains(focused));
    if (focusedInput) selectInput(focusedInput[0]);
    usePicker = next;
    picker.hidden = !usePicker;
    syncInputRows();
    if (focused === picker && !usePicker) {
      const target = selectedControl() ?? name;
      target.focus({ preventScroll: true });
      return target;
    }
    return focusedInput ? focused ?? undefined : undefined;
  };
  const view = doc.defaultView;
  let inputLayoutFrame: number | undefined;
  const resize = view && typeof ResizeObserver === 'function' && inputs.size > 1
    ? new ResizeObserver(() => {
      // Showing one editor changes the section height.
      inputLayoutFrame ??= view.requestAnimationFrame(() => {
        inputLayoutFrame = undefined;
        const target = syncInputLayout();
        if (target) context.revealField(target);
      });
    })
    : undefined;
  resize?.observe(vars);
  return {
    section,
    observeOutputLayout(topbar: HTMLElement, desktop: MediaQueryList | undefined): void {
      if (outputEditor && desktop) {
        outputLayout = observeRecipeOutputLayout(section, output, outputHeading, outputEditor, topbar, desktop);
      }
    },
    revealOutputField(): boolean {
      return outputLayout?.reveal() ?? false;
    },
    revealInputField(fieldKey: string): HTMLElement | undefined {
      if (fieldKey === INPUT_SELECTOR_FIELD && picker.hidden) return selectedControl() ?? name;
      if (!fieldKey.startsWith('variables.')) return undefined;
      const key = fieldKey.slice('variables.'.length);
      const input = inputs.get(key);
      if (!input) return undefined;
      syncInputLayout();
      selectInput(key);
      return input.control;
    },
    refreshInputErrors(): void {
      for (const [key, { control, option }] of inputs) {
        const label = control?.getAttribute('aria-invalid') === 'true' ? `Error in ${key}` : key;
        if (option.textContent !== label) option.textContent = label;
      }
    },
    placeDesktopControls(nextDesktop: boolean): HTMLElement | undefined {
      desktop = nextDesktop;
      const moveRuns = (run.nextElementSibling === vars) !== desktop;
      const inputParent = desktop ? inputsHeader : vars;
      const moveInputEntry = inputEntry.parentNode !== inputParent;
      if (!moveRuns && !moveInputEntry) return syncInputLayout();

      const focused = doc.activeElement as HTMLElement | null;
      const movedFocus = focused && (
        (moveRuns && run.contains(focused)) || (moveInputEntry && inputEntry.contains(focused))
      ) ? focused : undefined;
      const selection = movedFocus === name
        ? { start: name.selectionStart, end: name.selectionEnd, direction: name.selectionDirection }
        : null;
      if (moveRuns) {
        if (desktop) vars.before(run);
        else vars.after(run);
      }
      if (moveInputEntry) inputParent.appendChild(inputEntry);
      movedFocus?.focus({ preventScroll: true });
      if (selection && selection.start !== null && selection.end !== null) {
        name.setSelectionRange(selection.start, selection.end, selection.direction ?? undefined);
      }
      return syncInputLayout() ?? movedFocus;
    },
    dispose(): void {
      outputLayout?.dispose();
      resize?.disconnect();
      if (inputLayoutFrame !== undefined) view?.cancelAnimationFrame(inputLayoutFrame);
    },
  };
};

export const RECIPE_EDITOR_DESKTOP_MEDIA = '(width > 1100px) and (hover: hover) and (pointer: fine)';
export const RECIPE_EDITOR_SHORT_DESKTOP_MEDIA = `${RECIPE_EDITOR_DESKTOP_MEDIA} and (height < 560px)`;
export const RECIPE_EDITOR_REGRESSION_MIN_WIDTH = 700;
export const RECIPE_EDITOR_RELEASE_MIN_WIDTH = 700;
const RELEASE_FOOTER_PINNED_ATTR = 'data-release-footer-pinned';
const RELEASE_FOOTER_INSET = 8;
const RELEASE_FOOTER_MIN_READING_SPACE = 200;
const RELEASE_FOOTER_FOCUS_GAP = 4;
const RECIPE_OUTLINE_PINNED_ATTR = 'data-recued-recipe-outline-pinned';
const RECIPE_REGRESSION_CASES_PINNED_ATTR = 'data-regression-case-list-pinned';
const RECIPE_REGRESSION_CASE_PICKER_ATTR = 'data-regression-case-picker';
const RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR = 'data-regression-compact-actions';
export const RECIPE_REGRESSION_FAILURE_PICKER_PINNED_ATTR = 'data-regression-failure-picker-pinned';
const RECIPE_REGRESSION_FAILURE_PICKER_GAP = 4;
const RECIPE_REGRESSION_MIN_READING_SPACE = 128;
const RECIPE_EDITOR_SCROLL_GAP = 12;
const RECIPE_OUTLINE_MIN_LIST_HEIGHT = 88;
export const RECIPE_STEPS_TOOLBAR_PINNED_ATTR = 'data-recued-recipe-steps-toolbar-pinned';
export const RECIPE_STEPS_TOOLBAR_GAP = 8;
const RECIPE_STEPS_MIN_EDITING_SPACE = 320;
const RECIPE_EDITOR_FOCUS_GAP = 4;
export const RECIPE_ARGUMENT_EDITOR_SELECTOR = '.recipe-editor-arg-row > textarea';
export const RECIPE_ARGUMENT_HEIGHT_PROPERTY = '--recipe-editor-argument-max-height';
const RECIPE_SAMPLE_HEIGHT_PROPERTY = '--recipe-editor-sample-max-height';
const RECIPE_SAMPLE_COMPACT_ATTR = 'data-recued-recipe-sample-compact';
// The standard editor and the help row above it need about this much reading space.
const RECIPE_SAMPLE_MIN_READING_SPACE = 240;
const singleLineValueControl = ':is(input[type="text"], select)[data-recued-recipe-editor-field]';
const valueWithReference = `.recipe-editor-value:has(> ${singleLineValueControl}):has(> .recipe-editor-reference-picker)`;
const releaseBodyWithRestore = '[data-recipe-release] > .recipe-editor-panel-body:has(> .recipe-editor-release-restore)';

const recipeTopbarClearance = (view: Window, topbar: HTMLElement): number => {
  const topbarInset = Number.parseFloat(view.getComputedStyle(topbar).top) || 0;
  return topbarInset + topbar.getBoundingClientRect().height;
};

const revealRecipeControl = (
  scrollport: Element, bounds: DOMRect, visibleTop: number, visibleBottom: number,
): void => {
  if (visibleBottom <= visibleTop) return;
  if (bounds.top < visibleTop || bounds.height > visibleBottom - visibleTop) {
    scrollport.scrollTop += bounds.top - visibleTop;
  } else if (bounds.bottom > visibleBottom) {
    scrollport.scrollTop += bounds.bottom - visibleBottom;
  }
};

export const revealRecipeEditorControl = (
  control: Element, topbar: HTMLElement | undefined, pinnedToolbar?: HTMLElement,
): void => {
  const doc = control.ownerDocument;
  const view = doc.defaultView;
  const scrollport = control.closest('[data-recued-webclient-content]') ?? doc.scrollingElement;
  if (!view || !scrollport) return;
  const port = scrollport === doc.scrollingElement ? undefined : scrollport.getBoundingClientRect();
  const top = Math.max(port?.top ?? 0, topbar?.getBoundingClientRect().bottom ?? 0,
    pinnedToolbar?.getBoundingClientRect().bottom ?? 0) + RECIPE_EDITOR_FOCUS_GAP;
  const bottom = Math.min(view.innerHeight, port?.bottom ?? view.innerHeight) - RECIPE_EDITOR_FOCUS_GAP;
  revealRecipeControl(scrollport, control.getBoundingClientRect(), top, bottom);
};

interface RecipeSaveReviewLayout {
  block: HTMLElement;
  details: HTMLElement;
  actions: HTMLElement;
  topbar: HTMLElement;
}

export const observeRecipeSaveReviewLayout = (
  { block, details, actions, topbar }: RecipeSaveReviewLayout, desktop: MediaQueryList | undefined,
): (() => void) | undefined => {
  if (!desktop || typeof ResizeObserver !== 'function') return undefined;
  const doc = block.ownerDocument;
  const view = doc?.defaultView;
  const scrollport = block.closest?.('[data-recued-webclient-content]') ?? doc?.scrollingElement;
  if (!view || !scrollport) return undefined;

  const update = (): void => {
    let detailsHeight = 0;
    if (desktop.matches && block.getBoundingClientRect().width >= 800) {
      const visibleBottom = scrollport === doc.scrollingElement
        ? view.innerHeight
        : Math.min(view.innerHeight, scrollport.getBoundingClientRect().bottom);
      const bounds = details.getBoundingClientRect();
      const actionSpace = actions.getBoundingClientRect().bottom - bounds.bottom;
      // Measure the full text even when the details are already capped.
      const naturalActionBottom = bounds.top + details.scrollHeight + actionSpace;
      if (naturalActionBottom > visibleBottom - 2) {
        detailsHeight = Math.floor(visibleBottom - bounds.top - actionSpace - RECIPE_EDITOR_SCROLL_GAP);
      }
    }
    const scrollable = detailsHeight >= 64;
    const height = scrollable ? `${detailsHeight}px` : '';
    if (details.style.maxBlockSize !== height) details.style.maxBlockSize = height;
    if (scrollable === details.hasAttribute('tabindex')) return;
    if (scrollable) {
      details.tabIndex = 0;
      details.setAttribute('role', 'region');
      details.setAttribute('aria-label', 'Webhook review details');
    } else {
      const hadFocus = doc.activeElement === details;
      details.removeAttribute('tabindex');
      details.removeAttribute('role');
      details.removeAttribute('aria-label');
      if (hadFocus) block.focus({ preventScroll: true });
    }
  };

  let frame: number | undefined;
  const schedule = (): void => {
    frame ??= view.requestAnimationFrame(() => {
      frame = undefined;
      update();
    });
  };
  const observer = new ResizeObserver(schedule);
  for (const element of [topbar, scrollport, details, actions]) observer.observe(element);
  desktop.addEventListener('change', schedule);
  update();
  return () => {
    observer.disconnect();
    desktop.removeEventListener('change', schedule);
    if (frame !== undefined) view.cancelAnimationFrame(frame);
  };
};

const observeRecipeOutputLayout = (
  section: HTMLDetailsElement, output: HTMLElement, heading: HTMLElement, editor: HTMLTextAreaElement,
  topbar: HTMLElement, desktop: MediaQueryList,
) => {
  const doc = section.ownerDocument;
  const view = doc.defaultView;
  const scrollport = section.closest('[data-recued-webclient-content]') ?? doc.scrollingElement;
  if (!view || !scrollport || typeof ResizeObserver !== 'function') return undefined;

  const initialRows = editor.rows;
  const update = (): boolean => {
    const outputBounds = desktop.matches && section.open ? output.getBoundingClientRect() : undefined;
    const wide = outputBounds !== undefined && outputBounds.width >= RECIPE_SETTINGS_WIDE_MIN_WIDTH;
    let rows = initialRows;
    if (wide) {
      const editorBounds = editor.getBoundingClientRect();
      const styles = view.getComputedStyle(editor);
      const lineHeight = Number.parseFloat(styles.lineHeight);
      if (lineHeight > 0) {
        // Budget for the heading, label and any validation message when Output
        // is aligned below the sticky toolbar, regardless of current scroll.
        const aroundEditor = editorBounds.top - heading.getBoundingClientRect().top
          + outputBounds.bottom - editorBounds.bottom;
        const editorChrome = editor.offsetHeight - editor.clientHeight
          + Number.parseFloat(styles.paddingTop) + Number.parseFloat(styles.paddingBottom);
        const available = scrollport.clientHeight - recipeTopbarClearance(view, topbar)
          - 2 * RECIPE_EDITOR_SCROLL_GAP - aroundEditor - editorChrome;
        rows = valueEditorRows(editor.value, Math.min(RECIPE_OUTPUT_MAX_ROWS, Math.floor(available / lineHeight)));
      }
    }
    // Rows set the intrinsic height. The browser's manual resize still wins.
    if (editor.rows !== rows) editor.rows = rows;
    return wide;
  };

  let frame: number | undefined;
  const schedule = (): void => {
    frame ??= view.requestAnimationFrame(() => {
      frame = undefined;
      update();
    });
  };
  const observer = new ResizeObserver(schedule);
  for (const element of [output, topbar, scrollport]) observer.observe(element);
  section.addEventListener('toggle', schedule);
  editor.addEventListener('input', schedule);
  desktop.addEventListener('change', schedule);
  update();
  return {
    reveal(): boolean {
      if (!update()) return false;
      scrollBelowRecipeEditorTopbar(topbar, heading, 'start');
      return true;
    },
    dispose(): void {
      observer.disconnect();
      section.removeEventListener('toggle', schedule);
      editor.removeEventListener('input', schedule);
      desktop.removeEventListener('change', schedule);
      if (frame !== undefined) view.cancelAnimationFrame(frame);
    },
  };
};

export const scrollBelowRecipeEditorTopbar = (
  topbar: HTMLElement | undefined,
  target: HTMLElement,
  block: 'start' | 'nearest',
  additionalClearance = 0,
): void => {
  const view = target.ownerDocument.defaultView;
  const previousMargin = target.style.scrollMarginBlockStart;
  if (topbar && view?.getComputedStyle(topbar).position === 'sticky') {
    const clearance = recipeTopbarClearance(view, topbar) + RECIPE_EDITOR_SCROLL_GAP + additionalClearance;
    target.style.scrollMarginBlockStart = `${clearance}px`;
  }
  target.scrollIntoView({ block, inline: 'nearest' });
  target.style.scrollMarginBlockStart = previousMargin;
};

interface RecipeSampleLayout {
  section: HTMLElement;
  setup: HTMLElement;
  editor: HTMLTextAreaElement;
  actions: HTMLElement;
  payloads: ReadonlyMap<HTMLElement, string>;
  topbar: HTMLElement;
}

export const observeRecipeSampleLayout = (
  { section, setup, editor, actions, payloads, topbar }: RecipeSampleLayout,
  desktop: MediaQueryList | undefined, shortDesktop: MediaQueryList | undefined,
): (() => void) | undefined => {
  if (!desktop || !shortDesktop || typeof ResizeObserver !== 'function') return undefined;
  const doc = setup.ownerDocument;
  const view = doc.defaultView;
  const scrollport = setup.closest('[data-recued-webclient-content]') ?? doc.scrollingElement;
  if (!view || !scrollport) return undefined;

  const viewportBounds = () => {
    const port = scrollport === doc.scrollingElement ? undefined : scrollport.getBoundingClientRect();
    return {
      top: port?.top ?? 0,
      bottom: Math.min(view.innerHeight, port?.bottom ?? view.innerHeight),
      width: scrollport.clientWidth,
    };
  };
  const focusedTarget = (): Element | null => {
    const control = doc.activeElement;
    if (!control) return null;
    if (control === editor || actions.contains(control)) return control;
    if (!shortDesktop.matches || !section.contains(control)) return null;
    if (payloads.has(control as HTMLElement)) return control.closest('.recipe-editor-test-values');
    return control.matches('[data-recued-recipe-test-step], .recipe-editor-test-step-action') ? control : null;
  };
  let focusFrame: number | undefined;
  const revealFocused = (): void => {
    if (!desktop.matches || focusFrame !== undefined || !focusedTarget()) return;
    // Account for the browser's focus scroll before clearing the sticky toolbar.
    focusFrame = view.requestAnimationFrame(() => {
      focusFrame = undefined;
      const focused = focusedTarget();
      if (!desktop.matches || !focused) return;
      revealRecipeEditorControl(focused, topbar);
    });
  };
  const onFocus = (): void => {
    if (shortDesktop.matches) revealFocused();
  };
  const updatePayloadTabStop = (payload: HTMLElement, label: string, keepFocus = true): void => {
    const hasTabStop = payload.hasAttribute('tabindex');
    if (shortDesktop.matches && payload.clientHeight > 0 && payload.scrollHeight > payload.clientHeight) {
      if (payload.tabIndex === 0) return;
      payload.tabIndex = 0;
      payload.setAttribute('role', 'region');
      payload.setAttribute('aria-label', label);
    } else if (hasTabStop && (!keepFocus || payload !== doc.activeElement)) {
      payload.removeAttribute('tabindex');
      payload.removeAttribute('role');
      payload.removeAttribute('aria-label');
    }
  };
  const onFocusOut = (event: FocusEvent): void => {
    const payload = event.target as HTMLElement;
    const label = payloads.get(payload);
    if (label !== undefined) updatePayloadTabStop(payload, label, false);
  };

  let previous: { bottom: number; width: number; height: number | undefined } | undefined;
  const update = (): void => {
    const viewport = viewportBounds();
    const height = shortDesktop.matches
      ? Math.max(0, Math.floor(viewport.bottom - viewport.top - recipeTopbarClearance(view, topbar)
        - 2 * RECIPE_EDITOR_FOCUS_GAP))
      : undefined;
    const old = previous;
    previous = { bottom: viewport.bottom, width: viewport.width, height };
    const wasCompact = setup.hasAttribute(RECIPE_SAMPLE_COMPACT_ATTR);
    const compact = height !== undefined && height < RECIPE_SAMPLE_MIN_READING_SPACE;
    if (compact !== wasCompact) setup.toggleAttribute(RECIPE_SAMPLE_COMPACT_ATTR, compact);
    if (height !== old?.height) {
      if (height === undefined) section.style.removeProperty(RECIPE_SAMPLE_HEIGHT_PROPERTY);
      else section.style.setProperty(RECIPE_SAMPLE_HEIGHT_PROPERTY, `${height}px`);
    }
    if (!old || (height === undefined && !wasCompact)
      || (height === old.height && viewport.bottom === old.bottom && viewport.width === old.width)) return;
    const focused = focusedTarget();
    if (focused) {
      // A resize can clip a control the user was editing. Leave scrolled-away controls alone.
      const bounds = focused.getBoundingClientRect();
      if (bounds.bottom > viewport.top && bounds.top < Math.max(viewport.bottom, old.bottom)) revealFocused();
    }
  };

  const updateDesktopLayout = (): void => {
    update();
    for (const [payload, label] of payloads) updatePayloadTabStop(payload, label);
  };
  const observer = new ResizeObserver(entries => {
    if (entries.some(({ target }) => target === scrollport || target === topbar)) update();
    for (const { target } of entries) {
      const payload = target as HTMLElement;
      const label = payloads.get(payload);
      if (label !== undefined) updatePayloadTabStop(payload, label);
    }
  });
  observer.observe(scrollport);
  observer.observe(topbar);
  for (const payload of payloads.keys()) observer.observe(payload);
  view.addEventListener('resize', update);
  shortDesktop.addEventListener('change', updateDesktopLayout);
  section.addEventListener('focusin', onFocus);
  section.addEventListener('focusout', onFocusOut);
  updateDesktopLayout();
  return () => {
    observer.disconnect();
    view.removeEventListener('resize', update);
    shortDesktop.removeEventListener('change', updateDesktopLayout);
    section.removeEventListener('focusin', onFocus);
    section.removeEventListener('focusout', onFocusOut);
    if (focusFrame !== undefined) view.cancelAnimationFrame(focusFrame);
  };
};

export const syncRecipeRegressionFailurePicker = (
  picker: HTMLLabelElement, topbar: HTMLElement, scrollport: Element,
): void => {
  const doc = picker.ownerDocument;
  const view = doc.defaultView;
  if (!view) return;
  const wasPinned = picker.hasAttribute(RECIPE_REGRESSION_FAILURE_PICKER_PINNED_ATTR);
  const inset = recipeTopbarClearance(view, topbar) + RECIPE_REGRESSION_FAILURE_PICKER_GAP;
  const height = picker.offsetHeight;
  const readingSpace = scrollport.clientHeight - inset - height - RECIPE_REGRESSION_FAILURE_PICKER_GAP;
  const pinned = height > 0 && readingSpace >= RECIPE_REGRESSION_MIN_READING_SPACE;
  picker.toggleAttribute(RECIPE_REGRESSION_FAILURE_PICKER_PINNED_ATTR, pinned);
  if (pinned) picker.style.setProperty('--recipe-editor-failure-picker-top', `${inset}px`);
  else picker.style.removeProperty('--recipe-editor-failure-picker-top');

  const focused = doc.activeElement as HTMLElement | null;
  if (wasPinned && !pinned && !picker.hidden && focused && picker.contains(focused)) {
    scrollBelowRecipeEditorTopbar(topbar, focused, 'nearest');
  }
};

export interface RecipeRegressionCaseListLayout {
  list: HTMLElement;
  actions: HTMLElement;
  buttonGroup: HTMLElement;
  entries: HTMLElement;
  pickerLabel: HTMLElement;
  picker: HTMLSelectElement;
}

export const syncRecipeRegressionCaseList = (
  { list, actions, buttonGroup, entries, pickerLabel, picker }: RecipeRegressionCaseListLayout,
  topbar: HTMLElement, scrollport: Element, wide: boolean,
): void => {
  const view = list.ownerDocument.defaultView;
  const wasPinned = list.hasAttribute(RECIPE_REGRESSION_CASES_PINNED_ATTR);
  // Measure the normal actions first so they can return when there is room.
  list.removeAttribute(RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR);
  let inset = 0;
  let available = 0;
  let showPicker = false;
  if (wide && view) {
    inset = recipeTopbarClearance(view, topbar) + RECIPE_EDITOR_SCROLL_GAP;
    available = scrollport.clientHeight - inset - RECIPE_EDITOR_SCROLL_GAP;
    // The entries retain their natural width and height inside the clipped group.
    const entryHeight = entries.getBoundingClientRect().height;
    const gap = Number.parseFloat(view.getComputedStyle(list).rowGap) || 0;
    const fullHeight = actions.getBoundingClientRect().height + gap + entryHeight;
    showPicker = entryHeight > 0 && fullHeight > available;
  }
  const focused = list.ownerDocument.activeElement as HTMLElement | null;
  let nextFocus: HTMLButtonElement | HTMLSelectElement | null = null;
  if (showPicker !== !pickerLabel.hidden) {
    if (showPicker && focused && buttonGroup.contains(focused)) nextFocus = picker;
    if (!showPicker && focused === picker) nextFocus = entries.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    pickerLabel.hidden = !showPicker;
    buttonGroup.inert = showPicker;
    list.toggleAttribute(RECIPE_REGRESSION_CASE_PICKER_ATTR, showPicker);
  }

  let height = list.getBoundingClientRect().height;
  if (showPicker && height > available) {
    list.setAttribute(RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR, '');
    height = list.getBoundingClientRect().height;
  }
  const pinned = wide && height > 0 && height <= available;
  list.toggleAttribute(RECIPE_REGRESSION_CASES_PINNED_ATTR, pinned);
  if (pinned) list.style.setProperty('--recipe-editor-case-list-top', `${inset}px`);
  else list.style.removeProperty('--recipe-editor-case-list-top');

  if (nextFocus && !nextFocus.disabled) nextFocus.focus({ preventScroll: true });
  const active = list.ownerDocument.activeElement as HTMLElement | null;
  if ((nextFocus || wasPinned !== pinned) && active && list.contains(active)) {
    const previousMargin = active.style.scrollMarginBlockEnd;
    active.style.scrollMarginBlockEnd = `${RECIPE_EDITOR_SCROLL_GAP}px`;
    scrollBelowRecipeEditorTopbar(topbar, active, 'nearest');
    active.style.scrollMarginBlockEnd = previousMargin;
  }
};

export const revealRecipeOutlineSection = (topbar: HTMLElement, section: HTMLElement): void => {
  const heading = section.querySelector<HTMLElement>('summary, h2');
  if (heading) {
    if (heading.tagName !== 'SUMMARY') heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }

  const view = section.ownerDocument?.defaultView;
  if (!heading || !view?.matchMedia?.(RECIPE_EDITOR_DESKTOP_MEDIA).matches) {
    section.scrollIntoView({ block: 'center' });
    return;
  }

  // Centering an entire open section can leave its focused heading above the viewport.
  scrollBelowRecipeEditorTopbar(topbar, heading, 'start');
};

export const createRecipeTestMenu = (
  doc: Document, outline: HTMLElement, disclosure: HTMLDetailsElement, sample: HTMLButtonElement,
  choices: readonly HTMLButtonElement[], desktop: MediaQueryList | undefined, findStep: HTMLButtonElement,
) => {
  const view = doc.defaultView;
  if (!view || !desktop || choices.length < 2) return undefined;
  const element = doc.createElement('div');
  const trigger = doc.createElement('button');
  if (typeof element.showPopover !== 'function' || !('popoverTargetElement' in trigger)) return undefined;
  const outlineSlot = doc.createElement('span');
  outlineSlot.setAttribute('aria-hidden', 'true');
  let inHeader = false;

  element.className = 'recipe-editor-test-menu';
  element.setAttribute('popover', 'auto');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Tests & releases');
  trigger.type = 'button';
  trigger.textContent = 'Tests & releases';
  trigger.className = sample.className;
  trigger.popoverTargetElement = element;
  for (const choice of choices) {
    choice.addEventListener('click', () => element.hidePopover(), { capture: true });
    element.appendChild(choice);
  }
  const isOpen = (): boolean => element.matches(':popover-open');
  const position = (): void => {
    if (!isOpen()) return;
    const { width, height } = element.getBoundingClientRect();
    const box = trigger.getBoundingClientRect();
    let left = outline.getBoundingClientRect().right + 8;
    let top = box.top;
    if (inHeader) {
      const fitsBelow = box.bottom + 8 + height <= view.innerHeight - 12;
      left = fitsBelow ? box.right - width : box.left - width - 8;
      if (fitsBelow) top = box.bottom + 8;
    }
    element.style.left = Math.max(12, Math.min(left, view.innerWidth - width - 12)) + 'px';
    element.style.top = Math.max(12, Math.min(top, view.innerHeight - height - 12)) + 'px';
  };
  element.addEventListener('toggle', () => {
    if (!isOpen()) return;
    position();
    if (doc.activeElement === trigger || element.contains(doc.activeElement)) {
      choices[0]?.focus({ preventScroll: true });
    }
  });
  disclosure.addEventListener('toggle', () => {
    if (!disclosure.open && !inHeader && isOpen()) element.hidePopover();
  });
  const update = (showInHeader = inHeader): void => {
    const wide = desktop.matches;
    const nextInHeader = wide && showInHeader;
    const wasInHeader = inHeader;
    const moving = nextInHeader !== wasInHeader;
    const active = doc.activeElement;
    const restoreFocus = (moving || sample.hidden !== wide)
      && (active === sample || active === trigger || element.contains(active));
    if ((moving || !wide) && isOpen()) element.hidePopover();
    sample.hidden = wide;
    trigger.hidden = !wide;
    if (moving) {
      if (nextInHeader) {
        // Keep the rail's measured height stable while the menu is in the header.
        outlineSlot.style.height = `${trigger.getBoundingClientRect().height}px`;
        trigger.before(outlineSlot);
        findStep.after(trigger, element);
      } else {
        outlineSlot.before(trigger, element);
        outlineSlot.remove();
      }
      inHeader = nextInHeader;
    }
    if (restoreFocus) {
      const launcher = wide ? trigger : sample;
      const target = inHeader || disclosure.open ? launcher : disclosure.querySelector<HTMLElement>(':scope > summary');
      target?.focus({ preventScroll: true });
      if (wasInHeader && !inHeader) target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };
  update();
  return { element, trigger, position, update };
};

interface RecipeOutlineLayout {
  nav: HTMLElement;
  topbar: HTMLElement;
  disclosure: HTMLDetailsElement;
  summary: HTMLElement;
  controls: HTMLElement;
  list: HTMLElement;
  showHeaderShortcuts(visible: boolean): void;
}

export const observeRecipeOutlineLayout = ({
  nav, topbar, disclosure, summary, controls, list, showHeaderShortcuts,
}: RecipeOutlineLayout): { update(): void; dispose(): void } | undefined => {
  const doc = nav.ownerDocument;
  const view = doc?.defaultView;
  const desktop = view?.matchMedia?.(RECIPE_EDITOR_DESKTOP_MEDIA);
  const scrollport = nav.closest?.('[data-recued-webclient-content]') ?? doc?.scrollingElement;
  if (!view || !desktop || !scrollport || typeof ResizeObserver !== 'function') return undefined;

  const update = (): void => {
    const wasPinned = nav.hasAttribute(RECIPE_OUTLINE_PINNED_ATTR);
    let pinned = false;
    if (desktop.matches) {
      const inset = recipeTopbarClearance(view, topbar) + RECIPE_EDITOR_SCROLL_GAP;
      // Only the step list shrinks. The remaining height includes the search,
      // shortcuts and count even when their text wraps.
      const listHeight = disclosure.open ? list.getBoundingClientRect().height : 0;
      const fixedHeight = nav.getBoundingClientRect().height - listHeight;
      const available = scrollport.clientHeight - inset - RECIPE_EDITOR_SCROLL_GAP - fixedHeight;
      const minimum = disclosure.open ? Math.min(list.scrollHeight, RECIPE_OUTLINE_MIN_LIST_HEIGHT) : 0;
      pinned = available >= minimum;
      if (pinned) {
        nav.style.setProperty('--recipe-editor-outline-top', `${inset}px`);
        nav.style.setProperty('--recipe-editor-outline-list-height', `${available}px`);
      }
    }
    nav.toggleAttribute(RECIPE_OUTLINE_PINNED_ATTR, pinned);
    showHeaderShortcuts(desktop.matches && !pinned);
    const focused = doc.activeElement;
    if (wasPinned !== pinned && focused && nav.contains(focused)) {
      focused.scrollIntoView({ block: 'nearest' });
    }
  };
  // Moving shortcuts between the outline and header can resize both observed elements.
  let frame: number | undefined;
  const observer = new ResizeObserver(() => {
    frame ??= view.requestAnimationFrame(() => {
      frame = undefined;
      update();
    });
  });
  for (const element of [topbar, scrollport, summary, controls]) observer.observe(element);
  desktop.addEventListener('change', update);
  disclosure.addEventListener('toggle', update);
  update();
  return {
    update,
    dispose() {
      observer.disconnect();
      desktop.removeEventListener('change', update);
      disclosure.removeEventListener('toggle', update);
      if (frame !== undefined) view.cancelAnimationFrame(frame);
    },
  };
};

export const observeRecipeStepsToolbar = (
  section: HTMLElement, toolbar: HTMLElement, topbar: HTMLElement,
  inlineAdd: HTMLButtonElement | undefined, addShortcut: HTMLButtonElement,
  updateStepContext: () => void,
): { revealFocused: () => void; scheduleShortcuts: () => void; dispose: () => void } | undefined => {
  const doc = section.ownerDocument;
  const view = doc?.defaultView;
  const desktop = view?.matchMedia?.(RECIPE_EDITOR_DESKTOP_MEDIA);
  const tallViewport = view?.matchMedia?.('(min-height: 560px)');
  const scrollport = section.closest?.('[data-recued-webclient-content]') ?? doc?.scrollingElement;
  if (!view || !desktop || !tallViewport || !scrollport || typeof ResizeObserver !== 'function') return undefined;

  const stepContent = section.parentElement ?? section;
  const canReveal = (field: Element | null): field is Element => field !== null && (
    section.contains(field) || (field.matches(RECIPE_ARGUMENT_EDITOR_SELECTOR) && stepContent.contains(field))
  );
  let pinned = false;
  let shortcutFrame: number | undefined;
  const scheduleShortcuts = (): void => {
    if (!inlineAdd || shortcutFrame !== undefined) return;
    if (!desktop.matches) {
      addShortcut.hidden = false;
      return;
    }
    shortcutFrame = view.requestAnimationFrame(() => {
      shortcutFrame = undefined;
      const shortcutFocused = doc.activeElement === addShortcut;
      const workspace = scrollport.getBoundingClientRect();
      const bounds = inlineAdd.getBoundingClientRect();
      const inlineVisible = bounds.top >= Math.max(workspace.top, topbar.getBoundingClientRect().bottom)
        && bounds.bottom <= Math.min(workspace.bottom, view.innerHeight);
      // The height cutoff controls pinning. Even a tall desktop can have setup above the toolbar.
      addShortcut.hidden = desktop.matches && !shortcutFocused && inlineVisible;
      updateStepContext();
    });
  };
  let focusFrame: number | undefined;
  const revealFocused = (): void => {
    if (!desktop.matches || focusFrame !== undefined || !canReveal(doc.activeElement)) return;
    // Focus and scrollIntoView both run during step navigation and repaint.
    // Measure once the browser has finished placing the focused control.
    focusFrame = view.requestAnimationFrame(() => {
      focusFrame = undefined;
      const focused = doc.activeElement;
      if (!desktop.matches || !canReveal(focused)) return;
      const topbarBottom = topbar.getBoundingClientRect().bottom;
      const toolbarBottom = pinned && section.contains(focused) && !toolbar.contains(focused)
        ? toolbar.getBoundingClientRect().bottom : topbarBottom;
      const visibleTop = Math.max(topbarBottom, toolbarBottom) + RECIPE_EDITOR_FOCUS_GAP;
      const bottomGap = focused.matches(RECIPE_ARGUMENT_EDITOR_SELECTOR) ? RECIPE_EDITOR_FOCUS_GAP : 0;
      const visibleBottom = Math.min(view.innerHeight, scrollport.getBoundingClientRect().bottom) - bottomGap;
      revealRecipeControl(scrollport, focused.getBoundingClientRect(), visibleTop, visibleBottom);
    });
  };
  let previousViewportBottom = Math.min(view.innerHeight, scrollport.getBoundingClientRect().bottom);
  const update = (): void => {
    const wasPinned = pinned;
    const topbarClearance = recipeTopbarClearance(view, topbar);
    const inset = topbarClearance + RECIPE_STEPS_TOOLBAR_GAP;
    const viewport = scrollport.getBoundingClientRect();
    const visibleBottom = Math.min(view.innerHeight, viewport.bottom);
    const oldBottom = previousViewportBottom;
    previousViewportBottom = visibleBottom;
    pinned = desktop.matches && tallViewport.matches
      && scrollport.clientHeight - inset - toolbar.offsetHeight >= RECIPE_STEPS_MIN_EDITING_SPACE;
    if (pinned) toolbar.style.setProperty('--recipe-editor-steps-toolbar-top', `${inset}px`);
    toolbar.toggleAttribute(RECIPE_STEPS_TOOLBAR_PINNED_ATTR, pinned);
    if (desktop.matches) {
      const available = Math.floor(visibleBottom - viewport.top - topbarClearance - 2 * RECIPE_EDITOR_FOCUS_GAP);
      stepContent.style.setProperty(RECIPE_ARGUMENT_HEIGHT_PROPERTY, `${Math.max(0, available)}px`);
      if (pinned) {
        const belowToolbar = available - RECIPE_STEPS_TOOLBAR_GAP - toolbar.offsetHeight;
        section.style.setProperty(RECIPE_ARGUMENT_HEIGHT_PROPERTY, `${Math.max(0, belowToolbar)}px`);
      } else if (stepContent !== section) {
        section.style.removeProperty(RECIPE_ARGUMENT_HEIGHT_PROPERTY);
      }
    }
    scheduleShortcuts();
    const focused = doc.activeElement as HTMLElement | null;
    if (!canReveal(focused)) return;
    if (wasPinned && !pinned && toolbar.contains(focused)) {
      scrollBelowRecipeEditorTopbar(topbar, focused, 'nearest');
    } else if (desktop.matches) {
      // A resize can cover a field the user is editing. Leave a field that
      // was already scrolled away alone until the user focuses it again.
      const bounds = focused.getBoundingClientRect();
      const bottom = focused.matches(RECIPE_ARGUMENT_EDITOR_SELECTOR)
        ? Math.max(visibleBottom, oldBottom) : visibleBottom;
      if (bounds.bottom > viewport.top && bounds.top < bottom) revealFocused();
    }
  };
  let layoutFrame: number | undefined;
  const observer = new ResizeObserver(() => {
    layoutFrame ??= view.requestAnimationFrame(() => {
      layoutFrame = undefined;
      update();
    });
  });
  for (const element of [toolbar, topbar, scrollport]) observer.observe(element);
  if (section.parentElement) observer.observe(section.parentElement);
  desktop.addEventListener('change', update);
  tallViewport.addEventListener('change', update);
  stepContent.addEventListener('focusin', revealFocused);
  scrollport.addEventListener('scroll', scheduleShortcuts, { passive: true });
  addShortcut.addEventListener('focusout', scheduleShortcuts);
  update();
  return {
    revealFocused,
    scheduleShortcuts,
    dispose() {
      observer.disconnect();
      desktop.removeEventListener('change', update);
      tallViewport.removeEventListener('change', update);
      stepContent.removeEventListener('focusin', revealFocused);
      scrollport.removeEventListener('scroll', scheduleShortcuts);
      addShortcut.removeEventListener('focusout', scheduleShortcuts);
      if (shortcutFrame !== undefined) view.cancelAnimationFrame(shortcutFrame);
      if (focusFrame !== undefined) view.cancelAnimationFrame(focusFrame);
      if (layoutFrame !== undefined) view.cancelAnimationFrame(layoutFrame);
    },
  };
};

interface RecipeReleaseFooterLayout {
  section: HTMLElement;
  footer: HTMLElement;
  action: HTMLButtonElement;
  topbar: HTMLElement;
}

export const observeRecipeReleaseFooter = ({
  section, footer, action, topbar,
}: RecipeReleaseFooterLayout): (() => void) | undefined => {
  const doc = section.ownerDocument;
  const view = doc.defaultView;
  const desktop = view?.matchMedia?.(RECIPE_EDITOR_DESKTOP_MEDIA);
  const scrollport = section.closest('[data-recued-webclient-content]') ?? doc.scrollingElement;
  if (!view || !desktop || !scrollport || typeof ResizeObserver !== 'function') return undefined;

  const setPinned = (pinned: boolean): void => {
    footer.toggleAttribute(RELEASE_FOOTER_PINNED_ATTR, pinned);
    for (const name of ['rx-btn', 'rx-btn-secondary', 'rx-btn-sm']) action.classList.toggle(name, pinned);
  };
  let focusFrame: number | undefined;
  const revealFocused = (): void => {
    if (focusFrame !== undefined || !footer.hasAttribute(RELEASE_FOOTER_PINNED_ATTR)) return;
    focusFrame = view.requestAnimationFrame(() => {
      focusFrame = undefined;
      const focused = doc.activeElement;
      if (!focused || !section.contains(focused) || footer.contains(focused)
        || !footer.hasAttribute(RELEASE_FOOTER_PINNED_ATTR)) return;
      const visibleTop = topbar.getBoundingClientRect().bottom + RELEASE_FOOTER_FOCUS_GAP;
      const visibleBottom = footer.getBoundingClientRect().top - RELEASE_FOOTER_FOCUS_GAP;
      if (visibleBottom <= visibleTop) return;
      const bounds = focused.getBoundingClientRect();
      if (bounds.top < visibleTop || bounds.height > visibleBottom - visibleTop) {
        scrollport.scrollTop += bounds.top - visibleTop;
      } else if (bounds.bottom > visibleBottom) {
        scrollport.scrollTop += bounds.bottom - visibleBottom;
      }
    });
  };
  const update = (): void => {
    const wasPinned = footer.hasAttribute(RELEASE_FOOTER_PINNED_ATTR);
    const wide = desktop.matches && section.clientWidth >= RECIPE_EDITOR_RELEASE_MIN_WIDTH;
    // Read the footer with its desktop styling so wrapped status text counts toward its height.
    setPinned(wide);
    if (wide) {
      const inset = Number.parseFloat(view.getComputedStyle(topbar).top) || 0;
      const height = footer.offsetHeight;
      const readingSpace = scrollport.clientHeight - inset - topbar.offsetHeight - height - RELEASE_FOOTER_INSET;
      setPinned(height > 0 && readingSpace >= RELEASE_FOOTER_MIN_READING_SPACE);
    }
    if (wasPinned !== footer.hasAttribute(RELEASE_FOOTER_PINNED_ATTR) && doc.activeElement === action) {
      const previousMargin = action.style.scrollMarginBlockEnd;
      action.style.scrollMarginBlockEnd = `${RELEASE_FOOTER_INSET}px`;
      scrollBelowRecipeEditorTopbar(topbar, action, 'nearest');
      action.style.scrollMarginBlockEnd = previousMargin;
    }
    revealFocused();
  };
  const observer = new ResizeObserver(update);
  for (const element of [section, scrollport, topbar]) observer.observe(element);
  desktop.addEventListener('change', update);
  section.addEventListener('focusin', revealFocused);
  update();
  return () => {
    observer.disconnect();
    desktop.removeEventListener('change', update);
    section.removeEventListener('focusin', revealFocused);
    if (focusFrame !== undefined) view.cancelAnimationFrame(focusFrame);
  };
};

export const EDITOR_WORKBENCH_STYLES = `
[data-recued-recipe-editor-route] .recipe-editor-step-actions { flex-wrap: wrap; }
[data-recued-recipe-editor-route] .recipe-editor-topbar { margin-bottom: 20px; }
[data-recued-recipe-editor-route] .recipe-editor-section { margin-top: 16px; padding: 16px; }
[data-recued-recipe-editor-route] .recipe-editor-hint { color: var(--fg-muted); font-size: 12px; }
.recipe-editor-workspace { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 16px; align-items: start; }
.recipe-editor-workspace > * { min-width: 0; }
[data-recued-recipe-editor-route] .recipe-editor-workspace > div > :first-child { margin-top: 0; }
.recipe-editor-outline { position: sticky; top: 170px; box-sizing: border-box; max-height: calc(100dvh - 182px); overflow-y: auto; scrollbar-width: thin; padding: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
.recipe-editor-outline .recipe-editor-panel-body { gap: 12px; margin-top: 12px; }
.recipe-editor-outline-controls { display: grid; gap: 12px; min-width: 0; }
.recipe-editor-outline-list { display: grid; gap: 12px; scrollbar-width: thin; }
.recipe-editor-outline-list:empty { display: none; }
.recipe-editor-outline-group { display: grid; gap: 3px; }
.recipe-editor-outline-group-title { padding: 0 7px 4px; color: var(--fg-muted); font-size: 11px; font-weight: 650; }
[data-recued-recipe-editor-route] .recipe-editor-outline-list button { display: flex; gap: 8px; text-align: left; white-space: normal; overflow-wrap: anywhere; justify-content: start; min-height: 46px; border: 1px solid transparent; border-radius: 7px; background: transparent; padding: 7px; }
[data-recued-recipe-editor-route] .recipe-editor-outline-list button:hover { background: var(--surface-sunk); }
[data-recued-recipe-editor-route] .recipe-editor-outline-list button[aria-current] { background: var(--accent-weak); border-color: var(--accent); }
[data-recued-recipe-editor-route] .recipe-editor-outline-list button[data-has-error] { color: var(--danger); }
.recipe-editor-outline-number { flex: 0 0 18px; color: var(--fg-muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.recipe-editor-outline-copy { display: grid; gap: 2px; min-width: 0; }
.recipe-editor-outline-copy strong { font-size: 12px; font-weight: 600; }
.recipe-editor-outline-copy > span { font-size: 11px; color: var(--fg-muted); }
.recipe-editor-outline-empty { color: var(--fg-muted); font-size: 12px; line-height: 1.5; padding: 4px; }
.recipe-editor-outline-shortcuts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; padding-bottom: 12px; border-bottom: 1px solid var(--border); }
.recipe-editor-outline-controls > button + .recipe-editor-outline-shortcuts { padding: 12px 0 0; border: 0; border-top: 1px solid var(--border); }
[data-recued-recipe-editor-route] .recipe-editor-outline-shortcuts button { padding-inline: 4px; font-size: 11px; min-width: 0; }
.recipe-editor-outline-shortcuts > button[hidden] { display: none; }
.recipe-editor-test-menu {
  position: fixed;
  box-sizing: border-box;
  inset: auto;
  margin: 0;
  width: 220px;
  max-width: calc(100vw - 24px);
  max-height: calc(100dvh - 24px);
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  color: var(--fg);
  box-shadow: 0 10px 36px rgb(0 0 0 / 16%);
}
.recipe-editor-test-menu:popover-open { display: grid; gap: 4px; overflow: auto; }
[data-recued-recipe-editor-route] .recipe-editor-test-menu > button {
  justify-content: start;
  text-align: start;
  min-height: 36px;
  padding-inline: 10px;
  font-size: 12px;
}
.recipe-editor-search { display: flex; align-items: center; gap: 6px; min-width: 0; }
.recipe-editor-search input { min-width: 0; }
.recipe-editor-search [hidden] { display: none; }
.recipe-editor-search-count { font-size: 11px; color: var(--fg-muted); }
.recipe-editor-search-count:empty { display: none; }
.recipe-editor-value { min-width: 0; display: grid; gap: 5px; }
[data-recued-recipe-editor-route] .recipe-editor-step-body > .recipe-editor-field-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.recipe-editor-value input[type="checkbox"] { width: 20px; min-height: 20px; }
[data-recued-recipe-editor-route] .recipe-editor-reference-picker { justify-self: start; width: auto; max-width: 100%; min-height: 30px; padding: 4px 8px; font-size: 11px; color: var(--fg-muted); border-color: transparent; background: transparent; }
[data-recued-recipe-editor-route] .recipe-editor-reference-picker:hover { border-color: var(--border-strong); background: var(--surface); }
[data-recued-recipe-editor-route] [aria-invalid="true"] { border-color: var(--danger); }
.recipe-editor-field-error { color: var(--danger); font-size: 12px; overflow-wrap: anywhere; }
.recipe-editor-field-error:empty { display: none; }
.recipe-editor-settings > summary, .recipe-editor-test > summary, .recipe-editor-trial > summary, .recipe-editor-outline > details > summary { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; list-style: none; cursor: pointer; min-height: 26px; font-size: 14px; font-weight: 650; }
.recipe-editor-settings > summary::-webkit-details-marker, .recipe-editor-test > summary::-webkit-details-marker, .recipe-editor-trial > summary::-webkit-details-marker, .recipe-editor-outline > details > summary::-webkit-details-marker { display: none; }
.recipe-editor-settings > summary::before, .recipe-editor-test > summary::before, .recipe-editor-trial > summary::before, .recipe-editor-outline > details > summary::before { content: '▸'; color: var(--fg-muted); font-size: 12px; }
.recipe-editor-settings[open] > summary::before, .recipe-editor-test[open] > summary::before, .recipe-editor-trial[open] > summary::before, .recipe-editor-outline > details[open] > summary::before { transform: rotate(90deg); }
[data-recued-recipe-editor-route] summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 4px; }
.recipe-editor-panel-hint { margin-left: auto; font-size: 11px; font-weight: 400; color: var(--fg-muted); }
.recipe-editor-outline .recipe-editor-panel-hint { font-size: 10px; }
.recipe-editor-settings-block { display: grid; gap: 10px; padding-top: 16px; border-top: 1px solid var(--border); min-width: 0; }
.recipe-editor-settings-block h3 { margin: 0; font-size: 14px; font-weight: 650; }
.recipe-editor-settings-block p { margin: 0; font-size: 12px; color: var(--fg-muted); }
.recipe-editor-settings-block label { display: flex; align-items: center; gap: 8px; }
.recipe-editor-settings-block label input[type="checkbox"] { width: 20px; min-height: 20px; }
.recipe-editor-settings-inputs-header,
.recipe-editor-settings-input-entry {
  display: contents;
}
.recipe-editor-variable-row { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; min-width: 0; }
.recipe-editor-settings-input-row[hidden] { display: none; }
.recipe-editor-variable-row > .recipe-editor-field { flex: 1 1 220px; min-width: 0; }
.recipe-editor-variable-row > input { flex: 1 1 180px; min-width: 0; }
.recipe-editor-recovery { padding: 12px; margin-block: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.recipe-editor-test-intro { margin: 0; font-size: 12px; line-height: 1.5; color: var(--fg-muted); }
.recipe-editor-test-setup,
.recipe-editor-test-sample,
.recipe-editor-test-controls {
  display: contents;
}
.recipe-editor-test-help { padding: 10px 12px; background: var(--surface-sunk); border-radius: 8px; font-size: 12px; min-width: 0; }
.recipe-editor-test-help summary { cursor: pointer; color: var(--fg-muted); }
.recipe-editor-test-help p { line-height: 1.5; }
.recipe-editor-sample-label { margin-bottom: -8px; }
[data-recued-recipe-test-status] { margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--surface-sunk); font-size: 12px; font-weight: 600; overflow-wrap: anywhere; }
[data-recued-recipe-test-status][data-state="passed"] { background: var(--accent-weak); color: var(--accent); }
[data-recued-recipe-test-status][data-state="failed"] { background: var(--danger-weak); color: var(--danger); }
.recipe-editor-test-view-results[hidden] { display: none; }
.recipe-editor-test-results { display: grid; gap: 8px; }
.recipe-editor-test-totals { margin: 0 0 4px; color: var(--fg-muted); font-size: 12px; }
.recipe-editor-test-results details { padding: 10px; border: 1px solid var(--border); border-radius: 9px; min-width: 0; }
.recipe-editor-test-results details[data-state="failed"] { border-color: var(--danger); }
.recipe-editor-test-results summary { cursor: pointer; font-size: 13px; overflow-wrap: anywhere; }
.recipe-editor-test-results details > p { font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.recipe-editor-test-results strong { font-size: 11px; color: var(--fg-muted); }
.recipe-editor-test-values { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
.recipe-editor-test-values > * { min-width: 0; }
.recipe-editor-test-results pre, .recipe-editor-test-help pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 280px; overflow: auto; font-size: 12px; line-height: 1.5; }
.recipe-editor-test-results pre { padding: 10px; border-radius: 6px; background: var(--surface-sunk); }
.recipe-editor-trial-error-row,
.recipe-editor-trial-error-copy { display: contents; }
[data-recued-recipe-editor-route] .recipe-editor-settings, [data-recued-recipe-editor-route] .recipe-editor-test, [data-recued-recipe-editor-route] .recipe-editor-trial { display: block; }
.recipe-editor-panel-body { display: grid; gap: 16px; margin-top: 16px; min-width: 0; }
.recipe-editor-regression-editing,
.recipe-editor-regression-header,
.recipe-editor-regression-toolbar,
.recipe-editor-regression-status-row,
.recipe-editor-regression-fields,
.recipe-editor-regression-case-header,
.recipe-editor-regression-case-actions,
.recipe-editor-regression-case-list-actions,
.recipe-editor-regression-case-button-group,
.recipe-editor-regression-case-entries,
.recipe-editor-regression-check-expectation,
.recipe-editor-regression-check-actions,
.recipe-editor-regression-check-fields,
.recipe-editor-regression-results-heading { display: contents; }
.recipe-editor-regression-check-disclosure { display: contents; }
.recipe-editor-regression-last-run { display: none; }
.recipe-editor-regression-status-row > button[hidden],
.recipe-editor-regression-results-heading > button[hidden],
.recipe-editor-regression-back-to-check[hidden],
.recipe-editor-regression-go-working-step[hidden],
.recipe-editor-working-step-return[hidden],
.recipe-editor-regression-compact-label { display: none; }
.recipe-editor-working-step-return { justify-self: start; }
.recipe-editor-capture-notices,
.recipe-editor-capture-setup,
.recipe-editor-capture-status-row,
.recipe-editor-capture-evidence,
.recipe-editor-capture-overview,
.recipe-editor-capture-outcome,
.recipe-editor-capture-review,
.recipe-editor-capture-guidance,
.recipe-editor-capture-actions { display: contents; }
.recipe-editor-capture-status-row > button { justify-self: start; }
.recipe-editor-capture-status-row > button[hidden] { display: none; }
.recipe-editor-capture-run-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.recipe-editor-release-impacts,
.recipe-editor-release-restore { display: contents; }
.recipe-editor-release-comparison:not([hidden]) {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: start;
}
.recipe-editor-release-comparison > div {
  display: grid;
  gap: 6px;
  min-inline-size: 0;
  min-height: 48px;
  padding: 10px 12px;
  background: var(--surface-sunk);
  border: 1px solid var(--border);
  border-radius: 8px;
}
.recipe-editor-release-comparison strong {
  color: var(--fg-muted);
  font-size: 12px;
}
.recipe-editor-release-comparison :is(pre, p) { margin: 0; }
.recipe-editor-release-footer { display: contents; }
.recipe-editor-release-footer:not([${RELEASE_FOOTER_PINNED_ATTR}]) > p { display: none; }
.recipe-editor-release-footer[${RELEASE_FOOTER_PINNED_ATTR}] {
  position: sticky;
  inset-block-end: ${RELEASE_FOOTER_INSET}px;
  z-index: 2;
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
}
.recipe-editor-release-footer > p { margin: 0; font-size: 13px; }
.recipe-editor-section--steps > .recipe-editor-section-header[${RECIPE_STEPS_TOOLBAR_PINNED_ATTR}] {
  position: sticky;
  inset-block-start: var(--recipe-editor-steps-toolbar-top);
  z-index: 2;
  background: var(--surface);
  box-shadow: 0 1px 0 var(--border);
}
@media ${RECIPE_EDITOR_DESKTOP_MEDIA} {
  [data-recued-recipe-settings] > .recipe-editor-panel-body {
    container: recipe-settings / inline-size;
    grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr);
    column-gap: 24px;
  }
  [data-recued-recipe-settings] > .recipe-editor-panel-body > * {
    grid-column: 1 / -1;
  }
  @container recipe-settings (min-width: ${RECIPE_SETTINGS_WIDE_MIN_WIDTH}px) {
    [data-recued-recipe-settings] .recipe-editor-settings-details {
      grid-column: 1;
      align-self: start;
    }
    [data-recued-recipe-settings] .recipe-editor-settings-automatic-runs {
      grid-column: 2;
      align-self: start;
      padding-block-start: 0;
      padding-inline-start: 16px;
      border-block-start: 0;
      border-inline-start: 1px solid var(--border);
    }
    .recipe-editor-settings-details textarea[data-recued-recipe-editor-field="metadata.description"] {
      min-block-size: 96px;
    }
  }
  .recipe-editor-settings-inputs-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    min-width: 0;
  }
  .recipe-editor-settings-input-entry {
    display: grid;
    gap: 4px;
    inline-size: min(100%, 360px);
    min-width: 0;
  }
  [data-recued-recipe-editor-route] .recipe-editor-settings-input-select {
    inline-size: min(100%, 260px);
    min-width: 0;
  }
  [data-recued-recipe-editor-route] [data-step-kind="transform"]
    > .recipe-editor-step-body > .recipe-editor-field-grid > .recipe-editor-field {
    container: recipe-transform-field / inline-size;
  }
  @container recipe-transform-field (min-width: 340px) {
    ${valueWithReference} {
      /* Keep the picker column stable when the reference options are populated. */
      grid-template-columns: minmax(0, 1fr) 164px;
      align-items: center;
      column-gap: 8px;
    }
    ${valueWithReference} > ${singleLineValueControl} {
      min-width: 0;
      grid-column: 1;
      grid-row: 1;
    }
    ${valueWithReference} > .recipe-editor-reference-picker {
      width: 100%;
      grid-column: 2;
      grid-row: 1;
    }
    ${valueWithReference} > .recipe-editor-field-error {
      grid-column: 1 / -1;
      grid-row: 2;
    }
  }
  .recipe-editor-test {
    container: recipe-sample-test / inline-size;
  }
  @container recipe-sample-test (min-width: 680px) {
    .recipe-editor-test-setup {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(224px, 32%);
      align-items: start;
      gap: 16px;
      min-width: 0;
    }
    .recipe-editor-test-sample {
      display: grid;
      gap: 16px;
      min-width: 0;
    }
    .recipe-editor-test-controls {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
    }
    [data-recued-recipe-test] .recipe-editor-test-controls > .recipe-editor-actions {
      order: -1;
      justify-content: flex-start;
    }
  }
  [data-recued-recipe-editor-route] [data-recipe-run-capture] {
    container: capture-review / inline-size;
  }
  @container capture-review (min-width: 700px) {
    .recipe-editor-capture-notices { display: grid; gap: 8px; min-width: 0; }
    .recipe-editor-capture-notices > p { margin: 0; }
    .recipe-editor-capture-setup {
      display: grid;
      grid-template: "settings actions" max-content "settings status" 1fr / minmax(0, 1fr) minmax(224px, 35%);
      align-items: start;
      gap: 8px 16px;
      min-width: 0;
    }
    .recipe-editor-capture-setup > label { grid-area: settings; min-width: 0; }
    .recipe-editor-capture-run-actions { grid-area: actions; }
    .recipe-editor-capture-setup > .recipe-editor-capture-status-row { grid-area: status; display: grid; gap: 8px; min-width: 0; }
    .recipe-editor-capture-setup > .recipe-editor-capture-status-row > [data-capture-status] { margin: 0; }
    .recipe-editor-capture-evidence { display: grid; gap: 12px; min-width: 0; }
    .recipe-editor-capture-overview {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
      align-items: start;
      min-width: 0;
    }
    .recipe-editor-capture-overview > :only-child { grid-column: 1 / -1; }
    .recipe-editor-capture-outcome { display: grid; gap: 8px; justify-items: start; min-width: 0; }
    .recipe-editor-capture-evidence > :is(p, pre),
    .recipe-editor-capture-overview > p,
    .recipe-editor-capture-outcome > p { margin: 0; }
    .recipe-editor-capture-review {
      display: grid;
      grid-template:
        "editor replay" max-content
        "editor revision" max-content
        "editor actions" minmax(min-content, 1fr)
        "notes notes" auto
        / minmax(0, 1fr) minmax(224px, 35%);
      align-items: start;
      column-gap: 16px;
    }
    .recipe-editor-capture-review > label {
      grid-area: editor;
      min-width: 0;
    }
    .recipe-editor-capture-guidance > p:first-child { grid-area: replay; margin: 0 0 8px; }
    .recipe-editor-capture-import-note { display: contents; }
    .recipe-editor-capture-import-revision { grid-area: revision; margin-block-end: 12px; }
    .recipe-editor-capture-import-details { grid-area: notes; margin-block-start: 12px; }
    .recipe-editor-capture-actions {
      display: grid;
      grid-area: actions;
      gap: 8px;
      min-width: 0;
      justify-items: start;
    }
    .recipe-editor-capture-actions > p { margin: 0; }
  }
  [data-recued-recipe-editor-route] [data-recipe-release] {
    container: recipe-release-impacts / inline-size;
  }
  @container recipe-release-impacts (min-width: ${RECIPE_EDITOR_RELEASE_MIN_WIDTH}px) {
    .recipe-editor-release-impacts:has(> section + section) {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
      align-items: start;
    }
    .recipe-editor-release-impacts > section { min-width: 0; }
    ${releaseBodyWithRestore} {
      grid-template-columns: minmax(0, 1fr) clamp(260px, 34%, 320px);
      align-items: start;
    }
    ${releaseBodyWithRestore} > * { grid-column: 1 / -1; }
    ${releaseBodyWithRestore} > [data-release-status] {
      grid-column: 1;
      grid-row: 1;
    }
    ${releaseBodyWithRestore} > .recipe-editor-actions {
      grid-column: 1;
      grid-row: 2;
      min-width: 0;
    }
    ${releaseBodyWithRestore} > .recipe-editor-release-restore {
      display: grid;
      grid-column: 2;
      grid-row: 1 / span 2;
      grid-template-columns: minmax(0, 1fr) max-content;
      align-items: end;
      gap: 8px;
      background: var(--surface-sunk);
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 10px;
    }
    .recipe-editor-release-restore > label {
      display: grid;
      gap: 4px;
      min-width: 0;
    }
    .recipe-editor-release-restore > button {
      min-height: 38px;
      padding: 6px 12px;
      border: 1px solid var(--border-strong);
      border-radius: 8px;
      background: var(--surface);
      color: var(--fg);
      font: inherit;
      font-size: 12px;
      font-weight: 650;
    }
  }
  [data-recued-recipe-editor-route] [data-recipe-regression] {
    container: recipe-test-cases / inline-size;
  }
  @container recipe-test-cases (min-width: ${RECIPE_EDITOR_REGRESSION_MIN_WIDTH}px) {
    /* Keep the sticky case sidebar within the editor so results have their own row. */
    .recipe-editor-regression-editing {
      display: grid;
      grid-template-columns: clamp(210px, 28%, 250px) minmax(0, 1fr);
      grid-template-rows: max-content 1fr;
      gap: inherit;
      align-items: start;
      min-width: 0;
    }
    .recipe-editor-regression-editing > .recipe-editor-regression-header {
      grid-column: 2;
      grid-row: 1;
      display: grid;
      gap: 6px;
      min-width: 0;
    }
    .recipe-editor-regression-toolbar,
    .recipe-editor-regression-status-row,
    .recipe-editor-regression-results-heading {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px 12px;
      min-width: 0;
    }
    .recipe-editor-regression-header > p,
    .recipe-editor-regression-version-note,
    .recipe-editor-regression-status-row > p {
      margin: 0;
      min-width: 0;
    }
    .recipe-editor-regression-fields {
      display: grid;
      align-items: start;
      gap: 4px 16px;
      min-width: 0;
    }
    .recipe-editor-regression-fields:has([data-regression-version]) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .recipe-editor-regression-fields > label {
      grid-row: 1;
      gap: 4px;
      margin: 0 !important;
    }
    .recipe-editor-regression-version-note {
      grid-row: 2;
      grid-column: 1 / -1;
      color: var(--fg-muted);
      font-size: 12px;
    }
    .recipe-editor-regression-editing > .recipe-editor-regression-cases {
      grid-column: 1;
      grid-row: 1 / 3;
      flex-direction: column;
      /* The shared case list renders with inline spacing for Pack update reviews. */
      flex-wrap: nowrap !important;
      margin: 0 !important;
      min-width: 0;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_CASE_PICKER_ATTR}] {
      position: relative;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_CASES_PINNED_ATTR}] {
      position: sticky;
      top: var(--recipe-editor-case-list-top);
    }
    .recipe-editor-regression-case-button-group {
      display: block;
      min-width: 0;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_CASE_PICKER_ATTR}] > .recipe-editor-regression-case-button-group {
      position: absolute;
      inset-inline: 0;
      inset-block-start: 0;
      block-size: 0;
      overflow: clip;
      visibility: hidden;
    }
    .recipe-editor-regression-case-entries {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }
    .recipe-editor-regression-case-entries > button {
      min-width: 0;
      text-align: start;
    }
    .recipe-editor-regression-case-picker:not([hidden]) {
      display: grid;
      gap: 4px;
      min-width: 0;
      margin-block-start: 4px;
    }
    .recipe-editor-regression-case-picker > select {
      width: 100%;
      min-width: 0;
      font: inherit;
    }
    .recipe-editor-regression-case-list-actions:not(:empty) {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .recipe-editor-regression-suite-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      flex: 1 0 100%;
      min-width: 0;
      gap: 5px 6px;
      box-sizing: border-box;
      padding: 8px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--surface-sunk);
    }
    .recipe-editor-regression-suite-actions > .recipe-editor-regression-status-row {
      flex: 1 0 100%;
      align-items: start;
      font-size: 12px;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}] .recipe-editor-regression-normal-label {
      display: none;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}] .recipe-editor-regression-compact-label {
      display: inline;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}] .recipe-editor-regression-case-list-actions:not(:empty) {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: stretch;
      gap: 4px 6px;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}] .recipe-editor-regression-suite-actions {
      grid-column: 1 / -1;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 4px 6px;
      padding: 6px 8px;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}] .recipe-editor-regression-suite-actions:has(> [data-regression-cancel]) {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}] .recipe-editor-regression-case-list-actions > button,
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}] .recipe-editor-regression-suite-actions > button {
      min-width: 0;
      min-height: 28px;
      padding-inline: 4px;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}] .recipe-editor-regression-suite-actions > button {
      font-size: 12px;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}] .recipe-editor-regression-status-row {
      grid-column: 1 / -1;
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: 4px 6px;
      line-height: 16px;
    }
    .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}] .recipe-editor-regression-status-row > button {
      min-height: 28px;
      padding: 3px 6px;
      white-space: nowrap;
    }
    .recipe-editor-regression-editing:has(.recipe-editor-regression-return)
      .recipe-editor-regression-cases[${RECIPE_REGRESSION_COMPACT_ACTIONS_ATTR}]
      .recipe-editor-regression-status-row:has(> [role="alert"]) > [data-regression-view-results] {
      display: none;
    }
    .recipe-editor-regression-editing > .recipe-editor-regression-case {
      grid-column: 2;
      grid-row: 2;
      margin-inline: 0;
    }
    .recipe-editor-regression-case-header:has(> .recipe-editor-regression-case-header-actions:not([hidden])) {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: end;
      gap: 12px;
      min-width: 0;
    }
    .recipe-editor-regression-case-header-actions:not([hidden]) {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-end;
      gap: 6px 8px;
      margin-block-end: 8px;
    }
    .recipe-editor-regression-case-header > label > input {
      scroll-margin-block-end: 8px;
    }
    [data-regression-check] {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 8px;
    }
    .recipe-editor-regression-check-disclosure {
      display: block;
      margin-block: 8px;
      border: 1px solid var(--border);
      border-radius: 8px;
    }
    .recipe-editor-regression-check-disclosure > summary {
      padding: 8px 12px;
      border-radius: inherit;
      font-size: 13px;
      line-height: 1.4;
      cursor: pointer;
      overflow-wrap: anywhere;
    }
    .recipe-editor-regression-check-disclosure > summary:hover {
      background: var(--surface-sunk);
    }
    .recipe-editor-regression-check-disclosure[open] > summary {
      border-block-end: 1px solid var(--border);
      border-end-start-radius: 0;
      border-end-end-radius: 0;
    }
    .recipe-editor-regression-check-disclosure > [data-regression-check] {
      margin: 0 !important;
      padding: 12px;
      border: 0;
    }
    .recipe-editor-regression-check-disclosure > [data-regression-check] > legend {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      padding: 0;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .recipe-editor-regression-check-fields {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: start;
      gap: 8px 12px;
      min-width: 0;
    }
    .recipe-editor-regression-check-fields > label,
    [data-regression-check] > label,
    [data-regression-check] .recipe-editor-regression-check-expectation > label {
      gap: 4px;
      margin: 0 !important;
    }
    .recipe-editor-regression-check-expectation:has(> .recipe-editor-regression-check-actions > .recipe-editor-regression-return) {
      display: grid;
      gap: 8px;
      min-width: 0;
    }
    .recipe-editor-regression-check-expectation:has(> .recipe-editor-regression-last-run:not([hidden])) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      column-gap: 12px;
      align-items: start;
    }
    .recipe-editor-regression-check-actions:has(> .recipe-editor-regression-return) {
      grid-column: 1 / -1;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 6px 8px;
    }
    .recipe-editor-regression-last-run:not([hidden]) {
      display: grid;
      gap: 4px;
      min-width: 0;
      padding: 8px 10px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--surface-sunk);
      color: var(--fg-strong);
      font-size: 12px;
      line-height: 16px;
    }
    .recipe-editor-regression-last-run .recipe-editor-regression-evidence-values {
      grid-template-columns: minmax(0, 1fr);
      gap: 4px;
    }
    .recipe-editor-regression-last-run .recipe-editor-regression-evidence-values strong {
      display: block;
      color: var(--fg-muted);
      font-weight: 500;
    }
    .recipe-editor-regression-last-run code {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      overflow: hidden;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
      font-size: inherit;
      line-height: inherit;
    }
    [data-regression-check] > button,
    .recipe-editor-regression-check-actions > button {
      justify-self: start;
    }
    .recipe-editor-regression-failure-picker:not([hidden]) {
      display: grid;
      grid-template-columns: auto minmax(0, 20rem);
      align-items: center;
      justify-content: start;
      gap: 8px;
      margin-block-end: 8px;
      padding: 4px 8px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--surface);
    }
    .recipe-editor-regression-failure-picker > select {
      min-width: 0;
    }
    .recipe-editor-regression-failure-picker[${RECIPE_REGRESSION_FAILURE_PICKER_PINNED_ATTR}] {
      position: sticky;
      top: var(--recipe-editor-failure-picker-top);
      z-index: 2;
    }
    .recipe-editor-regression-check-results {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      margin-block: 12px;
    }
    .recipe-editor-regression-check-results :is(th, td) {
      padding: 6px 8px;
      vertical-align: top;
      text-align: start;
      overflow-wrap: anywhere;
    }
    .recipe-editor-regression-check-results thead th {
      background: var(--surface-sunk);
      color: var(--fg-muted);
    }
    .recipe-editor-regression-check-results thead th:first-child {
      width: 12%;
    }
    .recipe-editor-regression-check-results tbody :is(th, td) {
      border-block-start: 1px solid var(--border);
    }
    .recipe-editor-regression-check-jump {
      display: block;
      margin-block-start: 4px;
    }
    .recipe-editor-regression-check-results td pre {
      margin-block: 6px 0;
      padding: 6px 8px;
      border-radius: 6px;
      background: var(--surface-sunk);
    }
    .recipe-editor-regression-check-results td pre.recipe-editor-regression-expected-actual {
      font: inherit;
    }
    .recipe-editor-regression-evidence-target {
      display: block;
      margin-block-end: 4px;
      color: var(--fg-muted);
      font-size: 12px;
    }
    .recipe-editor-regression-step-jump {
      appearance: none;
      padding: 0;
      border: 0;
      background: none;
      color: var(--fg);
      font: inherit;
      text-decoration: underline;
      text-underline-offset: 2px;
      cursor: pointer;
      overflow-wrap: anywhere;
    }
    .recipe-editor-regression-step-jump:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
      border-radius: 2px;
    }
    .recipe-editor-regression-evidence-values {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px 12px;
    }
    .recipe-editor-regression-evidence-values > span {
      min-width: 0;
    }
    .recipe-editor-regression-shared-failure > strong {
      color: var(--fg-muted);
      font-size: 12px;
    }
    .recipe-editor-regression-shared-failure .recipe-editor-regression-evidence-values {
      grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    }
    .recipe-editor-regression-passing-checks {
      margin-block: 8px 12px;
    }
    .recipe-editor-regression-step > summary:not([hidden]) {
      min-block-size: 32px;
      box-sizing: border-box;
      align-content: center;
      padding-inline: 6px;
      border-block-end: 1px solid var(--border);
      cursor: pointer;
    }
    .recipe-editor-regression-step > summary:hover {
      background: var(--surface-sunk);
    }
    .recipe-editor-regression-back-to-check:not([hidden]) + .recipe-editor-regression-go-working-step {
      margin-inline-start: 8px;
    }
    .recipe-editor-regression-step-rerun:not([hidden]) {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 12px;
      margin-block: 4px;
      padding: 3px 6px;
      border-radius: 6px;
      background: var(--surface-sunk);
    }
    .recipe-editor-regression-step-fields {
      margin-block: 8px;
    }
    .recipe-editor-regression-step-fields--properties thead th:first-child {
      width: 28%;
    }
    .recipe-editor-regression-step-fields td > code {
      display: block;
      max-block-size: 12rem;
      overflow: auto;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .recipe-editor-regression-comparison {
      /* The shared renderer uses display: contents by default. */
      display: grid !important;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
      align-items: start;
    }
    .recipe-editor-regression-comparison > div {
      display: block !important;
      min-width: 0;
    }
  }
  .recipe-editor-test-results details[open]:has(> .recipe-editor-test-step-action) {
    position: relative;
  }
  .recipe-editor-test-results details[open]:has(> .recipe-editor-test-step-action) > summary {
    min-block-size: 40px;
    padding-inline-end: 112px;
    align-content: center;
  }
  .recipe-editor-test-results details[open] > .recipe-editor-test-step-action {
    position: absolute;
    inset-block-start: 10px;
    inset-inline-end: 10px;
  }
  .recipe-editor-trial {
    container: recipe-trial / inline-size;
  }
  @container recipe-trial (min-width: 680px) {
    .recipe-editor-trial > .recipe-editor-panel-body {
      grid-template-columns: minmax(0, 1fr) minmax(260px, 38%);
      align-items: start;
    }
    .recipe-editor-trial > .recipe-editor-panel-body > [data-recued-recipe-trial-status] {
      margin: 0;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .recipe-editor-trial > .recipe-editor-panel-body
      > :not(.recipe-editor-test-intro, [data-recued-recipe-trial-status]) {
      grid-column: 1 / -1;
    }
    .recipe-editor-trial-error-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) max-content;
      align-items: start;
      gap: 12px;
    }
    .recipe-editor-trial-error-copy {
      display: block;
      min-width: 0;
      overflow-wrap: anywhere;
    }
  }
  .recipe-editor-outline { position: static; max-height: none; overflow: visible; }
  .recipe-editor-outline-list { max-height: 220px; overflow: auto; }
  .recipe-editor-outline[${RECIPE_OUTLINE_PINNED_ATTR}] {
    position: sticky;
    top: var(--recipe-editor-outline-top);
  }
  .recipe-editor-outline[${RECIPE_OUTLINE_PINNED_ATTR}] .recipe-editor-outline-list {
    max-height: var(--recipe-editor-outline-list-height);
  }
}
@media ${RECIPE_EDITOR_SHORT_DESKTOP_MEDIA} {
  @container recipe-trial (min-width: 680px) {
    .recipe-editor-trial-error-row:has(.recipe-editor-trial-fix) {
      align-items: end;
    }
    .recipe-editor-trial-error-row .recipe-editor-trial-fix {
      margin-block: 8px 0;
      line-height: 1.4;
    }
  }
  [data-recued-recipe-test] [data-recued-recipe-editor-field="test_sample"] {
    max-block-size: var(${RECIPE_SAMPLE_HEIGHT_PROPERTY}, none);
  }
  .recipe-editor-test-values strong {
    display: block;
    line-height: 16px;
  }
  .recipe-editor-test-values pre {
    box-sizing: border-box;
    margin-block: 4px 0;
    padding-block: 6px;
    /* Leave room for the label and its gap, so both read in the same viewport. */
    max-block-size: min(280px, max(0px, calc(var(${RECIPE_SAMPLE_HEIGHT_PROPERTY}, 300px) - 20px)));
  }
  .recipe-editor-test-values pre:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @container recipe-sample-test (min-width: 680px) {
    [${RECIPE_SAMPLE_COMPACT_ATTR}] { row-gap: 8px; }
    [${RECIPE_SAMPLE_COMPACT_ATTR}] .recipe-editor-test-sample { display: contents; }
    [${RECIPE_SAMPLE_COMPACT_ATTR}] .recipe-editor-test-help { grid-column: 1; grid-row: 1; }
    [${RECIPE_SAMPLE_COMPACT_ATTR}] .recipe-editor-sample-label { grid-column: 1; grid-row: 2; margin-bottom: 0; }
    [${RECIPE_SAMPLE_COMPACT_ATTR}] [data-recued-recipe-editor-field="test_sample"] { grid-column: 1; grid-row: 3; }
    [${RECIPE_SAMPLE_COMPACT_ATTR}] .recipe-editor-test-controls { grid-column: 2; grid-row: 3; gap: 6px; }
    [${RECIPE_SAMPLE_COMPACT_ATTR}] [data-recued-recipe-test-status] { padding-block: 6px; }
  }
}
@media (max-width: 1100px) {
  .recipe-editor-workspace { grid-template-columns: minmax(0, 1fr); }
  .recipe-editor-outline { position: static; max-height: none; overflow: visible; }
  .recipe-editor-outline-list { max-height: 220px; overflow: auto; }
  .recipe-editor-outline-shortcuts { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (max-width: 760px) {
  [data-recued-recipe-editor-route] .recipe-editor-header { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  [data-recued-recipe-editor-route] .recipe-editor-heading { grid-column: 1 / -1; }
  [data-recued-recipe-editor-route] .recipe-editor-topbar { margin-bottom: 16px; }
  .recipe-editor-panel-hint { flex: 1 1 100%; margin-left: 19px; }
  .recipe-editor-outline .recipe-editor-panel-hint { flex: 0 0 auto; margin-left: auto; }
  [data-recued-recipe-editor-route] .recipe-editor-reference-picker { min-height: 36px; }
  [data-recued-recipe-editor-route] .recipe-editor-step-body > .recipe-editor-field-grid { grid-template-columns: minmax(0, 1fr); }
  [data-recued-recipe-editor-route] summary,
  [data-recued-recipe-editor-route] .recipe-editor-outline > details > summary { min-height: 36px; }
}
@media (max-width: 560px) {
  .recipe-editor-outline-shortcuts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .recipe-editor-variable-row { flex-direction: column; align-items: stretch; }
  .recipe-editor-variable-row > .recipe-editor-field, .recipe-editor-variable-row > input { flex: auto; }
  .recipe-editor-test-values { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 380px) {
  [data-recued-recipe-editor-route] .recipe-editor-topbar .recipe-editor-actions { gap: 4px; }
  [data-recued-recipe-editor-route] .recipe-editor-topbar .recipe-editor-actions button { padding-inline: 5px; }
  [data-recued-recipe-editor-route] .recipe-editor-dirty-dot { flex-basis: 100%; }
}
@media (max-width: 340px) {
  [data-recued-recipe-editor-route] .recipe-editor-header { grid-template-columns: minmax(0, 1fr); }
}
`;
