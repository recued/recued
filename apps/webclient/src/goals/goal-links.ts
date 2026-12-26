/** D-419 §5.10 — where a goal is shown: a page of its own under Automation, reached from the list at the top of its
 *  Overview, from an approval that serves it and from its notices. */

import type { GoalIdea, ServerPendingAsk } from '@recued/contracts';

import { serializeShellRoute } from '../shell/route.js';

/** The `#automation/<section>` of a goal's page. It is no tab: a goal is reached by link. */
export const GOALS_SECTION = 'goals';
/** In the place of a goal's id: the form that sets one. Too short to be an id. */
export const NEW_GOAL = 'new';

export const goalHref = (goal_id: string): string => serializeShellRoute('automation', GOALS_SECTION, goal_id);
// Shorter than any stored goal id. No private words, amounts or settings in the address.
export const newGoalHref = (idea?: GoalIdea['kind']): string => goalHref(idea === 'documents' ? 'new-doc' : idea === 'quotes' ? 'new-win' : NEW_GOAL);
export const goalIdeaAt = (id: string): GoalIdea['kind'] | undefined =>
  id === 'new-doc' ? 'documents' : id === 'new-win' ? 'quotes' : undefined;
export const isNewGoal = (id: string): boolean => id === NEW_GOAL || goalIdeaAt(id) !== undefined;

/** §5.11 — "each approval says which goal it serves": the links of the approval card's line. */
export const askGoalLinks = (ask: Pick<ServerPendingAsk, 'goals'>): { goalHref?: (goal_id: string) => string } =>
  (ask.goals === undefined || ask.goals.length === 0 ? {} : { goalHref });
