import type { Dish, DishReview, DishReviewRequest } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { AUTOMATION_ACTION_ATTR, AUTOMATION_RULE_ID_ATTR } from './by-recipe.js';
import { dishStartSummary, renderDishStarts, type StartsView } from './dish-starts.js';

export interface DishDecision {
  request: DishReviewRequest;
  original: Dish;
  review?: DishReview;
  /** A server before 26.12.26 gives no review. Nobody should lose the way to pause an automation for that: it asks
   *  plainly and sends the call that such a server knows. */
  plain?: boolean;
  changed?: boolean;
  error?: string;
  written?: boolean;
  partial?: boolean;
  returnToMenu: boolean;
}

const words = {
  resume: ['Resume all starts?', 'Resume all', 'This turns paused rules back on and restarts rules stopped after failures.'],
  pause: ['Pause this dish?', 'Pause dish', 'Automatic starts will stop. You can still run the recipe by hand. Work already in progress can continue.'],
  remove: ['Remove this dish?', 'Remove dish', 'This permanently removes the dish, its settings, linked rules and saved working memory. Past runs stay in Logs.'],
} as const;

export const renderDishDecision = (
  decision: DishDecision, dishes: readonly Dish[], identity: (d: Dish) => string,
  view: StartsView, saving: boolean, loading: boolean, unavailable: boolean,
): string => {
  const { request, review, plain, changed, written, partial, error } = decision;
  const { dish_id, action } = request;
  const dish = dishes.find(d => d.dish_id === dish_id);
  const [title, confirm, description] = words[action];
  const successor = dishes.find(d => d.dish_id === review?.next_main);
  const main = action === 'remove' && dish?.is_default
    ? successor ? `${successor.name || identity(successor)} becomes Main for this recipe.` : 'This recipe will have no main dish.'
    : '';
  const button = (verb: string, label: string, style = '') =>
    `<button type="button" class="automation-button ${style}" ${AUTOMATION_ACTION_ATTR}="review-${verb}:dish"
      ${AUTOMATION_RULE_ID_ATTR}="${e(dish_id)}">${e(label)}</button>`;
  const missing = !dish && !unavailable && !loading && !written;
  const failed = unavailable || (!review && !plain);
  const alert = partial ? 'Some changes could not be verified. Check the current rules before trying again.'
    : missing ? 'This dish has been removed.'
    : error ?? (failed && !loading && !saving ? written ? 'The change was saved. Retry to verify the current rules.'
      : unavailable ? 'Could not load every start. Retry before making a change.'
      : 'This server could not provide a review. Refresh or update the server and try again.'
      : changed ? 'The dish or its starts changed. Check the updated list before continuing.' : '');
  const showRules = review && !failed && !missing && !written;
  const detail = showRules ? `<p>${e(description)}</p>
    ${main ? `<strong>${e(main)}</strong>` : ''}
    <h3>${e(dishStartSummary(review))}</h3>${renderDishStarts(review, view, review)}`
    : plain && !failed && !missing && !written ? `<p>${e(description)}</p>` : '';
  const controls = saving ? '<span role="status">Saving…</span>'
    : loading ? '<span role="status">Checking starts…</span>'
    : missing || partial ? ''
    : failed || error || written ? button('retry', 'Retry')
    : changed ? button('accept', 'Review changes')
    : button('confirm', confirm, action === 'remove' ? 'automation-button--danger' : 'automation-button--primary');
  return `<div class="dish-review-body">
      <h2 tabindex="-1" id="dish-review-title">${e(title)}</h2>
      <div class="dish-review-name">${e(identity(dish ?? decision.original))}</div>
      ${alert ? `<p class="dish-review-alert" role="alert">${e(alert)}</p>` : ''}
      ${detail}
    </div>
    <footer>${saving ? '' : button('cancel', written || missing ? 'Close' : 'Cancel')}${controls}</footer>`;
};
