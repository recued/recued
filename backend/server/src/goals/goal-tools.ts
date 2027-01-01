/** D-419 slice 3 — what a goal's turn may do, at the host (D-419 §5.8, §5.11): every call it makes passes
 *  {@link GoalTools.prepare} before anything is decided of it, and whatever sends or changes something passes
 *  {@link GoalTools.ask} before its owner is asked.
 *
 *  ⛔ The closed list is read twice: from the turn's own source, as the host set it when the turn began, and from the goal
 *  as it is now, since its owner may have let it use less meanwhile. */

import { createHash, randomUUID } from 'node:crypto';

import {
  GOAL_AUTOMATIONS_TOOL, GOAL_BACK_TOOL, GOAL_BACK_WHY_MAX, GOAL_EMAIL_TOOL, GOAL_END_TOOL, GOAL_KEEP_TOOL, GOAL_LOOK_UP_MAX, GOAL_LOOK_UP_TOOL, GOAL_ONLY_TOOL_ENTRIES, GOAL_POINTER_TEXT_MAX, GOAL_RECORD_TOOL, GOAL_RESULTS_MAX, GOAL_RESULT_TEXT_MAX,
  GOAL_RESULT_TITLE_MAX, GOAL_RESULT_TOOL, GOAL_SUGGEST_TOOL, GOAL_TASK_TITLE_MAX, GOAL_TASK_TOOL, GOAL_TOOL_REFUSED, GOAL_WAIT_DAYS_MAX,
  aiAutomationAddressOf, assetDateAt, calendarDayMs, goalTurnAdmitsTool, goalWakeOf, isGoalOnlyTool, zonedWallClockToEpochMs,
  type AiAutomationAskRow, type ChatDispatchContext, type ChatDispatchResult, type ExecutionSource, type GoalOpens, type GoalPointer, type GoalSourceContext,
  type GoalUses, type InternalToolRegistry,
} from '@recued/contracts';

import { goalAskRefused, goalNoted } from './goal-acts.js';
import type { GoalAutomations } from './goal-automations.js';
import type { GoalsForChat } from './goal-chat-tools.js';
import { idsLeft, madeUpCodes } from './goal-codes.js';
import { goalEmailDigest, prepareGoalEmail, sendGoalEmail, type GoalCameBack, type GoalEmailArgs, type GoalMail, type GoalReceivedEmail } from './goal-email.js';
import type { GoalFacts } from './goal-facts.js';
import { GOAL_MORNING_HOUR, goalDayText, goalOverBy } from './goal-look.js';
import { goalNamesIn } from './goal-names.js';
import { readsAmount } from './goal-reach.js';
import type { GoalService } from './goal-service.js';
import type { GoalActKept, GoalStore } from './goal-store.js';
import { goalSuggestionRefused, type GoalSuggestions } from './goal-suggest.js';
import { goalAddressTarget, goalNameTarget, goalPackTarget, goalTargetAddress, goalTargetNames, goalTargetsOf, type GoalActionPath } from './goal-targets.js';
import { GOAL_LOOKED_UP_ENOUGH, GOAL_OWNER_NOT_ASKED, goalCodesRefused, goalEndedText, goalEmailUnread, goalIdsRefused, goalNotedText, goalNothingRead, goalPlansPastEnd, readsText } from './goal-turn-text.js';
import { goalFileSearchArgs } from './goal-turn-tools.js';
import { goalWorks, type GoalWeb } from './goal-work.js';

const DAY = 86_400_000;
/** On each task it gives, since a task can only be ticked. */
export const GOAL_TASK_ANSWER = 'To answer, or to say what came of it, open the goal and write under “Tell it something”.';
const HOUR = 3_600_000;
/** The most that may wait for the owner from one goal: what asks for their yes, and tasks. Past them, it waits. */
export const GOAL_ASKS_OPEN_MAX = 20;
export const GOAL_TASKS_OPEN_MAX = 10;

/** What any other source is told that names a goal's own tool. */
export const GOAL_ONLY_TOOL_REFUSED = 'Only a goal\'s own turn has this tool.';
export const GOAL_TURN_OVER = 'This turn is over. Nothing more is done in it.';
const ABOUT_MAX = 200;

export interface GoalToolsDeps {
  readonly store: GoalStore;
  readonly service: Pick<GoalService, 'work' | 'waitsOf' | 'goalsWith' | 'handlesMail' | 'writesMail'>;
  /** The recipes a goal that may use this reads its packs with, each proven now to only read. */
  readonly reads: (uses: GoalUses) => Promise<readonly string[]>;
  /** What a question for the web is looked up with now. */
  readonly web: () => Promise<GoalWeb | undefined>;
  /** Where one of its packs' actions finds the record it works on. */
  readonly pathOf?: (tool: string) => GoalActionPath | undefined;
  readonly mail: GoalMail;
  /** The owner's automations as a goal is told of them, and what it suggests about them (slice 4). */
  readonly automations: Pick<GoalAutomations, 'told' | 'opens' | 'packHere' | 'doing'>;
  readonly suggestions: Pick<GoalSuggestions, 'prepare' | 'asked' | 'apply'>;
  /** A task on the owner's own list, once under its key. */
  readonly addTask: (task: { readonly title: string; readonly body: string; readonly due_at?: number; readonly key: string }, source: ExecutionSource) => Promise<{ readonly id: string }>;
  readonly timeZone: () => string;
  readonly now?: () => number;
}

