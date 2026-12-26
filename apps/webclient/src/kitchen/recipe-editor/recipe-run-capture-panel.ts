import { formatClientTime, counted } from '@recued/ui-shared';
import { regressionObject, parseRecipeRegressionCases,
  type RecipeRunCaptureRead, type RecipeRunCaptureSummary, type RecipeRunCaptureImport,
  type RecipeRegressionRead, type RecipeRunCaptureRequest } from '@recued/contracts';
import type { RecipeRunCaptureCaller } from './recipe-run-capture-caller.js';
import { serializeLogsRunAddress, serializeRecipeRunsAddress } from '../../shell/route.js';
import type { RecipeRegressionCaller } from './recipe-regression-caller.js';
import { RECIPE_EDITOR_DESKTOP_MEDIA } from './editor-panels.js';

/** Stable authoring subtree. Recording runs the installed recipe; imported
 * tests remain fixture-only and use the existing versioned regression store. */
export const createRecipeRunCapturePanel = (options: { document: Document; recipeId: string;
  caller: RecipeRunCaptureCaller; regressionCaller: RecipeRegressionCaller;
  failedRunId?: string;
  reveal(target: HTMLElement): void;
  savedTest?: { canOpen(caseId: string, minimumRevision: number): boolean; open(caseId: string, minimumRevision: number): void };
  testsBusy(): boolean; imported(value: RecipeRegressionRead): void; changed(): void }) => {
  const doc = options.document, root = doc.createElement('details'), failedRunId = options.failedRunId;
  const desktop = doc.defaultView?.matchMedia?.(RECIPE_EDITOR_DESKTOP_MEDIA);
  root.setAttribute('data-recipe-run-capture','');
  root.className = 'recipe-editor-section'; root.style.cssText = 'min-width:0;max-width:100%;overflow-wrap:anywhere';
  let disposed = false, busy = false, loaded = false, requestDirty = false, draftDirty = false, uncertainRun = false;
  let runText = '{\n  "config": {},\n  "context": {}\n}', caseText = '', captures: RecipeRunCaptureSummary[] = [];
  let selected: RecipeRunCaptureRead | undefined, expectedRevision = 0, acknowledged = false, imported = false;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let pending: RecipeRunCaptureImport | undefined, message = 'Capture a new run, then review its data before saving a test.', error = '';
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K,text?: string): HTMLElementTagNameMap[K] => {
    const el = doc.createElement(tag); if (text !== undefined) el.textContent = text; return el;
  };
  const summary = node('summary',failedRunId ? 'Review failed run as a test' : 'Capture a run as a saved test'), body = node('div');
  body.className = 'recipe-editor-panel-body'; body.style.minWidth = '0'; root.append(summary,body);
  const status = (focusOptions?: FocusOptions): void => body.querySelector<HTMLElement>('[data-capture-status]')?.focus(focusOptions);
  const canImport = (): boolean => !busy && !options.testsBusy() && !!selected?.draft && selected.capture.expires_at > Date.now() && acknowledged && !imported;
  const canOpenSavedTest = (caseId: string): boolean => !disposed && !busy && desktop?.matches === true
    && options.savedTest?.canOpen(caseId, expectedRevision) === true;
  const refreshAvailability = (): void => {
    const save = body.querySelector<HTMLButtonElement>('[data-capture-import]'); if (save) save.disabled = !canImport();
    const open = body.querySelector<HTMLButtonElement>('[data-capture-open-test]');
    if (open && selected) {
      const hidden = !canOpenSavedTest(selected.capture.capture_id);
      if (hidden && doc.activeElement === open) status({ preventScroll: true });
      open.hidden = hidden;
    }
  };
  const changed = (): void => { options.changed(); refreshAvailability(); };
  const button = (text: string,action: () => void,disabled = false): HTMLButtonElement => {
    const el = node('button',text); el.type = 'button'; el.className = 'recipe-editor-btn'; el.disabled = busy || disabled;
    el.style.cssText = 'max-width:100%;white-space:normal'; el.onclick = action; return el;
  };
  const textarea = (parent: HTMLElement, label: string, value: string, onInput: (value: string) => void): void => {
    const group = node('label',label), el = node('textarea'); el.value = value; el.rows = 10; el.disabled = busy;
    el.setAttribute('aria-label',label); el.style.cssText = 'box-sizing:border-box;display:block;width:100%;min-width:0;max-width:100%;font:inherit';
    el.oninput = () => onInput(el.value); group.append(el); parent.append(group);
  };
  const render = (): void => {
    if (disposed) return; body.replaceChildren();
    const redactionNotice = node('p','Vault and connection namespaces are excluded. Common credential fields are redacted; inspect the remaining data before saving. Saved tests use pretend service results.');
    const state = node('p',error || (busy ? 'Working on the captured run…' : message));
    state.setAttribute('data-capture-status',''); state.setAttribute('role',error ? 'alert' : 'status'); state.tabIndex = -1;
    const statusRow = node('div');
    statusRow.className = 'recipe-editor-capture-status-row';
    statusRow.append(state);
    const caseId = selected?.capture.capture_id;
    const savedTest = options.savedTest;
    if (imported && caseId && savedTest) {
      const open = button('Open saved test', () => {
        if (canOpenSavedTest(caseId)) savedTest.open(caseId, expectedRevision);
      });
      open.setAttribute('data-capture-open-test','');
      open.hidden = !canOpenSavedTest(caseId);
      statusRow.append(open);
    }
    if (failedRunId) {
      const logs = node('a','Back to run');
      logs.href = serializeLogsRunAddress({ runId: failedRunId });
      body.append(redactionNotice,statusRow,logs,button('Reload failed run',() => { if (discard()) void loadScheduled(); }));
    } else {
      const notices = node('div'); notices.className = 'recipe-editor-capture-notices';
      notices.append(
        node('p','Run the installed recipe using its real connections and normal approvals. Unsaved recipe edits are not run. Capture keeps settings and step results privately for ten minutes.'),
        redactionNotice,
      );
      const setup = node('div'); setup.className = 'recipe-editor-capture-setup';
      setup.append(statusRow);
      textarea(setup, 'Run settings and event context (JSON)', runText, value => { runText = value; requestDirty = true; changed(); });
      const actions = node('div'); actions.className = 'recipe-editor-capture-run-actions';
      actions.append(button('Run installed recipe and capture',() => { void start(); },uncertainRun || captures.some(item => item.state === 'running')),
        button('Reload captured runs',() => { void reload(); }));
      setup.append(actions);
      body.append(notices,setup);
      const list = node('ul'); list.style.cssText = 'min-width:0;padding-inline-start:20px';
      for (const capture of captures) {
        const row = node('li'); row.append(node('span',`${formatClientTime(capture.created_at)} · ${capture.state}`
          + `${capture.trial === true ? ' · from your trial before you saved it' : capture.scheduled ? ' · from a schedule' : ''} `));
        if (capture.trial === true) row.setAttribute('data-capture-trial',capture.state);
        row.append(button('Review capture',() => { void load(capture.capture_id, 'review'); }));
        if (capture.state === 'prepared') row.append(button('Run prepared capture',() => { if (discard()) void run(capture.capture_id); }));
        if (capture.state !== 'running') row.append(button(capture.scheduled ? 'Close review' : 'Remove capture',() => { void remove(capture.capture_id); }));
        list.append(row);
      }
      body.append(list);
    }
    if (selected) {
      // D-402 slice C — the run the owner tried before saving, as its saved test once they keep it.
      if (selected.capture.trial === true) {
        const offer = node('p','From your trial before you saved this recipe: review it, then import it as its saved test.');
        offer.setAttribute('data-capture-trial-offer',''); body.append(offer);
      }
      const evidence = node('div'); evidence.className = 'recipe-editor-capture-evidence';
      const overview = node('div'); overview.className = 'recipe-editor-capture-overview';
      const metadata = node('p',`Capture ${selected.capture.capture_id}. Expires ${formatClientTime(selected.capture.expires_at)}.`);
      metadata.setAttribute('data-capture-review-start','');
      overview.append(metadata);
      if (selected.capture.run_outcome) {
        const outcome = node('div'); outcome.className = 'recipe-editor-capture-outcome';
        outcome.append(node('p',`Live run outcome: ${selected.capture.run_outcome}. This is separate from whether a test draft was captured.`));
        if (!failedRunId) {
          const { run_id: runId, recipe_id: recipeId } = selected.capture;
          const logs = node('a',runId ? 'Open run in Logs' : 'Open Logs for run details');
          logs.href = runId ? serializeLogsRunAddress({ runId }) : serializeRecipeRunsAddress(recipeId);
          outcome.append(logs);
        }
        overview.append(outcome);
      }
      evidence.append(overview);
      body.append(evidence);

      if (!selected.draft) body.append(node('p',selected.capture.reason ?? 'This capture has not produced an importable test. Reload captured runs after it finishes.'));
      else {
        const draft = selected.draft, definition = node('details'); definition.append(node('summary','Captured recipe definition'));
        const pre = node('pre',JSON.stringify(draft.recipe,null,2));
        pre.tabIndex = 0;
        pre.style.cssText = 'min-width:0;max-width:100%;max-height:24rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere';
        definition.append(pre);
        evidence.append(definition,node('p',`Recorded recipe digest: ${draft.source_recipe_digest}. Test recipe digest: ${draft.recipe_digest}. ${counted(draft.redactions.length, 'redaction location')} listed. ${counted(draft.checks_omitted, 'check')} omitted by the case limit.`));
        if (draft.redactions.length) {
          const redactions = node('pre',draft.redactions.join('\n'));
          redactions.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere';
          evidence.append(redactions);
        }
        const review = node('div');
        review.className = 'recipe-editor-capture-review';
        const guidance = node('div');
        guidance.className = 'recipe-editor-capture-guidance';
        guidance.append(node('p',draft.replay_matches ? 'The generated fixture reproduces the captured step results.' : 'Redaction changed replayed results. Review and edit the expected values before importing, then run the saved suite.'));
        const importNote = node('p'); importNote.className = 'recipe-editor-capture-import-note';
        const revision = node('span',`Import adds one case to saved test revision ${expectedRevision}.`);
        revision.className = 'recipe-editor-capture-import-revision';
        const details = node('span',' An existing suite keeps its baseline and other cases. A first suite uses the captured recipe. Edit expectations to describe the behavior you want; an observed failure is not automatically the desired result.');
        details.className = 'recipe-editor-capture-import-details';
        importNote.append(revision,details);
        guidance.append(importNote);
        review.append(guidance);
        textarea(review, 'Captured test case (JSON)', caseText, value => {
          caseText = value; draftDirty = true; acknowledged = false; pending = undefined;
          const ack = body.querySelector<HTMLInputElement>('[data-capture-ack]'); if (ack) ack.checked = false; changed();
        });
        const actions = node('div');
        actions.className = 'recipe-editor-capture-actions';
        const label = node('label'), ack = node('input'); ack.type = 'checkbox'; ack.checked = acknowledged; ack.disabled = busy; ack.setAttribute('data-capture-ack','');
        ack.onchange = () => { acknowledged = ack.checked; refreshAvailability(); }; label.append(ack,doc.createTextNode(' I reviewed the captured data and expected results.'));
        const saveButton = button(pending ? 'Retry importing case' : 'Import into saved tests',() => { void save(); }); saveButton.setAttribute('data-capture-import',''); saveButton.disabled = !canImport();
        actions.append(label, saveButton);
        if (options.testsBusy()) actions.append(node('p','Finish or save edits in Saved recipe tests before importing.'));
        review.append(actions);
        body.append(review);
      }
    }
  };
  const discard = (): boolean => !draftDirty || (doc.defaultView?.confirm('Discard unfinished captured-test edits?') ?? false);
  const perform = async (operation: () => Promise<void>, focus?: 'review' | 'import' | 'preserve'): Promise<void> => {
    if (busy || disposed) return;
    const scrollport = (focus === 'review' || focus === 'import') && desktop?.matches
      ? root.closest('[data-recued-webclient-content]') ?? doc.scrollingElement
      : null;
    const scrollBeforeRead = scrollport?.scrollTop;
    busy = true; error = ''; render(); changed();
    // The busy render replaces the action button. Keep a focus target while it settles.
    const pendingStatus = scrollport && body.querySelector<HTMLElement>('[data-capture-status]');
    pendingStatus?.focus({ preventScroll: true });
    if (scrollport && scrollBeforeRead !== undefined) scrollport.scrollTop = scrollBeforeRead;
    const pendingScroll = scrollport?.scrollTop;
    try { await operation(); } catch (cause) { if (!disposed) error = cause instanceof Error ? cause.message : String(cause); }
    finally {
      if (!disposed) {
        const active = doc.activeElement;
        const ownsFocus = root.open && pendingStatus !== null && active === pendingStatus;
        const scrollTop = scrollport?.scrollTop;
        const followAction = ownsFocus && desktop?.matches === true && scrollTop !== undefined
          && pendingScroll !== undefined && Math.abs(scrollTop - pendingScroll) < 1;
        const captureBottom = scrollport && !followAction ? root.getBoundingClientRect().bottom : undefined;
        const visibleTop = scrollport && scrollport !== doc.scrollingElement ? scrollport.getBoundingClientRect().top : 0;
        const keepBelow = captureBottom !== undefined && (captureBottom <= visibleTop
          || (active !== null && root.parentElement?.contains(active) && active.getBoundingClientRect().top >= captureBottom));

        busy = false; render(); changed();
        if (followAction) {
          const reviewReady = selected?.capture.state === 'ready' && selected.draft && selected.capture.expires_at > Date.now();
          const selector = focus === 'import' ? '[data-capture-status]' : reviewReady ? '[data-capture-review-start]' : undefined;
          const target = !error && selector ? body.querySelector<HTMLElement>(selector) : null;
          if (target) {
            target.tabIndex = -1;
            target.focus({ preventScroll: true });
            options.reveal(target);
          } else status();
        } else if (scrollport && scrollTop !== undefined) {
          if (ownsFocus) status({ preventScroll: true });
          scrollport.scrollTop = keepBelow && captureBottom !== undefined
            ? scrollport.scrollTop + root.getBoundingClientRect().bottom - captureBottom
            : scrollTop;
        } else if (focus !== 'preserve') status();
      }
    }
  };
  const refreshList = async (): Promise<void> => {
    const value = await options.caller.list({ recipe_id: options.recipeId }); if (disposed) return;
    captures = value.captures; loaded = true; uncertainRun = false;
  };
  const accept = async (view: Promise<RecipeRunCaptureRead>): Promise<void> => {
    const [value,tests] = await Promise.all([view,options.regressionCaller.get({ recipe_id: options.recipeId })]);
    const id = value.capture.capture_id;
    if (disposed) return; selected = value; expectedRevision = tests.head_revision; caseText = value.draft ? JSON.stringify(value.draft.case,null,2) : '';
    draftDirty = false; acknowledged = false; pending = undefined; imported = !!tests.version?.suite.cases.some(test => test.id === id);
    if (expiry) clearTimeout(expiry);
    expiry = setTimeout(() => {
      if (disposed || selected?.capture.capture_id !== id) return;
      message = 'The temporary capture expired. Unfinished edits remain here to copy, but this capture can no longer be imported.';
      const state = body.querySelector('[data-capture-status]'); if (state) state.textContent = message;
      refreshAvailability(); changed();
    },Math.max(0,value.capture.expires_at - Date.now()) + 1);

    message = imported ? 'This captured case is already in the latest saved suite.' : 'Review the captured case, remove private data and set the expected behavior.';
  };
  const run = async (id: string): Promise<void> => perform(async () => {
    uncertainRun = true;
    try {
      const value = await options.caller.run({ capture_id: id }); if (disposed) return;
      requestDirty = false; await refreshList(); await accept(options.caller.get({ capture_id: id }));
      if (value.capture.state !== 'ready') message = value.capture.reason ?? 'Run finished without an importable capture.';
    } catch (cause) {
      try { await refreshList(); } catch { /* The original lost-run reply stays visible. */ }
      throw new Error(`${cause instanceof Error ? cause.message : String(cause)} Reload captured runs and check Logs before starting another run.`);
    }
  });
  const start = async (): Promise<void> => {
    if (!discard() || busy || disposed || uncertainRun || captures.some(item => item.state === 'running')) return;
    let id = '';
    await perform(async () => {
      const raw = regressionObject(JSON.parse(runText),['config','context','dish_id','connections']);
      const request: RecipeRunCaptureRequest = { recipe_id: options.recipeId };
      for (const key of ['config','context'] as const) if (raw[key] !== undefined) request[key] = regressionObject(raw[key]);
      if (raw.dish_id !== undefined) { if (typeof raw.dish_id !== 'string') throw new Error('Dish ID must be text.'); request.dish_id = raw.dish_id; }
      if (raw.connections !== undefined) request.connections = Object.fromEntries(Object.entries(regressionObject(raw.connections)).map(([key,value]) => {
        if (typeof value !== 'string') throw new Error('Connection choices must be text.'); return [key,value];
      }));
      const prepared = await options.caller.prepare(request); if (!disposed) id = prepared.capture_id;
    });
    if (id && !disposed) await run(id);
  };
  const reload = async (preserveFocus = false): Promise<void> => perform(async () => {
    await refreshList(); message = 'Captured runs reloaded. Review a ready capture to import a case.';
  }, preserveFocus ? 'preserve' : undefined);
  const load = async (id: string, focus?: 'review'): Promise<void> => {
    if (discard()) await perform(() => accept(options.caller.get({ capture_id: id })), focus);
  };
  const loadScheduled = async (): Promise<void> => perform(async () => {
    if (!failedRunId || !options.caller.openScheduled) throw new Error('Scheduled failure capture is unavailable.');
    selected = undefined;
    draftDirty = false;
    await accept(options.caller.openScheduled({ recipe_id: options.recipeId, run_id: failedRunId }));
  });
  const remove = async (id: string): Promise<void> => {
    if (selected?.capture.capture_id === id && !discard()) return;
    await perform(async () => { await options.caller.remove({ capture_id: id }); if (disposed) return;
      if (selected?.capture.capture_id === id) { selected = undefined; draftDirty = false; acknowledged = false; pending = undefined; }
      await refreshList(); message = 'Temporary capture removed. Saved tests were not changed.';
    });
  };
  const save = async (): Promise<void> => {
    if (!canImport()) return;
    await perform(async () => {
      pending ??= { capture_id: selected!.capture.capture_id,recipe_digest: selected!.draft!.recipe_digest,
        expected_revision: expectedRevision,request_id: crypto.randomUUID(),reviewed: true,case: parseRecipeRegressionCases([JSON.parse(caseText)])[0]! };
      const result = await options.caller.import(structuredClone(pending)); if (disposed) return;
      expectedRevision = result.head_revision; pending = undefined; draftDirty = false; imported = true; acknowledged = false;
      message = `Imported captured case in saved test version ${result.version!.revision}. Run it in Saved recipe tests.`; options.imported(result);
    }, 'import');
  };
  root.ontoggle = () => { if (!failedRunId && root.open && !loaded && !busy) void reload(desktop?.matches); };
  desktop?.addEventListener('change', refreshAvailability);
  render();
  // D-402 slice C (§8.3) — a recipe saved after a trial ("Try it") is offered that trial as its saved
  // test: the panel opens on it, once, when the trial left a capture ready to keep, and loads it for review.
  if (failedRunId) {
    root.open = true;
    void loadScheduled();
  } else void options.caller.list({ recipe_id: options.recipeId }).then((value) => {
    if (disposed || loaded || busy) return;
    const trial = value.captures.find((item) => item.trial === true && item.state === 'ready');
    if (trial === undefined) return;
    captures = value.captures; loaded = true;
    root.open = true; render();
    void load(trial.capture_id);
  }).catch(() => undefined);
  return { element: root,refreshAvailability,hasUnsavedChanges: () => requestDirty || draftDirty,hasInFlightWork: () => busy,
    dispose() {
      disposed = true;
      desktop?.removeEventListener('change', refreshAvailability);
      if (expiry) clearTimeout(expiry);
      root.remove();
    } };
};
