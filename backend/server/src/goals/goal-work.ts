/** D-419 slice 3 — a goal's own work (D-419 §5.5–§5.9). What needs deciding wakes a goal; its wakes stand in
 *  one line for the whole server; each becomes one turn, which starts from the record; and what the turn left decides what
 *  comes next.
 *
 *  ⛔ The server keeps the state, never the model (§5.6). A wake is claimed before anything is read and stays claimed until
 *  its turn is over, so a server that stopped in the middle finds it, says so, and goes on from what that turn had left. */

import { randomUUID } from 'node:crypto';

import {
  GOAL_RESULTS_MAX, GOAL_RESULT_TEXT_MAX, GOAL_RESULT_TITLE_MAX, GOAL_TOLD_KEPT, GOAL_WAIT_DAYS_MAX, assetDateAt, goalAtBestText, goalModelIssueText, zonedWallClockToEpochMs,
  type ChatPlanWithdrawal, type Goal, type GoalHeldBack, type GoalModelIssue, type GoalOutOfReach, type GoalPointer, type GoalSourceContext, type GoalTurnReason, type GoalUses,
  type GoalWorkStanding, type PromptScheduleModel,
} from '@recued/contracts';

import { goalSilences } from './goal-acts.js';
import { withoutMadeUpCodes } from './goal-codes.js';
import { goalDateText, goalDayText, goalMorningAfter, goalOverBy, goalToldLine, type GoalLine } from './goal-look.js';
import { goalOpenings, type GoalOpening } from './goal-openings.js';
import { goalAtBest, readOutOfReach, wrongWayRound } from './goal-reach.js';
import { goalDayOf } from './goal-standing.js';
import { namesAddress, type GoalCameBack, type GoalSentEmail } from './goal-email.js';
import type { GoalFound, GoalFoundNow } from './goal-findings.js';
import type { GoalMailCame } from './goal-mail-number.js';
import type { GoalActKept, GoalStore, GoalWake, GoalWorkState } from './goal-store.js';
import { GOAL_LOOK_UP_CALLS_MAX, goalLookUpMessage, goalLookUpShown, goalRecordSame, goalRecordView, goalSumWrong, goalTurnMessage, goalTurnShown, goalWebAnswer, type GoalSeen } from './goal-turn-text.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Turns in a row that leave nothing before it waits (§5.6), and that fail before it is paused (§5.9). */
export const GOAL_EMPTY_TURNS_MAX = 2;
export const GOAL_FAILED_TURNS_MAX = 3;
/** Questions for the web that may wait at once: each is an AI turn of its own. */
export const GOAL_QUESTIONS_WAITING_MAX = 3;
/** How long a turn that failed waits before it is tried again: a provider's bad hour does not pause a goal. */
export const GOAL_RETRY_AFTER_MS: readonly number[] = [HOUR, 4 * HOUR];
/** How long a turn waits that its goal could not be looked at for. */
const LOOK_AGAIN_MS = 5 * 60_000;
/** How much of its trail a turn is given: what happened since its last one, or the latest of it. */
const TRAIL_GIVEN = 60;
/** The most settled acts its page is shown. */
const ACTS_SHOWN = 20;
/** What moves a goal on at once, though its last turn failed: its owner did something. */
const OWNER_REASONS: readonly GoalTurnReason[] = ['changed', 'answered', 'told', 'task_done', 'let_go_on'];

/** One turn, as the host runs it in the goal's own Chat. */
export interface GoalTurn {
  readonly goal: Goal;
  readonly source: GoalSourceContext;
  readonly session_id: string;
  /** What its model reads. */
  readonly message: string;
  /** What its Chat shows in that place. */
  readonly shown: string;
  /** What is read for it before its model starts, after its record (§5.13). */
  readonly opens: readonly GoalOpening[];
  /** Called with the turn's id once it has one, before it runs. */
  readonly begun: (turn_id: string) => void;
}
export type GoalTurnEnd =
  /** Its model answered; `text` is what it said last. */
  | { readonly kind: 'answered'; readonly text?: string }
  | { readonly kind: 'failed' }
  /** Stopped by its owner. */
  | { readonly kind: 'stopped' }
  /** The server could not take it now. */
  | { readonly kind: 'refused' }
  /** Recued is stopping, with the turn in the middle. */
  | { readonly kind: 'cut' };

/** The web packs its owner has set up, and the recipes that only read a web page. */
export interface GoalWeb { readonly packs: readonly string[]; readonly reads: readonly string[] }

