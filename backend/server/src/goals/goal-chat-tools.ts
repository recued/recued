/** D-419 slice 2 (§5.3) — goals in the owner's Chat: `goal.read`, what they have and what one can be made of,
 *  `goal.start`, a goal drafted from what they said, and `goal.tell`, what they want one to know. Recued's own work on one
 *  (slice 3) is `goal-chat-work.ts`.
 *
 *  🔑 THE AI DRAFTS, THE OWNER STARTS. `goal.start` is a write no standing yes covers (`WRITE_RULE_TOOLS` leaves it out),
 *  so each one is put to them, and their yes keeps the goal and starts it at once. A no leaves nothing.
 *
 *  ⛔ THE NUMBER IS NEVER THE AI'S (§5.2, G2). It names a number one of the owner's recipes gives, or writes a question
 *  the owner answers. Recued reads the first itself before it asks, and the card shows what was read; the second starts
 *  from what the owner said it is today, which the card shows as theirs.
 *
 *  🔑 EVERYTHING IS CHECKED BEFORE THE OWNER IS ASKED (D-329): a day that has passed, a number that cannot be read, a
 *  target already met and an automation that is not there go back to the AI, saying what to put right.
 *
 *  🔑 WHAT A GOAL IS TOLD IS THE OWNER'S WORD (§5.10, 2026-12-23): its turns follow it, where an email or a page is only
 *  information to them. The chat's AI has read those too, so the owner reads the whole text before their goal does.
 *
 *  All three are for the owner's own conversations (`ownersConversation`). No AI app reaches any (§5.10;
 *  `MCP_WIRE_HIDDEN_REGISTRY_TOOLS`).
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */

import { createHash } from 'node:crypto';

import {
  AI_AUTOMATION_PLAYBOOK_WORDS, GOAL_FINDS_WORDS, GOAL_WAITS_ON_MAX, GOAL_WORDS_MAX, PURSUIT_DAYS, PURSUIT_DAY_WORDS, RpcError, assetDateAt, contractUnavailableSentence, goalAmountText,
  goalAutomationKey, goalHeldBackText, goalStandingLabel, goalUsesEmpty, isAssetDate, isYesNoGoal, preapprovalCallerOf,
  type AiAutomationPlaybookId, type ApprovalValueLabels, type ChatDispatchContext, type ChatDispatchResult, type ExecutionSource, type Goal,
  type GoalAutomationChoice,
  type GoalAutomationDraft, type GoalChoices, type GoalConfigValue, type GoalDraft, type GoalNumber, type GoalNumberOption,
  type GoalNumberSetting, type GoalPage, type GoalReading, type GoalSummary, type GoalUses,
} from '@recued/contracts';
import type { Tier1Handler } from '@recued/middleware/internal-tool-registry/index.js';

import { isOwnScheduledConversationSource } from '../chat-carries-on.js';
import {
  GOAL_ONLY_WATCHED, GOAL_OWN_WORK_ARGS, GOAL_TOLD_HOW, goalMayUseFacts, goalOwnWorkFacts, goalOwnWorkFrom, goalOwnWorkLines, goalReadsChange, goalUsesSaid,
} from './goal-chat-work.js';
import { goalChatMailFacts, goalChatMailNumber, goalChatMailNumbers } from './goal-chat-mail.js';
import type { GoalFacts } from './goal-facts.js';
import { goalDateText, goalDayText, goalMeasureText } from './goal-look.js';
import { goalAnswerLink } from './goal-page-link.js';
import type { GoalService } from './goal-service.js';

/** What the owner's Chat needs of their goals, as `recued serve` composes it. */
export interface GoalsForChat {
  readonly service: Pick<GoalService, 'list' | 'page' | 'choices' | 'tryNumber' | 'check' | 'save' | 'start' | 'toTell' | 'tell'>;
  readonly facts: Pick<GoalFacts, 'describe' | 'asksFirst'>;
  /** What a recipe says it is for. */
  readonly recipeWords: (recipe_id: string) => string | undefined;
  readonly timeZone: () => string;
  readonly now?: () => number;
}
export interface GoalChatDeps {
  /** Undefined where the server keeps no goals. Late-bound: goals are composed after the chat. */
  readonly getGoals?: () => GoalsForChat | undefined;
}

const RUNNING_MAX = 10;
const ENDED_MAX = 5;
const WAITS_MAX = 10;
const LATELY_MAX = 5;
/** The automations a read lists: those that are on first, since only they serve anything. */
const AUTOMATIONS_MAX = 80;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
/** An argument a model left empty is one it did not give. */
const given = (value: unknown): boolean => value !== undefined && value !== null && value !== ''
  && !(Array.isArray(value) && value.length === 0) && !(isRecord(value) && Object.keys(value).length === 0);
const refused = (tool: string, detail: string): ChatDispatchResult => ({ ok: false, reason: 'invalid_args', detail: `${tool}: ${detail}` });
/** A last day that has passed, said with what today is and the next day of that name. Live, 2026-12-24: for "el 31 de
 *  enero" an AI sent this year's, was told only that it had passed, sent it again, and told the owner that 31 January is
 *  over. ⚠ Model-facing — internal design notes. */
