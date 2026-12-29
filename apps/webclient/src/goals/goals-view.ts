/** D-419 §5.10 — goals on the Automation page: the list at the top of its Overview, one goal's page, and the form that
 *  sets one. The page around them is painted again on every change of its own lists, so each part here keeps one element
 *  and is only put back in its place: a form being filled in, an approval being answered and what is open stay as they
 *  are.
 *
 *  A server without goals has no `goals.list`: the Overview then shows nothing of them. */

import type { Conn, Goal, ServerRpcRegistry, TriggerPreapprovalTrigger } from '@recued/contracts';

import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { mountGoalForm, type GoalFormMount } from './goal-form.js';
import { goalIdeaAt, isNewGoal } from './goal-links.js';
import { GOAL_REFRESH_MS, mountGoalPage, type GoalPageMount } from './goal-page.js';
import { GOALS_RETRY_ATTR, GOAL_EXAMPLE_ATTR, renderGoalsOverview, type GoalsOverviewState } from './goals-overview.js';

/** Where the page puts them (value: `overview` or `page`). */
export const GOALS_SLOT_ATTR = 'data-goals-slot';

export interface GoalsOptions {
  readonly call: Conn<ServerRpcRegistry>;
  readonly subscribe?: BroadcastSubscriber['on'];
  /** A change on its way, which the app waits for before it leaves this server. */
  readonly beginWork: () => () => void;
  /** Opens Chat with this sentence in its box, for the owner to change and send. */
  readonly say?: (words: string) => void;
  /** Shows a goal's page in place of what is shown, or the Overview once its goal was deleted. */
  readonly open: (goal_id: string | null) => void;
  readonly startsOf: (dish_id: string) => readonly TriggerPreapprovalTrigger[] | undefined;
  readonly recipeName: (recipe_id: string) => string | undefined;
  /** Whether focus may go to a page opened at its address: not once the owner did something on it. */
  readonly mayFocus: () => boolean;
  readonly now?: () => number;
}
export interface GoalsView {
  /** Takes what it shows out of the page about to be painted again, and says what had focus in it. */
  detach(): HTMLElement | null;
  /** Puts back what belongs in the page's slot: the list, or the goal (or the form) at this address. */
  mount(root: HTMLElement, goal_id: string | null, focus?: HTMLElement | null): void;
  /** Whether what is shown now belongs to this address and is on the page. */
  shows(goal_id: string): boolean;
  /** The lists around it changed. */
  aroundChanged(): void;
  /** A change on its way. */
  hasInFlightWork(): boolean;
  /** What to ask before the owner leaves something they have not sent; nothing when they would lose nothing. */
  unsavedChangesPrompt(): string | null;
  dispose(): void;
}

