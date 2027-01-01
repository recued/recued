import type { ReceptionIntakeRecipePairClaimConfigurationBlockerCode } from '@recued/contracts';
import { actionNameOrId } from '@recued/contracts';
import { badge, button, type ButtonVariant } from '@recued/ui-shared/primitives';
import { e } from '@recued/ui-shared/template';
import { serializeShellRoute } from '../shell/route.js';
import type { ClaimConfigurationDraft, PairSectionState } from './intake-recipe-pair-section.js';

export const paymentFields = [
  { key: 'stripeConnectionName', label: 'Stripe connection', action: 'connection' },
  { key: 'templateFileRef', label: 'Template file', action: 'template-ref' },
  { key: 'successUrl', label: 'Success URL', action: 'success-url' },
  { key: 'cancelUrl', label: 'Cancel URL', action: 'cancel-url' },
  { key: 'expirySeconds', label: 'Checkout expiry (seconds)', action: 'expiry-seconds' },
  { key: 'sellerOfferId', label: 'Seller offer ID (optional)', action: 'seller-offer-id' },
] as const satisfies readonly { key: keyof ClaimConfigurationDraft; label: string; action: string }[];
const CLAIM_CONFIGURATION_BLOCKER_COPY: Record<
  ReceptionIntakeRecipePairClaimConfigurationBlockerCode,
  string
> = {
  claim_configuration_missing: 'Enter the local payment settings below',
  claim_configuration_invalid: 'Check the saved payment settings',
  stripe_connection_lookup_unavailable: 'Recued cannot see your Stripe Connections',
  stripe_connection_missing: 'That exact Stripe Connection is not set up',
  stripe_connection_source_mismatch: 'The Connection list came back about something else',
  stripe_connection_not_stripe: 'That Connection is not a Stripe one',
  template_lookup_unavailable: 'Recued cannot see your templates',
  template_missing: 'That template is gone',
  template_not_local: 'That template is not saved on your own server',
  template_mime_unsupported: 'The template has to be Markdown or plain text',
  template_too_large: 'The template is bigger than 1 MiB',
  template_source_mismatch: 'The template file and what your server says about it do not match',
  template_unreadable: 'Recued cannot read that template',
  seller_offer_lookup_unavailable: 'Recued cannot see your Seller offers',
  seller_offer_missing: 'That Seller offer is gone',
  seller_offer_source_mismatch: 'Seller came back with a different offer',
  seller_offer_recipe_mismatch: 'This Recipe did not make that Seller offer, and does not fill it',
};


const control = (action: string, label: string, disabled: boolean, variant: ButtonVariant = 'secondary') =>
  button({ action: 'reception-pair-' + action, label, disabled, variant, size: 'sm' });

const list = (items: readonly string[]) => `<ul class="rp-scope">${items.map(item =>
  `<li><code>${e(item)}</code></li>`).join('')}</ul>`;
/** What the owner allows here goes by its id, so it stands beside the words. */
const actions = (ids: readonly string[]) => `<ul class="rp-scope">${ids.map(id =>
  `<li>${actionNameOrId(id) === id ? '' : `${e(actionNameOrId(id))} `}<code>${e(id)}</code></li>`).join('')}</ul>`;

const endpoints = e(serializeShellRoute('reception', 'endpoints'));

