/** D-419 — where a goal's page is, for the owner's notices and their Chat. */

/** Its address in the app, as the app's own links write it. */
export const goalPageLink = (goal_id: string): string => `#automation/goals/${encodeURIComponent(goal_id)}`;

/** The same, as an answer in the app's Chat links it. A messenger opens no address of the app's, so nothing there gives one. */
export const goalAnswerLink = (goal_id: string): string => `[Open the goal](${goalPageLink(goal_id)})`;