export interface GoalWorkDeps {
  readonly store: GoalStore;
  /** One look at a goal, with its number read fresh. Nothing when it is over, or changed while it was looked at. */
  readonly look: (goal_id: string) => Promise<GoalSeen | undefined>;
  /** Runs beside no look and no change of that goal. */
  readonly alone: <T>(goal_id: string, work: () => Promise<T>) => Promise<T>;
  /** The recipes a goal that may use this reads its packs with, each proven now to only read (`goalReads`). */
  readonly reads: (uses: GoalUses) => Promise<readonly string[]>;
  /** What a question for the web is looked up with now. Nothing when nothing here searches it or reads its pages. */
  readonly web: () => Promise<GoalWeb | undefined>;
  readonly runTurn: (turn: GoalTurn) => Promise<GoalTurnEnd>;
  readonly stopTurn: (session_id: string, turn_id: string) => Promise<void>;
  /** What its automations found that is new to a turn which begins now (§5.13). */
  readonly found: (goal: Goal, read: GoalWorkState['answers_read']) => Promise<GoalFoundNow>;
  /** Which of them last found an address, by its key. */
  readonly whoFound: (goal: Goal, address: string) => Promise<{ readonly automation: string; readonly at: number } | undefined>;
  /** Since when an email it sent has had no answer, or nothing once anything came back (`goal-replies.ts`). */
  readonly silentSince: (sent: GoalSentEmail) => number | undefined;
  /** What holds a model back now, or nothing when it can be used. */
  readonly modelIssue: (model: PromptScheduleModel | undefined) => GoalModelIssue | undefined;
  readonly aiPaused: () => boolean;
  /** Runs may start: not while the owner's pause (D-188) holds them all. */
  readonly mayRun: () => boolean;
  readonly unlocked: () => boolean;
  readonly timeZone: () => string;
  readonly quiet: (at: number) => boolean;
  /** Whether it goes on today past its quota: one question a day at most. */
  readonly question: { readonly ask: (goal: Goal, day: string) => Promise<void>; readonly close: (goal_id: string) => Promise<void> };
  /** Takes back an approval nobody answered. `raced`: its owner is answering it, or just did, and that stands. */
  readonly withdraw: (act: GoalActKept, because: Extract<ChatPlanWithdrawal, 'goal_over' | 'goal_moved_on'>) => Promise<'withdrawn' | 'raced'>;
  /** Takes a task off its owner's list, where they can still bring it back. `theirs`: they changed it since, so it stays;
   *  `raced`: it is done, or off their list already. */
  readonly takeTask: (task_id: string) => Promise<'withdrawn' | 'raced' | 'theirs'>;
  readonly tell: (goal_id: string, message: { readonly title: string; readonly text: string }) => Promise<void>;
  readonly changed: (goal_id: string) => void;
  readonly now: () => number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

/** The turn that runs now: at most one on a server (§5.9). */
interface Working {
  readonly goal_id: string;
  readonly wake_id: string;
  readonly session_id: string;
  turn_id?: string;
  /** Told to stop: once is enough. */
  stopped?: true;
  /** What it kept, gave its owner to do and asked, them or the web; and how many of these were for the web. */
  left: number;
  questions: number;
  /** The pages it kept or wrote again, each by the name its line in the trail has. */
  readonly wrote: Map<string, string>;
  /** How often a look-up has searched or opened a page, and the addresses it went to. */
  searched: number;
  readonly opened: Set<string>;
  /** It has read something its owner lets the goal read, or was told once that it had not. */
  looked?: true;
  /** What it was told to look at before it asks: an email of whoever it writes to, a note beside a no. */
  readonly pointed: Set<string>;
  /** It was told once not to leave its owner an id. */
  named?: true;
  /** It was told once that its goal ends before the day it planned for. */
  planned_past?: true;
  /** What had come from outside when the turn last read its record. */
  recorded?: string;
  /** The pointer it ended with, once it has, and what it said with it cannot come in time. */
  end?: GoalPointer;
  out_of_reach?: readonly GoalOutOfReach[];
  /** It was told once to take a wrong sum of that out of what it had kept. */
  summed?: true;
  /** What had come back to its emails when it began, and the emails its model had read when it ended itself. */
  back?: ReadonlySet<string>;
  read?: ReadonlySet<string>;
  /** The emails that were read for it before its model started. */
  given?: readonly string[];
  /** The emails of a kind its owner named that came in since it began. */
  readonly came: Set<string>;
  /** Whether an amount stood in what its model had read by then, apart from its own pages. */
  stands?: (amount: number) => boolean;
  /** The recipes it reads its packs with, as proven when it began. */
  reads?: ReadonlySet<string>;
  /** What it began from: the look, and what its goal's work was at. */
  began?: { readonly seen: GoalSeen; readonly state: GoalWorkState; readonly since?: number; readonly silent: ReadonlyMap<string, number>; readonly found?: GoalFoundNow };
}

/** A goal Recued works on: one that ended or only watches does nothing more, an approved step included. */
export const goalWorks = (goal: Goal | undefined): goal is Goal & { readonly work: NonNullable<Goal['work']> } =>
  goal !== undefined && goal.state === 'running' && goal.work !== undefined;

const NONE: ReadonlySet<string> = new Set();
const together = (a: readonly GoalTurnReason[], b: readonly GoalTurnReason[]): GoalTurnReason[] => [...new Set([...a, ...b])];
const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
const sentence = (text: string): string => (/[.!?…]$/u.test(text) ? text : `${text}.`);
const sameQuestion = (one: string, other: string): boolean => one.toLocaleLowerCase() === other.toLocaleLowerCase();
/** Its state without the questions for the web that wait. */
const unasking = ({ questions: _questions, ...state }: GoalWorkState): GoalWorkState => state;

export const createGoalWork = (deps: GoalWorkDeps) => {
  const { store, now } = deps;
  let working: Working | undefined;
  let closed = false;
  /** Whether this server has looked for turns an earlier one left running. Before that, none starts. */
  let recovered = false;

  const unsaid = (message: string, goal_id: string) => (error: unknown): void => {
    deps.log?.(message, { goal_id, error: error instanceof Error ? error.message : String(error) });
  };
  const works = goalWorks;
  const nextMorning = (at: number): number => goalMorningAfter(at, deps.timeZone());

  // ── The line ──────────────────────────────────────────────────

  /** Its next wake with these reasons too: a goal has at most one in line. */
  const inLine = (goal_id: string, why: readonly GoalTurnReason[], at: number, after?: number): GoalWake => {
    const waits = store.wakes(['queued'], goal_id)[0];
    const from = after ?? (why.some((reason) => OWNER_REASONS.includes(reason)) ? undefined : waits?.after);
    return {
      wake_id: waits?.wake_id ?? randomUUID(), goal_id, state: 'queued', at: waits?.at ?? at, why: together(waits?.why ?? [], why),
      ...(from !== undefined ? { after: from } : {}),
    };
  };

  /** What came back to its emails and is known now, by the email. */
  const backOf = (goal_id: string): string[] => store.acts(goal_id).flatMap((act) => act.came_back?.record_id ?? []);
  /** What came back to its emails while a turn of its ran. */
  const backSince = (goal_id: string, back: ReadonlySet<string> = NONE): string[] => backOf(goal_id).filter((id) => !back.has(id));
  /** All that came in for it while a turn of its ran. */
  const cameIn = (goal_id: string, { back, came }: Working): string[] => [...new Set([...came, ...backSince(goal_id, back)])];
  /** What waits in line, without the emails that came while a turn ran and that its model had read before it ended: a turn
   *  for them would have nothing to decide. ⛔ LIVE, 2026-12-23: one began for a bounce the turn before had dealt with. */
  const withoutRead = (goal_id: string, { back, read = NONE, came: named }: Working): GoalWake[] => {
    const waits = store.wakes(['queued'], goal_id)[0]; const came = backSince(goal_id, back);
    const all = (ids: readonly string[]): boolean => ids.length > 0 && ids.every((id) => read.has(id));
    const answers = all(came); const emails = all([...named]);
    if (waits === undefined || (!answers && !emails)) return [];
    const why = waits.why.filter((reason) => !(answers && (reason === 'replied' || reason === 'returned')) && !(emails && reason === 'email'));
    return why.length === waits.why.length ? [] : [why.length > 0 ? { ...waits, why } : { ...waits, state: 'dropped', ended_at: now() }];
  };

  /** Back in line without having worked, together with whatever was put there meanwhile. */
  const backInLine = (wake: GoalWake, after?: number): GoalWake[] => {
    const { started_at: _started, turn_id: _turn, after: _after, ...rest } = wake;
    const waits = store.wakes(['queued'], wake.goal_id)[0];
    return waits === undefined ? [{ ...rest, state: 'queued', ...(after !== undefined ? { after } : {}) }]
      : [{ ...rest, state: 'dropped', ended_at: now() }, { ...waits, why: together(wake.why, waits.why) }];
  };

  /** The day its quota counts by, which goes on through the night after it: a turn that waited past the quota starts in the
   *  morning, not at midnight. */
  const quotaDay = (): string => goalDayOf(now(), deps.timeZone(), deps.quiet);
  /** Its turns today and how many it has: the quota again for each time its owner let it go on. */
  const allowance = (goal: Goal, state: GoalWorkState): { readonly day: string; readonly used: number; readonly allowed: number } => {
    const day = quotaDay();
    const times = state.past?.day === day ? state.past.times : 0;
    return { day, used: store.turnsSince(goal.goal_id, zonedWallClockToEpochMs(day, deps.timeZone()) ?? 0), allowed: (goal.work?.quota.turns ?? 0) * (1 + times) };
  };
  /** What stops it whatever waits in line. */
  const pausedBy = (goal: Goal): GoalHeldBack | undefined => (goal.paused !== undefined ? (goal.paused.by === 'failures' ? 'failures' : 'paused')
    : !deps.mayRun() ? 'server_paused' : deps.aiPaused() ? 'ai_paused' : undefined);
  /** A pause of all of Recued, or of its AI: nobody lets the goal itself go on after it, so its turn waits in line for the end of it. */
  const forAll = (paused: GoalHeldBack | undefined): boolean => paused === 'server_paused' || paused === 'ai_paused';
  const heldBack = (goal: Goal, state: GoalWorkState): GoalHeldBack | undefined => {
    const paused = pausedBy(goal);
    if (paused !== undefined) return paused;
    const { used, allowed } = allowance(goal, state);
    if (goal.work?.quota.past === 'ask' && used >= allowed) return 'quota';
    return deps.modelIssue(goal.work?.model) !== undefined ? 'model' : undefined;
  };

  /** Says once why a goal that has something to do does not start: the question past its quota, or its account's limit. */
  const sayHeld = (goal: Goal, held: GoalHeldBack, state: GoalWorkState): void => {
    const { goal_id } = goal; const at = now();
    if (held === 'quota') {
      const { day, used } = allowance(goal, state);
      if ((state.past?.day === day && state.past.asked === true) || deps.quiet(at)) return;
      const past = { day, times: state.past?.day === day ? state.past.times : 0, asked: true as const };
      store.worked(goal_id, { at, state: { ...state, past }, lines: [{ kind: 'quota',
        text: `It used its ${count(used, 'AI turn', 'AI turns')} for today, and asks you whether to go on.` }] });
      deps.changed(goal_id);
      void deps.question.ask(goal, day).catch(unsaid('a goal could not ask whether to go on', goal_id));
    } else if (held === 'model') {
      const issue = deps.modelIssue(goal.work?.model);
      if (issue === undefined || issue === state.issue) return;
      store.worked(goal_id, { at, state: { ...state, issue }, lines: [{ kind: 'paused', text: goalModelIssueText(issue) }] });
      deps.changed(goal_id);
    }
  };

  /** Starts the first goal in line that may work, when none does. */
  const pump = (): void => {
    if (closed || !recovered || working !== undefined || !deps.unlocked()) return;
    for (const wake of store.wakes(['queued'])) {
      try {
        const goal = store.get(wake.goal_id);
        if (!works(goal)) {
          store.worked(wake.goal_id, { at: now(), wakes: [{ ...wake, state: 'dropped', ended_at: now() }] });
          continue;
        }
        if (wake.after !== undefined && wake.after > now()) continue;
        const state = store.workOf(goal.goal_id); const held = heldBack(goal, state);
        if (held !== undefined) { sayHeld(goal, held, state); continue; }
        working = { goal_id: goal.goal_id, wake_id: wake.wake_id, session_id: state.chat_session_id ?? `goal_${goal.goal_id}`, left: 0, questions: 0, wrote: new Map(), searched: 0, opened: new Set(), pointed: new Set(), came: new Set() };
        void turnOf(goal, wake, working).catch(unsaid('a goal\'s turn was not kept', goal.goal_id))
          .finally(() => { working = undefined; pump(); });
        return;
      } catch (error) {
        // One that cannot be read costs only itself.
        unsaid('a goal could not start its turn', wake.goal_id)(error);
      }
    }
  };

  // ── One turn ──────────────────────────────────────────────────

  const turnOf = async (goal: Goal, queued: GoalWake, mine: Working): Promise<void> => {
    const { goal_id } = goal; const started_at = now();
    const { after: _after, ...rest } = queued;
    let wake: GoalWake = { ...rest, state: 'running', started_at };
    store.worked(goal_id, { at: started_at, wakes: [wake] });
    deps.changed(goal_id);
    const [question] = store.workOf(goal_id).questions ?? [];
    if (question !== undefined && works(goal)) { await lookUp(goal, wake, mine, question); return; }
    // What changed while it slept or stood in line comes first: the pointer is a bookmark, never the truth (§5.7).
    const seen = await deps.look(goal_id).catch((error: unknown) => { unsaid('a goal could not be looked at for its turn', goal_id)(error); return undefined; });
    if (closed) return;
    const fresh = store.get(goal_id);
    if (seen === undefined || !works(fresh) || pausedBy(fresh) !== undefined) {
      if (fresh === undefined) return;
      store.worked(goal_id, { at: now(), wakes: works(fresh) ? backInLine(wake, now() + LOOK_AGAIN_MS) : [{ ...queued, state: 'dropped', ended_at: now() }] });
      deps.changed(goal_id);
      return;
    }
    const { issue: _issue, ...state } = store.workOf(goal_id);
    wake = { ...wake, why: together(wake.why, seen.reasons) };
    const { day, used, allowed } = allowance(fresh, state);
    // Yesterday's question whether to go on: a new day answered it.
    if (state.past?.asked === true && state.past.day !== day) void deps.question.close(goal_id).catch(unsaid('a goal\'s question could not be closed', goal_id));
    // Past its quota on a goal that keeps going: said once a day, and counted on its page.
    const past = used > allowed && state.past?.day !== day;
    store.worked(goal_id, { at: now(), wakes: [wake], state: { ...state, chat_session_id: mine.session_id, ...(past ? { past: { day, times: 0, asked: true as const } } : {}) },
      ...(past ? { lines: [{ kind: 'quota' as const, text: `It is past its ${count(allowed, 'AI turn', 'AI turns')} for today, and keeps going as you set it.` }] } : {}) });
    const since = store.lastTurnAt(goal_id, wake.wake_id);
    const { uses, model } = fresh.work;
    const silent = goalSilences(uses.kinds.includes('mail') ? store.acts(goal_id) : [], deps.silentSince, { now: now(), days_left: seen.standing.days_left,
      waiting: seen.automations.flatMap((one) => one.waiting.flatMap((wait) => wait.targets ?? [])) });
    const found = await deps.found(fresh, state.answers_read).catch((error: unknown) => { unsaid('what a goal\'s automations found is not known', goal_id)(error); return undefined; });
    mine.began = { seen, state, silent, ...(since !== undefined ? { since } : {}), ...(found !== undefined ? { found } : {}) }; mine.back = new Set(backOf(goal_id));
    const again = [...store.acts(goal_id), ...store.results(goal_id)].some((one) => one.at < (fresh.started_at ?? 0));
    const message = goalTurnMessage(seen, wake.why, deps.timeZone(), [...silent.values()], again, (found?.by.size ?? 0) > 0);
    // Nothing it is given here is news to the next one, should it have come in the very moment this turn began.
    const opens = goalOpenings({ mail: uses.kinds.includes('mail'), acts: store.acts(goal_id), trail: store.trail(goal_id, TRAIL_GIVEN), results: store.results(goal_id), since, read: state.emails_read ?? [] });
    mine.given = opens.flatMap(({ args: { record_id } }) => (typeof record_id === 'string' ? [record_id] : []));
    mine.reads = new Set(await deps.reads(uses).catch((error: unknown) => { unsaid('what a goal reads its packs with is not known', goal_id)(error); return []; }));
    if (closed) return;
    const end = await deps.runTurn({
      goal: fresh, session_id: mine.session_id, message, shown: goalTurnShown(wake.why), opens,
      source: { goal_id, wake_id: wake.wake_id, uses, ...(model === 'account_pool' ? { account_pool: true as const } : {}) },
      begun: (turn_id) => { mine.turn_id = turn_id; wake = { ...wake, turn_id }; store.worked(goal_id, { at: now(), wakes: [wake] }); },
    }).catch((error: unknown): GoalTurnEnd => { unsaid('a goal\'s turn failed', goal_id)(error); return { kind: 'failed' }; });
    // Recued is stopping: the wake stays claimed, and the next start says the turn was cut short.
    if (end.kind === 'cut') closed = true;
    if (closed) return;
    await deps.alone(goal_id, async () => { settle(goal_id, wake, mine, end); });
    await tellOwner(goal_id);
  };

  /** Looks up what it asked the web, one question a turn: that turn is given the question and nothing else (§5.8, G4). What it
   *  finds is kept with the goal, whose own turn comes after the last of them. */
  const lookUp = async (goal: Goal & { readonly work: NonNullable<Goal['work']> }, queued: GoalWake, mine: Working, question: string): Promise<void> => {
    const { goal_id } = goal; let wake = queued;
    const without = (): GoalWorkState => {
      const { questions = [], ...state } = store.workOf(goal_id); const left = questions.filter((one) => one !== question);
      return { ...state, ...(left.length > 0 ? { questions: left } : {}) };
    };
    const may = goal.work.uses.kinds.includes('web');
    const web = may ? await deps.web().catch((error: unknown) => { unsaid('what a goal looks things up with is not known', goal_id)(error); return undefined; }) : undefined;
    if (closed) return;
    if (web === undefined) {
      store.worked(goal_id, { at: now(), state: without(), wakes: backInLine(wake), lines: [{ kind: 'turn',
        text: `${may ? 'Nothing here can search the web now' : 'It may not use the web any more'}, so this was not looked up: “${question}”` }] });
      deps.changed(goal_id);
      return;
    }
    mine.reads = new Set(web.reads);
    const { model } = goal.work;
    const end = await deps.runTurn({
      goal, session_id: mine.session_id, message: goalLookUpMessage(question, now(), deps.timeZone()), shown: goalLookUpShown(question), opens: [],
      source: { goal_id, wake_id: wake.wake_id, uses: { kinds: [], packs: web.packs }, looks_up: true, ...(model === 'account_pool' ? { account_pool: true as const } : {}) },
      // What leaves is in the trail before it does.
      begun: (turn_id) => { mine.turn_id = turn_id; wake = { ...wake, turn_id };
        store.worked(goal_id, { at: now(), wakes: [wake], state: { ...store.workOf(goal_id), chat_session_id: mine.session_id }, lines: [{ kind: 'turn', text: `It asked the web: “${question}”`, turn: { why: [], turn_id } }] }); },
    }).catch((error: unknown): GoalTurnEnd => { unsaid('a goal\'s question could not be looked up', goal_id)(error); return { kind: 'failed' }; });
    if (end.kind === 'cut') closed = true;
    if (closed) return;
    await deps.alone(goal_id, async () => {
      const after = store.get(goal_id); const at = now();
      if (end.kind === 'stopped' && works(after)) {
        // Stopped by its owner, it is not asked again; a pause only puts it off. What the goal meant to do next stands.
        const paused = pausedBy(after); const state = paused === undefined ? without() : store.workOf(goal_id);
        store.worked(goal_id, { at, state, lines: [{ kind: 'turn', text: 'It was stopped before it had an answer.' }], check_at: state.pointer?.until ?? nextMorning(at),
          wakes: [{ ...wake, state: 'looked_up', ended_at: at }, ...(forAll(paused) ? [inLine(goal_id, ['let_go_on'], at)] : [])] });
        return;
      }
      if (end.kind !== 'answered' || !works(after)) { settle(goal_id, wake, mine, end); return; }
      const results = store.results(goal_id); const oldest = results.filter((one) => one.web === true).at(-1);
      if (results.length >= GOAL_RESULTS_MAX && oldest !== undefined) store.removeResult(goal_id, oldest.result_id);
      const whole = question.length <= GOAL_RESULT_TITLE_MAX; const found = goalWebAnswer(withoutMadeUpCodes(end.text?.trim() ?? ''), mine.searched, [...mine.opened]);
      store.worked(goal_id, { at, state: { ...without(), failed: 0 }, wakes: [{ ...wake, state: 'looked_up', ended_at: at }, inLine(goal_id, together(wake.why, ['looked_up']), at)],
        results: [{ result_id: randomUUID(), at, web: true, title: whole ? question : `${question.slice(0, GOAL_RESULT_TITLE_MAX - 1).trimEnd()}…`,
          text: `${whole ? '' : `${question}\n\n`}${found}`.slice(0, GOAL_RESULT_TEXT_MAX) }] });
    });
    deps.changed(goal_id);
  };

  const webCannot = async (goal_id: string, question: string): Promise<string | undefined> => {
    if (await deps.web() === undefined) return 'Nothing here can search the web or read a page now. Leave the user a task instead.';
    const waiting = store.workOf(goal_id).questions ?? [];
    if (waiting.some((one) => sameQuestion(one, question))) return 'You asked that already. Your next turn has what it found.';
    return waiting.length < GOAL_QUESTIONS_WAITING_MAX ? undefined : `${String(waiting.length)} questions wait to be looked up. Go on with what they find, at your next turn.`;
  };

  /** Three in a row pause the goal and tell its owner (§5.9); before that, it is tried again. */
  const failed = (goal: Goal, wake: GoalWake, how: 'failed' | 'interrupted'): void => {
    const { goal_id } = goal; const at = now(); const state = store.workOf(goal_id);
    const times = state.failed + 1; const stops = times >= GOAL_FAILED_TURNS_MAX;
    const turn = { why: wake.why, ...(wake.turn_id !== undefined ? { turn_id: wake.turn_id } : {}) };
    const lines: GoalLine[] = [{ kind: 'turn', turn, text: how === 'interrupted' ? 'Recued stopped in the middle of its turn. What that turn had left is kept.'
      : `Its turn failed.${stops ? '' : ' It tries again later.'}` }];
    const over: GoalWake = { ...wake, state: how, ended_at: at };
    if (!stops) {
      const next = inLine(goal_id, how === 'interrupted' ? together(['interrupted'], wake.why) : wake.why, at,
        how === 'interrupted' ? undefined : at + (GOAL_RETRY_AFTER_MS[times - 1] ?? HOUR));
      store.worked(goal_id, { at, wakes: [over, next], state: { ...state, failed: times }, lines });
      return;
    }
    const text = `${count(times, 'turn', 'turns')} in a row did not finish, so Recued stopped working on it. Its automations go on.`;
    store.save({ ...goal, paused: { at, by: 'failures' }, updated_at: at, revision: goal.revision + 1 }, goal.revision,
      { at, lines: [...lines, { kind: 'paused', text }], work: { wakes: [over], state: { ...state, failed: 0 } } });
    void deps.tell(goal_id, { title: goal.words, text: `${text} Open it to see why, and let it go on.` });
  };

  const settle = (goal_id: string, wake: GoalWake, mine: Working, end: GoalTurnEnd): void => {
    const goal = store.get(goal_id);
    if (goal === undefined) return;
    const at = now(); const state = store.workOf(goal_id);
    if (!works(goal)) {
      store.worked(goal_id, { at, wakes: [{ ...wake, state: 'done', ended_at: at }] });
      return;
    }
    const known = withoutRead(goal_id, mine);
    if (known.length > 0) store.worked(goal_id, { at, wakes: known });
    if (end.kind === 'refused') {
      store.worked(goal_id, { at, wakes: backInLine(wake, at + LOOK_AGAIN_MS) });
      return;
    }
    // An account at its limit is not a failure of the goal's: it goes on once the account can be used, and says so. A turn
    // that had left nothing was none, and does not count against its quota.
    if (end.kind === 'failed' && deps.modelIssue(goal.work.model) !== undefined) {
      store.worked(goal_id, { at, wakes: mine.left === 0 ? backInLine(wake) : [{ ...wake, state: 'failed', ended_at: at }, inLine(goal_id, wake.why, at)] });
      return;
    }
    if (end.kind === 'failed') { failed(goal, wake, 'failed'); return; }

    const tomorrow = nextMorning(at);
    const own = mine.end; const paused = pausedBy(goal);
    const empty = mine.left > 0 ? 0 : state.empty + 1;
    const nothing = own?.next === 'work' && empty >= GOAL_EMPTY_TURNS_MAX;
    const goes = end.kind === 'answered' && own?.next === 'work' && !nothing;
    const pointer: GoalPointer = own === undefined
      ? { next: 'wait', until: tomorrow, then: end.kind === 'stopped' ? 'Go on from what this turn left: it was stopped before it was done.'
        : goalNote(end.kind === 'answered' ? end.text : undefined) ?? 'Go on from what this turn left.' }
      : { ...own, next: goes ? 'work' : 'wait', ...(goes ? {} : { until: own.until ?? (nothing ? tomorrow : Math.min(at + GOAL_WAIT_DAYS_MAX * DAY, goalOverBy(goal, at, deps.timeZone()))) }) };
    // What it asked the web is looked up next, whatever it said comes next: not once its owner stopped it.
    const asked = end.kind !== 'stopped' && (state.questions ?? []).length > 0;
    const held = end.kind === 'stopped' && forAll(paused);
    const text = end.kind === 'stopped' && paused === undefined ? 'You stopped its turn. It waits.'
      : [end.kind === 'stopped' ? 'The pause stopped its turn.' : undefined, end.kind === 'stopped' && mine.left === 0 ? undefined : leftText(goal_id, wake.wake_id, mine),
        nothing ? 'Two turns in a row left nothing, so it waits.' : undefined].filter((one) => one !== undefined).join(' ');
    // Changed while the turn ran: its pointer is for the goal as it was, so the next turn plans again (§5.7).
    const replans = store.wakes(['queued'], goal_id)[0]?.why.includes('changed') === true;
    const reach = replans ? { state, lines: [] } : reachOf(goal, state, mine);
    const { pointer: _before, emails_read: before, ...rest } = reach.state;
    // Only a turn that came to its end has heard who does not answer and what was found or came in: after one that failed, was
    // stopped or ran out of rounds the next is told.
    const finished = end.kind === 'answered' && (own !== undefined || end.text !== undefined);
    const heard = !finished ? [] : store.acts(goal_id).filter((act) => mine.began?.silent.has(act.act_id) === true);
    const found = !finished ? undefined : mine.began?.found;
    const read = !finished ? before ?? [] : [...new Set([...mine.given ?? [], ...cameIn(goal_id, mine).filter((id) => mine.read?.has(id) === true)])];
    store.worked(goal_id, {
      at, acts: heard.map((act) => ({ ...act, silence_told_at: at })), ...(found !== undefined ? { heard: found.heard } : {}),
      state: { ...rest, ...(replans ? {} : { pointer }), ...(found !== undefined ? { answers_read: found.answers_read } : {}), ...(read.length > 0 ? { emails_read: read } : {}), empty: goes ? empty : 0, failed: 0 },
      wakes: [{ ...wake, state: end.kind === 'stopped' ? 'stopped' : 'done', ended_at: at, ...(own !== undefined ? { pointer: own } : {}) },
        ...(goes || asked || held ? [inLine(goal_id, [...(goes ? ['went_on' as const] : []), ...(asked ? ['looked_up' as const] : []), ...(held ? ['let_go_on' as const] : [])], at)] : [])],
      lines: [...reach.lines, { kind: 'turn', text, turn: { why: wake.why, pointer, ...(wake.turn_id !== undefined ? { turn_id: wake.turn_id } : {}) } }],
      check_at: goes || asked || held ? at + GOAL_WAIT_DAYS_MAX * DAY : pointer.until!,
    });
  };

  /** What its turn said cannot come in time, kept in place of what an earlier one said: in the trail when that brings its goal
   *  nearer or further than before, and to be told to its owner the first time. A turn that did not speak of it changes nothing. */
  const reachOf = (goal: Goal, state: GoalWorkState, { began, out_of_reach: said }: Working): { readonly state: GoalWorkState; readonly lines: readonly GoalLine[] } => {
    if (said === undefined || began === undefined) return { state, lines: [] };
    const { standing } = began.seen; const before = goalAtBest(goal, standing, state.out_of_reach); const at_best = goalAtBest(goal, standing, said);
    const { out_of_reach: _said, reach_untold: _untold, ...rest } = state;
    if (at_best === undefined) return { state: rest, lines: before === undefined ? [] : [{ kind: 'standing', text: 'By what it read since, all of it can still come in time.' }] };
    const text = goalAtBestText(goal, { ...standing, at_best }, goalDateText(goal.target_on, assetDateAt(now(), deps.timeZone())));
    return { state: { ...rest, out_of_reach: said, ...(state.reach_told === true ? {} : { reach_untold: text }) },
      lines: before !== undefined && before.value === at_best.value ? [] : [{ kind: 'standing', text }] };
  };

  /** What a turn did, for its line in the trail: each thing it left has a line of its own before it. */
  const leftText = (goal_id: string, wake_id: string, { left, questions }: Pick<Working, 'left' | 'questions'>): string => {
    if (left === 0) return 'It worked, and left nothing new.';
    const acts = store.acts(goal_id).filter((act) => act.wake_id === wake_id);
    const asks = acts.filter((act) => act.kind === 'ask').length; const tasks = acts.length - asks; const results = left - acts.length - questions;
    const what = [results > 0 ? count(results, 'result', 'results') : undefined, asks > 0 ? `${count(asks, 'thing', 'things')} to ask you` : undefined,
      tasks > 0 ? `${count(tasks, 'task', 'tasks')} for you` : undefined, questions > 0 ? `${count(questions, 'question', 'questions')} for the web` : undefined].filter((one) => one !== undefined);
    return `It worked, and left ${what.length < 3 ? what.join(' and ') : `${what.slice(0, -1).join(', ')} and ${what.at(-1)!}`}.`;
  };

  /** What it prepared, by the names it has now. One its owner deleted meanwhile has none. */
  const titlesOf = (goal_id: string, ids: readonly string[] = []): string[] => {
    const titles = ids.length === 0 ? undefined : new Map(store.results(goal_id).map((one) => [one.result_id, one.title]));
    return ids.flatMap((id) => titles?.get(id) ?? []);
  };
  /** What it prepared, as its owner is told it. */
  const preparedText = (titles: readonly string[]): string => {
    const names = titles.slice(-3).map((title) => `“${title}”`);
    const more = titles.length - names.length;
    return `It prepared ${more > 0 ? `${names.join(', ')} and ${String(more)} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}` : names[0]!}.`;
  };
  /** Tells its owner, once it waits and never in their quiet hours, that it cannot get all the way any more, and what it
   *  prepared: that at most once a day. Both at once are one message. */
  const tellOwner = async (goal_id: string): Promise<void> => {
    const goal = store.get(goal_id);
    if (goal === undefined || store.wakes(['queued'], goal_id).length > 0) return;
    const state = store.workOf(goal_id); const at = now(); const day = assetDateAt(at, deps.timeZone());
    const titles = state.told_on === day ? [] : titlesOf(goal_id, state.untold); const reach = works(goal) ? state.reach_untold : undefined;
    if ((titles.length === 0 && reach === undefined) || deps.quiet(at)) return;
    const { untold, reach_untold: _untold, ...rest } = state;
    if (!store.worked(goal_id, { at, state: { ...rest, ...(titles.length > 0 ? { told_on: day } : untold !== undefined ? { untold } : {}), ...(reach !== undefined ? { reach_told: true as const } : {}) } })) return;
    await deps.tell(goal_id, { title: goal.words, text: [...(reach !== undefined ? [reach] : []), ...(titles.length > 0 ? [preparedText(titles)] : [])].join(' ') });
  };

