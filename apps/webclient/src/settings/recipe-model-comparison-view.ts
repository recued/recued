import type { RecipeComparisonModel, RecipeModelComparisonResult, RecipeModelComparisonReview, RecipeModelComparisonSide } from '@recued/contracts';
import { e } from '@recued/ui-shared';

export const comparisonModelLabel = ({ model, provider, label }: RecipeComparisonModel): string => `${model} · ${provider} · ${label}`;
export const MODEL_COMPARISON_WIDE = '(min-width: 1024px) and (hover: hover) and (pointer: fine)';
const json = (value: unknown): string => JSON.stringify(value, null, 2) ?? '';
const count = new Intl.NumberFormat();

export const renderModelReview = (review: RecipeModelComparisonReview) => `
  <div class="model-compare-review-heading">
    <h3 tabindex="-1" data-model-compare-focus="review">Review the model requests</h3>
    <p>${e(review.models.map(comparisonModelLabel).join(' and '))}</p>
  </div>
  <details>
    <summary>Instructions and output fields</summary>
    <pre>${e(review.instructions)}</pre>
  </details>
  <h4>Sample</h4>
  <pre aria-label="Sample sent to both models">${e(review.sample)}</pre>
`;

const verdict = (side: RecipeModelComparisonSide, index: number) => {
  const outcome = side.error ? undefined : side.checks?.[index];
  return outcome === true ? '<span class="model-compare-pass">Passed</span>'
    : outcome === false ? '<span class="model-compare-fail">Failed</span>' : '<span>Not checked</span>';
};

export const renderModelResults = (result: RecipeModelComparisonResult, review: RecipeModelComparisonReview) => {
  const sameName = result.sides[0].source.model === result.sides[1].source.model;
  const heading = (side: RecipeModelComparisonSide) => e(sameName ? comparisonModelLabel(side.source) : side.source.model);
  return `
  <h3 tabindex="-1" data-model-compare-focus="result">Comparison results</h3>
  <div class="model-compare-models">${result.sides.map(side => `<article aria-label="${e(comparisonModelLabel(side.source))}">
    <h4>${e(side.source.model)}</h4>
    <p class="model-compare-source" title="${e(`${side.source.provider} · ${side.source.label}`)}">${e(side.source.provider)} · ${e(side.source.label)}</p>
    <p>${count.format(side.elapsed_ms)} ms${side.usage ? ` · ${count.format(side.usage.total_tokens)} tokens` : ''}</p>
    ${side.error ? `<p class="model-compare-fail">${e(side.error)}</p>` : ''}
  </article>`).join('')}</div>
  <table class="model-compare-checks" aria-label="Saved checks" role="table">
    <thead role="rowgroup"><tr role="row">
      <th scope="col" role="columnheader">Saved check</th><th scope="col" role="columnheader">Expected</th>
      ${result.sides.map(side => `<th scope="col" role="columnheader">${heading(side)}</th>`).join('')}
    </tr></thead>
    <tbody role="rowgroup">${review.checks.map((check, index) => `<tr role="row">
      <th scope="row" role="rowheader">${e(check.path.join('.') || 'Whole output')}</th>
      <td class="model-compare-expected" role="cell">
        <span class="model-compare-card-label" aria-hidden="true">Expected</span>
        <code>${e(check.kind === 'exists' ? check.expected ? 'Present' : 'Missing' : json(check.expected))}</code>
      </td>
      ${result.sides.map(side => `<td role="cell">
        <span class="model-compare-card-label" aria-hidden="true">${heading(side)}</span>${verdict(side, index)}
      </td>`).join('')}
    </tr>`).join('')}</tbody>
  </table>
  <div class="model-compare-models">${result.sides.map(side => `<div role="group" aria-label="${e(`Details for ${comparisonModelLabel(side.source)}`)}">
    <details>
      <summary>${heading(side)} request details</summary>
      <p>${e(comparisonModelLabel(side.source))}</p>
      ${side.answered_model && side.answered_model !== side.source.model ? `<p>Answered by ${e(side.answered_model)}</p>` : ''}
      ${side.usage ? `<p>${count.format(side.usage.input_tokens)} input tokens · ${count.format(side.usage.output_tokens)} output tokens</p>` : ''}
    </details>
    ${side.validation_errors?.length ? `<details>
      <summary>${heading(side)} validation details</summary>
      <ul aria-label="Validation errors">${side.validation_errors.map(issue => `<li>${e(issue)}</li>`).join('')}</ul>
    </details>` : ''}
    ${side.output !== undefined ? `<details>
      <summary>${heading(side)} output</summary>
      <pre>${e(json(side.output))}</pre>
    </details>` : ''}
  </div>`).join('')}</div>
  <details class="model-compare-reviewed">
    <summary>Reviewed sample and instructions</summary>
    <h4>Instructions and output fields</h4>
    <pre>${e(review.instructions)}</pre>
    <h4>Sample</h4>
    <pre aria-label="Reviewed sample">${e(review.sample)}</pre>
  </details>`;
};