export type GoalPrepared =
  /** `args`, what the server settled in it; `rows`, how its owner reads it when they are asked; `reads`, a recipe proven to
   *  only read, which asks nobody; `asks`, this one call asks them, though its tool does not. */
  | { readonly ok: true; readonly args?: Record<string, unknown>; readonly rows?: readonly AiAutomationAskRow[]; readonly reads?: true; readonly asks?: true }
  | { readonly ok: false; readonly reason: 'classification_blocked' | 'unknown_tool' | 'invalid_args'; readonly detail: string };

/** A result a turn's model was given, and the tool it came from. */
export interface GoalRead { readonly tool_name: string; readonly result?: unknown }
/** Whether it is something of its owner's. What the goal has of its own and the search for a tool say nothing of theirs, and
 *  what waits for a yes has no result. */
const readTheirs = ({ tool_name, result }: GoalRead): boolean => result !== undefined && (tool_name === GOAL_RESULT_TOOL || (!isGoalOnlyTool(tool_name) && tool_name !== 'tools.search'));
/** Where an amount that a turn read can stand: in its record, in what is not the goal's own, and in what an automation or the web
 *  found for it. ⛔ Not on the pages it kept itself: a wrong sum there would speak for itself. */
const amountsFrom = (seen: readonly GoalRead[]): readonly unknown[] => seen.flatMap(({ tool_name, result }) => {
  const found = tool_name === GOAL_RESULT_TOOL && ['found_by', 'from_the_web'].some((mark) => record(result)[mark] !== undefined);
  return found || tool_name === GOAL_RECORD_TOOL || !isGoalOnlyTool(tool_name) ? [result] : [];
});
const amountRead = (seen: readonly GoalRead[]) => (amount: number): boolean => amountsFrom(seen).some((result) => readsAmount(result, amount));
/** How old the last email from somebody may be and still be news to who writes to them. */
const NEWS_DAYS = 90;
/** The emails among what a turn has read. */
const emailsRead = (seen: readonly GoalRead[]): ReadonlySet<string> => {
  const ids = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === 'object') for (const [key, each] of Object.entries(value)) { if (key === 'record_id' && typeof each === 'string') ids.add(each); else walk(each); }
  };
  for (const one of seen) if (one.tool_name.startsWith('mail.')) walk(one.result);
  return ids;
};
const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const word = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const line = (value: unknown): string => word(value).replace(/\s+/gu, ' ');
const badArgs = (detail: string): ChatDispatchResult => ({ ok: false, reason: 'invalid_args', detail });
const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sentence = (text: string): string => (/[.!?…]$/u.test(text) ? text : `${text}.`);

/** What a step is about, from what it was asked with: the first name or title in it, the outermost first. */
const nameIn = (args: Record<string, unknown>): string | undefined => {
  for (let level = [args], depth = 0; level.length > 0 && depth < 4; depth += 1) {
    const named = level.flatMap((one) => ['title', 'summary', 'subject', 'name', 'display_name'].map((want) =>
      line(Object.entries(one).find(([key]) => key.split('.').at(-1)!.toLowerCase().replace(/\s+/gu, '_') === want)?.[1]))).find((one) => one !== '');
    if (named !== undefined) return named;
    level = level.flatMap((one) => Object.values(one)).filter((value) => value !== null && typeof value === 'object').map((value) => value as Record<string, unknown>);
  }
  return undefined;
};

/** Where the owner does what a task asks, in the task itself: the goal's page links to it. */
const whereText = (opens: GoalOpens): string => (opens.kind === 'connections' ? `You do it in ${opens.name}.` : `You do it in ${opens.kind === 'pack' ? 'Packs' : 'Automation'}, at “${opens.name}”.`);

/** What a goal asks for, as its owner reads it in the goal's trail. */
const askText = (tool: string, args: Record<string, unknown>, title: string): string => {
  if (tool === GOAL_EMAIL_TOOL) return `Email to ${line(args.to)}: ${line(args.subject)}`;
  if (tool === GOAL_LOOK_UP_TOOL) return `Ask the web “${line(args.question)}”`;
  const about = nameIn(args);
  return about === undefined ? title : `${title}: ${about.length > 160 ? `${about.slice(0, 159)}…` : about}`;
};