  /** What an earlier server left running, found before any turn starts: said in the trail, and gone on with. */
  const recover = (): void => {
    if (recovered || closed || !deps.unlocked()) return;
    for (const wake of store.wakes(['running'])) {
      try {
        const goal = store.get(wake.goal_id);
        if (!works(goal)) store.worked(wake.goal_id, { at: now(), wakes: [{ ...wake, state: 'dropped', ended_at: now() }] });
        else failed(goal, wake, 'interrupted');
        deps.changed(wake.goal_id);
      } catch (error) { unsaid('a goal\'s interrupted turn could not be read', wake.goal_id)(error); }
    }
    // One that ended, or was set to only watch, just before the server stopped: what it had asked is taken back now.
    for (const { goal_id } of store.states()) {
      try {
        const goal = store.get(goal_id); const asks = store.acts(goal_id, 'waiting').filter((act) => act.kind === 'ask');
        if (goal !== undefined && !works(goal) && asks.length > 0) void over(goal_id, asks).catch(unsaid('what a goal had asked could not be taken back', goal_id));
      } catch (error) { unsaid('what a goal had asked could not be read', goal_id)(error); }
    }
    recovered = true;
  };

  const stopRunning = async (goal_id: string): Promise<void> => {
    const mine = working;
    if (mine?.goal_id !== goal_id || mine.turn_id === undefined || mine.stopped === true) return;
    await deps.stopTurn(mine.session_id, mine.turn_id);
    mine.stopped = true;
  };
  /** Stops the turn that runs once its goal may not work any more: ended, set to only watch, or paused, itself or with all of
   *  Recued or its AI. Until then its calls are refused (`live`). */
  const stopHeld = async (): Promise<void> => {
    if (working === undefined) return;
    const goal = store.get(working.goal_id);
    if (!works(goal) || pausedBy(goal) !== undefined) await stopRunning(working.goal_id);
  };

