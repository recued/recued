/** D-419 §5.10, §5.11 — the parts of a goal's page, each as markup: `goal-page.ts` puts them on the page and paints one
 *  again only when it changed, so what is typed in another, or open in it, stays.
 *
 *  ⛔ A goal's words, its automations' names, its trail and what its own work left carry the owner's and other people's
 *  text: every value goes through `e()`, and a result, which a model wrote in Markdown, through the reader notes have. */

import {
  GOAL_TOLD_MAX, goalAutomationKey, type GoalAutomationLink, type GoalAutomationRef, type GoalEntry, type GoalOpens, type GoalPage, type GoalResult,
} from '@recued/contracts';
import { escapeHtml as e, timeAgo } from '@recued/ui-shared';
import { renderNoteMarkdown } from '@recued/ui-shared/work-entity-page';

import { isShownAddress, serializeChatSessionAddress, serializeShellRoute } from '../shell/route.js';
import { renderGoalChart } from './goal-chart.js';
import {
  goalAlsoServesWords, goalCountsWords, goalDateWords, goalDayWords, goalDaysLeftWords, goalMomentsWords, goalOwnWorkWords, goalPathWords, goalQuotaWords, goalTimeWords, goalTurnsWords,
  goalTurnWords, goalUnreadWords, goalWaitWords, goalWhere, goalWorkWords,
} from './goal-words.js';

/** On each control of the page: what it does. */
export const GOAL_ACTION_ATTR = 'data-goal-do';
/** Where an automation's "which steps ask" goes (value: its key). */
export const GOAL_STEPS_SLOT_ATTR = 'data-goal-steps-slot';
/** On each of its automations: its key. */
export const GOAL_AUTOMATION_ATTR = 'data-goal-automation';
/** On each thing its own work prepared: its id. */
export const GOAL_RESULT_ATTR = 'data-goal-result';

/** `value`: which one, where there are several. */
const button = (what: string, label: string, primary = false, busy = false, value?: string): string =>
  `<button type="button" class="automation-button${primary ? ' automation-button--primary' : ''}" ${GOAL_ACTION_ATTR}="${what}"${value === undefined ? '' : ` value="${e(value)}"`}${busy ? ' aria-disabled="true"' : ''}>${e(label)}</button>`;

export type GoalQuestion = 'end' | 'delete';
export interface GoalHeadView {
  /** What the owner is asked before it is done. */
  readonly asking?: GoalQuestion;
  readonly busy: boolean;
  /** Why the last thing they pressed was not done. */
  readonly error?: string;
}

const CONFIRM: Readonly<Record<GoalQuestion, { readonly text: string; readonly yes: string; readonly no: string }>> = {
  end: { text: 'End this goal now? Its automations go on as they are.', yes: 'End it', no: 'Keep it going' },
  delete: { text: 'Delete this goal, with its numbers, what happened, and what Recued prepared for it and its Chat? Its automations stay. This cannot be undone.', yes: 'Delete it', no: 'Keep it' },
};

/** Its words, where it stands and what it waits for, and what the owner can do with it. */
export const renderGoalHead = (page: GoalPage, view: GoalHeadView, now: number): string => {
  const { goal, standing } = page;
  const where = goalWhere(page, now); const running = goal.state === 'running';
  const text = [where.text, ...(running ? [goalWaitWords(page.waiting, now), goalDaysLeftWords(standing.days_left)] : [])].filter((one) => one !== '').join(' ');
  const { asking } = view;
  return `<p class="goal-state" data-tone="${where.tone}">${e(where.label)}</p>
    <h2 class="automation-section-title" tabindex="-1" data-goal-heading>${e(goal.words)}</h2>
    ${text === '' ? '' : `<p class="goal-where">${e(text)}</p>`}
    ${asking === undefined ? `<div class="goal-actions">${button('edit', 'Edit', false, view.busy)}${running ? button('ask-end', 'End it', false, view.busy) : ''}${button('ask-delete', 'Delete', false, view.busy)}</div>`
      : `<div class="goal-confirm" role="group" aria-label="${e(CONFIRM[asking].yes)}"><p>${e(CONFIRM[asking].text)}</p>
        ${button(asking, CONFIRM[asking].yes, true, view.busy)}${button('keep', CONFIRM[asking].no, false, view.busy)}</div>`}
    ${view.error === undefined ? '' : `<p class="goals-problem" role="alert">${e(view.error)}</p>`}`;
};