const passedDay = (by: string, today: string): string | undefined => {
  if (by >= today) return undefined;
  const next = [0, 1].map((years) => `${String(Number(today.slice(0, 4)) + years)}${by.slice(4)}`).find((day) => isAssetDate(day) && day >= today);
  return `\`by\` ${by} has passed: today is ${today}. ${next === undefined ? 'Ask them for a later day' : `If they named no year they mean the next one, ${next}; otherwise ask them for a later day`}`;
};
/** D-419 §3, amended 2026-12-22 and 2026-12-24: a yes or no is a goal when somebody else has to act for it, whom Recued
 *  keeps after, or when an automation works toward it. Without either it is the owner's own work, a pursuit (D-342),
 *  whatever they called it, and whatever goes in with it: a tutor's reference for a form the owner sends in themself does
 *  not make the form a goal. ⚠ Model-facing — internal design notes. */
const OWN_WORK = 'a yes or no is a goal when somebody else has to pay, sign, send or answer something before it is done. '
  + 'Then say who in `waits_on`, and Recued keeps after them. When it is only for the user to do (an application sent in, '
  + 'also one that needs a reference from somebody; an exam passed), it is their own work, not a goal, even when they call '
  + 'it one. Make it with `work.create` (an `asset` of `type` `pursuit`, the day in `dates.target_on`): a `milestone` of the '
  + 'pursuit it is part of (`belongs_to`), or a pursuit of its own when they have none for it. Tell them why';
/** The same, where Recued would only watch: then nobody keeps after anyone. */
const NOBODY_ON_IT = 'nothing would work on it: `works` is false, and none of their automations works toward it. Leave out '
  + '`works` so that Recued keeps after whoever is in `waits_on`; or, when they only want to do it themself, make it a '
  + 'pursuit with `work.create`';
const failed = (tool: string, detail: string): ChatDispatchResult => ({ ok: false, reason: 'execution_error', detail: `${tool}: ${detail}` });
/** What a goal refused, as its page would say it. */
const refusalOf = (tool: string, error: unknown): ChatDispatchResult => {
  const message = error instanceof Error ? error.message : String(error);
  return error instanceof RpcError && error.code === 'bad_request' ? refused(tool, message) : failed(tool, message);
};
const ids = (list: readonly string[]): string => list.map((id) => `\`${id}\``).join(', ');

/** What the tools call a number: the recipe that gives it, and its name there. */
const numberId = (one: Pick<GoalNumberOption, 'recipe_id' | 'measure'>): string => `${one.recipe_id}/${one.measure}`;
/** One kind of an AI automation's cases, where only those serve the goal. */
const casesId = (one: GoalAutomationChoice, playbook: AiAutomationPlaybookId): string => `${goalAutomationKey(one.ref)}#${playbook}`;

/** Only the app's Chat opens an address of the app's: a scheduled prompt's answer may also go out as a notice. */
const placeOf = (goal_id: string, ctx: ChatDispatchContext): string =>
  (ctx.execution_source?.channel === 'chat' ? goalAnswerLink(goal_id) : 'in the Recued app, under Automation');

const targetText = (goal: Pick<GoalDraft, 'number' | 'target'>, unit: string | undefined): string =>
  (isYesNoGoal(goal) ? 'a yes' : `${goal.target.way} to ${goalAmountText(goal.target.value, unit)}`);

/** Where a goal stands, in facts the AI puts in the user's own language. */
const goalFacts = (page: GoalSummary, ctx: ChatDispatchContext): Record<string, unknown> => {
  const { goal, standing, unread } = page;
  const unit = standing.now?.unit; const amounts = !isYesNoGoal(goal);
  return {
    goal: goal.words,
    standing: goal.state === 'draft' ? 'Not started' : goal.state === 'ended' ? (goal.ended_why === 'reached' ? 'Ended: reached' : goal.ended_why === 'date' ? 'Ended: its date passed' : 'Ended by the user')
      : goalStandingLabel(goal, standing),
    measured_by: goalMeasureText(goal),
    ...(amounts && standing.now !== undefined ? { now: goalAmountText(standing.now.value, unit),
      ...(standing.now.not_counted !== undefined ? { not_counted: standing.now.not_counted } : {}) } : {}),
    ...(amounts && standing.from !== undefined ? { started_from: goalAmountText(standing.from.value, unit) } : {}),
    // As on its page: said once there is a pace to compare with, and not beside how near it can still come. Found live:
    // `even_pace_today` was told as a daily rate.
    ...(amounts && standing.expected !== undefined && standing.at_best === undefined && (standing.kind === 'on_track' || standing.kind === 'behind')
      ? { an_even_pace_would_have_it_at: goalAmountText(standing.expected, unit) } : {}),
    // Said with its reasons: the label alone would leave the user to ask why.
    ...(standing.at_best !== undefined ? { ...(standing.at_best.value !== undefined ? { at_best_by_then: goalAmountText(standing.at_best.value, unit) } : {}), because: standing.at_best.why } : {}),
    target: targetText(goal, unit), by: goal.target_on, ...(goal.state === 'running' ? { days_left: standing.days_left } : {}),
    ...(goal.state === 'running' && unread !== undefined ? { number_not_read: unread.why } : {}),
    ...(page.answer_due !== undefined ? { waits_for_the_users_answer_since: page.answer_due } : {}),
    page: placeOf(goal.goal_id, ctx),
  };
};