const payment = (
  state: PairSectionState, saved: ClaimConfigurationDraft, dirty: boolean, conflict: boolean, busy: boolean,
): string => {
  const pair = state.pair;
  const form = pair?.status === 'ready' && pair.pair_subject === 'form' ? pair : null;
  if (!form && !dirty) return '';
  const authoring = form?.claim_configuration_authoring.status;
  const read = form?.claim_configuration_readiness;
  const configured = !!read?.configuration;
  const blocked = read?.status === 'blocked' && (configured || read.blockers.includes('claim_configuration_invalid'));
  const editable = authoring === 'editable' && pair?.review?.availability !== 'revoked';
  const different = dirty && state.draftOwner !== form?.binding.recipe_id;
  const editor = state.paymentOpen && editable && !conflict;
  const summary = configured ? `<details id="rp-saved-payment">
    <summary data-pair-focus="saved-payment">Saved settings</summary>
    <dl class="reception-pair-binding" data-claim-configuration="configured">
      ${paymentFields.map(({ key, label }) => `<div><dt>${label}</dt>
        <dd>${key === 'expirySeconds' ? `${e(saved[key])} seconds` : `<code>${e(saved[key] || 'None')}</code>`}</dd>
      </div>`).join('')}
    </dl>
    ${saved.sellerOfferId ? '<p>The Seller offer identifies the destination. Recued checks the offer and recipe again against the submitted answer before taking action.</p>' : ''}
  </details>` : '';
  const issues = read?.status === 'blocked' && (blocked || editor)
    ? `<ul class="rp-blockers">${read.blockers.map(code => `<li>${e(CLAIM_CONFIGURATION_BLOCKER_COPY[code])}</li>`).join('')}</ul>` : '';
  const comparison = dirty && (conflict || !editable) ? `<div class="rp-compare">
    <h4>Unsaved changes for ${e(state.draftOwner ?? '')}</h4>
    <p>${different || !editable
      ? 'These edits are separate from the current pairing. You can copy them before discarding the draft.'
      : 'The saved settings changed. Keep your edits to apply only the fields you changed. Check the result before saving.'}</p>
    ${paymentFields.map(({ key, label }) => {
      const edited = state.draftBase[key] !== state.configurationDraft[key];
      if (!edited && (different || state.draftBase[key] === saved[key])) return '';
      return `<div><b>${label}</b>
        ${different ? '' : `<span>Saved <code>${e(saved[key] || 'None')}</code></span>`}
        <span>${edited ? 'Your edit' : 'Original'} <code>${e(state.configurationDraft[key] || 'None')}</code></span>
      </div>`;
    }).join('')}
    <div class="rp-actions">
      ${!different && editable ? control('config-keep', 'Keep my edits', busy) : ''}
      ${control('config-discard', 'Discard draft', busy, 'danger-text')}
    </div>
  </div>` : '';
  const fields = editor ? `<div class="rp-fields">
    ${paymentFields.map(({ key, action, label }) => {
      const issue = state.paymentIssue?.field === key ? state.paymentIssue.message : '';
      const hint = key === 'templateFileRef' ? 'placeholder="file:32-lowercase-hex"'
        : key === 'expirySeconds' ? 'inputmode="numeric"' : key.endsWith('Url') ? 'inputmode="url"' : '';
      return `<label>${label}
        <input class="reception-pair-input" data-action="reception-pair-config-${action}" ${hint}
          value="${e(state.configurationDraft[key])}" autocomplete="off" spellcheck="false"
          ${issue ? 'aria-invalid="true" aria-describedby="rp-field-error"' : ''} ${busy ? 'disabled' : ''}>
        ${issue ? `<span class="reception-pair-feedback" id="rp-field-error" role="alert"
          data-claim-configuration-draft="invalid">${e(issue)}</span>` : ''}
      </label>`;
    }).join('')}
  </div>
  <p>Saving changes the local recipe. Rejoin it to use the new settings. No charge is made.</p>
  <div class="rp-actions rp-commit">
    ${control('config-save', state.saving ? 'Saving…' : 'Save settings', busy, 'primary')}
    ${control('config-discard', dirty ? 'Discard draft' : 'Cancel', busy)}
  </div>` : '';
  return `<section class="rp-card rp-payment" data-claim-configuration-authoring="${authoring ?? ''}"
    data-claim-configuration-readiness="${read?.status ?? ''}">
    <div class="rp-line">
      <div><h3>Payment settings ${dirty ? badge({ label: 'Unsaved', tone: 'off' }) : ''}</h3>
      <p>${!form ? 'Draft retained' : blocked ? 'Check payment sources' : configured
        ? `${e(saved.stripeConnectionName)} · ${e(saved.expirySeconds)} seconds${saved.sellerOfferId ? ' · Seller offer linked' : ''}`
        : 'Optional for recipes that use checkout.'}</p></div>
      ${!editor && !comparison && editable ? control('config-open', configured ? 'Edit settings' : 'Set up payment', busy) : ''}
    </div>
    ${issues}${summary}
    ${authoring === 'fork_required' ? '<p>This recipe is read-only. Save a local copy under a new recipe ID and pair that copy to edit payment settings.</p>'
      : authoring === 'unavailable' ? '<p>Refresh or save a local copy to edit payment settings.</p>' : ''}
    ${comparison}${fields}
  </section>`;
};