  /** It ended or was deleted, or only watches now: nothing of it runs or waits any more. `acts` are what it had asked,
   *  read before it was deleted. */
  const over = async (goal_id: string, acts: readonly GoalActKept[]): Promise<void> => {
    await stopRunning(goal_id);
    const at = now(); const asks = acts.filter((act) => act.kind === 'ask' && act.state === 'waiting');
    store.worked(goal_id, { at, state: unasking(store.workOf(goal_id)), wakes: store.wakes(['queued'], goal_id).map((wake) => ({ ...wake, state: 'dropped' as const, ended_at: at })),
      acts: asks.map((act) => ({ ...act, state: 'gone' as const, settled_at: at })) });
    for (const act of asks) await deps.withdraw(act, 'goal_over').catch(unsaid('what a goal had asked could not be taken back', goal_id));
    await deps.question.close(goal_id).catch(unsaid('a goal\'s question could not be closed', goal_id));
  };

  return {
    /** Something needs deciding: its next turn stands in line. A goal that only watches has none. */
    woken: (goal: Goal, why: readonly GoalTurnReason[]): void => {
      if (closed || !works(goal) || why.length === 0) return;
      // Changed by its owner, it plans again, without what it meant to look up for the goal as it was.
      const state = store.workOf(goal.goal_id);
      store.worked(goal.goal_id, { at: now(), wakes: [inLine(goal.goal_id, why, now())], ...(why.includes('changed') && state.questions !== undefined ? { state: unasking(state) } : {}) });
      pump();
    },
    /** Every minute: goes on with what a restart cut short, then with who is first in line. */
    tick: async (): Promise<void> => {
      recover(); pump();
      if (closed || !recovered || !deps.unlocked()) return;
      await stopHeld().catch(unsaid('a goal\'s turn could not be stopped', working?.goal_id ?? ''));
      for (const { goal_id, state } of store.states()) {
        if (state === 'running') await tellOwner(goal_id).catch(unsaid('a goal could not tell its owner what it had to say', goal_id));
      }
    },
    /** What the goal may use now, when a call comes from the turn that runs now, of a goal that may still work: its owner
     *  may have let it use less since the turn began. */
    live: (source: GoalSourceContext): GoalUses | undefined => {
      if (closed || working?.wake_id !== source.wake_id || working.goal_id !== source.goal_id || working.end !== undefined) return undefined;
      const goal = store.get(source.goal_id);
      if (!works(goal) || pausedBy(goal) !== undefined) return undefined;
      return source.looks_up !== true ? goal.work.uses : goal.work.uses.kinds.includes('web') ? source.uses : undefined;
    },
    /** Whether the question that is looked up now may search or open a page once more. Counted as it is asked for, with the
     *  addresses in it. */
    searches: (source: GoalSourceContext, args: unknown): boolean => {
      if (working?.wake_id !== source.wake_id || working.searched >= GOAL_LOOK_UP_CALLS_MAX) return false;
      working.searched += 1;
      for (const address of JSON.stringify(args ?? null).match(/https?:\/\/[^\s"\\<>]+/gu) ?? []) working.opened.add(address);
      return true;
    },
    /** The recipes the turn that runs now reads its packs with. */
    reads: (source: GoalSourceContext): ReadonlySet<string> => (working?.wake_id === source.wake_id ? working.reads ?? NONE : NONE),
    /** Where the goal stands, for the turn that runs: what its look saw, with what it asked, gave and kept as of now. */
    record: (source: GoalSourceContext, answered: (act: GoalActKept) => GoalCameBack | undefined, doing?: ReadonlyMap<string, Record<string, unknown>>): Record<string, unknown> | undefined => {
      const mine = working?.wake_id === source.wake_id ? working : undefined;
      if (mine?.began === undefined) return undefined;
      const { told = [], questions = [] } = store.workOf(source.goal_id); const acts = store.acts(source.goal_id);
      // A model can take each of its calls for a turn, and read this again and again for an answer that comes once the turn is
      // over. It is told so once. The time after it has the record again: a long turn may have lost sight of the first.
      const outside = JSON.stringify([told.at(-1)?.at, acts.filter((act) => act.state !== 'waiting').map((act) => [act.act_id, act.state])]);
      if (mine.recorded === outside) { delete mine.recorded; return { nothing_new: goalRecordSame(source.uses.kinds.includes('web')) }; }
      mine.recorded = outside;
      return goalRecordView({ ...mine.began, found: mine.began.found?.by, zone: deps.timeZone(), acts, answered, told, results: store.results(source.goal_id),
        trail: store.trail(source.goal_id, TRAIL_GIVEN), questions, ...(doing !== undefined ? { doing } : {}) });
    },
    /** What one of its automations found, as the turn that runs now began with it, and that automation's name. */
    found: (source: GoalSourceContext, id: string): (GoalFound & { readonly by: string }) | undefined => {
      const began = working?.wake_id === source.wake_id ? working.began : undefined;
      for (const [automation, all] of began?.found?.by ?? []) {
        const one = all.find((each) => each.id === id);
        if (one !== undefined) return { ...one, by: began!.seen.automations.find(({ key }) => key === automation)?.name ?? 'An automation that was deleted' };
      }
      return undefined;
    },
    /** Who found an address for the goal of the turn that runs now, in words: one of its automations, or what it asked the web. ⛔ Not
     *  one that its owner wrote themselves, as they set the goal or told it something. */
    addressFrom: async ({ goal_id, wake_id }: GoalSourceContext, address: string): Promise<string | undefined> => {
      const goal = store.get(goal_id); const began = working?.wake_id === wake_id ? working.began : undefined;
      if (goal === undefined || began === undefined || [goal.words, ...(store.workOf(goal_id).told ?? []).map(({ text }) => text)].some((said) => namesAddress(said, address))) return undefined;
      const found = await deps.whoFound(goal, address);
      const [web] = store.results(goal_id).filter((result) => result.web === true && namesAddress(result.text, address));
      const on = (at: number): string => `on ${goalDayText(at, deps.timeZone())}`;
      if (web !== undefined && web.at > (found?.at ?? 0)) return `Recued on the web, ${on(web.at)}: “${web.title}”`;
      const name = found === undefined ? undefined : began.seen.automations.find(({ key }) => key === found.automation)?.name;
      return found === undefined ? undefined : `${name === undefined ? 'An automation of yours' : `Your automation “${name}”`}, ${on(found.at)}`;
    },
    /** The model of the turn that runs now has read something of its owner's. */
    looked: (source: GoalSourceContext): void => { if (working?.wake_id === source.wake_id) working.looked = true; },
    /** Whether the turn that runs now read nothing yet. Said once in a turn. */
    unread: (source: GoalSourceContext): boolean => {
      if (working?.wake_id !== source.wake_id || working.looked === true) return false;
      working.looked = true;
      return true;
    },
    /** The emails the model of the turn that runs now had read when it ended that turn, and whether an amount stood in what it read. */
    ending: (source: GoalSourceContext, read: ReadonlySet<string>, stands: (amount: number) => boolean): void => {
      if (working?.wake_id === source.wake_id) { working.read = read; working.stands = stands; }
    },
    /** Whether the turn that runs now is pointed to an email it has not seen, or to a note beside a no. Said once for each in a turn. */
    pointed: (source: GoalSourceContext, id: string): boolean => {
      if (working?.wake_id !== source.wake_id || working.pointed.has(id)) return false;
      working.pointed.add(id);
      return true;
    },
    /** Whether the turn that runs now is told not to leave its owner an id. Said once in a turn. */
    named: (source: GoalSourceContext): boolean => {
      if (working?.wake_id !== source.wake_id || working.named === true) return false;
      working.named = true;
      return true;
    },
    /** Whether the turn that runs now is told that its goal ends before the day it plans for. Said once in a turn. */
    plansPast: (source: GoalSourceContext): boolean => {
      if (working?.wake_id !== source.wake_id || working.planned_past === true) return false;
      working.planned_past = true;
      return true;
    },
    /** What a turn left is kept as it is left, with its line, so a turn cut short loses nothing. A page it writes twice has
     *  one line, or one for each name it gave it, and counts once. */
    left: (source: GoalSourceContext, kept: Omit<Parameters<GoalStore['worked']>[1], 'at' | 'state'>): boolean => {
      const state = store.workOf(source.goal_id); const mine = working?.wake_id === source.wake_id ? working : undefined;
      const [page] = kept.results ?? []; const named = page === undefined ? undefined : mine?.wrote.get(page.result_id);
      // ⛔ LIVE, 2026-12-24: a goal kept one page up to date, 17 times in two days, and its owner's phone said again each day
      // that it had prepared it. The owner: "what is the benefit of displaying over again when user already know".
      const fresh = (kept.results ?? []).filter((result) => result.changed_at === undefined).map((result) => result.result_id);
      const done = store.worked(source.goal_id, { at: now(), ...kept, ...(page !== undefined && named === page.title ? { lines: [] } : {}),
        ...(fresh.length > 0 ? { state: { ...state, untold: [...state.untold ?? [], ...fresh].slice(-20) } } : {}) });
      if (done && mine !== undefined) {
        if (named === undefined) mine.left += 1;
        if (page !== undefined) mine.wrote.set(page.result_id, page.title);
      }
      if (done) deps.changed(source.goal_id);
      return done;
    },
    /** Why a question for the web cannot be looked up now, for the turn that wants to ask it. */
    webCannot: (source: GoalSourceContext, question: string): Promise<string | undefined> => webCannot(source.goal_id, question),
    /** A question for the web, looked up once this turn is over. Nothing when it is kept; else why it is not, for the turn. */
    asksTheWeb: async (source: GoalSourceContext, question: string): Promise<string | undefined> => {
      const not = await webCannot(source.goal_id, question);
      if (not !== undefined) return not;
      const state = store.workOf(source.goal_id);
      if (working?.wake_id !== source.wake_id || !store.worked(source.goal_id, { at: now(), state: { ...state, questions: [...state.questions ?? [], question] } })) return 'This turn is over.';
      working.left += 1; working.questions += 1;
      return undefined;
    },
    /** A question for the web its owner said yes to: first in line, though the turn that wrote it is long over and others wait. The
     *  look that writes down their yes starts it. Nothing when it is in line; else why not, for them. */
    looksUp: async (goal_id: string, question: string): Promise<string | undefined> => {
      const can = await deps.web() !== undefined; const goal = store.get(goal_id);
      if (!works(goal)) return 'Recued does not work on this goal any more, so nothing was asked.';
      if (!goal.work.uses.kinds.includes('web')) return 'This goal may not use the web any more, so nothing was asked.';
      if (!can) return 'Nothing here can search the web now, so nothing was asked.';
      const state = store.workOf(goal_id); const waiting = (state.questions ?? []).filter((one) => !sameQuestion(one, question));
      store.worked(goal_id, { at: now(), state: { ...state, questions: [question, ...waiting] } });
      return undefined;
    },
    /** An ask that was kept and then could not be raised: it never reached the owner, so the turn left nothing by it. */
    unasked: (source: GoalSourceContext, act: GoalActKept): void => {
      store.worked(source.goal_id, { at: now(), acts: [{ ...act, state: 'gone', settled_at: now() }] });
      if (working?.wake_id === source.wake_id) working.left = Math.max(0, working.left - 1);
    },
    /** Takes back what a turn finds no longer holds, and says why in the trail. Beside no look: one would read an ask that is
     *  gone as answered, and wake the goal for it. */
    takeBack: (source: GoalSourceContext, act_id: string, why: string): Promise<'back' | 'raced' | 'theirs'> => deps.alone(source.goal_id, async () => {
      const act = store.acts(source.goal_id, 'waiting').find((one) => one.act_id === act_id);
      if (act === undefined) return 'raced';
      const how = act.kind === 'task' ? await deps.takeTask(act.ref) : await deps.withdraw(act, 'goal_moved_on');
      if (how !== 'withdrawn') return how;
      const at = now(); const task = act.kind === 'task';
      store.worked(source.goal_id, { at, acts: [{ ...act, state: 'gone', settled_at: at }], lines: [{ kind: task ? 'task' : 'approval',
        text: `It took back ${task ? 'a task it gave you' : 'what it asked you'}: ${sentence(act.text)} ${sentence(why)}` }] });
      deps.changed(source.goal_id);
      return 'back';
    }),
    /** What the turn that runs says cannot come in time, as its end keeps it, or why it does not end yet. `summed`: what it kept
     *  has the figure an AI takes for how near the goal can come, so it is told, once, to look. */
    reach: (source: GoalSourceContext, raw: unknown): { readonly said?: readonly GoalOutOfReach[] } | { readonly problem: string; readonly summed?: true } => {
      const goal = store.get(source.goal_id); const mine = working?.wake_id === source.wake_id ? working : undefined; const seen = mine?.began?.seen;
      if (goal === undefined || mine === undefined || seen === undefined) return {};
      const read = readOutOfReach(raw, goal, seen.standing);
      if ('problem' in read || read.said === undefined || mine.summed === true) return read;
      const best = goalAtBest(goal, seen.standing, read.said)?.value; const begun = store.wakes(['running'], goal.goal_id)[0]?.started_at ?? 0;
      const kept = store.results(goal.goal_id).filter((one) => one.web !== true && (one.changed_at ?? one.at) >= begun).map((one) => one.text);
      const comes = wrongWayRound(goal, seen.standing, best, kept, mine.stands ?? (() => false));
      if (best === undefined || comes === undefined) return read;
      mine.summed = true;
      return { problem: goalSumWrong(comes, best, seen.standing.now?.unit), summed: true };
    },
    /** The turn ended itself, with its pointer. */
    end: (source: GoalSourceContext, pointer: GoalPointer, out_of_reach?: readonly GoalOutOfReach[]): boolean => {
      if (working?.wake_id !== source.wake_id) return false;
      working.end = pointer;
      if (out_of_reach !== undefined) working.out_of_reach = out_of_reach;
      return true;
    },
    /** The pointer the turn that runs ended with, once it has. */
    ended: (source: GoalSourceContext): GoalPointer | undefined => (working?.wake_id === source.wake_id ? working.end : undefined),
    /** Something that held turns back may be gone: whoever is first in line starts. */
    go: (): void => { pump(); },
    /** Its owner's answer to whether it goes on today. An answer to a day that is over (`asked`) changes nothing. */
    goOn: (goal_id: string, asked: string | undefined, yes: boolean): void => {
      const goal = store.get(goal_id); const day = quotaDay();
      if (!works(goal) || (asked ?? day) !== day) return;
      const state = store.workOf(goal_id); const times = state.past?.day === day ? state.past.times : 0;
      store.worked(goal_id, yes
        ? { at: now(), state: { ...state, past: { day, times: times + 1 } }, lines: [{ kind: 'quota', text: `You let it go on today: ${count(goal.work.quota.turns, 'more AI turn', 'more AI turns')}.` }] }
        : { at: now(), state: { ...state, past: { day, times, asked: true } }, lines: [{ kind: 'quota', text: 'You said not today. It goes on tomorrow morning.' }] });
      deps.changed(goal_id);
      if (yes) pump();
    },
    /** Its owner told it something, on its page or with their yes to a call of Chat's, and a turn starts for it. */
    told: (goal_id: string, text: string, call?: string): void => {
      const at = now(); const state = store.workOf(goal_id); const told = state.told ?? [];
      if (call !== undefined && told.some((one) => one.call === call)) return;
      store.worked(goal_id, { at, state: { ...state, told: [...told, { at, text, ...(call !== undefined ? { call } : {}) }].slice(-GOAL_TOLD_KEPT) }, wakes: [inLine(goal_id, ['told'], at)],
        lines: [goalToldLine(text, call !== undefined)] });
      deps.changed(goal_id);
      pump();
    },
    /** An email came in of a kind its owner let wake it, and a turn starts for it. One that is paused has it in its record then. */
    emailCame: (goal: Goal, { text, email }: GoalMailCame): void => {
      const { goal_id } = goal; const at = now();
      if (working?.goal_id === goal_id) working.came.add(email.record_id);
      store.worked(goal_id, { at, wakes: [inLine(goal_id, ['email'], at)], lines: [{ kind: 'email', text, email, would_start: 'email' }] });
      deps.changed(goal_id);
      pump();
    },
    /** Its owner paused it, or let it go on: the turn that runs is stopped, and one starts from the record again. */
    paused: async (goal: Goal): Promise<void> => {
      if (goal.paused !== undefined) await stopRunning(goal.goal_id);
      else if (works(goal)) {
        store.worked(goal.goal_id, { at: now(), wakes: [inLine(goal.goal_id, ['let_go_on'], now())] });
        pump();
      }
    },
    over,
    standing: (goal: Goal): GoalWorkStanding | undefined => {
      const { goal_id } = goal; const results = store.results(goal_id); const acts = store.acts(goal_id);
      if (goal.work === undefined && results.length === 0 && acts.length === 0) return undefined;
      const state = store.workOf(goal_id); const { used, allowed } = allowance(goal, state);
      const busy = working?.goal_id === goal_id; const [next] = store.wakes(['queued'], goal_id);
      const held = !works(goal) || busy ? undefined : next !== undefined ? heldBack(goal, state) : pausedBy(goal);
      const issue = held === 'model' ? deps.modelIssue(goal.work?.model) : undefined;
      const settled = acts.filter((act) => act.state !== 'waiting').slice(0, ACTS_SHOWN);
      const answers_by = !works(goal) || held !== undefined ? undefined : store.watchOf(goal_id)?.answers_by;
      return {
        state: busy ? 'working' : next !== undefined ? 'next' : 'waiting', turns_today: used, turns_allowed: allowed, results,
        acts: acts.filter((act) => act.state === 'waiting' || settled.includes(act)).map(({ act_id, at, kind, text, ref, opens, state: is, note, settled_at }) => ({
          act_id, at, kind, text, state: is, ...(kind === 'task' ? { task_id: ref } : {}), ...(opens !== undefined ? { opens } : {}), ...(note !== undefined ? { note } : {}),
          ...(settled_at !== undefined ? { settled_at } : {}) })),
        ...(!busy && next?.after !== undefined && next.after > now() ? { next_at: next.after } : {}),
        ...(held !== undefined ? { held_back: held } : {}), ...(issue !== undefined ? { model_issue: issue } : {}),
        ...(state.pointer !== undefined ? { pointer: state.pointer } : {}),
        ...(answers_by !== undefined ? { takes_up_by: Math.min(answers_by, state.pointer?.until ?? answers_by) } : {}),
        ...(state.chat_session_id !== undefined ? { chat_session_id: state.chat_session_id } : {}),
      };
    },
    /** Starts no turn any more, and keeps nothing of the one that runs: it stays claimed, and the next start goes on from it. */
    dispose: (): void => { closed = true; },
  };
};
export type GoalWorker = ReturnType<typeof createGoalWork>;

/** The first of what a turn said last, when it did not end itself: its note to the next one. */
const goalNote = (text: string | undefined): string | undefined => {
  const plain = (text ?? '').replace(/\s+/gu, ' ').trim();
  return plain === '' ? undefined : plain.length <= 400 ? plain : `${plain.slice(0, 399).trimEnd()}…`;
};