/** One that runs, with what its automations are doing, what Recued itself does on it, and what waits for the owner. */
const runningFacts = (page: GoalPage, ctx: ChatDispatchContext, zone: string): Record<string, unknown> => ({
  ...(page.goal.work !== undefined ? { id: page.goal.goal_id } : {}), ...goalFacts(page, ctx),
  ...goalOwnWorkFacts(page, zone),
  automations: page.automations.map(({ name, on, stopped, failing, stuck }) => ({
    name: name ?? 'one that was deleted', on, ...(stopped !== undefined ? { stopped } : {}), ...(failing !== undefined ? { failing } : {}),
    ...(stuck.length > 0 ? { stuck } : {}),
  })),
  ...(page.waits.length > 0 ? { waits_for_the_users_yes: page.waits.slice(0, WAITS_MAX).map((wait) => wait.text),
    ...(page.waits.length > WAITS_MAX ? { more_waiting: page.waits.length - WAITS_MAX } : {}) } : {}),
  lately: page.trail.slice(0, LATELY_MAX).map((entry) => `${goalDayText(entry.at, zone)}: ${entry.text}`),
});

const numberFacts = (goals: GoalsForChat) => (one: GoalNumberOption): Record<string, unknown> => {
  const words = goals.recipeWords(one.recipe_id);
  return {
    id: numberId(one), name: one.measure, ...(words !== undefined ? { counts: words } : {}),
    // The goal's own day is that setting, so it is not one to fill in.
    ...(one.takes_date ? { up_to: 'the goal\'s last day' } : {}),
    ...(one.settings.length > 0 ? { settings: one.settings } : {}),
  };
};

const automationFacts = (describe: ReturnType<GoalsForChat['facts']['describe']>) => (one: GoalAutomationChoice): Record<string, unknown> => {
  const { does, starts } = describe(one.ref);
  return {
    id: goalAutomationKey(one.ref), name: one.name, on: one.on, ...(does !== undefined ? { does } : {}),
    ...(starts ? {} : { starts: 'only when the user runs it' }),
    ...(one.cases !== undefined && one.cases.length > 1
      ? { one_kind_of_its_cases: Object.fromEntries(one.cases.map((kind) => [casesId(one, kind), `only its ${AI_AUTOMATION_PLAYBOOK_WORDS[kind]} cases`])) } : {}),
  };
};

/** What a setting is given, as its number's recipe takes it, or undefined when it cannot be that. */
const settingValue = (one: GoalNumberSetting, raw: unknown): GoalConfigValue | undefined => {
  if (one.type === 'number') {
    const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }
  if (one.type === 'boolean') return typeof raw === 'boolean' ? raw : undefined;
  if (one.type === 'date') return isAssetDate(raw) ? raw : undefined;
  if (typeof raw !== 'string') return undefined;
  if (one.options === undefined) return raw;
  return one.options.find((option) => option === raw) ?? one.options.find((option) => option.toLowerCase() === raw.trim().toLowerCase());
};

/** One of the numbers with its settings filled in: what the AI gave, else what the number itself takes. */
const numberFrom = (choices: GoalChoices, today: string, id: unknown, settings: unknown): { readonly number: Exclude<GoalNumber, { kind: 'owner' }> } | { readonly why: string } => {
  const mails = goalChatMailNumbers(choices.mail, today); const mail = mails.find((each) => each.id === id);
  const recipe = choices.numbers.find((each) => numberId(each) === id); const one = mail ?? recipe;
  if (one === undefined) {
    const all = [...choices.numbers.map(numberId), ...mails.map((each) => each.id)];
    return { why: all.length === 0 ? 'nothing of the user\'s gives a number, so give a `question` the user answers'
      : `\`number\` is one of the ids goal.read lists: ${ids(all)}. When none of them counts what they want, give a \`question\` the user answers` };
  }
  const config: Record<string, GoalConfigValue> = Object.fromEntries(one.settings.flatMap((each) => (each.default === undefined ? [] : [[each.key, each.default]])));
  if (given(settings) && !isRecord(settings)) return { why: '`settings` is an object, each value by its `key`' };
  for (const [key, raw] of Object.entries(isRecord(settings) ? settings : {})) {
    const setting = one.settings.find((each) => each.key === key);
    if (setting === undefined) {
      return { why: one.settings.length === 0 ? 'this number takes no `settings`' : `this number's \`settings\` are ${ids(one.settings.map((each) => each.key))}, not \`${key}\`` };
    }
    if (!given(raw)) continue;
    const value = settingValue(setting, raw);
    if (value === undefined) {
      return { why: `\`settings.${key}\` (${setting.label}) is ${setting.options !== undefined ? `one of ${ids(setting.options)}` : setting.type === 'date' ? 'a day, YYYY-MM-DD' : `a ${setting.type === 'boolean' ? 'true or false' : setting.type}`}` };
    }
    config[key] = value;
  }
  const missing = one.settings.find((each) => each.required === true && config[each.key] === undefined);
  if (missing !== undefined) return { why: `\`settings.${missing.key}\` (${missing.label}) has to be given: ask the user if they did not say` };
  return mail !== undefined ? goalChatMailNumber(mail, config, today) : { number: { kind: 'recipe', recipe_id: recipe!.recipe_id, measure: recipe!.measure, config } };
};

/** The owner's own conversations: their chat in the app, a messenger or email, and a prompt they scheduled, which is "just
 *  a normal chat" (the owner, D-337). Never an AI app, anyone else's contract, or an AI automation, which reads what
 *  strangers write. ⛔ Not `isOwnersOwnCall`: a scheduled prompt runs as the system's, and that leaves it out. */