export const createGoals = (doc: Document, options: GoalsOptions): GoalsView => {
  const { call } = options; const now = options.now ?? Date.now;
  let disposed = false; let absent = false; let reads = 0;
  let state: GoalsOverviewState = {}; let painted = '';
  const list = doc.createElement('section');
  list.className = 'goals'; list.setAttribute('aria-labelledby', 'goals-heading'); list.hidden = true;
  let formAddress: string | undefined;
  let page: GoalPageMount | undefined; let form: GoalFormMount | undefined;

  const paint = (): void => {
    list.hidden = absent || (state.goals === undefined && state.error === undefined);
    const html = list.hidden ? '' : renderGoalsOverview({ ...state, chat: options.say !== undefined }, now());
    if (html === painted) return;
    painted = html;
    const open = list.querySelector('details')?.open === true;
    const active = list.contains(doc.activeElement) ? doc.activeElement as HTMLElement : null; const href = active?.getAttribute('href');
    list.innerHTML = html;
    const ended = list.querySelector('details'); if (ended !== null) ended.open = open;
    if (active !== null) (Array.from(list.querySelectorAll('a')).find((link) => link.getAttribute('href') === href) ?? list.querySelector<HTMLElement>('a'))?.focus({ preventScroll: true });
  };
  const read = async (): Promise<void> => {
    const turn = ++reads;
    try {
      const [{ goals }, ideas] = await Promise.all([
        call('goals.list', {}),
        call('goals.opportunities', { view: 'automation' }).then(reply => reply.ideas, () => []),
      ]);
      if (disposed || turn !== reads) return;
      absent = false; state = { goals, ideas };
    } catch (error) {
      const { copy, code, suppressible } = classifyRpcError(error);
      if (disposed || turn !== reads || suppressible) return;
      absent = code === 'unknown_method' || code === 'not_configured';
      state = { goals: state.goals ?? [], error: copy };
    }
    paint();
  };
  let soon: ReturnType<typeof setTimeout> | undefined;
  const readSoon = (): void => {
    if (disposed || absent || soon !== undefined || !list.isConnected) return;
    soon = setTimeout(() => { soon = undefined; void read(); }, GOAL_REFRESH_MS);
  };
  list.addEventListener('click', (event) => {
    const at = event.target as Element | null;
    if (at?.closest?.(`[${GOALS_RETRY_ATTR}]`)) void read();
    const example = at?.closest?.(`[${GOAL_EXAMPLE_ATTR}]`)?.getAttribute(GOAL_EXAMPLE_ATTR);
    if (example) options.say?.(example);
  });
  // What waits in a goal's automations changes as approvals come and go, between two looks of the server's.
  const stops = options.subscribe === undefined ? [] : [
    options.subscribe('records', event => {
      if (event.publisher === 'recued-core' && (event.pack_slug === 'quote-pipeline' || event.pack_slug === 'client-document-intake')) readSoon();
    }),
    options.subscribe('goals_changed', readSoon), options.subscribe('notification.ask', readSoon), options.subscribe('notification.ask_closed', readSoon),
  ];

  /** The owner was brought to a goal's page from the form, so focus goes with them. */
  let brought = false;
  const focusHeading = (host: HTMLElement): void => {
    const free = doc.activeElement === null || doc.activeElement === doc.body;
    if ((brought && free) || options.mayFocus()) host.querySelector<HTMLElement>('[data-goal-heading]')?.focus({ preventScroll: true });
  };
  const drop = (): void => { page?.dispose(); page = undefined; form?.dispose(); form = undefined; formAddress = undefined; };
  /** The goal's page or the form for this address, made once. */
  const hostFor = (goal_id: string): HTMLElement => {
    if (isNewGoal(goal_id)) {
      if (form === undefined || formAddress !== goal_id) {
        drop();
        formAddress = goal_id;
        const idea = goalIdeaAt(goal_id);
        const saved = (goal: Goal): void => { drop(); brought = true; options.open(goal.goal_id); };
        form = mountGoalForm(doc, { call, ...(idea ? { idea } : {}), beginWork: options.beginWork, now, saved, cancelled: () => { drop(); options.open(null); if (idea) readSoon(); } });
      }
      return form.host;
    }
    if (page?.goal_id !== goal_id) {
      drop();
      page = mountGoalPage(doc, goal_id, {
        call, beginWork: options.beginWork, now, startsOf: options.startsOf, recipeName: options.recipeName,
        ...(options.subscribe !== undefined ? { subscribe: options.subscribe } : {}),
        opened: () => { if (page !== undefined) focusHeading(page.host); brought = false; }, closed: () => { drop(); options.open(null); },
      });
    }
    return page!.host;
  };

  return {
    detach: () => {
      const active = doc.activeElement as HTMLElement | null;
      const focused = [list, page?.host, form?.host].some((host) => host?.contains?.(active) === true) ? active : null;
      list.remove(); page?.host.remove(); form?.host.remove();
      return focused;
    },
    mount: (root, goal_id, focus) => {
      const slot = root.querySelector?.<HTMLElement>(`[${GOALS_SLOT_ATTR}]`);
      if (!slot) return;
      if (goal_id === null) {
        slot.replaceChildren(list);
        if (state.goals === undefined && !absent && reads === 0) void read(); else if (reads > 0 && state.goals !== undefined) paint();
      } else {
        const made = page?.goal_id !== goal_id && (!isNewGoal(goal_id) || formAddress !== goal_id);
        const host = hostFor(goal_id);
        slot.replaceChildren(host);
        page?.aroundChanged();
        if (made) focusHeading(host);
      }
      if (focus?.isConnected && (doc.activeElement === null || doc.activeElement === doc.body)) focus.focus({ preventScroll: true });
    },
    shows: (goal_id) => (isNewGoal(goal_id) ? formAddress === goal_id && form?.host.isConnected === true : page?.goal_id === goal_id && page.host.isConnected),
    aroundChanged: () => { page?.aroundChanged(); },
    hasInFlightWork: () => form?.pending() === true || page?.pending() === true,
    unsavedChangesPrompt: () => (form?.hasDraft() === true || page?.draft() === 'goal' ? 'Leave without saving your goal?'
      : page?.draft() === 'told' ? 'Leave without telling your goal what you wrote?' : null),
    dispose: () => { disposed = true; clearTimeout(soon); for (const stop of stops) stop(); drop(); list.remove(); },
  };
};