/** The one thing asked of the owner on the page itself: to start it, or for the number only they know. */
export const renderGoalAsk = ({ goal, answer_due, standing }: GoalPage, now: number): string => {
  const owner = goal.number.kind === 'owner' ? goal.number : undefined;
  const field = '<label class="goal-field">What is the number today?<input type="number" step="any" inputmode="decimal" name="value" required></label>';
  if (goal.state !== 'running') {
    const again = goal.state === 'ended';
    // None starts once its last day has passed: that is what to change first.
    if (standing.days_left === 0) {
      return `<div><p>Its last day has passed. Set a later one to start it${again ? ' again' : ''}.</p>${button('edit', 'Set a later day', true)}</div>`;
    }
    return `<form data-goal-start><p>${again ? 'You can start it again, from its number as it is now.'
      : 'Nothing is read or counted until you start it. Below, choose which steps of its automations ask you first.'}</p>
      ${owner?.answer === 'number' ? field : ''}
      <button type="submit" class="automation-button automation-button--primary">${again ? 'Start it again' : 'Start'}</button></form>`;
  }
  if (owner === undefined) return '';
  const due = answer_due === undefined ? '' : `<p>It has waited for your answer since ${e(goalDateWords(answer_due, now))}.</p>`;
  return `<form data-goal-answer${answer_due === undefined ? '' : ' data-due'}><h3>${e(owner.question)}</h3>${due}
    ${owner.answer === 'number' ? `${field}<button type="submit" class="automation-button${answer_due === undefined ? '' : ' automation-button--primary'}">Save it</button>`
      : `<div class="goal-actions"><button type="submit" class="automation-button${answer_due === undefined ? '' : ' automation-button--primary'}" name="say" value="1">Yes</button>
        <button type="submit" class="automation-button" name="say" value="0">Not yet</button></div>`}</form>`;
};

/** Its number over time against its target (§5.2). */
export const renderGoalNumber = (page: GoalPage, recipeName: (recipe_id: string) => string | undefined, now: number): string => {
  const { goal, unread } = page; const { number } = goal;
  const from = number.kind === 'owner' ? '' : `<p class="automation-section-hint">From <a href="${e(serializeShellRoute('recipes', number.recipe_id))}">${e(recipeName(number.recipe_id) ?? 'one of your recipes')}</a>${
    goal.state === 'running' ? ', read every day, and again when something it counts changes in Recued' : ''}.</p>`;
  return `<h3>${e(number.kind === 'owner' ? 'Your answers' : number.measure)}</h3>
    <p>${e(goalPathWords(page, now))}</p>
    ${renderGoalChart(page, now)}
    ${unread === undefined || goal.state !== 'running' ? '' : `<p class="goals-problem">${e(goalUnreadWords(unread, now))}</p>`}
    ${from}`;
};

export interface GoalWorkView {
  readonly busy: boolean;
  /** The result the owner is asked about before it is deleted, and the one they just copied. */
  readonly deleting?: string;
  readonly copied?: string;
}
const renderResult = (result: GoalResult, view: GoalWorkView, now: number): string => {
  const { result_id, title, text, at, changed_at } = result;
  const actions = view.deleting === result_id
    ? `<div class="goal-confirm" role="group" aria-label="${e(`Delete “${title}”`)}"><p>Delete it? This cannot be undone.</p>${button('delete-result', 'Delete it', true, view.busy, result_id)}${button('keep-result', 'Keep it', false, view.busy, result_id)}</div>`
    : `<div class="goal-actions">${button('copy-result', 'Copy', false, view.busy, result_id)}${button('ask-delete-result', 'Delete', false, view.busy, result_id)}<span role="status">${view.copied === result_id ? 'Copied.' : ''}</span></div>`;
  return `<li><details ${GOAL_RESULT_ATTR}="${e(result_id)}"><summary><strong>${e(title)}</strong> <small>${result.web === true ? 'Looked up on the web, ' : ''}${e(goalTimeWords(changed_at ?? at, now))}</small></summary>
    <div class="goal-result-text">${renderNoteMarkdown(text, {}, isShownAddress).html}</div>${actions}</details></li>`;
};
/** The page an automation is changed on. */
const automationHref = (ref: GoalAutomationRef): string => (ref.kind === 'dish'
  ? serializeShellRoute('automation', 'dishes', ref.dish_id) : serializeShellRoute('automation', 'schedules', 'prompt', ref.schedule_id));