const ownersConversation = (source: ExecutionSource | undefined): boolean =>
  preapprovalCallerOf(source)?.kind === 'owner_chat' || (source !== undefined && isOwnScheduledConversationSource(source));

export const createGoalReadHandler = (deps: GoalChatDeps): Tier1Handler => async (raw, ctx) => {
  const tool = 'goal.read';
  if (!ownersConversation(ctx.execution_source)) return { ok: false, reason: 'channel_denied', detail: contractUnavailableSentence('Reading goals') };
  const goals = deps.getGoals?.();
  if (goals === undefined) return failed(tool, 'goals are not available on this server');
  const args = raw === undefined || raw === null ? {} : raw;
  if (!isRecord(args)) return refused(tool, 'args must be an object');
  const now = goals.now ?? Date.now; const zone = goals.timeZone(); const today = assetDateAt(now(), zone);
  try {
    const choices = await goals.service.choices();
    if (given(args.number)) {
      const why = isAssetDate(args.by) ? passedDay(args.by, today) : given(args.by) ? `\`by\` is the goal's last day, YYYY-MM-DD, and today is ${today}` : undefined;
      if (why !== undefined) return refused(tool, why);
      const found = numberFrom(choices, today, args.number, args.settings);
      if ('why' in found) return refused(tool, found.why);
      const reading = await goals.service.tryNumber({ number: found.number, target_on: isAssetDate(args.by) ? args.by : today });
      return { ok: true, result: { today, number: args.number, ...(reading.state === 'read'
        ? { is: goalAmountText(reading.value, reading.unit), value: reading.value, ...(reading.not_counted !== undefined ? { not_counted: reading.not_counted } : {}) }
        : { could_not_be_read: reading.why }) } };
    }
    const list = await goals.service.list();
    const running = await Promise.all(list.filter(({ goal }) => goal.state === 'running').slice(0, RUNNING_MAX)
      .map(async ({ goal }) => runningFacts(await goals.service.page(goal.goal_id), ctx, zone)));
    const others = [...list.filter(({ goal }) => goal.state === 'draft'), ...list.filter(({ goal }) => goal.state === 'ended').slice(0, ENDED_MAX)];
    const { automations } = choices; const numbers = [...choices.numbers.map(numberFacts(goals)), ...goalChatMailNumbers(choices.mail, today).map(goalChatMailFacts)];
    return { ok: true, result: {
      today, goals: [...running, ...others.map((summary) => goalFacts(summary, ctx))],
      ...(list.some(({ goal }) => goal.state === 'running' && goal.work !== undefined) ? { to_tell_a_goal_something: GOAL_TOLD_HOW } : {}),
      numbers,
      ...(numbers.length === 0 ? { no_numbers: 'None of their recipes gives a number yet, so a goal is measured by a question the user answers.' }
        // Found live (2026-12-22): asked to "cut in half" what is owed, the model asked the user what is owed.
        : { hint: 'What one of these numbers is now, for a target such as half of it: call goal.read again with its id as `number`, and `by`. Never ask the user for a number Recued reads.' }),
      automations: automations.slice(0, AUTOMATIONS_MAX).map(automationFacts(goals.facts.describe())),
      ...(automations.length > AUTOMATIONS_MAX ? { more_automations: automations.length - AUTOMATIONS_MAX } : {}),
      may_use: goalMayUseFacts(choices),
    } };
  } catch (error) { return refusalOf(tool, error); }
};

const START_ARGS = ['goal', 'by', 'number', 'settings', 'question', 'answer', 'ask_on', 'today', 'target', 'way', 'automations', ...GOAL_OWN_WORK_ARGS];
const START = 'goal.start';

/** A goal as the AI drafted it: what the owner is asked to start, and what they said its number is today. */
interface Drafted {
  readonly draft: GoalDraft;
  readonly value?: number;
  /** Who else has to act for it, as the owner said it: its record has it from the start, as their word. */
  readonly waits_on?: string;
}

const amountOf = (raw: unknown): number | undefined => {
  const value = typeof raw === 'string' && /^-?\d+(?:\.\d+)?$/u.test(raw.trim()) ? Number(raw) : raw;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};

/** The automations by the ids `goal.read` gave them; a name that only one of them has does as well. */
const chosenAutomations = (raw: unknown, choices: GoalChoices): { readonly automations: GoalAutomationDraft[] } | { readonly why: string } => {
  if (!given(raw)) return { automations: [] };
  if (!Array.isArray(raw)) return { why: '`automations` lists ids from goal.read' };
  const unknown: string[] = []; const automations: GoalAutomationDraft[] = [];
  for (const id of raw) {
    const named = choices.automations.filter((one) => one.name === id);
    const whole = choices.automations.find((one) => goalAutomationKey(one.ref) === id) ?? (named.length === 1 ? named[0] : undefined);
    if (whole !== undefined) { automations.push({ ref: whole.ref, counts: { kind: 'all' } }); continue; }
    const kind = choices.automations.flatMap((one) => (one.cases ?? []).map((playbook) => ({ one, playbook }))).find(({ one, playbook }) => casesId(one, playbook) === id);
    if (kind !== undefined) automations.push({ ref: kind.one.ref, counts: { kind: 'cases', playbook: kind.playbook } });
    else unknown.push(String(id).slice(0, 80));
  }
  return unknown.length > 0 ? { why: `\`automations\` takes ids from goal.read, and these are not there: ${ids(unknown)}` } : { automations };
};