const permissionPanel = (
  state: PairSectionState, booking: boolean, busy: boolean, dirty: boolean,
): string => {
  const { pair, permission, selectedRecipeId } = state;
  const replacement = !!selectedRecipeId && !!pair?.binding && pair.binding.recipe_id !== selectedRecipeId;
  const recipeName = state.recipes.find(row => row.recipe_id === pair?.binding?.recipe_id)?.recipe.metadata.name
    || pair?.binding?.recipe_id || '';
  const revoked = pair?.review?.availability === 'revoked';
  const decision = (title: string, content: string) => `<section class="rp-card rp-decision">
    <h3 tabindex="-1" data-pair-focus="decision">${title}</h3>${content}</section>`;
  if (!state.authorityCurrent && !state.loading && !state.pairRefreshing) {
    return decision('Needs a refresh', '<p>This is the last observed pair. Refresh to check the current permissions.</p>');
  }
  if (!pair || pair.status === 'unpaired' || replacement) {
    return decision('Permissions', `<p>${replacement
      ? 'Joining replaces the saved recipe. Review any new access before allowing it.'
      : 'Join a recipe to check which actions it needs. You decide whether to allow new access.'}</p>
      <p>Joining leaves the link settings unchanged.</p>`);
  }
  if (pair.status === 'stale') {
    return decision('Review the pairing', `<p>${!pair.binding
      ? 'The stored pair cannot be decoded. Clear it before selecting and binding a recipe again.'
      : `The ${booking ? 'booking page' : 'form'} or recipe changed since you joined them. Rejoin to check the current permissions.`}</p>`);
  }
  if (permission?.status === 'needs_consent') {
    if (!state.reviewOpen || state.confirmingClear || revoked) {
      return decision('Approval needed', `<p>Review the access needed by <strong>${e(recipeName)}</strong>.</p>
        ${control('review', 'Review permissions', busy || dirty || revoked || selectedRecipeId !== pair.binding.recipe_id, 'primary')}`);
    }
    const exceptions = permission.asks_anyway ?? [];
    const existing = permission.operation_ids.filter(id => !permission.added.includes(id));
    return `<section class="rp-card rp-decision reception-door-consent">
      <h3 tabindex="-1" data-pair-focus="review-heading">Review permissions</h3>
      <p>New access for <strong>${e(recipeName)}</strong></p>${actions(permission.added)}
      ${existing.length ? `<p>Other actions in this recipe</p>${actions(existing)}` : ''}
      ${permission.removed.length ? `<p>Access to remove</p>${actions(permission.removed)}` : ''}
      <label class="rp-standing">
        <input type="checkbox" data-action="reception-pair-consent-standing" ${busy || revoked ? 'disabled' : ''} ${state.standingClosure ? 'checked' : ''}>
        <span>Let this ${booking ? 'booking link' : 'form'} run unattended</span>
      </label>
      <p>${state.standingClosure
        ? 'Only this ' + (booking ? 'booking link' : 'form') + ' can use these permissions without asking you again. New access needs a new review.'
        : permission.needs_unattended
          ? 'This recipe shows each visitor its result, so it cannot stop to ask you first. Tick the box to approve it.'
          : 'Anything that changes something still asks you every time.'}</p>
      ${exceptions.length ? `<p>${exceptions.length === 1 ? 'One action still asks' : 'These actions still ask'} even with unattended access</p>${actions(exceptions)}` : ''}
      <div class="rp-actions rp-commit">
        ${control('consent-confirm', state.saving ? 'Approving…' : 'Approve permissions',
          busy || dirty || revoked || (permission.needs_unattended === true && !state.standingClosure), 'primary')}
        ${control('consent-cancel', 'Later', busy)}
      </div>
    </section>`;
  }
  if (permission?.status === 'refused') {
    return decision('Permission refused', `<p role="alert">${e(permission.detail)}</p><p>Change the recipe or choose a different one.</p>`);
  }
  if (permission?.status === 'restricted') {
    return decision('Access restricted', '<p>Check this recipe’s contract and grants in Access before using this link.</p>');
  }
  if (permission?.status === 'approved' || permission?.status === 'bound') {
    const approved = permission.status === 'approved' ? permission : null;
    return decision('Permissions approved', `${permission.operation_ids.length
      ? actions(permission.operation_ids) : '<p>No actions need access.</p>'}
      ${approved?.connection_names.length ? `<p>Connections</p>${list(approved.connection_names)}` : ''}
      ${approved?.ingredient_ids.length ? `<details id="rp-ingredients"><summary data-pair-focus="ingredients">Ingredients</summary>${list(approved.ingredient_ids)}</details>` : ''}
      ${approved && permission.operation_ids.length ? `<p>Unattended access is ${approved.standing_closure ? 'on' : 'off'}.</p>` : ''}
      ${approved?.standing_closure && approved.asks_anyway.length ? `<p>Still asks every time</p>${actions(approved.asks_anyway)}` : ''}
      <a href="${endpoints}">Manage link in Endpoints →</a>`);
  }
  return decision(permission?.status === 'rejoin' ? 'Rejoin required' : 'Permissions unavailable',
    `<p>${permission?.status === 'rejoin' ? 'Rejoin the recipe to update its access.' : 'Refresh to check access. Older servers only report permissions when you join.'}</p>`);
};