/** The page a task is done on (§5.12). */
const opensHref = (opens: GoalOpens): string => (opens.kind === 'pack' ? serializeShellRoute('packs', opens.slug)
  : opens.kind === 'connections' ? serializeShellRoute('connections') : automationHref(opens));

/** What Recued does on it itself (§5.10): what that is at and waits for, what the owner can do about it, the tasks it gave
 *  them and what it prepared. */
export const renderGoalWork = (page: GoalPage, view: GoalWorkView, now: number): string => {
  const { goal, work, reads } = page; const may = goal.work; const running = goal.state === 'running';
  const title = '<h3 tabindex="-1" data-goal-work-title>Recued’s own work</h3>';
  const reading = may === undefined ? '' : reads === undefined || reads.length === 0 ? 'It reads nothing by itself.' : `It reads by itself: ${reads.join(', ')}.`;
  const results = work?.results ?? [];
  const tasks = (work?.acts ?? []).filter((act) => act.kind === 'task' && act.state === 'waiting');
  const said = goal.state === 'draft'
    ? (may === undefined ? '' : `<p>Once you start it, Recued works on it too: ${e(goalQuotaWords(may))}. It asks you before it sends or changes anything.</p>`)
    : may === undefined || work === undefined || !running ? '' : `<p>${e(goalOwnWorkWords(work, now))}</p>`;
  const paused = work?.held_back === 'paused' || work?.held_back === 'failures';
  const actions = !running || may === undefined || work === undefined ? '' : `<div class="goal-actions">${
    work.held_back === 'quota' ? button('go-on', 'Go on today', true, view.busy) : ''}${paused ? button('resume', 'Let it go on', true, view.busy) : button('pause', 'Pause its work', false, view.busy)}</div>`;
  const chat = work?.chat_session_id === undefined ? '' : ` <a href="${e(serializeChatSessionAddress({ sessionId: work.chat_session_id }))}">See its turns in Chat</a>`;
  const facts = [...(running && may !== undefined && work !== undefined ? [goalTurnsWords(may, work)] : []), ...(goal.state === 'ended' || reading === '' ? [] : [reading])].join(' ');
  if (may === undefined && results.length === 0 && tasks.length === 0) {
    return goal.state === 'ended' ? '' : `${title}<p class="automation-section-hint">None: it only watches this goal. With Edit you can let Recued work on it too.</p>`;
  }
  return `${title}${said}
    ${facts === '' && chat === '' ? '' : `<p class="automation-section-hint">${e(facts)}${chat}</p>`}
    ${actions}
    ${tasks.length === 0 ? '' : `<h4>For you to do</h4><ul class="goal-tasks">${tasks.map((task) => `<li>${
      task.task_id === undefined ? e(task.text) : `<a href="${e(serializeShellRoute('data', 'task', task.task_id))}">${e(task.text)}</a>`}${
      task.opens === undefined ? '' : `<small><a href="${e(opensHref(task.opens))}">Open ${e(task.opens.name)}</a></small>`}</li>`).join('')}</ul>`}
    ${results.length === 0 ? '' : `<h4>What it prepared</h4><ul class="goals-list goal-results">${results.map((result) => renderResult(result, view, now)).join('')}</ul>`}`;
};

/** What only its owner knows, told to a goal Recued works on. Its markup never changes, so what is typed stays as it is
 *  while the goal works and the rest is painted. */
export const renderGoalTell = ({ goal }: GoalPage): string => (goal.state !== 'running' || goal.work === undefined ? ''
  : `<form data-goal-tell><label class="goal-field"><strong>Tell it something</strong>
    <textarea name="tell" rows="2" maxlength="${String(GOAL_TOLD_MAX)}" aria-describedby="goal-tell-hint"></textarea></label>
    <p class="automation-section-hint" id="goal-tell-hint">What only you know, such as an answer it waits for. Its next turn reads it.</p>
    <div class="goal-actions"><button type="submit" class="automation-button">Tell it</button><span role="status"></span></div></form>`);