/** What the AI sent as a goal, with Recued's own work on it, or what it has to put right first. */
const draftFrom = (args: Readonly<Record<string, unknown>>, choices: GoalChoices, today: string): Drafted | { readonly why: string } => {
  const drafted = goalFrom(args, choices, today);
  if ('why' in drafted) return drafted;
  const { number, automations } = drafted.draft;
  const own = goalOwnWorkFrom(args, choices, [
    number.kind === 'recipe' ? choices.numbers.find((each) => each.recipe_id === number.recipe_id && each.measure === number.measure)?.uses
      : number.kind === 'mail' ? { kinds: ['mail'], packs: [] } : undefined,
    ...automations.map(({ ref }) => choices.automations.find((each) => goalAutomationKey(each.ref) === goalAutomationKey(ref))?.uses),
  ]);
  if ('why' in own) return own;
  if (!given(args.waits_on)) return { ...drafted, draft: { ...drafted.draft, ...own } };
  const waits_on = typeof args.waits_on === 'string' ? args.waits_on.replace(/\s+/gu, ' ').trim() : '';
  if (waits_on === '' || waits_on.length > GOAL_WAITS_ON_MAX) {
    return { why: `\`waits_on\` is who else has to act for it and what the user said about them, in at most ${String(GOAL_WAITS_ON_MAX)} characters` };
  }
  return { ...drafted, draft: { ...drafted.draft, ...own }, waits_on };
};
/** The goal itself. ⚠ Its words are as the AI sent them: `parseGoalDraft` has the last word on what a goal may be. */
const goalFrom = (args: Readonly<Record<string, unknown>>, choices: GoalChoices, today: string): Drafted | { readonly why: string } => {
  const other = Object.keys(args).filter((key) => !START_ARGS.includes(key) && given(args[key]));
  if (other.length > 0) return { why: `it takes ${ids(START_ARGS)}, not ${ids(other)}` };
  const words = typeof args.goal === 'string' ? args.goal.replace(/\s+/gu, ' ').trim() : '';
  if (words === '' || words.length > GOAL_WORDS_MAX) return { why: `\`goal\` is what they want to reach, in one line of at most ${String(GOAL_WORDS_MAX)} characters` };
  if (!isAssetDate(args.by)) return { why: '`by` is the last day to reach it, YYYY-MM-DD, as the user gave it. If they gave none, ask them' };
  if (given(args.number) && given(args.question)) return { why: 'a goal has one measure: `number` when one of the `numbers` counts it, else `question`' };
  if (!given(args.number) && !given(args.question)) {
    const none = choices.numbers.length === 0 && goalChatMailNumbers(choices.mail, today).length === 0;
    return { why: `say what measures it: ${none ? '' : '`number`, an id from goal.read, or '}\`question\`, which the user answers` };
  }
  const chosen = chosenAutomations(args.automations, choices);
  if ('why' in chosen) return chosen;
  const goal = { words, target_on: args.by, automations: chosen.automations };
  const target = amountOf(args.target);
  const way = args.way === 'up' || args.way === 'down' ? args.way : undefined;
  const reach = (): { readonly target: GoalDraft['target'] } | { readonly why: string } => (target === undefined ? { why: '`target` is the number to reach: 0 when nothing may be left. If the user did not say, ask them' }
    : way === undefined ? { why: '`way` says how the number gets to `target`: `down`, as money owed does, or `up`' } : { target: { value: target, way } });
  if (given(args.number)) {
    const found = numberFrom(choices, today, args.number, args.settings);
    if ('why' in found) return found;
    const to = reach();
    return 'why' in to ? to : { draft: { ...goal, number: found.number, ...to } };
  }
  const answer = args.answer === 'number' || args.answer === 'yes_no' ? args.answer : given(args.target) ? 'number' : 'yes_no';
  // 2026-12-22 (D-419 amended; the owner: "Fix Recued: pursuit", then "Everywhere") — D-342's evening close took
  //   "Can we make that a goal: getting my application in by the 30th of April?" for a goal asking "Have you sent in
  //   your application?", 6 of 6 on deepseek-flash, and a goal has no step in the owner's morning.
  // 2026-12-24 (the owner: "yes, let chat accept yes-or-no goals") — one that waits on somebody else is a goal, since
  //   Recued can keep after them. ⛔ The AI has to say who: told only that Recued has to work on it, it made the
  //   application a goal again in 3 of 8.
  if (answer === 'yes_no' && chosen.automations.length === 0) {
    if (!given(args.waits_on)) return { why: OWN_WORK };
    if (args.works === false) return { why: NOBODY_ON_IT };
  }
  const days = given(args.ask_on) ? (Array.isArray(args.ask_on) ? args.ask_on : [args.ask_on]).map((day) =>
    PURSUIT_DAYS.findIndex((each) => typeof day === 'string' && day.trim().toLowerCase().slice(0, 3) === each) + 1) : [1];
  if (days.includes(0)) return { why: `\`ask_on\` lists days of the week: ${ids(PURSUIT_DAYS)}` };
  if (typeof args.question !== 'string') return { why: '`question` is what Recued asks the user, in one line' };
  const number: GoalNumber = { kind: 'owner', question: args.question, answer, ask_on: [...new Set(days)] };
  if (answer === 'yes_no') return { draft: { ...goal, number, target: { value: 1, way: 'up' } } };
  const to = reach();
  if ('why' in to) return to;
  const value = amountOf(args.today);
  return value === undefined ? { why: '`today` is what that number is today, as the user says it. Ask them; never guess it' } : { draft: { ...goal, number, ...to }, value };
};

