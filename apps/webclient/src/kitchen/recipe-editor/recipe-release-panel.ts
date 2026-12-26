import type { RecipeDefinition, RecipeReleaseDifference, RecipeReleaseView, RecipeReleaseReview, RecipeReleaseSave,
  RecipeReleaseActivate, RecipeReleaseRestore, RecipeReleaseMutation, RecipeReleaseTestResult } from '@recued/contracts';
import { describeCron, RpcError } from '@recued/contracts';
import { formatClientDateTime, formatClientTime } from '@recued/ui-shared';
import { serializeShellRoute } from '../../shell/route.js';
import { observeRecipeReleaseFooter, RECIPE_EDITOR_DESKTOP_MEDIA, RECIPE_EDITOR_RELEASE_MIN_WIDTH, scrollBelowRecipeEditorTopbar } from './editor-panels.js';
import type { RecipeReleaseCaller } from './recipe-release-caller.js';
import { sameAdoptedRecipe } from './recipe-adopt.js';

export const createRecipeReleasePanel = (options: { document: Document; recipeId: string; caller: RecipeReleaseCaller;
  initial?: RecipeReleaseView; getRecipe(): RecipeDefinition; hasUnsavedChanges(): boolean;
  loadRecipe(recipe: RecipeDefinition): void; draftSaved(recipe: RecipeDefinition, unchanged: boolean, warnings?: readonly string[]): void;
  activated(sequence: number): void; changed(): void;
  confirm?: (message: string) => boolean }) => {
  const doc = options.document, root = doc.createElement('details'), body = doc.createElement('div');
  root.className = 'recipe-editor-section'; root.setAttribute('data-recipe-release',''); root.style.cssText = 'min-width:0;max-width:100%;overflow-wrap:anywhere';
  const summary = doc.createElement('summary'); summary.textContent = 'Reviewed releases'; root.append(summary,body);
  body.className = 'recipe-editor-panel-body'; body.style.minWidth = '0';
  let current = options.initial, expected = current?.revision ?? 0, busy = false, disposed = false, edited = false, needsReload = false;
  let workingEpoch = 0;
  let message = current?.managed ? 'Working on the saved draft. The active recipe keeps running until you activate a reviewed release.' : 'Save drafts and review tested changes before replacing the active recipe.';
  let error = '', review: RecipeReleaseReview | undefined, comparison: RecipeReleaseTestResult['comparison'] | undefined;
  let pendingSave: RecipeReleaseSave | undefined, pendingActivation: RecipeReleaseActivate | undefined, pendingRestore: RecipeReleaseRestore | undefined;
  let controller: AbortController | undefined, expiry: ReturnType<typeof setTimeout> | undefined;
  let targetRelease = current?.releases.at(-2)?.sequence ?? current?.releases[0]?.sequence ?? 0;
  const desktop = doc.defaultView?.matchMedia?.(RECIPE_EDITOR_DESKTOP_MEDIA);
  let sectionWidth = 0;
  let compareChanges = false;
  let syncTestResultsLayout: (() => void) | undefined;
  let topbar: HTMLElement | undefined;
  let footerLayout: { section: HTMLElement; footer: HTMLElement; action: HTMLButtonElement } | undefined;
  let disposeFooterLayout: (() => void) | undefined;
  const syncFooterLayout = (): void => {
    disposeFooterLayout?.();
    disposeFooterLayout = footerLayout && topbar ? observeRecipeReleaseFooter({ ...footerLayout, topbar }) : undefined;
  };
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K,text?: string): HTMLElementTagNameMap[K] => { const element = doc.createElement(tag); if (text !== undefined) element.textContent = text; return element; };
  const confirm = (text: string): boolean => options.confirm?.(text) ?? doc.defaultView?.confirm(text) ?? false;
  const status = (focusOptions?: FocusOptions): void => { body.querySelector<HTMLElement>('[data-release-status]')?.focus(focusOptions); };
  const sameWorking = (): boolean => !edited && !!current?.draft;
  const assertWorking = (): void => {
    // D-201 Slice 10BD (10AY finding 12) — as the editor holds them: a draft
    // saved without `variables` is the one the editor holds with them empty.
    if (!sameWorking() || !sameAdoptedRecipe(options.getRecipe(), current!.draft!.recipe)) throw new Error('Save and test the current working draft before activation.');
  };
  const armExpiry = (): void => {
    if (expiry) clearTimeout(expiry);
    const end = review?.expires_at ?? current?.qualification?.expires_at;
    if (end) expiry = setTimeout(() => { if (disposed) return; review = undefined; if (current) current.qualification = null;
      message = 'The test result or review expired. Run the saved tests again before activation.'; render(); options.changed(); },Math.max(0,end - Date.now()) + 1);
  };
  const accept = (value: RecipeReleaseView, mutationRevision = value.revision): void => {
    current = value; expected = mutationRevision; needsReload = value.revision !== mutationRevision;
    if (!value.releases.some(item => item.sequence === targetRelease)) targetRelease = value.releases.at(-2)?.sequence ?? value.releases[0]?.sequence ?? 0;
    review = undefined; comparison = undefined; armExpiry(); options.changed();
  };
  const button = (label: string, callback: () => void, disabled = false): HTMLButtonElement => {
    const element = node('button',label); element.type = 'button'; element.className = 'recipe-editor-btn'; element.disabled = busy || disabled;
    element.style.cssText = 'max-width:100%;white-space:normal'; element.onclick = callback; return element;
  };
  const json = (parent: HTMLElement,value: unknown): HTMLPreElement => {
    const element = node('pre',JSON.stringify(value,null,2));
    element.tabIndex = 0;
    element.style.cssText = 'max-width:100%;max-height:24rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere';
    parent.append(element);
    return element;
  };
  const renderDifference = (section: HTMLElement, change: RecipeReleaseDifference): void => {
    const title = change.path.length ? change.path.join(' → ') : 'Recipe';
    section.append(node('h4', title));
    const compact = json(section, change);
    compact.setAttribute('role', 'group');
    compact.setAttribute('aria-label', `${title} comparison`);
    compact.hidden = compareChanges;
    const comparison = node('div');
    comparison.className = 'recipe-editor-release-comparison';
    comparison.hidden = !compareChanges;
    for (const side of [
      { label: 'Active recipe', present: change.before_present, value: change.before },
      { label: 'Saved draft', present: change.after_present, value: change.after },
    ]) {
      const column = node('div');
      column.append(node('strong', side.label));
      if (side.present) {
        const value = json(column, side.value);
        value.setAttribute('role', 'group');
        value.setAttribute('aria-label', `${title} · ${side.label}`);
      } else {
        column.append(node('p', 'Absent'));
      }
      comparison.append(column);
    }
    section.append(comparison);
  };
  const syncComparisonLayout = (): void => {
    const paired = desktop?.matches === true && sectionWidth >= RECIPE_EDITOR_RELEASE_MIN_WIDTH;
    if (paired === compareChanges) return;
    compareChanges = paired;
    const focused = doc.activeElement;
    for (const comparison of body.querySelectorAll<HTMLElement>('.recipe-editor-release-comparison')) {
      const compact = comparison.previousElementSibling as HTMLPreElement;
      const visible = paired ? comparison : compact;
      const hidden = paired ? compact : comparison;
      visible.hidden = false;
      let destination: HTMLElement | null = null;
      if (hidden.contains(focused)) destination = paired ? comparison.querySelector('pre') : compact;
      destination?.focus({ preventScroll: true });
      hidden.hidden = true;
      destination?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };
  const renderScheduleImpact = (parent: HTMLElement, value: RecipeReleaseReview): void => {
    const impact = value.schedule_impact;
    if (impact === undefined || impact.checked_count === 0) return;
    const section = node('section');
    section.append(node('h4', 'Schedule settings'));
    parent.append(section);
    if (impact.affected_count === 0) {
      section.append(node('p', `Checked ${impact.checked_count} enabled ${impact.checked_count === 1 ? 'schedule' : 'schedules'} for new required settings.`));
      return;
    }
    const count = impact.affected_count;
    section.append(node('p', `${count === 1 ? 'One enabled schedule needs' : `${count} enabled schedules need`} new settings. Update the settings, add a default in the draft, or pause the affected schedules before reviewing again.`));
    const list = node('ul');
    const recipeName = current?.active?.recipe.metadata?.name || options.recipeId;
    for (const schedule of impact.affected) {
      const timing = schedule.timing;
      const cadence = timing.kind === 'once'
        ? `Once · ${formatClientDateTime(timing.run_at, { includeSeconds: false })}`
        : [describeCron(timing.cron_expression), timing.time_zone].filter(Boolean).join(' · ');
      const label = `${schedule.dish_name ?? recipeName} · ${cadence}`;
      const item = node('li');
      const link = node('a', label);
      link.href = serializeShellRoute('automation', 'schedules', schedule.schedule_id);
      item.append(link, node('p', `Needs ${schedule.missing_settings.join(', ')}.`));
      list.append(item);
    }
    section.append(list);
    if (impact.affected.length < count) {
      const rest = count - impact.affected.length;
      section.append(node('p', `${rest} more ${rest === 1 ? 'schedule needs' : 'schedules need'} settings. Review again after resolving the schedules shown.`));
    }
  };
  const renderCallerImpact = (parent: HTMLElement, value: RecipeReleaseReview): void => {
    const impact = value.caller_impact;
    if (!impact) return;
    const section = node('section');
    section.append(node('h4', 'Recipe callers'));
    parent.append(section);
    const count = impact.affected_count;
    if (count === 0) {
      const checked = impact.checked_count;
      section.append(node('p', `Checked ${checked} saved local ${checked === 1 ? 'call' : 'calls'} with known targets and argument names.`));
      return;
    }
    section.append(node('p', `${count === 1 ? 'One step needs' : `${count} steps need`} input changes before activation. Update these steps or keep their inputs supported in the draft.`));
    const list = node('ul');
    for (const caller of impact.affected) {
      const item = node('li');
      const link = node('a', caller.recipe_name);
      link.href = serializeShellRoute('kitchen', 'recipe', caller.recipe_id);
      const phase = caller.phase === 'trigger' ? 'Trigger' : caller.phase === 'prefetch' ? 'Prefetch' : 'Run';
      item.append(link, node('p', `${phase} step “${caller.step_id}”`));
      if (caller.missing_inputs.length) item.append(node('p', `Needs ${caller.missing_inputs.join(', ')}.`));
      if (caller.removed_inputs.length) item.append(node('p', `Still passes removed ${caller.removed_inputs.length === 1 ? 'input' : 'inputs'} ${caller.removed_inputs.join(', ')}.`));
      list.append(item);
    }
    section.append(list);
    const remaining = count - impact.affected.length;
    if (remaining > 0) {
      section.append(node('p', `${remaining} more ${remaining === 1 ? 'step needs' : 'steps need'} changes. Review again after fixing the steps shown.`));
    }
  };
  const activationBlockers = (value: RecipeReleaseReview): string[] => {
    const schedules = value.schedule_impact?.affected_count ?? 0;
    const callers = value.caller_impact?.affected_count ?? 0;
    const reasons: string[] = [];
    if (schedules > 0) reasons.push(`${schedules} ${schedules === 1 ? 'schedule needs' : 'schedules need'} settings`);
    if (callers > 0) reasons.push(`${callers} ${callers === 1 ? 'recipe caller needs' : 'recipe callers need'} input changes`);
    return reasons;
  };
  const renderTestResults = (value: RecipeReleaseTestResult['comparison']): HTMLElement => {
    const result = node('section');
    result.setAttribute('data-release-results', '');
    result.append(node('h3', `${value.passed} passed, ${value.failed} failed`));
    const cases = value.cases.map(test => {
      const detail = node('details');
      const passed = test.candidate.passed;
      detail.append(node('summary', `${test.name}: ${passed ? 'passed' : 'failed'}`));
      for (const assertion of test.candidate.assertions) {
        if (assertion.passed) continue;
        detail.append(node('p', `Check ${assertion.index + 1}: ${assertion.message}`));
        json(detail, { present: assertion.present, actual: assertion.actual });
      }
      return { detail, passed };
    });
    const ordered = cases.map(test => test.detail);
    const failures = cases.filter(test => !test.passed).map(test => test.detail);
    if (!failures.length) {
      result.append(...ordered);
      return result;
    }

    const passes = cases.filter(test => test.passed).map(test => test.detail);
    const passedGroup = node('details');
    const passedSummary = node('summary', `${passes.length} passed ${passes.length === 1 ? 'case' : 'cases'}`);
    passedGroup.append(passedSummary);
    let openedFailure = false;
    syncTestResultsLayout = () => {
      const focused = result.contains(doc.activeElement) ? doc.activeElement as HTMLElement : null;
      const groupCases = desktop?.matches === true;
      if (groupCases) {
        if (!openedFailure) {
          failures[0]!.open = true;
          openedFailure = true;
        }
        result.append(...failures);
        if (passes.length) {
          if (passes.some(detail => detail.contains(focused))) passedGroup.open = true;
          passedGroup.append(...passes);
          result.append(passedGroup);
        }
      } else {
        result.append(...ordered);
        passedGroup.remove();
      }
      const target = !groupCases && focused === passedSummary ? passes[0]?.querySelector('summary') : focused;
      if (target) {
        if (doc.activeElement !== target) target.focus({ preventScroll: true });
        scrollBelowRecipeEditorTopbar(topbar, target, 'nearest');
      }
    };
    syncTestResultsLayout();
    return result;
  };
  const render = (): void => {
    if (disposed) return;
    syncTestResultsLayout = undefined;
    footerLayout = undefined;
    syncFooterLayout();
    body.replaceChildren();
    const stateText = error || (busy ? controller ? 'Testing the saved release draft…' : 'Loading or saving release state…' : message);
    const state = node('p', stateText);
    state.setAttribute('data-release-status',''); state.setAttribute('role',error ? 'alert' : 'status'); state.tabIndex = -1;
    state.setAttribute('data-state',error ? 'error' : busy ? 'running' : needsReload || edited ? 'stale' : current?.qualification ? 'qualified' : 'ready'); body.append(state);
    const controls = node('div'); controls.className = 'recipe-editor-actions'; controls.style.flexWrap = 'wrap'; body.append(controls);
    controls.append(button('Reload saved draft',() => { void reload(); }));
    if (!current) return;
    if (!current.supported) { body.append(node('p',current.reason)); return; }
    body.append(node('p',`Active release: ${current.active?.sequence || 'current saved recipe'}. Saved draft: ${current.draft?.revision ?? 'none'}.`));
    if (!current.managed) {
      body.append(node('p','Start reviewed releases to save this working recipe as a draft. Later ordinary saves cannot replace the active recipe. Existing schedules keep using the active version.'));
      controls.append(button('Start reviewed releases',() => { void saveDraft(); })); return;
    }
    controls.append(button(pendingSave ? 'Retry saving draft' : 'Save release draft',() => { void saveDraft(); },needsReload));
    const test = button('Test saved draft',() => { void runTests(); },!sameWorking() || needsReload); test.setAttribute('data-release-test',''); controls.append(test);
    if (controller) { const cancel = button('Cancel release tests',() => controller?.abort()); cancel.disabled = false; controls.append(cancel); }
    const qualified = !!current.qualification && current.qualification.expires_at > Date.now();
    controls.append(button('Review activation',() => { void prepare(); },!qualified || !sameWorking() || needsReload));
    if (qualified) body.append(node('p',`${current.qualification!.passed} saved cases passed on test version ${current.qualification!.suite_revision}. Valid until ${formatClientTime(current.qualification!.expires_at)}.`));
    body.append(node('p','Only the exact saved draft can be activated. Draft edits and changes to the saved tests require a fresh test run. These tests use pretend service results.'));
    if (current.releases.length > 1) {
      const restoreControls = node('div');
      restoreControls.className = 'recipe-editor-release-restore';
      const label = node('label','Release to restore'), choice = node('select'); choice.setAttribute('aria-label','Release to restore'); choice.style.maxWidth = '100%'; choice.disabled = busy;
      for (const release of [...current.releases].reverse()) { const option = node('option',`Release ${release.sequence}`); option.value = String(release.sequence); choice.append(option); }
      choice.value = String(targetRelease);
      choice.onchange = () => { targetRelease = Number(choice.value); pendingRestore = undefined; };
      label.append(choice);
      restoreControls.append(label, button(pendingRestore ? 'Retry restoring draft' : 'Restore as draft',() => { void restore(); }, needsReload));
      body.append(restoreControls);
    }
    if (comparison) body.append(renderTestResults(comparison));
    if (review) {
      const section = node('section'); section.setAttribute('data-release-review',''); section.append(node('h3',`Review draft ${review.draft_revision} before activation`));
      const impacts = node('div');
      impacts.className = 'recipe-editor-release-impacts';
      renderScheduleImpact(impacts, review);
      renderCallerImpact(impacts, review);
      section.append(impacts);
      for (const change of review.changes) renderDifference(section, change);
      if (!review.changes.length && !review.truncated) section.append(node('p','This draft has the same content as the active recipe.'));
      if (review.truncated) section.append(node('p','This summary is shortened. Review the full draft below.'));
      const full = node('details'); full.append(node('summary','Full saved draft')); json(full,current.draft?.recipe); section.append(full);
      const active = node('details'); active.append(node('summary','Full active recipe')); json(active,current.active?.recipe); section.append(active);
      const requiresReview = !sameWorking() || needsReload || review.expires_at <= Date.now();
      const blockers = activationBlockers(review);
      let footerMessage = `Draft ${review.draft_revision} · Review the changes before activating`;
      if (requiresReview) footerMessage = 'Review the current saved draft before activating.';
      if (blockers.length > 0) footerMessage = blockers.join(' · ');
      if (busy || error) footerMessage = stateText;
      const action = button(pendingActivation ? 'Retry activation' : 'Activate reviewed draft', () => { void activate(); },
        requiresReview || blockers.length > 0);
      const footer = node('div');
      footer.className = 'recipe-editor-release-footer';
      footer.append(node('p', footerMessage), action);
      section.append(footer);
      body.append(section);
      footerLayout = { section, footer, action };
      syncFooterLayout();
    }
  };
  const perform = async (operation: () => Promise<void>, focus?: 'review' | 'test-results' | 'preserve'): Promise<void> => {
    if (busy || disposed) return;
    const trackFocus = focus !== undefined && focus !== 'preserve' && desktop?.matches === true;
    busy = true;
    error = '';
    render();
    // The pending render replaces the opener. Focus the status so completion can tell if focus moved away.
    if (trackFocus && root.open) status({ preventScroll: true });
    options.changed();
    try { await operation(); } catch (cause) { if (!disposed) {
      error = cause instanceof Error ? cause.message : String(cause); comparison = undefined;
      if (cause instanceof RpcError
        && (cause.code === 'recipe_release_schedule_conflict' || cause.code === 'recipe_release_caller_conflict')) {
        pendingActivation = undefined;
        review = undefined;
        armExpiry();
      } else {
        if (current) current.qualification = null;
        if (!pendingActivation) review = undefined;
      }
    } }
    finally {
      if (!disposed) {
        const ownsFocus = focus !== 'preserve' && (!trackFocus || (root.open && root.contains(doc.activeElement)));
        busy = false;
        render();
        if (ownsFocus) {
          let heading: HTMLElement | null = null;
          if (trackFocus && desktop?.matches === true && !error && sameWorking() && !needsReload) {
            if (focus === 'review' && review && review.expires_at > Date.now()) {
              heading = body.querySelector('[data-release-review] > h3');
            } else if (focus === 'test-results' && comparison && comparison.failed > 0) {
              heading = body.querySelector('[data-release-results] > h3');
            }
          }
          if (heading) {
            heading.tabIndex = -1;
            heading.focus({ preventScroll: true });
            scrollBelowRecipeEditorTopbar(topbar, heading, 'start');
          } else {
            status();
          }
        }
        options.changed();
      }
    }
  };
  const reload = async (preserveFocus = false): Promise<void> => {
    if (options.hasUnsavedChanges() && !confirm('Discard unsaved recipe edits and load the saved release draft?')) return;
    const before = workingEpoch, priorExpected = expected;
    await perform(async () => { const value = await options.caller.get({ recipe_id: options.recipeId }); if (disposed) return;
      if (before !== workingEpoch) { accept(value,priorExpected); needsReload = true; edited = true; message = 'Newer working edits were kept. Reload explicitly before continuing with saved release state.'; return; }
      accept(value); pendingSave = undefined; pendingActivation = undefined; pendingRestore = undefined;
      if (value.managed && value.draft) options.loadRecipe(value.draft.recipe);
      // Loading updates the editor epoch synchronously. Acknowledge that saved
      // snapshot after its change notification, so it remains ready for tests.
      edited = false;
      message = value.managed ? `Loaded release draft ${value.draft!.revision}. The active recipe was not changed.` : 'Reviewed releases have not been started for this local recipe.';
    }, preserveFocus ? 'preserve' : undefined);
  };
  const saved = (value: RecipeReleaseMutation, recipe: RecipeDefinition, unchanged: boolean): void => {
    accept(value,value.mutation_revision); options.draftSaved(recipe,unchanged,value.op_warnings ?? []); edited = !unchanged;
    message = `Saved release draft ${value.saved_draft!.revision}. The active recipe was not changed.${needsReload ? ' Newer changes exist; reload before continuing.' : ''}`;
  };
  const saveDraft = async (): Promise<void> => {
    const before = workingEpoch;
    await perform(async () => {
      const recipe = structuredClone(options.getRecipe());
      if (recipe.recipe_id !== options.recipeId) throw new Error('Save this recipe under its new id and reopen it before using reviewed releases.');
      if (!current?.supported || !current.active) throw new Error('Load the release state for a saved local recipe first.');
      pendingSave ??= { recipe_id: options.recipeId,expected_revision: expected,expected_active_digest: current.active.digest,request_id: crypto.randomUUID(),candidate: recipe };
      const snapshot = structuredClone(pendingSave.candidate), result = await options.caller.save(structuredClone(pendingSave)); if (disposed) return;
      pendingSave = undefined; pendingActivation = undefined; pendingRestore = undefined; saved(result,snapshot,before === workingEpoch);
    });
  };
  const runTests = async (): Promise<void> => {
    if (!current?.draft || !sameWorking() || busy || needsReload) return;
    const draft = current.draft.revision; review = undefined; current.qualification = null; comparison = undefined; controller = new AbortController(); const signal = controller.signal;
    await perform(async () => { try {
      assertWorking();
      const value = await options.caller.test({ recipe_id: options.recipeId,expected_revision: expected,draft_revision: draft },signal); signal.throwIfAborted();
      if (disposed) return; accept(value); comparison = value.comparison;
      message = edited ? 'Working edits changed while tests ran. Save and test the new draft.' : value.qualification ? 'Saved draft passed. Review the changes before activation.' : 'Saved draft did not pass. Review the failed checks below.';
    } catch (cause) { if (signal.aborted) throw new Error('Release tests cancelled. No passing result was kept.'); throw cause; }
    finally { controller = undefined; } }, 'test-results');
  };
  const prepare = async (): Promise<void> => {
    if (!current?.draft || !current.qualification || !sameWorking() || needsReload) return;
    await perform(async () => { assertWorking(); const value = await options.caller.prepare({ recipe_id: options.recipeId,expected_revision: expected,draft_revision: current!.draft!.revision,receipt_id: current!.qualification!.receipt_id });
      if (disposed) return; review = value; pendingActivation = undefined; armExpiry(); message = 'Review the before and after values. Activate only when these are the intended changes.'; }, 'review');
  };
  const activate = async (): Promise<void> => {
    if (!review || !sameWorking() || needsReload || activationBlockers(review).length > 0) return;
    const before = workingEpoch;
    await perform(async () => {
      assertWorking();
      // D-410 ruling 17 — the activation pending before this one, for one the owner cancels at the warning of what it
      // would let an AI automation's records start: nothing was sent, so there is nothing to retry and nothing failed.
      const prior = pendingActivation;
      pendingActivation ??= { recipe_id: options.recipeId,expected_revision: expected,review_id: review!.review_id,request_id: crypto.randomUUID() };
      let value: Awaited<ReturnType<RecipeReleaseCaller['activate']>>;
      try { value = await options.caller.activate(structuredClone(pendingActivation)); } catch (cause) {
        if ((cause as { code?: unknown } | null)?.code !== 'aborted') throw cause;
        pendingActivation = prior; return;
      }
      if (disposed) return;
      pendingActivation = undefined; accept(value,value.mutation_revision); options.draftSaved(value.activated!.recipe,before === workingEpoch); options.activated(value.activated!.sequence);
      message = `Activated release ${value.activated!.sequence}.${needsReload ? ' Newer changes exist; reload before continuing.' : ''}`;
    });
  };
  const restore = async (): Promise<void> => {
    if (!current?.active || needsReload) return;
    // D-201 Slice 10BW (10BS finding 19) — a saved draft that was never
    // activated is replaced: asked first, as unsaved edits are. It was replaced
    // unasked, kept only in a draft history no screen offers, and an undo after
    // brought it back only unsaved.
    const unsaved = options.hasUnsavedChanges();
    // D-201 Slice 10CB (10BX finding 14) — never activated: a draft that is no
    // release. One restored from a release was asked about as never activated,
    // though replacing it loses nothing.
    const unactivated = current.draft !== null && current.draft.digest !== current.active.digest
      && !current.releases.some((release) => release.digest === current!.draft!.digest);
    if ((unsaved || unactivated) && !confirm(unsaved && unactivated
      ? 'Discard unsaved edits, and replace the saved draft, which was never activated, with the selected release?'
      : unsaved
        ? 'Discard unsaved edits and restore the selected release as a new draft?'
        : 'Replace the saved draft, which was never activated, with the selected release as a new draft?')) return;
    const before = workingEpoch;
    await perform(async () => {
      pendingRestore ??= { recipe_id: options.recipeId,expected_revision: expected,expected_active_digest: current!.active!.digest,request_id: crypto.randomUUID(),sequence: targetRelease };
      const value = await options.caller.restore(structuredClone(pendingRestore)); if (disposed) return;
      pendingRestore = undefined; accept(value,value.mutation_revision);
      if (before !== workingEpoch) { needsReload = true; edited = true; message = 'The release was restored as a saved draft. Newer working edits were kept; reload explicitly to open the restored draft.'; return; }
      options.loadRecipe(value.saved_draft!.recipe); edited = false;
      message = `Restored release ${targetRelease} as draft ${value.saved_draft!.revision}. Test and review it before activation.`;
    });
  };
  root.ontoggle = () => { if (root.open && !current && !busy) void reload(desktop?.matches); };
  root.onkeydown = event => { if (!event.isComposing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault(); if (options.hasUnsavedChanges() || !current?.managed || pendingSave) void saveDraft();
  } };
  render(); armExpiry();
  const resize = desktop && typeof ResizeObserver === 'function'
    ? new ResizeObserver(([entry]) => {
      if (!entry) return;
      sectionWidth = entry.contentRect.width;
      syncComparisonLayout();
    })
    : undefined;
  resize?.observe(root);
  const syncDesktopLayout = (): void => {
    syncComparisonLayout();
    syncTestResultsLayout?.();
  };
  desktop?.addEventListener('change', syncDesktopLayout);
  return { element: root, saveDraft, managesCurrentRecipe: () => current?.managed === true,hasInFlightWork: () => busy,
    setTopbar(value: HTMLElement) { topbar = value; syncFooterLayout(); },
    recipeChanged() { workingEpoch++; edited = true; review = undefined; pendingSave = undefined; pendingActivation = undefined; pendingRestore = undefined; render(); },
    dispose() {
      disposed = true;
      controller?.abort();
      if (expiry) clearTimeout(expiry);
      disposeFooterLayout?.();
      resize?.disconnect();
      desktop?.removeEventListener('change', syncDesktopLayout);
      root.remove();
    } };
};
