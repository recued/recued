import { formatClientTime } from '@recued/ui-shared';
import type { PackRemovalPlan,PackRemovalApply,PackRemovalReview,PackRemovalApplyResult,PackRemovalPack } from '@recued/contracts';
import type { PackRemovalCaller } from './pack-removal-caller.js';

/** D-346 B — the warning a reviewed removal of a pack other packs use gives (ruling
 *  2): the actions that stop, by pack, and until when. Null when nothing stops, and
 *  from a server before D-346, which sends no `stops` and blocks on the dependants. */
export const removalStopsWarning = (plan: Pick<PackRemovalPlan,'pack' | 'stops'>, withdrawn = false): { lead: string; items: string[] } | null => {
  if (!plan.stops?.length) return null;
  // D-442 — a pack that has left the marketplace can't be installed again.
  const until = withdrawn ? '. The pack is no longer on the marketplace, so you can’t install it again.' : ' until you install it again.';
  return {
    // ⛔ Not "everything else keeps working": a recipe the server ships that needs
    // it stops too, with no pack of the owner's behind it; those are in "Surviving
    // recipes that become blocked" below (found live, 2026-11-07: 2 actions here,
    // 8 recipes there, 6 of them shipped recipes on a source checkout).
    lead: `Removing ${plan.pack.pack_slug} stops these actions${until} Their packs’ other actions keep working.`,
    items: plan.stops.map(stop => `${stop.name ?? stop.pack_slug ?? 'Your own recipes'}: ${stop.actions.length
      ? stop.actions.map(action => action.name ?? action.recipe_id).join(', ')
      : 'lists it as a pack it needs, with no action that calls it'}`),
  };
};

/** D-247 D14 — what the owner's own AI still has of the recipes that stay because they come with Recued, so nobody removes a
 *  pack to take them from their AI and learns later that they are still on. Null where none stay, and from a server before
 *  2026-12-23, which does not say (a removal there turned them all on). */
export const keptRecipesNote = (plan: Pick<PackRemovalPlan,'bundled_recipes_kept' | 'bundled_recipes_on'>): string | null => {
  const kept = plan.bundled_recipes_kept.length;
  if (!kept || plan.bundled_recipes_on === undefined) return null;
  const on = plan.bundled_recipes_on.length,off = kept-on;
  const which = on && off ? `${on} on and ${off} off` : `${kept > 1 ? 'all ' : ''}${on ? 'on' : 'off'}`;
  return `${kept > 1 ? 'These come with Recued, so they stay' : 'This comes with Recued, so it stays'} on your server: ${which} for your own AI. You can change that on the Contracts page, under Self (you) → Recipes.`;
};

/** D-182, amended 2026-12-23 — the recipes that stay, each with why: another installed pack has it too, or the owner has it on
 *  its own. None from a server before that, where a removal took them away. */
export const recipesThatStay = (plan: Pick<PackRemovalPlan,'recipes_that_stay'>): string[] =>
  (plan.recipes_that_stay ?? []).map(({ recipe_id,name,pack_slug,pack_name }) =>
    `${name ?? recipe_id} · ${pack_slug === undefined ? 'you also have it on its own' : `also in ${pack_name ?? pack_slug}`}`);