/** What was read to check a goal, kept for the card it is shown on: one run of its number's recipe for one ask. */
interface Prepared {
  readonly draft: GoalDraft;
  readonly reading?: GoalReading;
  readonly choices: GoalChoices;
}
const PREPARED_MAX = 20;
const prepared = new WeakMap<GoalsForChat, Map<string, Prepared>>();
const keep = (goals: GoalsForChat, goal_id: string, one: Prepared): void => {
  const kept = prepared.get(goals) ?? new Map<string, Prepared>();
  prepared.set(goals, kept.set(goal_id, one));
  for (const old of [...kept.keys()].slice(0, Math.max(0, kept.size - PREPARED_MAX))) kept.delete(old);
};

/** One goal, or one thing told, for one call however often it runs (its check, its approval): by its turn and its arguments. */
const onceOf = (what: 'goal' | 'told', raw: unknown, ctx: ChatDispatchContext): string | undefined => (ctx.turn_id === undefined || ctx.turn_id === '' ? undefined
  : createHash('sha256').update(`${what}:${ctx.turn_id}:${JSON.stringify(raw)}`).digest('hex'));

type Admitted = { readonly goals: GoalsForChat; readonly args: Record<string, unknown>; readonly once: string };
const admitted = (
  { tool, doing, nothing, what }: { readonly tool: string; readonly doing: string; readonly nothing: string; readonly what: 'goal' | 'told' },
  deps: GoalChatDeps, raw: unknown, ctx: ChatDispatchContext,
): Admitted | { readonly refusal: ChatDispatchResult } => {
  if (!ownersConversation(ctx.execution_source)) return { refusal: { ok: false, reason: 'channel_denied', detail: contractUnavailableSentence(doing) } };
  const goals = deps.getGoals?.();
  if (goals === undefined) return { refusal: failed(tool, 'goals are not available on this server') };
  if (!isRecord(raw)) return { refusal: refused(tool, 'args must be an object') };
  const once = onceOf(what, raw, ctx);
  if (once === undefined) return { refusal: failed(tool, `${nothing}: the call came without its conversation turn`) };
  return { goals, args: raw, once };
};
const admit = (deps: GoalChatDeps, raw: unknown, ctx: ChatDispatchContext): Admitted | { readonly refusal: ChatDispatchResult } =>
  admitted({ tool: START, doing: 'Starting a goal', nothing: 'nothing was started', what: 'goal' }, deps, raw, ctx);

/** What the AI set that its number's recipe would not have taken by itself. Found live (2026-12-22): asked in Spanish what
 *  clients owe, it took euros, which nobody had said. So a refusal names them, and the AI can put that right by itself. */