export const RECIPE_MODEL_COMPARISON_STYLES = `
dialog[data-chat-file-picker].recipe-model-comparison[open] {
  width: min(660px, calc(100vw - 20px)); max-width: none;
  height: min(720px, calc(100dvh - 20px)); max-height: none; padding: 16px;
  border-radius: var(--wc-radius-lg, 14px);
}
dialog.recipe-model-comparison > h2 { margin: 0 0 12px; }
dialog.recipe-model-comparison .model-compare-layout {
  display: grid; flex: 1; min-height: 0; grid-template-rows: minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr); gap: 12px; overflow: hidden;
}
.recipe-model-comparison .model-compare-pane {
  min-width: 0; min-height: 0; padding: 12px; overflow: auto; overscroll-behavior: contain;
  border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px);
}
.recipe-model-comparison :is(h3,h4,p,ul) { margin: 0; }
.recipe-model-comparison h3 { margin-bottom: 10px; font-size: 15px; }
.recipe-model-comparison h4 { font-size: 13px; }
.recipe-model-comparison .model-compare-fields { display: grid; gap: 10px; align-content: start; }
.recipe-model-comparison .model-compare-field { display: grid; gap: 4px; min-width: 0; font-size: 13px; }
.recipe-model-comparison select {
  height: 40px; min-width: 0; max-width: 100%; text-overflow: ellipsis; font-size: 13px;
}
.recipe-model-comparison .model-compare-setup-actions { margin-top: 12px; }
.recipe-model-comparison .model-compare-layout[data-stage="review"] .model-compare-setup { display: none; }
.recipe-model-comparison .model-compare-sample { background: var(--surface-sunk); }
.recipe-model-comparison .model-compare-review-heading p { margin: 0 0 8px; color: var(--fg-muted); font-size: 13px; }
.recipe-model-comparison :is(summary,button,select):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.recipe-model-comparison :is(h2,h3,.model-compare-pane):focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.recipe-model-comparison summary { cursor: pointer; padding: 8px 0; font-weight: 600; }
.recipe-model-comparison pre {
  margin: 4px 0 12px; padding: 10px; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 2;
  font: 12px/1.5 ui-monospace, monospace; background: var(--surface); border: 1px solid var(--border);
  border-radius: var(--wc-radius, 8px);
}
dialog.recipe-model-comparison .file-picker-actions { padding-top: 12px; align-items: center; }
dialog.recipe-model-comparison button { margin: 0; min-height: 40px; padding: 6px 10px; font-weight: 600; }
.recipe-model-comparison button[aria-disabled="true"] { opacity: .6; cursor: default; }
.recipe-model-comparison .model-compare-primary {
  background: var(--accent); border-color: var(--accent); color: var(--on-accent);
}
.recipe-model-comparison .model-compare-feedback { flex: 1 1 16rem; min-width: 0; max-height: 30dvh; overflow: auto; font-size: 13px; }
.recipe-model-comparison .model-compare-feedback p { margin: 0; }
.recipe-model-comparison .model-compare-notice { color: var(--fg-muted); }
.recipe-model-comparison .model-compare-feedback p + p { margin-top: 4px; }
.recipe-model-comparison .model-compare-models {
  display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; margin-bottom: 10px;
}
.recipe-model-comparison .model-compare-models article {
  padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--wc-radius, 8px);
  background: var(--surface-sunk); font-size: 13px;
}
.recipe-model-comparison .model-compare-source {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fg-muted);
}
.recipe-model-comparison .model-compare-checks {
  width: 100%; table-layout: fixed; border-collapse: collapse; margin: 0 0 10px; font-size: 13px;
}
.recipe-model-comparison .model-compare-checks :is(th,td) {
  padding: 7px 8px; vertical-align: top; text-align: start; border-bottom: 1px solid var(--border);
}
.recipe-model-comparison .model-compare-checks thead { background: var(--surface-sunk); }
.recipe-model-comparison .model-compare-checks code { white-space: pre-wrap; overflow-wrap: anywhere; }
.recipe-model-comparison .model-compare-card-label { display: none; }
.recipe-model-comparison .model-compare-pass { color: var(--success); font-weight: 600; }
.recipe-model-comparison :is(.model-compare-fail, [role="alert"]) { color: var(--danger); }
.recipe-model-comparison .model-compare-reviewed { border-top: 1px solid var(--border); }
@media ${MODEL_COMPARISON_WIDE} {
  dialog[data-chat-file-picker].recipe-model-comparison[open] {
    width: min(1100px, calc(100vw - 48px)); height: min(720px, calc(100dvh - 36px));
  }
  .recipe-model-comparison .model-compare-layout[data-stage="review"] {
    grid-template-columns: minmax(275px, 34fr) minmax(0, 66fr);
  }
  .recipe-model-comparison .model-compare-layout[data-stage="review"] .model-compare-setup { display: block; }
  .recipe-model-comparison .model-compare-layout[data-stage="setup"] .model-compare-fields {
    grid-template-columns: repeat(2,minmax(0,1fr));
  }
  .recipe-model-comparison .model-compare-layout[data-stage="setup"] .model-compare-field:first-child { grid-column: 1 / -1; }
  .recipe-model-comparison[data-stage="review"] .model-compare-back { display: none; }
}
@media (max-width: 580px) {
  dialog[data-chat-file-picker].recipe-model-comparison[open] { padding: 12px; }
  dialog.recipe-model-comparison :is(button,select) { min-height: 44px; }
  .recipe-model-comparison .model-compare-feedback { flex-basis: 100%; }
  .recipe-model-comparison .model-compare-checks,
  .recipe-model-comparison .model-compare-checks tbody { display: block; }
  .recipe-model-comparison .model-compare-checks thead {
    position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%);
  }
  .recipe-model-comparison .model-compare-checks tr[role="row"]:has([scope="row"]) {
    display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); row-gap: 4px;
    padding: 8px 0; border-bottom: 1px solid var(--border);
  }
  .recipe-model-comparison .model-compare-checks :is(th,td) { border: 0; padding: 0 6px; }
  .recipe-model-comparison .model-compare-checks :is([scope="row"], .model-compare-expected) { grid-column: 1 / -1; }
  .recipe-model-comparison .model-compare-card-label {
    display: block; color: var(--fg-muted); font-size: 12px; overflow-wrap: anywhere;
  }
}
`;