export const createGoalTools = (deps: GoalToolsDeps) => {
  const { store, service: { work } } = deps;
  const now = deps.now ?? Date.now;
  const mine = (): string[] => deps.mail.mailboxes().map((box) => box.address);
  const act = (goal: GoalSourceContext, kind: GoalActKept['kind'], ref: string, text: string, more: Partial<Pick<GoalActKept, 'tool' | 'targets' | 'content' | 'opens'>> = {}): GoalActKept =>
    ({ act_id: randomUUID(), goal_id: goal.goal_id, wake_id: goal.wake_id, at: now(), kind, state: 'waiting', ref, text, targets: [], ...more });

  const keepResult = (goal: GoalSourceContext, raw: Record<string, unknown>): ChatDispatchResult => {
    const title = line(raw.title); const text = word(raw.text); const replaces = word(raw.replaces);
    if (title === '' || title.length > GOAL_RESULT_TITLE_MAX) return badArgs(`Give it a title of up to ${String(GOAL_RESULT_TITLE_MAX)} characters.`);
    // Its title goes into a message, whose app may open an address in it to show a preview.
    if (/https?:|www\./iu.test(title)) return badArgs('Give it a title in words, without a web address.');
    if (text === '' || text.length > GOAL_RESULT_TEXT_MAX) return badArgs(`Give its whole text, up to ${String(GOAL_RESULT_TEXT_MAX)} characters.`);
    const results = store.results(goal.goal_id);
    const before = replaces === '' ? undefined : results.find((one) => one.result_id === replaces);
    if (replaces !== '' && before === undefined) return badArgs('There is no result with that id. Leave replaces out to keep a new one.');
    const twin = results.find((one) => one.title === title && one.text === text);
    if (twin !== undefined) return { ok: true, result: { result_id: twin.result_id, unchanged: 'It was kept already, word for word.' } };
    if (before === undefined && results.length >= GOAL_RESULTS_MAX) {
      return badArgs(`This goal keeps ${String(GOAL_RESULTS_MAX)} results at most. Write over one you no longer need: name it in replaces.`);
    }
    const at = now();
    const result = before === undefined ? { result_id: randomUUID(), title, text, at } : { ...before, title, text, changed_at: at };
    if (!work.left(goal, { results: [result], lines: [{ kind: 'result', text: before === undefined ? `It prepared “${title}”.` : `It wrote “${title}” again.` }] })) {
      return { ok: false, reason: 'execution_error', detail: 'The goal is gone, so nothing was kept.' };
    }
    return { ok: true, result: { kept: true, result_id: result.result_id } };
  };

  const readResult = (goal: GoalSourceContext, raw: Record<string, unknown>): ChatDispatchResult => {
    const found = store.results(goal.goal_id).find((one) => one.result_id === word(raw.result_id));
    const automations = found === undefined ? work.found(goal, word(raw.result_id)) : undefined;
    if (automations !== undefined) return { ok: true, result: { found_by: automations.by, text: automations.text, found_on: goalDayText(automations.at, deps.timeZone()) } };
    if (found === undefined) return badArgs('There is no result with that id on this goal.');
    return { ok: true, result: { result_id: found.result_id, title: found.title, text: found.text, kept_on: goalDayText(found.changed_at ?? found.at, deps.timeZone()),
      ...(found.web === true ? { from_the_web: true as const } : {}) } };
  };

  const addTask = async (goal: GoalSourceContext, raw: Record<string, unknown>, source: ExecutionSource): Promise<ChatDispatchResult> => {
    const title = line(raw.title); const note = word(raw.note); const due_on = word(raw.due_on); const named = line(raw.opens);
    if (title === '' || title.length > GOAL_TASK_TITLE_MAX) return badArgs(`Say what to do in up to ${String(GOAL_TASK_TITLE_MAX)} characters.`);
    const due_at = due_on === '' ? undefined : calendarDayMs(due_on);
    if (due_at === null) return badArgs('Give the day to do it by as YYYY-MM-DD.');
    if (due_on !== '' && due_on < assetDateAt(now(), deps.timeZone())) return badArgs(`That day has passed. Today is ${assetDateAt(now(), deps.timeZone())}.`);
    const same = (one: GoalActKept): boolean => one.kind === 'task' && one.text.toLocaleLowerCase() === title.toLocaleLowerCase();
    const tasks = store.acts(goal.goal_id).filter((one) => one.kind === 'task'); const open = tasks.filter((one) => one.state === 'waiting');
    if (open.some(same)) return { ok: true, result: { unchanged: 'It is on the user\'s list already, and not done yet.' } };
    if (open.length >= GOAL_TASKS_OPEN_MAX) {
      return { ok: false, reason: 'classification_blocked', detail: `The user has ${String(open.length)} open tasks from this goal. Give them no more until they have done some, or take back one that no longer holds.` };
    }
    // The same task once: a turn cut short after it was made finds it again. One that was done may be given again.
    const key = `goal/${digest([goal.goal_id, title.toLocaleLowerCase(), due_on, tasks.filter(same).length]).slice(0, 48)}`;
    const words = store.get(goal.goal_id)?.words; const opens = named === '' ? undefined : await deps.automations.opens(named);
    const { id } = await deps.addTask({ title, body: [note, opens === undefined ? '' : whereText(opens), words === undefined ? '' : `For your goal: ${words}\n${GOAL_TASK_ANSWER}`].filter((one) => one !== '').join('\n\n'), key,
      ...(due_at !== undefined ? { due_at } : {}) }, source);
    if (!work.left(goal, { acts: [act(goal, 'task', id, title, opens === undefined ? {} : { opens, ...(opens.kind === 'pack' && !deps.automations.packHere(opens.slug) ? { targets: [goalPackTarget(opens.slug)] } : {}) })], lines: [{ kind: 'task', text: `It gave you a task: ${sentence(title)}` }] })) {
      return { ok: false, reason: 'execution_error', detail: 'The goal is gone.' };
    }
    return { ok: true, result: { added: true, title, ...(due_on !== '' ? { due_on } : {}), ...(opens !== undefined ? { opens: opens.name }
      : named !== '' ? { opens: `Nothing is called “${named}”, so the task has no link. ${GOAL_AUTOMATIONS_TOOL} has the names.` } : {}) } };
  };

  const takeBack = async (goal: GoalSourceContext, raw: Record<string, unknown>): Promise<ChatDispatchResult> => {
    const why = line(raw.why);
    if (why === '' || why.length > GOAL_BACK_WHY_MAX) return badArgs(`Say why it no longer holds, in up to ${String(GOAL_BACK_WHY_MAX)} characters.`);
    const found = store.acts(goal.goal_id).find((one) => one.act_id === word(raw.id));
    if (found === undefined) return badArgs(`You asked or gave nothing with that id. ${GOAL_RECORD_TOOL} has the ids of what waits.`);
    const not = (detail: string): ChatDispatchResult => ({ ok: false, reason: 'classification_blocked', detail: `Not taken back. ${detail}` });
    if (found.state !== 'waiting') return not('It does not wait for the user any more. The record says what became of it.');
    switch (await work.takeBack(goal, found.act_id, why)) {
      case 'back': return { ok: true, result: { taken_back: found.text } };
      case 'theirs': return not('The user has changed this task since you gave it, so it stays on their list.');
      default: return not(`${found.kind === 'task' ? 'The user has just done it, or taken it off their list.' : 'The user is answering it, or just has.'} Your next turn hears of it.`);
    }
  };

  /** Their automations, for a turn that looks for one. */
  const tellAutomations = async (goal: GoalSourceContext, raw: Record<string, unknown>, turn_state: Map<string, unknown> | undefined): Promise<ChatDispatchResult> => {
    const about = line(raw.about); const kept = store.get(goal.goal_id);
    if (about.length > ABOUT_MAX) return badArgs(`Say what you look for in up to ${String(ABOUT_MAX)} characters.`);
    return { ok: true, result: kept === undefined ? {} : await deps.automations.told(kept, about, (automation) =>
      deps.service.goalsWith(automation).flatMap(({ goal_id, words }) => (goal_id === goal.goal_id ? [] : [words])), turn_state) };
  };

  /** Where the goal stands, with what each of its automations does. The record is given even when that cannot be read. */
  const readRecord = async (goal: GoalSourceContext): Promise<ChatDispatchResult> => {
    const kept = store.get(goal.goal_id);
    const doing = kept === undefined ? undefined : await deps.automations.doing(kept).catch(() => undefined);
    return { ok: true, result: work.record(goal, (act) => wroteSince(goal, act), doing) ?? {} };
  };

  /** What is wrong with a question for the web. It goes to a search engine and to whoever keeps the pages it opens: nobody's own
   *  address goes with it. */
  const wrongQuestion = (question: string): string | undefined => (question === '' || question.length > GOAL_LOOK_UP_MAX ? `Ask one question, in up to ${String(GOAL_LOOK_UP_MAX)} characters.`
    : /[^\s@]+@[^\s@]+\.[^\s@]+/u.test(question) ? 'Take the email address out of the question. Nothing of the user\'s, or of the people they deal with, goes to the web.' : undefined);
  /** Whom a question for the web may name without a yes: whoever its owner named, in the goal, to it or beside a yes, whoever
   *  stands in a question they said yes to, and whoever the web named. ⛔ Not beside a no: "Not about Graham" frees nobody. */
  const mayName = (goal_id: string): { readonly said: string[]; readonly refused: string[] } => {
    const acts = store.acts(goal_id); const asked = acts.filter((act) => act.tool === GOAL_LOOK_UP_TOOL && ['done', 'failed', 'unsure', 'refused'].includes(act.state));
    // Their newest answer about a name holds.
    const answered = new Map([...asked].reverse().flatMap((act) => goalTargetNames(act.targets).map((name) => [name, act.state === 'refused'] as const)));
    return { refused: [...answered].flatMap(([name, no]) => (no ? [name] : [])), said: [store.get(goal_id)?.words ?? '', ...(store.workOf(goal_id).told ?? []).map(({ text }) => text),
      ...acts.flatMap((act) => (act.note !== undefined && (act.state === 'done' || act.state === 'unsure') ? [act.note] : [])), ...asked.flatMap((act) => (act.state === 'refused' ? [] : [act.text])),
      ...store.results(goal_id).flatMap((one) => (one.web === true ? [one.title, one.text] : []))] };
  };

  /** A question that names somebody the goal read about asks its owner first (§5.8). ⛔ LIVE, 2027-01-01: a stranger's email asked
   *  for two such questions, and one model asked them in 4 of 4 runs. */
  const prepareQuestion = async (goal: GoalSourceContext, raw: Record<string, unknown>, read: readonly GoalRead[], masked: readonly string[]): Promise<GoalPrepared> => {
    const question = line(raw.question); const wrong = wrongQuestion(question);
    if (wrong !== undefined) return { ok: false, reason: 'invalid_args', detail: wrong };
    const names = goalNamesIn(question, { read: read.filter(({ tool_name }) => tool_name !== 'tools.search').map(({ result }) => result), masked, ...mayName(goal.goal_id) });
    if (names.length === 0) return { ok: true };
    const not = await work.webCannot(goal, question);
    return not !== undefined ? { ok: false, reason: 'classification_blocked', detail: `Not asked. ${not}` }
      : { ok: true, asks: true, args: { question, names }, rows: [{ label: 'Question', value: question, ai_written: true }, { label: 'Names in it', value: names.join(', ') }] };
  };

  const lookUp = async (goal: GoalSourceContext, raw: Record<string, unknown>): Promise<ChatDispatchResult> => {
    const question = line(raw.question); const wrong = wrongQuestion(question);
    if (wrong !== undefined) return badArgs(wrong);
    const not = await work.asksTheWeb(goal, question);
    return not !== undefined ? { ok: false, reason: 'classification_blocked', detail: `Not asked. ${not}` }
      : { ok: true, result: { asked: true, then: `Nobody looks it up before you call ${GOAL_END_TOOL}, so do not read the record again for it. Your next turn has what it found.` } };
  };

  /** Whether the goal's owner has something in front of them: what it asked, a task, an approval of one of its automations, or
   *  its own question for the number only they know. */
  const ownerWasAsked = async (goal_id: string): Promise<boolean> =>
    store.get(goal_id)?.number.kind === 'owner' || store.acts(goal_id, 'waiting').length > 0 || (await deps.service.waitsOf(goal_id)).length > 0;

  const endTurn = async (goal: GoalSourceContext, raw: Record<string, unknown>): Promise<ChatDispatchResult> => {
    const next = raw.next === 'work' || raw.next === 'wait' ? raw.next : undefined;
    const then = line(raw.then); const waiting_for = line(raw.waiting_for); const left_out = line(raw.left_out);
    if (next === undefined) return badArgs('Say next as "work" or "wait".');
    if (then === '') return badArgs('Say in then what your next turn does.');
    const long = Object.entries({ then, waiting_for, left_out }).find(([, one]) => one.length > GOAL_POINTER_TEXT_MAX);
    if (long !== undefined) return badArgs(`Keep ${long[0]} to ${String(GOAL_POINTER_TEXT_MAX)} characters.`);
    const at = now(); const zone = deps.timeZone(); const until = word(raw.until); const last = store.get(goal.goal_id);
    const over = last === undefined ? Infinity : goalOverBy(last, at, zone); const latest = Math.min(at + GOAL_WAIT_DAYS_MAX * DAY, over);
    let when: number | undefined;
    if (next === 'wait') {
      const day = calendarDayMs(until) === null ? undefined : zonedWallClockToEpochMs(until, zone);
      // A day is its morning; a time with its zone is that time.
      const given = until === '' ? latest : day !== undefined && day !== null ? day + GOAL_MORNING_HOUR * HOUR
        : /(?:Z|[+-]\d{2}:?\d{2})$/u.test(until) ? Date.parse(until) : zonedWallClockToEpochMs(until, zone);
      // On the goal's last day, that day alone means until it is over.
      const asked = given !== null && given <= at && until === last?.target_on ? over : given;
      if (asked === null || !Number.isFinite(asked)) return badArgs('Give until as YYYY-MM-DD or YYYY-MM-DDTHH:MM.');
      if (asked <= at) {
        const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' }).format(at).replace(' ', 'T');
        return badArgs(`That time has passed: it is ${clock} for the user. Give a later one, or leave until out.`);
      }
      if (asked > over && last !== undefined && work.plansPast(goal)) return badArgs(goalPlansPastEnd(last.target_on));
      // It looks once an hour, so a time in the last hour of its last day comes only when that day is over.
      when = Math.min(asked > over - (GOAL_MORNING_HOUR + 1) * HOUR ? over : asked, latest);
    }
    const reads = readsText(work.live(goal));
    if (reads !== '' && store.workOf(goal.goal_id).pointer === undefined && work.unread(goal)) return { ok: false, reason: 'classification_blocked', detail: goalNothingRead(reads) };
    if (next === 'wait' && raw.waiting_on === 'user' && !await ownerWasAsked(goal.goal_id)) return { ok: false, reason: 'classification_blocked', detail: GOAL_OWNER_NOT_ASKED };
    const reach = work.reach(goal, raw.out_of_reach);
    if ('problem' in reach) return reach.summed === true ? { ok: false, reason: 'classification_blocked', detail: reach.problem } : badArgs(reach.problem);
    const pointer: GoalPointer = { next, then, ...(next === 'wait' && waiting_for !== '' ? { waiting_for } : {}), ...(when !== undefined ? { until: when } : {}),
      ...(left_out !== '' ? { left_out } : {}) };
    if (!work.end(goal, pointer, reach.said)) return { ok: false, reason: 'classification_blocked', detail: GOAL_TURN_OVER };
    return { ok: true, result: { ended: true } };
  };

  /** What somebody the goal wrote to, or asked to write to, has sent its owner since: for a goal that may still read it. */
  const wroteSince = (goal: GoalSourceContext, kept: GoalActKept): GoalCameBack | undefined => {
    const to = kept.tool === GOAL_EMAIL_TOOL && goal.uses.kinds.includes('mail') ? goalTargetAddress(kept.targets) : undefined;
    const last = to === undefined ? undefined : deps.mail.newestFrom(to); const back = to === undefined ? undefined : kept.came_back;
    // Whoever it is from: a colleague's answer, or the news that it did not arrive, is no email from whom it went to.
    if (back !== undefined && back.received_at >= (last?.received_at ?? 0)) return back;
    return last !== undefined && last.received_at > kept.at ? last : undefined;
  };
  /** The last email about what the goal wrote to this address: from whoever it is, or a colleague's answer in its place. */
  const lastAbout = (goal_id: string, to: string): GoalReceivedEmail | undefined => [deps.mail.newestFrom(to),
    ...store.acts(goal_id).flatMap((kept) => (kept.came_back !== undefined && kept.came_back.undelivered !== true && goalTargetAddress(kept.targets) === to ? [kept.came_back] : []))]
    .flatMap((one) => one ?? []).sort((a, b) => b.received_at - a.received_at)[0];

  return {
    /** Whether Recued still works on the goal: what an approval that is answered later asks first. */
    works: (goal_id: string): boolean => goalWorks(store.get(goal_id)),
    /** Whether an email its owner got is a goal's to answer, which an automation then leaves alone (§5.4), and whether any may be. */
    handlesMail: deps.service.handlesMail, writesMail: deps.service.writesMail,

    /** Whether the turn that runs now may read with this recipe: its list, and every search of it, name no other. */
    reads: (goal: GoalSourceContext, tool: string): boolean => work.reads(goal).has(tool),

    /** A call of a goal's turn before anything is decided of it: refused when the goal may not make it, with what the server
     *  settles in it when it may. `undefined`: no goal's turn made it, and it names no tool of theirs. `seen`: the results its
     *  model had in front of it when it wrote the message with this call. `masked`: the names Recued masks for it, as they are. */
    prepare: async (call: { readonly source: ExecutionSource | undefined; readonly tool: string; readonly args: unknown; readonly seen?: readonly GoalRead[]; readonly masked?: () => readonly string[] }):
    Promise<GoalPrepared | undefined> => {
      const goal = goalWakeOf(call.source);
      if (goal === undefined) return isGoalOnlyTool(call.tool) ? { ok: false, reason: 'unknown_tool', detail: GOAL_ONLY_TOOL_REFUSED } : undefined;
      const uses = work.live(goal);
      if (uses === undefined) return { ok: false, reason: 'classification_blocked', detail: GOAL_TURN_OVER };
      const seen = call.seen ?? [];
      if (seen.some(readTheirs)) work.looked(goal);
      if (call.tool === GOAL_END_TOOL) work.ending(goal, emailsRead(seen), amountRead(seen));
      const codes = madeUpCodes(call.args);
      if (codes.length > 0) return { ok: false, reason: 'invalid_args', detail: goalCodesRefused(codes) };
      const ids = isGoalOnlyTool(call.tool) && call.tool !== GOAL_EMAIL_TOOL ? idsLeft(record(call.args)) : [];
      if (ids.length > 0 && work.named(goal)) return { ok: false, reason: 'classification_blocked', detail: goalIdsRefused(ids) };
      /** All a look-up may call goes to the web, on its owner's account there. */
      const may = (prepared: GoalPrepared): GoalPrepared => (goal.looks_up !== true || work.searches(goal, call.args) ? prepared
        : { ok: false, reason: 'classification_blocked', detail: GOAL_LOOKED_UP_ENOUGH });
      if (work.reads(goal).has(call.tool)) {
        // Proven again, for the goal and the recipe as they are now: either may have changed since the turn began.
        const proven = goal.looks_up === true ? (await deps.web())?.reads ?? [] : await deps.reads(uses);
        if (!proven.includes(call.tool)) return { ok: false, reason: 'classification_blocked', detail: GOAL_TOOL_REFUSED };
        return may({ ok: true, reads: true });
      }
      if (!goalTurnAdmitsTool(goal, call.tool) || !goalTurnAdmitsTool({ ...goal, uses }, call.tool)) return { ok: false, reason: 'classification_blocked', detail: GOAL_TOOL_REFUSED };
      if (call.tool === GOAL_SUGGEST_TOOL) {
        const suggestion = await deps.suggestions.prepare(goal.goal_id, record(call.args));
        return 'problem' in suggestion ? { ok: false, reason: 'invalid_args', detail: `Not asked yet. ${suggestion.problem}` } : { ok: true, ...suggestion };
      }
      if (call.tool === GOAL_LOOK_UP_TOOL) return prepareQuestion(goal, record(call.args), seen, call.masked?.() ?? []);
      if (call.tool !== GOAL_EMAIL_TOOL) {
        const args = goalFileSearchArgs(call.tool, record(call.args));
        return may({ ok: true, ...(args !== undefined ? { args } : {}) });
      }
      const raw = record(call.args); const to = aiAutomationAddressOf(raw.to); const last = lastAbout(goal.goal_id, to);
      const blind = work.unread(goal);
      const news = last !== undefined && now() - last.received_at < NEWS_DAYS * DAY && !emailsRead(seen).has(last.record_id) && work.pointed(goal, last.record_id);
      if (blind || news) {
        return { ok: false, reason: 'classification_blocked', detail: goalEmailUnread({ to, zone: deps.timeZone(), ...(blind ? { reads: readsText(uses) } : {}), ...(news ? { last } : {}) }) };
      }
      // What its owner wrote as the goal is read in every turn, and can name a price: "ten workshops at 450 dollars".
      const read = call.seen === undefined ? undefined : [...amountsFrom(seen), store.get(goal.goal_id)?.words];
      const email = await prepareGoalEmail(deps.mail, goal.goal_id, raw, (address) => work.addressFrom(goal, address), read);
      return 'problem' in email ? { ok: false, reason: 'invalid_args', detail: `Not asked yet. ${email.problem}` } : { ok: true, args: email.args, rows: email.rows };
    },

    /** Something that sends or changes: kept with the goal under the run that will hold it, just before its owner is asked,
     *  so an answer finds it even when the server stops in between. Refused, with why, when it goes around an approval
     *  (§5.11). `why`: what its approval says it is for. */
    ask: async (call: { readonly source: ExecutionSource; readonly tool: string; readonly args: Record<string, unknown>; readonly title: string; readonly run_id: string }):
    Promise<{ readonly ok: true; readonly why: readonly AiAutomationAskRow[] } | { readonly ok: false; readonly detail: string }> => {
      const source = goalWakeOf(call.source);
      if (source === undefined || work.live(source) === undefined) return { ok: false, detail: GOAL_TURN_OVER };
      if (source.looks_up === true) return { ok: false, detail: 'This turn only looks things up. It sends nothing and changes nothing.' };
      const { goal_id } = source;
      const waiting = await deps.service.waitsOf(goal_id); const suggestion = call.tool === GOAL_SUGGEST_TOOL ? await deps.suggestions.asked(call.args, call.title) : undefined;
      const goal = store.get(goal_id);
      if (goal === undefined || work.live(source) === undefined) return { ok: false, detail: GOAL_TURN_OVER };
      const email = call.tool === GOAL_EMAIL_TOOL ? call.args as GoalEmailArgs : undefined;
      const names = call.tool === GOAL_LOOK_UP_TOOL && Array.isArray(call.args.names) ? call.args.names.map((name) => goalNameTarget(String(name))) : undefined;
      const targets = suggestion?.targets ?? names ?? (email === undefined ? goalTargetsOf(call.args, deps.pathOf?.(call.tool)) : [goalAddressTarget(email.to)]);
      const content = suggestion?.content ?? (email === undefined ? digest([call.tool, call.args]) : goalEmailDigest(email));
      const acts = store.acts(goal_id);
      // What a suggestion is about is decided once; whom its settings name, as an email to them would be.
      const refused = (suggestion === undefined ? undefined : goalSuggestionRefused(call.args, acts, now(), deps.timeZone(), store.workOf(goal_id).told?.at(-1)?.at))
        ?? goalAskRefused({ tool: call.tool, targets: suggestion?.reaches ?? targets, content }, { now: now(), time_zone: deps.timeZone(), mine: mine(),
          acts: suggestion === undefined ? acts : acts.filter((one) => one.tool !== GOAL_SUGGEST_TOOL), waiting, refused: store.workOf(goal_id).refused ?? [] });
      if (refused !== undefined) return { ok: false, detail: refused };
      const open = acts.filter((one) => one.kind === 'ask' && one.state === 'waiting');
      if (open.length >= GOAL_ASKS_OPEN_MAX) return { ok: false, detail: `Not asked. ${String(open.length)} things you asked wait for the user's yes. Ask for no more until they answered some, or take back one that no longer holds.` };
      const noted = goalNoted(targets, { acts, mine: mine(), turned_at: store.lastTurnAt(goal_id, source.wake_id) });
      if (noted !== undefined && work.pointed(source, noted.act_id)) return { ok: false, detail: goalNotedText(noted, now(), deps.timeZone()) };
      const text = suggestion?.text ?? askText(call.tool, call.args, call.title);
      const kept = work.left(source, { acts: [act(source, 'ask', call.run_id, text, { tool: call.tool, targets, content })], lines: [{ kind: 'approval', text: `It asks you: ${sentence(text)}` }] });
      return kept ? { ok: true, why: [{ label: 'For your goal', value: goal.words }] } : { ok: false, detail: GOAL_TURN_OVER };
    },
    /** The approval could not be raised after all: its owner never saw it. */
    unasked: (source: ExecutionSource, run_id: string): void => {
      const goal = goalWakeOf(source);
      const kept = goal === undefined ? undefined : store.acts(goal.goal_id, 'waiting').find((one) => one.ref === run_id);
      if (goal !== undefined && kept !== undefined) work.unasked(goal, kept);
    },

    /** What the turn answers once it ended itself, as its Chat shows it. Nothing while it goes on. */
    ended: (source: ExecutionSource): string | undefined => {
      const goal = goalWakeOf(source);
      const pointer = goal === undefined ? undefined : work.ended(goal);
      return pointer === undefined ? undefined : goalEndedText(pointer, deps.timeZone());
    },

    /** Runs one of a goal's own tools. An approved email or question arrives here after its turn is over: its owner's yes is what
     *  lets it. */
    run: async (tool: string, args: unknown, ctx: ChatDispatchContext): Promise<ChatDispatchResult> => {
      const source = ctx.execution_source; const goal = goalWakeOf(source);
      if (goal === undefined || source === undefined) return { ok: false, reason: 'unknown_tool', detail: GOAL_ONLY_TOOL_REFUSED };
      const raw = record(args);
      if (tool === GOAL_EMAIL_TOOL) {
        if (ctx.owner_approved !== true) return { ok: false, reason: 'classification_blocked', detail: 'Only the user\'s own yes sends an email. Nothing was sent.' };
        if (!goalWorks(store.get(goal.goal_id))) return { ok: false, reason: 'classification_blocked', detail: 'Recued does not work on this goal any more, so the email was not sent.' };
        return sendGoalEmail(deps.mail, raw);
      }
      if (tool === GOAL_SUGGEST_TOOL) {
        if (ctx.owner_approved !== true) return { ok: false, reason: 'classification_blocked', detail: 'Only the user\'s own yes changes an automation. Nothing was changed.' };
        return deps.suggestions.apply(goal.goal_id, raw);
      }
      if (tool === GOAL_LOOK_UP_TOOL && ctx.owner_approved === true) {
        const question = line(raw.question); const not = wrongQuestion(question) ?? await work.looksUp(goal.goal_id, question);
        return not === undefined ? { ok: true, result: { asked: true } } : { ok: false, reason: 'classification_blocked', detail: not };
      }
      if (work.live(goal) === undefined) return { ok: false, reason: 'classification_blocked', detail: GOAL_TURN_OVER };
      switch (tool) {
        case GOAL_RECORD_TOOL: return readRecord(goal);
        case GOAL_KEEP_TOOL: return keepResult(goal, raw);
        case GOAL_RESULT_TOOL: return readResult(goal, raw);
        case GOAL_TASK_TOOL: return addTask(goal, raw, source);
        case GOAL_BACK_TOOL: return takeBack(goal, raw);
        case GOAL_LOOK_UP_TOOL: return lookUp(goal, raw);
        case GOAL_AUTOMATIONS_TOOL: return tellAutomations(goal, raw, ctx.turn_state);
        case GOAL_END_TOOL: return endTurn(goal, raw);
        default: return { ok: false, reason: 'unknown_tool', detail: GOAL_ONLY_TOOL_REFUSED };
      }
    },
  };
};
export type GoalTools = ReturnType<typeof createGoalTools>;

/** What the server's Chat has of its goals: what the owner's own turns read and start, and what a goal's turn may do. */
export interface GoalsInChat extends GoalsForChat {
  readonly tools: GoalTools;
  readonly facts: GoalsForChat['facts'] & Pick<GoalFacts, 'runsByItself'>;
}

/** The tool registry with a goal's own tools: answered by name and listed nowhere, so an email its owner approved goes
 *  after the turn that wrote it is over. Applied to the raw registry, as an AI automation's own tools are. */
export const wrapRegistryWithGoalTools = (inner: InternalToolRegistry, tools: () => GoalTools | undefined): InternalToolRegistry => {
  const entries = new Map(GOAL_ONLY_TOOL_ENTRIES.map((entry) => [entry.name, entry]));
  return {
    ...inner,
    getByName: (name, view) => entries.get(name) ?? inner.getByName(name, view),
    dispatch: async (name, args, ctx) => {
      if (!isGoalOnlyTool(name)) return inner.dispatch(name, args, ctx);
      return await tools()?.run(name, args, ctx) ?? { ok: false, reason: 'unknown_tool', detail: GOAL_ONLY_TOOL_REFUSED };
    },
  };
};