const supposed = (args: Readonly<Record<string, unknown>>, choices: GoalChoices): string => {
  const one = choices.numbers.find((each) => numberId(each) === args.number);
  const set = Object.entries(isRecord(args.settings) ? args.settings : {}).filter(([key, value]) =>
    given(value) && one?.settings.some((each) => each.key === key && each.default !== undefined && each.default !== value) === true);
  return set.length === 0 ? '' : ` It was read with ${set.map(([key, value]) => `\`${key}\` ${String(value)}`).join(', ')}: if the user did not say that themself, call this again without it.`;
};

/** What a `goal.start` call would be refused for, asked before the owner is. `null` when it would start. */
export const checkGoalStart = async (deps: GoalChatDeps, raw: unknown, ctx: ChatDispatchContext): Promise<ChatDispatchResult | null> => {
  const call = admit(deps, raw, ctx);
  if ('refusal' in call) return call.refusal;
  const { goals, args, once: goal_id } = call;
  let hint = '';
  try {
    const choices = await goals.service.choices();
    const today = assetDateAt((goals.now ?? Date.now)(), goals.timeZone());
    const drafted = draftFrom(args, choices, today);
    if ('why' in drafted) return refused(START, drafted.why);
    const passed = passedDay(drafted.draft.target_on, today);
    if (passed !== undefined) return refused(START, passed);
    hint = supposed(args, choices);
    keep(goals, goal_id, { ...await goals.service.check(drafted.draft, drafted.value), choices });
    return null;
  } catch (error) {
    const refusal = refusalOf(START, error);
    return refusal.ok ? refusal : { ...refusal, detail: `${refusal.detail ?? ''}${hint}` };
  }
};

const lines = (list: readonly string[]): Record<string, string> => Object.fromEntries(list.map((line, at) => [String(at), line]));

/** Its number as the card names it: "Still owed, from “Still owed by a date” (Currency: GBP)", or the question the owner
 *  answers and when. */
const measuredBy = (number: GoalNumber, choices: GoalChoices, today: string): string => {
  if (number.kind === 'owner') return `Your answer to “${number.question}”, asked on ${number.ask_on.map((day) => PURSUIT_DAY_WORDS[PURSUIT_DAYS[day - 1]!]).join(', ')}`;
  if (number.kind === 'mail') return `${number.measure}${number.add_up?.currency === undefined ? '' : `, in ${number.add_up.currency}`}, counted from ${goalDateText(number.since, today)} in the emails others send you`;
  const one = choices.numbers.find((each) => each.recipe_id === number.recipe_id && each.measure === number.measure);
  const set = (one?.settings ?? []).flatMap(({ key, label }) => (given(number.config[key]) ? [`${label}: ${String(number.config[key])}`] : []));
  return `${number.measure}, from “${one?.name ?? number.recipe_id}”${set.length === 0 ? '' : ` (${set.join(', ')})`}`;
};

/** What the owner reads on the card before they say yes: what was read, where it has to get to, what works on it and
 *  what each of those still asks them. */
export const goalAskLabels = async (deps: GoalChatDeps, raw: unknown, ctx: ChatDispatchContext): Promise<ApprovalValueLabels | undefined> => {
  const call = admit(deps, raw, ctx);
  if ('refusal' in call) return undefined;
  const { goals, once: goal_id } = call;
  if (prepared.get(goals)?.has(goal_id) !== true && await checkGoalStart(deps, raw, ctx) !== null) return undefined;
  const one = prepared.get(goals)?.get(goal_id);
  if (one === undefined) return undefined;
  const { draft, choices, reading } = one;
  const unit = reading?.state === 'read' ? reading.unit : undefined;
  const nameOf = (link: GoalAutomationDraft): GoalAutomationChoice | undefined =>
    choices.automations.find((each) => goalAutomationKey(each.ref) === goalAutomationKey(link.ref));
  const asks = await Promise.all(draft.automations.map(async (link) => {
    const steps = await goals.facts.asksFirst(link.ref).catch(() => []);
    return steps.length === 0 ? [] : [`${nameOf(link)?.name ?? 'An automation'} (${steps.join('; ')})`];
  }));
  const target = targetText(draft, unit); const own = goalOwnWorkLines(draft.work, choices);
  const reads = [...own.reads, ...(draft.work !== undefined && draft.automations.some((link) => nameOf(link)?.cases === undefined) ? [GOAL_FINDS_WORDS] : [])];
  const still = [...asks.flat(), ...(draft.work !== undefined ? ['Recued\'s own work (before it sends or changes anything)'] : [])];
  return {
    measured_by: lines([measuredBy(draft.number, choices, assetDateAt((goals.now ?? Date.now)(), goals.timeZone()))]),
    ...(reading?.state === 'read' ? { today: lines([`${goalAmountText(reading.value, unit)}${reading.by === 'owner' ? ', as you said' : ''}${reading.not_counted === undefined ? '' : `. ${reading.not_counted}`}`]) } : {}),
    target: lines([`${target.charAt(0).toUpperCase()}${target.slice(1)}`]),
    ...(draft.automations.length > 0 ? { automations: lines(draft.automations.map((link) => {
      // In brackets: a messenger's card joins the lines with commas.
      const choice = nameOf(link);
      const said = [...(link.counts.kind === 'cases' ? [`only its ${AI_AUTOMATION_PLAYBOOK_WORDS[link.counts.playbook]} cases`] : []), ...(choice?.on === false ? ['switched off now'] : [])];
      return `${choice?.name ?? 'An automation'}${said.length === 0 ? '' : ` (${said.join(', ')})`}`;
    })) } : {}),
    work: lines([own.work]), ...(reads.length > 0 ? { reads: lines(reads) } : {}), ...(own.closed.length > 0 ? { closed: lines(own.closed) } : {}),
    ...(still.length > 0 ? { asks: lines(still) } : {}),
  };
};

const startedFacts = (page: GoalPage, ctx: ChatDispatchContext): Record<string, unknown> => ({
  started: true, ...goalFacts(page, ctx), automations: page.automations.map(({ name, on }) => ({ name: name ?? 'one that was deleted', on })),
  own_work: page.goal.work === undefined ? GOAL_ONLY_WATCHED
    : (page.work === undefined ? undefined : goalHeldBackText(page.work)) ?? 'Recued starts to work on it now, and tells them what it prepared.',
  // ⛔ LIVE, 2027-01-01: without it, Chat said "it may look through your mail and files" of a goal that may read everything.
  ...(page.goal.work === undefined ? {} : { reads_by_itself: page.reads ?? [] }),
  hint: 'Tell them it has started, and give them its `page` exactly as it is.',
});

/** The owner's yes: the goal is kept and started, from its number as it is now. The same yes twice starts one goal. */
export const createGoalStartHandler = (deps: GoalChatDeps): Tier1Handler => async (raw, ctx) => {
  const call = admit(deps, raw, ctx);
  if ('refusal' in call) return call.refusal;
  const { goals, args, once: goal_id } = call; const { service } = goals;
  const there = async (): Promise<GoalPage | undefined> => service.page(goal_id).catch((error: unknown) => {
    if (error instanceof RpcError && error.code === 'not_found') return undefined;
    throw error;
  });
  let kept: Goal | undefined;
  try {
    const before = await there();
    if (before !== undefined && before.goal.state !== 'draft') return { ok: true, result: startedFacts(before, ctx) };
    const drafted = draftFrom(args, await service.choices(), assetDateAt((goals.now ?? Date.now)(), goals.timeZone()));
    if ('why' in drafted) return refused(START, drafted.why);
    kept = before?.goal ?? await service.save({ goal_id, revision: null, draft: drafted.draft, ...(drafted.value !== undefined ? { value: drafted.value } : {}) });
    await service.start(goal_id, kept.revision, {
      ...(drafted.value !== undefined ? { value: drafted.value } : {}), ...(drafted.waits_on !== undefined ? { told: `It waits on: ${drafted.waits_on}` } : {}) });
    return { ok: true, result: startedFacts(await service.page(goal_id), ctx) };
  } catch (error) {
    const refusal = refusalOf(START, error);
    // What they said yes to is not lost: it waits on its page for what stopped it to be put right.
    return kept === undefined || refusal.ok ? refusal : { ...refusal, detail: `${refusal.detail ?? ''} The goal is kept, not started: ${placeOf(goal_id, ctx)}` };
  }
};

const TELL = 'goal.tell';
const TELL_ARGS = ['goal', 'text', 'may_use', 'may_not_use'];
interface ToldTo {
  readonly goals: GoalsForChat; readonly goal: Goal; readonly text: string; readonly once: string;
  /** What it may read from now on, where their words say so: worked out from what it may read as that is kept. */
  readonly uses?: (has: GoalUses) => GoalUses;
  /** What of it that changes, for the card. */
  readonly change?: { readonly opens: readonly string[]; readonly closes: readonly string[] };
}
/** What the owner wants a goal to know, and which goal: by its id, or by its words when one goal alone has them.
 *  🔑 Where they want it to look, or not to look, is ticked with the same yes. ⛔ LIVE, 2026-12-31: "look in my files too" was
 *  passed on as words, 7 of 7, and the files stayed closed to it. */
const toldTo = async (deps: GoalChatDeps, raw: unknown, ctx: ChatDispatchContext): Promise<ToldTo | { readonly refusal: ChatDispatchResult }> => {
  const call = admitted({ tool: TELL, doing: 'Telling a goal something', nothing: 'nothing was passed on', what: 'told' }, deps, raw, ctx);
  if ('refusal' in call) return call;
  const { goals, args, once } = call;
  const other = Object.keys(args).filter((key) => !TELL_ARGS.includes(key) && given(args[key]));
  if (other.length > 0) return { refusal: refused(TELL, `it takes ${ids(TELL_ARGS)}, not ${ids(other)}`) };
  if (typeof args.text !== 'string') return { refusal: refused(TELL, '`text` is what to tell it, as the user said it') };
  try {
    const list = (await goals.service.list()).map(({ goal }) => goal).filter((goal) => goal.state === 'running');
    const words = String(args.goal ?? '').trim().toLowerCase(); const named = list.filter((goal) => goal.words.toLowerCase() === words);
    const goal = list.find((one) => one.goal_id === args.goal) ?? (named.length === 1 ? named[0] : undefined);
    if (goal === undefined) return { refusal: refused(TELL, list.length === 0 ? 'the user has no goal that runs' : '`goal` is the `id` goal.read gives the goal: read it again') };
    const told = { goals, goal, text: goals.service.toTell(goal.goal_id, args.text), once };
    if (!given(args.may_use) && !given(args.may_not_use)) return told;
    const choices = await goals.service.choices(); const work = goal.work!;
    const said = goalUsesSaid(args, choices, work.uses);
    if ('why' in said) return { refusal: refused(TELL, said.why) };
    if (goalUsesEmpty(said.uses)) return { refusal: refused(TELL, 'that leaves it nothing to read. To stop its work, they choose Pause its work on its `page`') };
    return { ...told, change: goalReadsChange(work, said.uses, choices),
      // Checked just now, and worked out again where it is kept: its owner may have changed it meanwhile.
      uses: (has) => { const now = goalUsesSaid(args, choices, has); return 'why' in now ? has : now.uses; } };
  } catch (error) { return { refusal: refusalOf(TELL, error) }; }
};

/** What a `goal.tell` call would be refused for, asked before the owner is. `null` when it would be passed on. */
export const checkGoalTell = async (deps: GoalChatDeps, raw: unknown, ctx: ChatDispatchContext): Promise<ChatDispatchResult | null> => {
  const call = await toldTo(deps, raw, ctx);
  return 'refusal' in call ? call.refusal : null;
};
/** The goal by its words on the card, over the whole text, and what it may read from then on that it does not now. */
export const goalTellLabels = async (deps: GoalChatDeps, raw: unknown, ctx: ChatDispatchContext): Promise<ApprovalValueLabels | undefined> => {
  const call = await toldTo(deps, raw, ctx);
  if ('refusal' in call) return undefined;
  const { opens = [], closes = [] } = call.change ?? {};
  return { goal: { [String((raw as { readonly goal: unknown }).goal)]: call.goal.words },
    ...(opens.length > 0 ? { opens: lines(opens) } : {}), ...(closes.length > 0 ? { closes: lines(closes) } : {}) };
};
/** The owner's yes: it is kept in the goal's record as their word, what they named is ticked or taken out, and a turn starts for
 *  it. The same yes twice does it once. */
export const createGoalTellHandler = (deps: GoalChatDeps): Tier1Handler => async (raw, ctx) => {
  const call = await toldTo(deps, raw, ctx);
  if ('refusal' in call) return call.refusal;
  const { goals: { service }, goal, text, once, uses } = call;
  try {
    await service.tell(goal.goal_id, text, once, uses);
    const { work, reads } = await service.page(goal.goal_id);
    return { ok: true, result: {
      told: true, goal: goal.words, now: (work === undefined ? undefined : goalHeldBackText(work)) ?? 'Recued starts to work on it now, with this.', reads_by_itself: reads ?? [], page: placeOf(goal.goal_id, ctx),
      hint: 'Tell them it was passed on, and give them its `page` exactly as it is: what comes of it is shown there.',
    } };
  } catch (error) { return refusalOf(TELL, error); }
};