export const renderPairSection = (
  endpointId: string, state: PairSectionState, saved: ClaimConfigurationDraft, dirty: boolean, conflict: boolean,
): string => {
  const { pair, recipes, selectedRecipeId, permission, saving } = state;
  const review = pair?.review;
  const booking = review?.kind === 'scheduling_link' || pair?.status === 'ready' && pair.pair_subject === 'scheduling';
  const binding = pair?.binding;
  const loading = state.loading || state.pairRefreshing;
  const busy = loading || saving || !state.authorityCurrent;
  const corrupt = pair?.status === 'stale' && !binding;
  const selected = recipes.find(recipe => recipe.recipe_id === selectedRecipeId);
  const current = recipes.find(recipe => recipe.recipe_id === binding?.recipe_id);
  const replace = !!binding && !!selected && selectedRecipeId !== binding.recipe_id;
  const revoked = review?.availability === 'revoked';
  const link = review?.availability;
  const linkStatus = !state.authorityCurrent && !loading ? 'Needs a refresh' : link
    ? ({ enabled: 'Enabled', disabled: 'Disabled', expired: 'Expired', revoked: 'Revoked' })[link]
    : loading ? 'Loading' : 'Status unknown';
  const showJoin = !revoked && !corrupt && (!binding || replace || pair?.status === 'stale'
    || !permission || permission.status === 'rejoin' || permission.status === 'unavailable');
  const label = !binding ? 'Join recipe' : replace ? 'Replace recipe' : 'Rejoin recipe';
  const status = !state.authorityCurrent && !loading ? 'Needs a refresh' : pair?.status === 'ready'
    ? 'Paired' : pair?.status === 'stale' ? 'Stale' : 'Unpaired';
  const recipeName = current?.recipe.metadata.name || binding?.recipe_id || '';
  const labels = new Set<string>();
  const duplicates = new Set<string>();
  for (const { recipe } of recipes) {
    if (labels.has(recipe.metadata.name)) duplicates.add(recipe.metadata.name);
    labels.add(recipe.metadata.name);
  }
  const linkName = review?.display_name || (review ? endpointId : 'Recipe pairing');
  const kind = booking ? 'Booking link' : review || pair?.status === 'ready' ? 'Intake form' : 'Endpoint';
  const notice = state.error ?? state.notice;
  const clear = state.confirmingClear ? `<div class="rp-clear">
    <b>Remove ${e(recipeName || 'this pairing')}?</b>
    <p>Future ${booking ? 'bookings' : 'submissions'} will no longer use this recipe.</p>
    <div class="rp-actions">${control('clear-confirm', 'Remove recipe', busy, 'danger')}${control('clear-cancel', 'Cancel', busy)}</div>
  </div>` : '';
  return `<div class="reception-page reception-intake-recipe-pair-section" data-reception-intake-recipe-pair-section="${e(endpointId)}">
    <div class="rp-line rp-nav">
      <a class="reception-pair-back" href="${endpoints}">← Endpoints</a>
      ${control('refresh', loading ? 'Refreshing…' : 'Refresh', loading || saving)}
    </div>
    <header class="reception-pair-head">
      <div class="reception-pair-title-row">
        <span class="reception-pair-endpoint">${kind} · Recipe pairing</span>
        ${badge({ label: linkStatus, tone: linkStatus === 'Enabled' ? 'ok' : 'off' })}
      </div>
      <h2 class="reception-pair-title">${e(linkName)}</h2>
      <p>${!pair ? loading ? 'Loading recipe pairing…' : 'Refresh to check this pairing.' : revoked ? 'This link has been revoked. Create a new link in Endpoints.'
        : booking ? 'Choose what happens after a visitor books a slot.'
          : 'Choose what happens after a visitor submits this form.'}</p>
    </header>
    ${loading ? '<div class="reception-loading-bar" role="status" aria-label="Loading pair…"></div>' : ''}
    ${notice ? `<div class="reception-pair-feedback" tabindex="-1" data-pair-focus="feedback"
      role="${state.error ? 'alert' : 'status'}">${e(notice)}</div>` : ''}
    ${pair ? `<div class="rp-workspace">
      <section class="rp-card rp-recipe">
        <div class="rp-line"><h3>Recipe</h3>${badge({ label: status, tone: status === 'Paired' ? 'ok' : 'idle' })}</div>
        ${binding ? `<p class="rp-saved">Saved · <strong>${e(recipeName)}</strong> · v${binding.recipe_version}</p>` : ''}
        ${!recipes.length ? '<p>No saved recipes. Install or save a recipe and refresh.</p>'
          : !corrupt ? `<label for="reception-pair-recipe">${binding ? 'Change recipe' : 'Saved recipes'}</label>
            <select id="reception-pair-recipe" class="reception-pair-select" data-action="reception-pair-select"
              ${busy || dirty || revoked ? 'disabled' : ''}>
              <option value="">Choose a saved recipe…</option>
              ${recipes.map(row => `<option value="${e(row.recipe_id)}"${row === selected ? ' selected' : ''}>${e(row.recipe.metadata.name || row.recipe_id)} · v${row.version}${duplicates.has(row.recipe.metadata.name) ? ' · ' + e(row.recipe_id) : ''}</option>`).join('')}
            </select>` : ''}
        ${selected && (replace || !binding) ? `<p class="rp-proposed">${replace ? 'Proposed · ' : ''}<strong>${e(selected.recipe.metadata.name)}</strong> · v${selected.version}</p>` : ''}
        ${dirty && pair.status !== 'stale' ? '<p>Save or discard your payment edits before changing the pairing.</p>' : ''}
        ${showJoin && !!recipes.length && !state.confirmingClear ? `<div class="rp-actions">
          ${control('bind', saving ? 'Saving…' : label, busy || !selected || revoked || (dirty && pair.status !== 'stale'), 'primary')}
        </div>` : ''}
        <details id="rp-source">
          <summary data-pair-focus="source">Source and revision</summary>
          <dl class="reception-pair-binding">
            <div><dt>Endpoint</dt><dd><code>${e(endpointId)}</code></dd></div>
            ${binding ? `<div><dt>Saved recipe</dt><dd><code>${e(binding.recipe_id)}</code></dd></div>
              <div><dt>Pair revision</dt><dd><code>${e(binding.pair_revision)}</code></dd></div>
              ${'seller_offer_id' in binding ? `<div><dt>Seller outcome offer</dt><dd><code>${e(binding.seller_offer_id)}</code></dd></div>` : ''}` : ''}
            ${selected ? `<div><dt>Selection</dt><dd><code>${e(selected.recipe_id)}</code></dd></div>
              <div><dt>Publisher</dt><dd>${e(selected.publisher_id)} · ${e(selected.source)}</dd></div>` : ''}
          </dl>
        </details>
        ${pair.status !== 'unpaired' ? clear || control('clear-request', 'Remove recipe', busy || dirty, 'danger-text') : ''}
      </section>
      ${permissionPanel(state, booking, busy, dirty)}
    </div>${payment(state, saved, dirty, conflict, busy)}` : ''}
  </div>`;
};
