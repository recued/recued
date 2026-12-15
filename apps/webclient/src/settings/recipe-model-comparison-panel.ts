import {
  recipeModelComparisonStepIds, type RecipeModelComparisonCatalog, type RecipeModelComparisonRequest,
  type RecipeModelComparisonResult, type RecipeModelComparisonReview, type RecipeRegressionRead, type RecipeRegressionVersion,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { MODEL_COMPARISON_WIDE, comparisonModelLabel, renderModelResults, renderModelReview } from './recipe-model-comparison-view.js';

export { RECIPE_MODEL_COMPARISON_STYLES } from './recipe-model-comparison-view.js';

export interface RecipeModelComparisonPorts {
  catalog(): Promise<RecipeModelComparisonCatalog>;
  read(recipeId: string): Promise<RecipeRegressionRead>;
  preview(request: RecipeModelComparisonRequest): Promise<RecipeModelComparisonReview>;
  run(reviewId: string): Promise<RecipeModelComparisonResult>;
}

const TITLE = 'Compare models on a saved recipe case';
const ERROR_ID = 'recipe-model-comparison-error';
type Stage = 'setup' | 'review' | 'results';
type Operation = 'list' | 'suite' | 'preview' | 'run';

export const mountRecipeModelComparisonPanel = (doc: Document, host: HTMLElement, ports: RecipeModelComparisonPorts) => {
  const launcher = doc.createElement('button');
  launcher.type = 'button'; launcher.className = 'rx-btn'; launcher.textContent = TITLE;
  launcher.setAttribute('aria-haspopup', 'dialog');
  const launchStatus = doc.createElement('p');
  launchStatus.setAttribute('role', 'status'); launchStatus.hidden = true;
  host.append(launcher, launchStatus);
  const button = (label: string, focus: string) => {
    const node = doc.createElement('button');
    node.type = 'button'; node.textContent = label; node.dataset.modelCompareFocus = focus;
    node.tabIndex = 0;
    return node;
  };
  const setup = doc.createElement('section');
  setup.className = 'model-compare-pane model-compare-setup'; setup.setAttribute('aria-label', 'Comparison setup');
  const sample = doc.createElement('section');
  sample.className = 'model-compare-pane model-compare-sample'; sample.setAttribute('aria-label', 'Sample review');
  sample.tabIndex = 0;
  const results = doc.createElement('section');
  results.className = 'model-compare-pane'; results.setAttribute('aria-label', 'Model comparison evidence');
  results.tabIndex = 0;
  const feedback = doc.createElement('div'); feedback.className = 'model-compare-feedback';
  const notice = doc.createElement('p'); notice.className = 'model-compare-notice';
  notice.textContent = 'Both models receive the reviewed sample and instructions. Requests count toward your AI usage.';
  const status = doc.createElement('p'); status.setAttribute('role', 'status');
  const alert = doc.createElement('p'); alert.id = ERROR_ID; alert.setAttribute('role', 'alert');
  feedback.append(notice, status, alert);
  const back = button('Back to setup', 'back'); back.className = 'model-compare-back';
  const viewResults = button('View results', 'view-results');
  const primary = button('Review sample', 'primary'); primary.className = 'model-compare-primary';

  let stage: Stage = 'setup';
  let frame: ReturnType<typeof createFilePickerDialog<never>> | undefined;
  let catalog: RecipeModelComparisonCatalog | undefined, suite: RecipeRegressionVersion | null = null;
  let recipeId = '', caseId = '', stepId = '', first = '', second = '';
  let review: RecipeModelComparisonReview | null = null, result: RecipeModelComparisonResult | null = null;
  let readyToRun = false, refreshRequired = false, busy: Operation | null = null, disposed = false;
  let error = '';
  let setupMarkup = '', shownReview: RecipeModelComparisonReview | null = null, shownResult: RecipeModelComparisonResult | null = null;

  const clearReview = () => { review = null; result = null; readyToRun = false; stage = 'setup'; error = ''; };
  const cases = () => suite?.suite.cases.filter(test => recipeModelComparisonStepIds(suite!.suite, test).length) ?? [];
  const steps = () => {
    const test = suite?.suite.cases.find(item => item.id === caseId);
    return test && suite ? recipeModelComparisonStepIds(suite.suite, test) : [];
  };
  const request = (): RecipeModelComparisonRequest | undefined =>
    suite && recipeId && steps().includes(stepId) && first && second && first !== second
      ? { recipe_id: recipeId, revision: suite.revision, case_id: caseId, step_id: stepId, models: [first, second] }
      : undefined;

  const option = (id: string, text: string, picked: string) =>
    `<option value="${e(id)}"${id === picked ? ' selected' : ''}>${e(text)}</option>`;
  const field = (name: string, text: string, options: string) =>
    `<label class="model-compare-field"><span>${e(text)}</span><select data-model-compare-field="${name}" data-model-compare-focus="${name}"${busy ? ' disabled' : ''}>${options}</select></label>`;

  const renderSetup = () => {
    if (!catalog) return '';
    const { models, recipes } = catalog;
    const choices = cases();
    const available = recipes.length > 0 && models.length >= 2;
    const renderModels = (picked: string) => option('', 'Choose a model', picked)
      + models.map(item => option(item.id, comparisonModelLabel(item), picked)).join('');
    return `<h3 tabindex="-1" data-model-compare-focus="setup">Recipe and models</h3>
      ${available ? `<div class="model-compare-fields">
        ${field('recipe', 'Recipe', option('', 'Choose a recipe', recipeId)
          + recipes.map(item => option(item.recipe_id, item.title, recipeId)).join(''))}
        ${suite && choices.length ? field('case', 'Saved case', option('', 'Choose a saved case', caseId)
          + choices.map(item => option(item.id, item.name, caseId)).join('')) : ''}
        ${suite && choices.length ? field('step', 'Extraction step', option('', 'Choose an extraction step', stepId)
          + steps().map(id => option(id, id, stepId)).join('')) : ''}
        ${field('first', 'First model', renderModels(first))}
        ${field('second', 'Second model', renderModels(second))}
      </div>
      ${suite && !choices.length ? '<p>This suite needs an output check on a sequential text extraction step.</p>' : ''}
      ${first && first === second ? '<p>Choose two different model sources.</p>' : ''}`
    : `<p>${recipes.length ? 'Configure two model sources in Providers.' : 'Save a recipe test in Kitchen to compare its extraction step.'}</p>`}
      <div class="model-compare-setup-actions">
        <button type="button" tabindex="0" data-model-compare-action="refresh" data-model-compare-focus="refresh" aria-disabled="${!!busy}">Refresh choices</button>
      </div>`;
  };
  const setMessage = (element: HTMLElement, text: string) => {
    if (element.textContent !== text) element.textContent = text;
    element.hidden = !text;
  };
  const focus = (key: string) => frame?.dialog
    .querySelector<HTMLElement>(`[data-model-compare-focus="${key}"]`)?.focus({ preventScroll: true });

  function render(focusKey?: string): void {
    if (disposed) return;
    setMessage(launchStatus, busy === 'run' && !frame?.alive() ? 'Comparing models…' : '');
    if (!frame?.alive()) return;
    const active = doc.activeElement;
    const remembered = active?.getAttribute('data-model-compare-focus');
    const markup = renderSetup();
    if (setupMarkup !== markup) {
      setupMarkup = markup;
      setup.innerHTML = markup;
    }
    if (shownReview !== review) {
      shownReview = review;
      sample.innerHTML = review ? renderModelReview(review) : '';
      sample.scrollTop = 0;
    }
    if (shownResult !== result) {
      shownResult = result;
      results.innerHTML = result && review ? renderModelResults(result, review) : '';
      results.scrollTop = 0;
    }
    frame.dialog.dataset.stage = frame.body.dataset.stage = stage;
    setup.hidden = stage === 'results';
    sample.hidden = stage !== 'review';
    results.hidden = stage !== 'results';
    notice.hidden = stage !== 'review';
    setMessage(alert, error);
    setMessage(status, busy === 'run' ? 'Comparing models…' : busy ? 'Loading review data…' : '');
    feedback.hidden = notice.hidden && alert.hidden && status.hidden;
    back.hidden = stage === 'setup';
    viewResults.hidden = stage !== 'setup' || !result;
    viewResults.setAttribute('aria-disabled', String(!!busy));
    back.setAttribute('aria-disabled', String(!!busy));
    primary.hidden = stage === 'results';
    primary.textContent = !catalog ? 'Load saved cases' : busy === 'run' ? 'Comparing…' : stage === 'review'
      ? readyToRun ? 'Run comparison' : 'Review again' : refreshRequired ? 'Review again' : 'Review sample';
    primary.setAttribute('aria-disabled', String(!!busy || !!catalog && !request()));
    if (error) primary.setAttribute('aria-describedby', ERROR_ID);
    else if (stage === 'review') primary.setAttribute('aria-describedby', notice.id);
    else primary.removeAttribute('aria-describedby');
    if (focusKey) focus(focusKey);
    else if (remembered && active && !active.isConnected) focus(remembered);
  }

  async function work(phase: Operation, perform: () => Promise<void>, returnFocus: string, resultFocus?: () => string): Promise<void> {
    if (disposed || busy) return;
    const owner = frame;
    busy = phase; error = ''; render();
    try {
      await perform();
    } catch (cause) {
      if (disposed) return;
      const failure = classifyRpcError(cause);
      error = failure.code === 'unknown_method' ? 'Model comparison is unavailable on this server.' : failure.copy;
      if (phase === 'run' || phase === 'preview' && failure.code === 'resource_changed') refreshRequired = true;
    } finally {
      busy = null;
      if (!disposed) {
        const activeKey = doc.activeElement?.getAttribute('data-model-compare-focus');
        const ownsFocus = owner === frame && (activeKey === returnFocus || doc.activeElement === doc.body);
        // A completed run changes the visible stage even if the dialog was reopened during the request.
        const focusKey = !error && stage === 'results' && phase === 'run' ? 'result'
          : ownsFocus ? error ? returnFocus : resultFocus?.() ?? returnFocus : undefined;
        render(focusKey);
      }
    }
  }

  // A new case revision or provider configuration needs a new review. Keep
  // the user's choices by ID and require a replacement only when an ID is gone.
  async function refreshChoices(): Promise<void> {
    const updated = await ports.catalog();
    if (disposed) return;
    const currentRecipe = updated.recipes.some(item => item.recipe_id === recipeId) ? recipeId : '';
    const currentSuite = currentRecipe ? (await ports.read(currentRecipe)).version : null;
    if (disposed) return;
    const initial = !catalog;
    catalog = updated;
    recipeId = currentRecipe;
    suite = currentSuite;
    if (!cases().some(test => test.id === caseId)) caseId = '';
    if (!steps().includes(stepId)) stepId = '';
    first = initial ? updated.models[0]?.id ?? '' : updated.models.some(model => model.id === first) ? first : '';
    second = initial ? updated.models[1]?.id ?? '' : updated.models.some(model => model.id === second) ? second : '';
    refreshRequired = false;
  }

  function load(): void {
    if (busy) return;
    const returnFocus = catalog ? 'refresh' : 'primary';
    clearReview();
    void work('list', refreshChoices, returnFocus, () => catalog?.recipes.length && catalog.models.length >= 2 ? 'recipe' : 'refresh');
  }

  primary.addEventListener('click', () => {
    if (disposed || busy || stage === 'results') return;
    primary.focus({ preventScroll: true });
    if (!catalog) { load(); return; }
    if (!request()) return;
    if (stage === 'review' && review && readyToRun) {
      const reviewId = review.review_id;
      readyToRun = false;
      void work('run', async () => {
        const comparison = await ports.run(reviewId);
        if (disposed) return;
        result = comparison; stage = 'results';
      }, 'primary');
      return;
    }
    void work('preview', async () => {
      if (refreshRequired) await refreshChoices();
      if (disposed) return;
      const input = request();
      if (!input) {
        clearReview();
        error = 'The saved case or model choices changed. Choose the inputs to review again.';
        return;
      }
      const prepared = await ports.preview(input);
      if (disposed) return;
      review = prepared; result = null; readyToRun = true; stage = 'review';
    }, 'primary', () => 'review');
  });
  back.addEventListener('click', () => {
    if (busy) return;
    stage = 'setup';
    render(catalog?.recipes.length && catalog.models.length >= 2 ? 'recipe' : 'setup');
  });
  viewResults.addEventListener('click', () => {
    if (busy || !result) return;
    stage = 'results'; render('result');
  });
  setup.addEventListener('click', event => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-model-compare-action="refresh"]');
    if (!target || busy) return;
    target.focus({ preventScroll: true }); load();
  });
  setup.addEventListener('change', event => {
    const target = event.target as HTMLSelectElement;
    const field = target.dataset.modelCompareField;
    if (!field || busy) return;
    clearReview();
    switch (field) {
      case 'recipe': {
        const id = target.value;
        recipeId = id; suite = null; caseId = ''; stepId = '';
        if (id) {
          void work('suite', async () => {
            const loaded = await ports.read(id);
            if (disposed) return;
            suite = loaded.version;
            caseId = cases()[0]?.id ?? '';
            stepId = steps()[0] ?? '';
            if (!suite) error = 'These saved tests are no longer available. Refresh the choices.';
          }, 'recipe');
          return;
        }
        break;
      }
      case 'case': caseId = target.value; stepId = steps()[0] ?? ''; break;
      case 'step': stepId = target.value; break;
      case 'first': first = target.value; break;
      case 'second': second = target.value; break;
    }
    render(field);
  });

  const show = () => {
    if (disposed || frame?.alive()) return;
    launcher.focus({ preventScroll: true });
    const ui = createFilePickerDialog<never>(doc, TITLE);
    frame = ui;
    ui.dialog.classList.add('recipe-model-comparison');
    ui.heading.tabIndex = -1;
    ui.body.classList.add('model-compare-layout');
    notice.id = 'recipe-model-comparison-usage';
    ui.cancel.textContent = 'Close'; ui.cancel.tabIndex = 0;
    ui.body.append(setup, sample, results);
    ui.actions.append(feedback, back, viewResults, primary);
    const wide = doc.defaultView?.matchMedia(MODEL_COMPARISON_WIDE);
    const reflow = () => {
      if (!wide?.matches && stage === 'review' && (setup.contains(doc.activeElement) || doc.activeElement === doc.body)) focus('review');
      else if (wide?.matches && stage === 'review' && doc.activeElement === back) focus('primary');
    };
    wide?.addEventListener('change', reflow);
    ui.signal.addEventListener('abort', () => {
      wide?.removeEventListener('change', reflow);
      if (frame === ui) { frame = undefined; render(); }
    }, { once: true });
    render();
    ui.show();
    if (stage === 'results') focus('result');
    else if (stage === 'review') focus('review');
    else if (catalog?.recipes.length && catalog.models.length >= 2) focus('recipe');
    else primary.focus({ preventScroll: true });
    if (!catalog && !error && !busy) load();
  };
  launcher.addEventListener('click', show);
  return {
    close: () => frame?.close(),
    hasInFlightWork: () => busy === 'run',
    dispose: () => {
      disposed = true;
      frame?.close();
      launcher.removeEventListener('click', show);
      launcher.remove();
      launchStatus.remove();
    },
  };
};