const dishOf = (link: GoalAutomationLink): string | undefined => (link.ref.kind === 'dish' ? link.ref.dish_id : undefined);

/** Its automations as they are now, each with what counts of it and which of its steps ask (§5.11). Once the goal is over, one
 *  that its suggestion switched on waits for its owner's word: it stays on, or it is switched off (§5.12). */
export const renderGoalAutomations = (page: GoalPage, busy: boolean, now: number): string => {
  const { goal } = page;
  const rows = goal.automations.map((link) => {
    const key = goalAutomationKey(link.ref); const one = page.automations.find((each) => each.key === key);
    const problems = one === undefined ? [] : [
      ...(one.stopped !== undefined ? [one.stopped] : []), ...(one.failing !== undefined ? [`Its last runs failed: ${one.failing}`] : []),
      ...one.stuck.map((text) => `Stuck: ${text}`)];
    const chip = one?.name === undefined ? 'Deleted' : !one.on ? 'Off' : one.failing !== undefined ? 'Failing' : one.stuck.length > 0 ? 'Stuck' : '';
    const work = goal.state === 'draft' || one?.name === undefined ? '' : goalWorkWords(one, now);
    const said = [link.why ?? '', goalCountsWords(link.counts), work, goalAlsoServesWords(one?.also_serves ?? [])].filter((text) => text !== '');
    const asks = goal.state === 'ended' && link.switched_on_by_goal === true && one?.name !== undefined && one.on;
    const dish_id = dishOf(link);
    return `<li ${GOAL_AUTOMATION_ATTR}="${e(key)}"><div class="goal-line-head">${one?.name === undefined ? '<strong>An automation that was deleted</strong>'
      : `<a class="goal-line-words" href="${e(automationHref(link.ref))}">${e(one.name)}</a>`}
        ${chip === '' ? '' : `<span class="goal-state" data-tone="${chip === 'Off' ? 'plain' : 'late'}">${chip}</span>`}</div>
      ${problems.map((text) => `<p class="goal-problem">${e(text)}</p>`).join('')}
      ${said.map((text) => `<p>${e(text)}</p>`).join('')}
      ${!asks ? '' : `<div class="goal-confirm" role="group" aria-label="${e(`Keep “${one.name!}” on, or switch it off`)}"><p>It was switched on for this goal, and still runs.</p>${
        button('keep-automation', 'Keep it on', false, busy, key)}${button('off-automation', 'Switch it off', false, busy, key)}</div>`}
      ${one?.name === undefined ? '' : one.cases !== undefined && dish_id !== undefined
        ? `<a href="${e(serializeShellRoute('automation', 'dishes', dish_id, 'settings'))}">Choose what it asks you about</a>`
        : `<div ${GOAL_STEPS_SLOT_ATTR}="${e(key)}"></div>`}</li>`;
  });
  return `<h3>Its automations</h3>
    ${goal.state === 'ended' && rows.length > 0 ? '<p class="automation-section-hint">They go on as they are. What you let one do without asking for this goal, you can turn off here.</p>' : ''}
    ${rows.length === 0 ? '<p class="automation-section-hint">None yet. Add the ones that help with Edit, and their work and what they wait for show here.</p>' : `<ul class="goals-list">${rows.join('')}</ul>`}`;
};

/** What happened, the newest first. */
export const renderGoalTrail = (entries: readonly GoalEntry[], more: boolean, busy: boolean, now: number): string => `<h3>What happened</h3>
  <ol class="goal-lines">${entries.map((entry) => { const turn = goalTurnWords(entry);
    return `<li><time datetime="${e(new Date(entry.at).toISOString())}">${e(goalTimeWords(entry.at, now))}</time><span>${e(entry.text)}${turn === '' ? '' : ` <small>${e(turn)}</small>`}</span></li>`; }).join('')}</ol>
  ${more ? button('older', busy ? 'Reading…' : 'Show older', false, busy) : ''}`;

/** What its looks came to (§5.5). */
export const renderGoalFoot = (page: GoalPage, now: number): string => (page.goal.state !== 'running' ? ''
  : `<p class="automation-section-hint">${e(goalMomentsWords(page.moments))} It looks every hour${page.looked_at === undefined ? '' : `, last ${e(timeAgo(page.looked_at, now))}`}.</p>`);