/** Keeps the review and its recovery request together across panel renders. */
export const createPackRemovalReview = (options: { document: Document;packSlug: string;
  caller: PackRemovalCaller;changed(): void;confirm(): void;cancel(): void;withdrawn?: boolean }) => {
  const doc = options.document,root = doc.createElement('section');root.setAttribute('data-pack-removal-review','');
  root.setAttribute('role','region');
  root.setAttribute('aria-label','Review pack removal');
  root.style.cssText = 'min-width:0;max-width:100%;overflow-wrap:anywhere;flex-basis:100%';
  let plan: PackRemovalPlan | undefined,pendingReview: PackRemovalReview | undefined,pendingApply: PackRemovalApply | undefined;
  let busy = false,applying = false,disposed = false,spent = false,ack = false,unknown = false,incomplete = false;
  let publisher: string | undefined;
  let error = '',message = 'Loading removal impact…',expiry: ReturnType<typeof setTimeout> | undefined;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K,text?: string): HTMLElementTagNameMap[K] => {
    const el = doc.createElement(tag);if (text !== undefined) el.textContent = text;return el;
  };
  const impact = node('div');
  impact.className = 'packs-removal-impact';
  const disclosures = node('div');
  const decision = node('div');
  decision.className = 'packs-removal-decision';
  const guidance = node('p');
  guidance.className = 'packs-removal-guidance';
  const actions = node('div');
  actions.className = 'packs-removal-actions';
  const cancel = node('button','Cancel');
  cancel.type = 'button';
  cancel.className = 'rx-btn rx-btn-secondary rx-btn-sm packs-removal-cancel';
  cancel.setAttribute('data-recued-packs-row-delete-cancel',options.packSlug);
  cancel.setAttribute('data-pack-removal-focus','cancel');
  cancel.onclick = options.cancel;
  decision.append(guidance,actions);
  root.append(impact,decision);

  const canApply = () => !disposed && !busy && !applying && (!!pendingApply || !!plan && !spent && !plan.blockers.length
    && plan.expires_at > Date.now() && ack && (!plan.unknown_dependencies.length || unknown) && (!plan.prior_attempt_unconfirmed || incomplete));
  const statusText = () => error || (applying ? 'Removing the reviewed pack…' : busy ? 'Loading removal impact…' : message);
  const decisionGuidance = (canConfirm: boolean): string => {
    if (applying || busy) return statusText();
    if (pendingApply) return 'Recover the receipt for this removal request.';
    if (plan === undefined) return error ? 'Retry loading the removal review to continue.' : statusText();
    if (spent || plan.expires_at <= Date.now()) return 'Review the current installation again before confirming.';
    if (plan.blockers.length) return plan.blockers[0]!.message;
    return canConfirm ? '' : 'Complete the acknowledgements in the review to confirm.';
  };
  const refreshConfirm = (): void => {
    const canConfirm = canApply();
    const button = actions.querySelector<HTMLButtonElement>('[data-recued-packs-row-delete-confirm]');
    if (button) button.disabled = !applying && !canConfirm;
    guidance.textContent = decisionGuidance(canConfirm);
    guidance.hidden = !guidance.textContent;
  };
  // Every render here replaces these controls, and every panel render
  // re-attaches this section, so the focused control loses focus either way.
  // Each control has a key; one that is gone or disabled hands focus to the
  // status, which says what happens next (as `pack-repair-panel.ts` does).
  const focusKey = (): string | null => root.contains(doc.activeElement) ? doc.activeElement?.getAttribute('data-pack-removal-focus') ?? null : null;
  const restoreFocus = (key: string | null): void => {
    if (!key) return;
    const target = [...root.querySelectorAll<HTMLElement>('[data-pack-removal-focus]')].find(el => el.getAttribute('data-pack-removal-focus') === key);
    if (target && !target.matches(':disabled')) target.focus();
    else root.querySelector<HTMLElement>('[data-pack-removal-status]')?.focus();
  };
  const action = (text: string,key: string,run: () => void) => {
    const button = node('button',text);button.type = 'button';button.className = 'rx-btn rx-btn-secondary rx-btn-sm';button.disabled = busy || applying;
    button.style.cssText = 'max-width:100%;white-space:normal';button.setAttribute('data-pack-removal-focus',key);button.onclick = run;return button;
  };
  const check = (text: string,key: string,checked: boolean,set: (value: boolean) => void) => {
    const label = node('label');label.style.cssText = 'display:block;max-width:100%';const input = node('input');input.type = 'checkbox';input.checked = checked;
    input.setAttribute(key,'');input.setAttribute('data-pack-removal-focus',key);input.disabled = busy || applying;input.onchange = () => { set(input.checked);refreshConfirm(); };
    label.append(input,doc.createTextNode(' '+text));impact.append(label);
  };
  const list = (title: string,values: string[]) => {
    if (!values.length) return;
    const details = node('details'),items = node('ul');
    const summary = node('summary',`${title} (${values.length})`);
    summary.setAttribute('data-pack-removal-focus',title);
    details.append(summary);
    for (const value of values) items.append(node('li',value));details.append(items);impact.append(details);
  };
  const packName = (pack: PackRemovalPack) => `${pack.pack_slug}${pack.publisher ? ' · '+pack.publisher : ''}${pack.version !== undefined ? ' · v'+pack.version : ''}`;
  const render = () => {
    if (disposed) return;
    const focus = focusKey();
    impact.replaceChildren(node('h4','Review pack removal'));
    const status = node('p',statusText());
    status.setAttribute('data-pack-removal-status','');status.setAttribute('data-pack-removal-focus','status');status.setAttribute('role',error ? 'alert' : 'status');status.tabIndex = -1;impact.append(status);
    impact.append(action(pendingReview ? 'Retry loading removal review' : 'Review current installation','review',() => { void reload(); }));
    impact.append(disclosures);
    if (plan) {
      impact.append(node('p',`Remove ${packName(plan.pack)}. Review valid until ${formatClientTime(plan.expires_at)}.`));
      if (plan.publisher_choices.length > 1) {
        const label = node('label','Installed publisher '),select = node('select');select.style.cssText = 'min-width:0;max-width:100%';select.setAttribute('data-pack-removal-publisher','');select.setAttribute('data-pack-removal-focus','publisher');select.disabled = busy || applying;
        const choose = node('option','Choose publisher');choose.value = '';select.append(choose);
        for (const value of plan.publisher_choices) { const option = node('option',value);option.value = value;select.append(option); }
        select.value = publisher ?? '';select.onchange = () => { publisher = select.value || undefined;pendingReview = undefined;void reload(); };label.append(select);impact.append(label);
      }
      for (const blocker of plan.blockers) { const el = node('p',blocker.message);el.setAttribute('role','alert');impact.append(el); }
      // D-346 B — a pack other packs use can go, after this: what stops, and until when.
      const stopping = removalStopsWarning(plan,options.withdrawn);
      if (stopping !== null) {
        const warning = node('p',stopping.lead);warning.setAttribute('role','note');warning.setAttribute('data-pack-removal-stops','');impact.append(warning);
        const items = node('ul');items.setAttribute('data-pack-removal-stops-list','');
        for (const item of stopping.items) items.append(node('li',item));
        impact.append(items);
      }
      list(plan.stops ? 'Packs that list it as a dependency' : 'Dependent packs — remove these first',
        plan.dependants.map(pack => `${packName(pack)}${pack.direct ? ' · direct dependency' : ' · via '+pack.via.join(' → ')}`));
      list('Recipes whose stored installation will be removed',plan.recipes);
      list('Recipes that stay, settings and automations included',recipesThatStay(plan));
      list('Bundled recipes that remain available',plan.bundled_recipes_kept);
      const kept = keptRecipesNote(plan);
      if (kept !== null) impact.append(node('p',kept));
      impact.append(node('p',`Also removes ${plan.owned.schedules} schedules, ${plan.owned.automations} automations and saved settings for ${plan.owned.recipes_with_settings} recipes.`));
      list('Dependency packs that stay installed',plan.dependencies_kept.map(packName));
      list('Shared ingredients that stay installed',plan.ingredients.shared);
      list('Ingredients removed with this pack',plan.ingredients.removed);
      list('Surviving recipes that become blocked',plan.runtime.would_disable);list('Surviving recipes with reduced runnability',plan.runtime.would_degrade);
      if (plan.protection.roots.length) impact.append(node('p',`Removal invalidates these protected update reviews: ${plan.protection.roots.join(', ')}.`));
      if (plan.protection.release_history) impact.append(node('p','This pack’s retained release history will be removed.'));
      if (plan.records) impact.append(node('p',`Records data for ${plan.records.publisher}/${plan.records.pack_slug} will be retained.`));
      list('Installed packs with unknown dependency metadata',plan.unknown_dependencies.map(packName));
      if (plan.unknown_dependencies.length) check('I understand the dependencies of these installs are unknown.','data-pack-removal-unknown',unknown,value => { unknown = value; });
      if (plan.prior_attempt_unconfirmed) {
        impact.append(node('p','An earlier removal attempt has no confirmed completion. Inspect the current installation before starting this fresh removal.'));
        check('I inspected the current installation after the unconfirmed attempt.','data-pack-removal-incomplete',incomplete,value => { incomplete = value; });
      }
      check('I reviewed this pack’s removal impact.','data-pack-removal-ack',ack,value => { ack = value; });
    }
    const confirm = action(pendingApply ? 'Recover removal receipt' : 'Confirm reviewed removal','confirm',options.confirm);confirm.className = 'rx-btn rx-btn-danger rx-btn-sm';
    confirm.setAttribute('data-recued-packs-row-delete-confirm',options.packSlug);
    if (applying) { confirm.setAttribute('aria-disabled','true');confirm.setAttribute('aria-busy','true'); }
    actions.replaceChildren(confirm,cancel);
    refreshConfirm();
    restoreFocus(focus);
  };
  const reload = async () => {
    if (busy || applying || disposed) return;busy = true;error = '';ack = false;unknown = false;incomplete = false;spent = false;pendingApply = undefined;
    pendingReview ??= { pack_slug: options.packSlug,...(publisher ? { publisher } : {}),request_id: crypto.randomUUID() };
    render();options.changed();
    try {
      const next = await options.caller.review(structuredClone(pendingReview));if (disposed) return;
      plan = next;pendingReview = undefined;message = 'Review the affected packs, recipes and retained shared resources before confirming.';
      if (expiry) clearTimeout(expiry);expiry = setTimeout(() => { if (disposed) return;ack = false;message = 'The removal review expired. Review the current installation again.';render();options.changed(); },Math.max(0,next.expires_at - Date.now()) + 1);
    } catch (cause) { if (!disposed) { plan = undefined;error = cause instanceof Error ? cause.message : String(cause); } }
    finally { if (!disposed) { busy = false;render();options.changed();
      if (root.isConnected && (doc.activeElement === doc.body || doc.activeElement === doc.documentElement)) root.querySelector<HTMLElement>('[data-pack-removal-status]')?.focus();
    } }
  };
  render();queueMicrotask(() => { if (!disposed) void reload(); });
  return { element: root,disclosures,canApply,focusKey,restoreFocus,hasPendingRetry: () => !!pendingApply,hasInFlightWork: () => busy || applying,
    setCancelDisabled: (disabled: boolean) => {
      if (disabled) cancel.setAttribute('aria-disabled','true');
      else cancel.removeAttribute('aria-disabled');
    },
    async apply(): Promise<PackRemovalApplyResult | undefined> {
      if (!canApply()) return;pendingApply ??= { review_id: plan!.review_id,request_id: crypto.randomUUID(),
        ...(unknown ? { acknowledge_unknown_dependencies: true } : {}),...(incomplete ? { acknowledge_incomplete_attempt: true } : {}) };
      applying = true;error = '';render();options.changed();
      try {
        const result = await options.caller.apply(structuredClone(pendingApply));if (disposed) return;
        pendingApply = undefined;spent = true;ack = false;message = result.receipt.result.ok ? result.installed_now
          ? `Removal receipt ${result.receipt.request_id}. A current installation remains; review it before removing.` : `Removal completed; receipt ${result.receipt.request_id}.`
          : 'Removal returned a failure. Review the remaining installation before making another removal request.';
        return result;
      } catch (cause) { if (!disposed) error = cause instanceof Error ? cause.message : String(cause);throw cause; }
      finally { if (!disposed) { applying = false;render();options.changed(); } }
    },
    hide() { ack = false;unknown = false;incomplete = false;render(); },
    dispose() { disposed = true;if (expiry) clearTimeout(expiry);root.remove(); },
  };
};
