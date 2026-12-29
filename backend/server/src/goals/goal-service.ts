/** D-419 — goals at work: what the owner sets, starts, changes, answers and ends; the look every hour, and at once after a
 *  failure or an answer; the number's reading; and the goal's page. What a look finds to decide wakes the goal's own work
 *  (slice 3, `goal-work.ts`), where its owner lets it work.
 *
 *  ⛔ A goal decides nothing here, and a look uses no AI. It reads, keeps what it read and says where it stands. Its
 *  automations keep their own triggers and their own approvals (§5.4, §5.11). */

import {
  GOAL_MOMENTS_DAYS, GOAL_TOLD_KEPT, GOAL_TOLD_MAX, GOAL_USE_WORDS, RpcError, goalAmountText, goalAutomationDraftOf, goalAutomationKey, parseGoalDraft, parseGoalNumber,
  type Goal, type GoalAutomationLink, type GoalAutomationRef, type GoalAutomationStanding, type GoalChoices, type GoalConfigValue,
  type GoalDraft, type GoalNumber, type GoalNumberOption, type GoalPackChoice, type GoalPage, type GoalReading, type GoalStanding, type GoalSummary, type GoalEntry,
  type PromptModelOptions,
} from '@recued/contracts';

import { goalAnswersBack, goalRefusals, goalSentEmails, settleGoalActs, type GoalActsNow } from './goal-acts.js';
import type { GoalMail } from './goal-email.js';
import { goalOfOwnKey, type GoalAutomationNow, type GoalFacts, type GoalFactsNow, type GoalWaitNow } from './goal-facts.js';
import {
  goalAnswerDueSince, goalAwaitsLast, goalDateText, goalDayText, goalEndText, goalReadingDue, goalRemindText, goalToldLine, lookAtGoal, supersededReadings,
  type GoalLine, type GoalWaitOutcome, type GoalWatch,
} from './goal-look.js';
import type { GoalNumberRead } from './goal-number.js';
import { withAtBest } from './goal-reach.js';
import { goalDaysLeft, goalStanding, goalTargetMet } from './goal-standing.js';
import { GOAL_WORK_BEGUN, withoutReach, type GoalActKept, type GoalStore, type GoalWorkState } from './goal-store.js';
import type { GoalSeen } from './goal-turn-text.js';
import { createGoalWork, goalWorks, type GoalWorkDeps } from './goal-work.js';

const DAY = 86_400_000;
/** How long a failure or an answer waits for what follows it: the row that says an automation failed is written after
 *  its run ends, and one approval often answers several steps. */
const SOON_MS = 5_000;
/** How often each running goal is looked at with nothing to hurry it (§5.5). */
const LOOK_EVERY_MS = 3_600_000;
/** The least between two looks that a change of its records, or of a task it gave, brings: an import changes records for
 *  minutes, and who ticks one thing off often ticks the next. */
const CHANGED_LOOK_MS = 60_000;
export const GOAL_TRAIL_PAGE = 100;

export interface GoalServiceDeps {
  readonly store: GoalStore;
  readonly facts: Pick<GoalFacts, 'choices' | 'now' | 'outcomes'>;
  readonly numbers: {
    readonly list: () => Promise<GoalNumberOption[]>;
    /** Why a recipe may not give a goal its number, or nothing when it may. */
    readonly problem: (recipe_id: string) => Promise<string | undefined>;
    readonly read: (input: { readonly recipe_id: string; readonly measure: string; readonly config: Readonly<Record<string, GoalConfigValue>>;
      readonly target_on: string }) => Promise<GoalNumberRead>;
    /** How often the records a recipe reads have changed so far, by the pack that keeps them here. Nothing for one that
     *  reads a connected app: what changes there is not known here. */
    readonly records: (recipe_id: string) => Readonly<Record<string, number>>;
  };
  readonly timeZone: () => string;
  /** Its content can be opened: not while Recued is locked. */
  readonly unlocked: () => boolean;
  /** Runs may start: not while the owner's pause (D-188) holds them all. A look goes on without its number. */
  readonly mayRun: () => boolean;
  readonly quiet: (at: number) => boolean;
  /** One notice to the owner, linked to the goal's page. */
  readonly tell: (goal_id: string, message: { readonly title: string; readonly text: string }) => Promise<void>;
  /** The question of a number only the owner can give, asked as the app's other questions are: at most one open. */
  readonly question: { readonly ask: (goal: Goal) => Promise<void>; readonly close: (goal_id: string) => Promise<void> };
  /** Its own work (slice 3): its turns, what holds them back, and the question whether to go on past its quota. */
  readonly work: Pick<GoalWorkDeps, 'reads' | 'web' | 'silentSince' | 'runTurn' | 'stopTurn' | 'modelIssue' | 'aiPaused' | 'question' | 'withdraw' | 'takeTask'>;
  /** The newest that came back to an email it sent. */
  readonly cameBack: GoalMail['cameBack'];
  readonly answers: GoalMail['answers'];
  /** Where the tasks it gave its owner stand, by their ids. */
  readonly tasks: (ids: readonly string[]) => ReadonlyMap<string, 'open' | 'done' | 'gone'>;
  /** The packs a goal can be let use, and what any of them is called. */
  readonly packs: () => Promise<GoalPackChoice[]>;
  readonly packNames: (packs: readonly string[]) => Promise<readonly string[]>;
  /** The AI its own work can use, as it stands now. */
  readonly models: () => PromptModelOptions | undefined;
  /** Switches an automation off, as its own page does: one a goal's suggestion switched on, once the goal is over. */
  readonly switchOff: (ref: GoalAutomationRef) => Promise<void>;
  /** Its own Chat goes with a goal its owner deletes. */
  readonly forgetChat: (chat_session_id: string) => Promise<void>;
  /** The goals changed, for whoever shows them. */
  readonly changed: (goal_id: string) => void;
  readonly now?: () => number;
  readonly soonMs?: number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

const refuse = (message: string): never => { throw new RpcError('bad_request', message, 400); };
/** What a number leaves out, after the sentence that says it. */
const notCounted = (reading: Extract<GoalReading, { state: 'read' }>): string => (reading.not_counted === undefined ? '' : ` ${reading.not_counted}`);
const conflict = (): never => { throw new RpcError('conflict', 'This goal changed. Look at it again before you change it.', 409); };
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const draftOf = (goal: Goal): GoalDraft => ({
  words: goal.words, number: goal.number, target: goal.target, target_on: goal.target_on,
  automations: goal.automations.map(goalAutomationDraftOf),
  ...(goal.work !== undefined ? { work: goal.work } : {}),
});
/** What a turn plans from: a change of how many turns it gets or of its model leaves the plan as it was. */
const plannedFrom = ({ work, ...draft }: GoalDraft): unknown => [draft, work?.uses];

const OWNER_ANSWERS: readonly (GoalWaitOutcome['outcome'] | undefined)[] = ['yes', 'no', 'answered'];
/** What the last look saw, with the steps the owner answered before another look could see them wait. */
const withAnswered = (watch: GoalWatch, answered: readonly GoalWaitNow[]): GoalWatch => {
  const automations = { ...watch.automations };
  for (const { automation, id, text, ask_id, since } of answered) {
    const seen = automations[automation];
    if (seen !== undefined) automations[automation] = { ...seen, waiting: { ...seen.waiting, [id]: { text, ask_id, since } } };
  }
  return { ...watch, automations };
};

export const createGoalService = (deps: GoalServiceDeps) => {
  const now = deps.now ?? Date.now;
  let closed = false;
  /** One look or change of a goal at a time. Ending and deleting do not wait: a look that finds the goal changed under it
   *  keeps nothing. */
  const turns = new Map<string, Promise<void>>();
  const inTurn = <T>(goal_id: string, work: () => Promise<T>): Promise<T> => {
    const run = (turns.get(goal_id) ?? Promise.resolve()).then(work);
    const settled = run.then(() => undefined, () => undefined);
    turns.set(goal_id, settled);
    void settled.then(() => { if (turns.get(goal_id) === settled) turns.delete(goal_id); });
    return run;
  };
  /** What failed where nobody waits for it: said in the log, and the next look tries again. */
  const unsaid = (message: string, goal_id: string) => (error: unknown): void => {
    deps.log?.(message, { goal_id, error: error instanceof Error ? error.message : String(error) });
  };
  /** What it asked the owner is over. The change that ended it is kept: a question left open by a failure here is only one
   *  more to dismiss. */
  const closeQuestion = (goal_id: string): Promise<void> => deps.question.close(goal_id).catch(unsaid('a goal\'s question could not be closed', goal_id));
  /** When each was last looked at, by this server since it started: one that restarted or was unlocked looks at once. */
  const looked = new Map<string, number>();
  /** The packs whose records each running goal's number is read from, as its last look found them. */
  const readFrom = new Map<string, readonly string[]>();
  /** The steps that began to wait since each goal's last look, by their approvals. Most are answered before the next. */
  const began = new Map<string, Map<string, GoalWaitNow>>();
  const have = (goal_id: string): Goal => deps.store.get(goal_id) ?? (() => { throw new RpcError('not_found', 'This goal is not here any more.', 404); })();
  const sinceOf = (goal: Goal): number => goal.paced_from ?? goal.started_at ?? 0;
  /** The goals Recued works on now that may write emails, and read what comes back. */
  const writing = (): Goal[] => (closed || !deps.unlocked() ? [] : deps.store.states().flatMap(({ goal_id, state }) => {
    const goal = state === 'running' ? deps.store.get(goal_id) : undefined;
    return goalWorks(goal) && goal.paused === undefined && goal.work.uses.kinds.includes('mail') ? [goal] : [];
  }));
  /** Something it asked its owner that still waits. */
  const ownAct = (goal_id: string, is: (act: GoalActKept) => boolean): GoalActKept | undefined =>
    deps.store.acts(goal_id, 'waiting').find((act) => act.kind === 'ask' && is(act));
  const day = (at: number): string => goalDayText(at, deps.timeZone());
  /** Where it stands, by its own days, and by what its work said cannot come in time. */
  const standingOf = (goal: Goal, readings: readonly GoalReading[], at: number, { out_of_reach }: Pick<GoalWorkState, 'out_of_reach'> = {}): GoalStanding =>
    withAtBest(goal, goalStanding(goal, readings, at, deps.timeZone(), deps.quiet), out_of_reach, deps.timeZone(), deps.quiet);

  const readNumber = async (number: Extract<GoalNumber, { kind: 'recipe' }>, target_on: string): Promise<GoalReading> => {
    if (!deps.mayRun()) throw new RpcError('server_paused', 'Recued is paused, so its number cannot be read. Resume it first.', 409);
    const read = await deps.numbers.read({ recipe_id: number.recipe_id, measure: number.measure, config: number.config, target_on });
    return { at: now(), ...read };
  };

  /** When work that counts last ended in its automations: a run the store noted, a case that moved, a prompt that ran. */
  const endedAt = (goal_id: string, automations: readonly GoalAutomationNow[]): number | undefined => {
    const runs = [...deps.store.runEnds(goal_id).values()].map((ends) => ends.last_at ?? 0);
    const last = Math.max(0, ...runs, ...automations.map((one) => one.moved_at ?? 0));
    return last > 0 ? last : undefined;
  };

  /** What came back to the emails it sent and no look said yet. A goal that may read no mail, or only watches, is told of none. */
  const answersBack = (goal: Goal, settled: readonly GoalActKept[] = []): GoalActsNow => {
    if (goal.work?.uses.kinds.includes('mail') !== true) return { acts: [], lines: [], reasons: [] };
    const just = new Map(settled.map((act) => [act.act_id, act]));
    return goalAnswersBack(deps.store.acts(goal.goal_id).map((act) => just.get(act.act_id) ?? act), deps.cameBack, now());
  };

  const readLinks = (facts: GoalFactsNow, goal: Goal): Promise<GoalAutomationNow[]> => Promise.all(goal.automations.map((link) => facts.of(link)));
  /** The same, for whoever reads it: what waits in an automation is a goal's only while the goal runs. */
  const showLinks = async (facts: GoalFactsNow, goal: Goal): Promise<GoalAutomationNow[]> =>
    (await readLinks(facts, goal)).map((one) => (goal.state === 'running' ? one : { ...one, waiting: [] }));

  /** One look. `turn`: a turn of its own starts from it, so its number is read whatever was read before, and what it finds
   *  to decide is that turn's. Nothing comes back from a goal that is over, or that changed while it was looked at. */
  const lookAt = async (goal_id: string, cause: { readonly answer?: number; readonly changed?: true; readonly turn?: true } = {}): Promise<GoalSeen | undefined> => {
    const goal = deps.store.get(goal_id);
    if (goal === undefined || goal.state !== 'running') { readFrom.delete(goal_id); return undefined; }
    looked.set(goal_id, now());
    const zone = deps.timeZone();
    const watch = deps.store.watchOf(goal_id);
    // Asked before anything is read: what changes meanwhile is for the next look.
    const records = goal.number.kind === 'recipe' ? deps.numbers.records(goal.number.recipe_id) : {};
    readFrom.set(goal_id, Object.keys(records));
    const facts = await deps.facts.now(); const factsAt = now();
    const automations = await readLinks(facts, goal);
    // What it asked and gave to do itself: what became of each is news like any other.
    const acts = deps.store.acts(goal_id, 'waiting'); const asks = new Map(facts.own(goal_id).map((wait) => [wait.id, wait]));
    const answered = acts.filter((act) => act.kind === 'ask' && !asks.has(act.ref));
    const settled = settleGoalActs(acts, {
      now: factsAt, asks, tasks: deps.tasks(acts.filter((act) => act.kind === 'task').map((act) => act.ref)),
      outcomes: answered.length === 0 ? {} : await deps.facts.outcomes(answered.map((act) => ({ id: act.ref, ask_id: act.ask_id ?? '' }))),
    });
    const back = answersBack(goal, settled.acts);
    const kept = deps.store.readings(goal_id, sinceOf(goal));
    // Its first look comes right after the reading it started from.
    const moved = watch !== undefined && !same(records, watch.records ?? {});
    const reading: GoalReading | undefined = cause.answer !== undefined ? { at: now(), state: 'read', value: cause.answer, by: 'owner' }
      : goal.number.kind === 'recipe' && deps.mayRun() && (cause.turn === true || goalReadingDue(goal, kept, now(), zone, { endedAt: endedAt(goal_id, automations), moved, quiet: deps.quiet }))
        ? await readNumber(goal.number, goal.target_on) : undefined;
    const at = now();
    const readings = reading === undefined ? kept : [...kept, reading];
    const waits = new Set(automations.flatMap((one) => one.waiting.map((wait) => wait.id)));
    const since = [...began.get(goal_id)?.values() ?? []];
    // One raised again for the same run is the same step, by its latest approval.
    const waited = new Map([...Object.values(watch?.automations ?? {}).flatMap((seen) => Object.entries(seen.waiting)
      .map(([id, { ask_id }]) => ({ id, ask_id }))), ...since.map(({ id, ask_id }) => ({ id, ask_id }))].map((one) => [one.id, one]));
    const gone = [...waited.values()].filter(({ id }) => !waits.has(id));
    const outcomes = gone.length === 0 ? {} : await deps.facts.outcomes(gone);
    const quiet = deps.quiet(at);
    // Read again only now: what its work keeps meanwhile is not written over.
    const state = deps.store.workOf(goal_id);
    const standing = standingOf(goal, readings, at, state);
    const result = lookAtGoal({
      goal, now: at, time_zone: zone, automations, readings, standing, quiet, outcomes, for_turn: cause.turn === true,
      own: { lines: [...settled.lines, ...back.lines], reasons: [...settled.reasons, ...back.reasons], waiting: [...asks.values()] }, ...(state.pointer !== undefined ? { pointer: state.pointer } : {}),
      ...(state.out_of_reach !== undefined ? { out_of_reach: state.out_of_reach } : {}),
      awaits_last: goalAwaitsLast(goal, readings, at, zone),
      // Of a step no look saw waiting, only the owner's answer is news.
      ...(watch !== undefined ? { watch: withAnswered(watch, since.filter(({ id }) => OWNER_ANSWERS.includes(outcomes[id]?.outcome))) } : {}),
      ...(reading !== undefined ? { reading } : {}), ...(reading?.by === 'recipe' || watch === undefined ? { records } : {}), ...(cause.changed === true ? { changed: true } : {}),
    });
    const ended: Goal | undefined = result.end === undefined ? undefined
      : { ...goal, state: 'ended', ended_at: at, ended_why: result.end, updated_at: at, revision: goal.revision + 1 };
    const end: GoalLine | undefined = result.end === undefined ? undefined : { kind: 'ended', text: goalEndText(goal, standing, result.end) };
    const { pointer: _pointer, ...planless } = state;
    const refused = goalRefusals(state.refused, result.refused, at);
    const works: GoalWorkState = { ...(result.replan ? planless : state), ...(refused.length > 0 || state.refused !== undefined ? { refused } : {}) };
    const held = deps.store.looked(goal, {
      at, watch: result.watch, lines: end === undefined ? result.lines : [...result.lines, end],
      ...(reading !== undefined ? { reading, drop: supersededReadings(readings, at, zone) } : {}), ...(ended !== undefined ? { ended } : {}),
      // One whose email just went out can have its answer already: the later of the two has both.
      work: { ...(settled.acts.length + back.acts.length > 0 ? { acts: [...settled.acts, ...back.acts] } : {}), ...(same(works, state) ? {} : { state: works }) },
    });
    // The owner changed or ended it while it was read: what they did looks again.
    if (!held) return undefined;
    for (const { ask_id } of since) began.get(goal_id)?.delete(ask_id);
    deps.changed(goal_id);
    const due = ended === undefined ? goalAnswerDueSince(goal, readings, at, zone) : undefined;
    // What it saw is kept: a question that could not be asked is asked by the next look.
    await (async () => {
      if (due === undefined) await deps.question.close(goal_id);
      else if (!quiet) {
        await deps.question.ask(goal);
        // Ended or deleted while it was asked: nobody waits for that answer any more.
        if (deps.store.get(goal_id)?.state !== 'running') await deps.question.close(goal_id);
      }
    })().catch(unsaid('a goal\'s question could not be asked', goal_id));
    if (end !== undefined) {
      // What it switched on goes on as it is, until its owner says otherwise on its page (G6).
      const on = goal.automations.filter((link) => link.switched_on_by_goal === true && automations.some((one) => one.key === goalAutomationKey(link.ref) && one.name !== undefined && one.on)).length;
      await deps.tell(goal_id, { title: goal.words, text: on === 0 ? end.text
        : `${end.text} ${on === 1 ? 'One automation it suggested still runs. Open the goal to keep it or switch it off.' : `${String(on)} automations it suggested still run. Open the goal to keep them or switch them off.`}` });
      await work.over(goal_id, deps.store.acts(goal_id, 'waiting'));
      return undefined;
    }
    if (result.remind !== undefined) await deps.tell(goal_id, { title: goal.words, text: goalRemindText(result.remind, zone) });
    if (cause.turn !== true) work.woken(goal, result.turn);
    return { goal, at, standing, automations, reasons: result.turn, ...(reading !== undefined && reading.state !== 'read' ? { unread: reading.why } : {}) };
  };
  const look = (goal_id: string, cause?: Parameters<typeof lookAt>[1]): Promise<GoalSeen | undefined> => inTurn(goal_id, () => lookAt(goal_id, cause));
  const work = createGoalWork({
    ...deps.work, store: deps.store, look: (goal_id) => look(goal_id, { turn: true }), alone: inTurn, mayRun: deps.mayRun, unlocked: deps.unlocked,
    timeZone: deps.timeZone, quiet: deps.quiet, tell: deps.tell, changed: deps.changed, now, ...(deps.log !== undefined ? { log: deps.log } : {}),
  });
  /** A look nobody waits for: what fails is said in the log, and the next one tries again. */
  const lookQuietly = async (goal_id: string): Promise<void> => {
    if (closed || !deps.unlocked()) return;
    await look(goal_id).catch(unsaid('a goal could not be looked at', goal_id));
  };
  const soonMs = deps.soonMs ?? SOON_MS;
  const soon = new Map<string, { readonly at: number; readonly timer: NodeJS.Timeout }>(); let mailSoon: NodeJS.Timeout | undefined;
  /** Its next look, brought forward: the earliest of those asked for. */
  const lookSoon = (goal_id: string, wait = soonMs): void => {
    const at = Date.now() + wait; const set = soon.get(goal_id);
    if (closed || (set !== undefined && set.at <= at)) return;
    clearTimeout(set?.timer);
    const timer = setTimeout(() => { soon.delete(goal_id); void lookQuietly(goal_id); }, wait);
    timer.unref?.();
    soon.set(goal_id, { at, timer });
  };

  /** Something of its owner's changed that it follows: it looks within seconds, and once a minute at most. */
  const lookChanged = (goal_id: string): void => { lookSoon(goal_id, Math.max(soonMs, (looked.get(goal_id) ?? 0) + CHANGED_LOOK_MS - now())); };

  /** The running goals a step serves, by name: what an approval says it is for. One a goal asked itself serves that goal. */
  const servedBy = (automation: string, playbook: string | undefined): { readonly goal_id: string; readonly words: string }[] => {
    const own = goalOfOwnKey(automation);
    return (!deps.unlocked() ? [] : deps.store.states()).filter(({ state, goal_id }) => state === 'running' && (own === undefined || goal_id === own)).flatMap(({ goal_id }) => {
      const goal = deps.store.get(goal_id);
      const serves = goal !== undefined && (own !== undefined || goal.automations.some((link) => goalAutomationKey(link.ref) === automation
        && (link.counts.kind === 'all' || link.counts.playbook === playbook)));
      return serves ? [{ goal_id, words: goal.words }] : [];
    });
  };

  /** What its owner tells it, as it is kept. `read`: whether Recued works on the goal, or will from its start on. */
  const toldAs = (text: string, read: boolean): string => {
    const said = text.trim();
    if (!read) return refuse('Recued does not work on this goal itself, so nothing would read this. With Edit you can let it.');
    return said === '' || said.length > GOAL_TOLD_MAX ? refuse(`Tell it something in up to ${GOAL_TOLD_MAX.toLocaleString('en-GB')} characters.`) : said;
  };
  const toTell = (goal_id: string, text: string): string => toldAs(text, goalWorks(have(goal_id)));

  const summaryOf = (goal: Goal, readings: readonly GoalReading[], automations: readonly GoalAutomationNow[], own: readonly GoalWaitNow[]): GoalSummary => {
    const at = goal.state === 'ended' ? goal.ended_at! : now(); const zone = deps.timeZone();
    const waits = [...automations.flatMap((one) => one.waiting), ...own];
    const last = readings.at(-1);
    const due = goalAnswerDueSince(goal, readings, at, zone);
    return {
      goal, standing: standingOf(goal, readings, at, deps.store.workOf(goal.goal_id)),
      waiting: { count: waits.length, ...(waits.length > 0 ? { since: Math.min(...waits.map((wait) => wait.since)) } : {}) },
      ...(last !== undefined && last.state !== 'read' ? { unread: last } : {}),
      ...(due !== undefined ? { answer_due: due } : {}),
    };
  };

  /** The running goals an automation is in, whatever of it counts for each. */
  const goalsWith = (automation: string): { readonly goal_id: string; readonly words: string }[] => (!deps.unlocked() ? [] : deps.store.states()).flatMap(({ goal_id, state }) => {
    const goal = state === 'running' ? deps.store.get(goal_id) : undefined;
    return goal?.automations.some((link) => goalAutomationKey(link.ref) === automation) === true ? [{ goal_id, words: goal.words }] : [];
  });

  /** The links as they are kept: since when each has been in the goal, and whether the goal's suggestion switched it on. */
  const linksOf = (draft: GoalDraft, prior: Goal | undefined, at: number): GoalAutomationLink[] => draft.automations.map((link) => {
    const was = prior?.automations.find((one) => goalAutomationKey(one.ref) === goalAutomationKey(link.ref));
    return { ...link, since: was?.since ?? at, ...(was?.switched_on_by_goal === true ? { switched_on_by_goal: true as const } : {}) };
  });

  /** What the owner changed, in lines for its trail. */
  const changeLines = async (prior: Goal, next: Goal): Promise<GoalLine[]> => {
    const lines: GoalLine[] = [];
    const line = (text: string, automation?: string): void => { lines.push({ kind: 'changed', text, ...(automation !== undefined ? { automation } : {}) }); };
    const unit = deps.store.readings(prior.goal_id, sinceOf(prior)).findLast((reading) => reading.state === 'read');
    const amount = (value: number): string => goalAmountText(value, unit?.state === 'read' ? unit.unit : undefined);
    if (prior.words !== next.words) line(`You changed its words. They were “${prior.words}”.`);
    if (!same(prior.number, next.number)) line('You changed what it is measured by.');
    if (!same(prior.target, next.target)) line(`You changed its target from ${amount(prior.target.value)} to ${amount(next.target.value)}.`);
    if (prior.target_on !== next.target_on) line(`You moved its date from ${goalDateText(prior.target_on)} to ${goalDateText(next.target_on)}.`);
    const facts = await deps.facts.now();
    const nameOf = async (link: GoalAutomationLink): Promise<string> => `“${(await facts.of(link)).name ?? 'An automation that was deleted'}”`;
    const before = new Map(prior.automations.map((link) => [goalAutomationKey(link.ref), link]));
    const after = new Map(next.automations.map((link) => [goalAutomationKey(link.ref), link]));
    for (const [key, link] of after) {
      const was = before.get(key);
      if (was === undefined) line(`You added ${await nameOf(link)}.`, key);
      else if (!same(was.counts, link.counts)) line(`You changed what counts of ${await nameOf(link)}.`, key);
    }
    for (const [key, link] of before) if (!after.has(key)) line(`You took out ${await nameOf(link)}.`, key);
    if (prior.work === undefined && next.work !== undefined) line('You let Recued work on it.');
    else if (prior.work !== undefined && next.work === undefined) line('You set it to only watch.');
    else if (prior.work !== undefined && next.work !== undefined) {
      if (!same(prior.work.uses, next.work.uses)) line('You changed what it may use.');
      if (prior.work.quota.turns !== next.work.quota.turns) line(`You changed its AI turns a day from ${String(prior.work.quota.turns)} to ${String(next.work.quota.turns)}.`);
      if (prior.work.quota.past !== next.work.quota.past) line(next.work.quota.past === 'ask' ? 'Past its AI turns for a day, it now asks you.' : 'Past its AI turns for a day, it now keeps going.');
      if (prior.work.model !== next.work.model) line('You changed its AI model.');
    }
    return lines;
  };

  /** What the owner chose is there: its number's recipe may give one, and its automations exist. What the goal had
   *  before may stay, whatever became of it. */
  const checkChosen = async (draft: GoalDraft, prior: Goal | undefined): Promise<void> => {
    if (draft.number.kind === 'recipe' && !same(draft.number, prior?.number)) {
      const problem = await deps.numbers.problem(draft.number.recipe_id);
      if (problem !== undefined) refuse(problem);
    }
    const known = new Set((await deps.facts.choices()).map((choice) => goalAutomationKey(choice.ref)));
    const missing = draft.automations.find((link) => !known.has(goalAutomationKey(link.ref))
      && prior?.automations.some((one) => goalAutomationKey(one.ref) === goalAutomationKey(link.ref)) !== true);
    if (missing !== undefined) refuse('An automation you chose is not here any more. Choose again.');
    const chosen = (draft.work?.uses.packs ?? []).filter((pack) => prior?.work?.uses.packs.includes(pack) !== true);
    if (chosen.length > 0) {
      const packs = new Set((await deps.packs()).map((choice) => choice.pack));
      if (chosen.some((pack) => !packs.has(pack))) refuse('A pack you chose is not here any more. Choose again.');
    }
    if (draft.work?.uses.kinds.includes('web') === true && prior?.work?.uses.kinds.includes('web') !== true && await deps.work.web() === undefined) {
      refuse('Nothing here can search the web yet. Add a web search pack first.');
    }
  };
  const checkDay = (target_on: string): void => {
    if (goalDaysLeft(target_on, now(), deps.timeZone()) === 0) refuse('That day has passed. Set a later one.');
  };

  /** The number read once before a goal starts from it, or goes on with another: a goal without one has nothing to be
   *  measured by (G2), and one already there has nothing left to do. */
  const firstReading = async (goal: Pick<Goal, 'number' | 'target' | 'target_on'>, value: number | undefined): Promise<GoalReading | undefined> => {
    if (goal.number.kind === 'owner' && goal.number.answer === 'yes_no') return undefined;
    if (goal.number.kind === 'owner' && value === undefined) return refuse('Say what the number is today, so there is something to compare with.');
    const reading: GoalReading = goal.number.kind === 'owner' ? { at: now(), state: 'read', value: value!, by: 'owner' }
      : await readNumber(goal.number, goal.target_on);
    if (reading.state !== 'read') return refuse(`Its number cannot be read yet, so the goal cannot start. ${reading.why}`);
    if (goalTargetMet(goal.target, reading.value)) return refuse(`It is there already: ${goalAmountText(reading.value, reading.unit)}.${notCounted(reading)} Set another target.`);
    return reading;
  };

  return {
    /** Every goal that is not over, then those that are, each group the latest changed first. */
    list: async (): Promise<GoalSummary[]> => {
      const facts = await deps.facts.now();
      // One that cannot be read costs only itself; while Recued is locked, none can.
      const goals = deps.store.states().flatMap(({ goal_id }) => {
        try { return [have(goal_id)]; } catch (error) {
          if (error instanceof RpcError && error.code === 'server_locked') throw error;
          unsaid('a goal could not be read', goal_id)(error);
          return [];
        }
      });
      const all = await Promise.all(goals.map(async (goal) => (goal.state === 'running'
        ? summaryOf(goal, deps.store.readings(goal.goal_id, sinceOf(goal)), await showLinks(facts, goal), facts.own(goal.goal_id))
        : summaryOf(goal, deps.store.readings(goal.goal_id, sinceOf(goal)), [], []))));
      return all.sort((a, b) => Number(a.goal.state === 'ended') - Number(b.goal.state === 'ended'));
    },
    page: async (goal_id: string): Promise<GoalPage> => {
      const goal = have(goal_id); const facts = await deps.facts.now();
      const automations = await showLinks(facts, goal); const working = work.standing(goal);
      const readings = deps.store.readings(goal_id, sinceOf(goal));
      const runs = deps.store.runEnds(goal_id);
      const watch = deps.store.watchOf(goal_id);
      const own = goal.state === 'running' ? facts.own(goal_id) : [];
      const summary = summaryOf(goal, readings, automations, own); const uses = goal.work?.uses;
      return {
        ...summary, readings, trail: deps.store.trail(goal_id, GOAL_TRAIL_PAGE),
        automations: automations.map((one): GoalAutomationStanding => {
          const ran = runs.get(one.key); const also = goalsWith(one.key).flatMap((other) => (other.goal_id === goal_id ? [] : [other.words]));
          return {
            key: one.key, on: one.on, stuck: one.stuck.map((stuck) => stuck.text),
            ...(one.name !== undefined ? { name: one.name } : {}), ...(one.stopped !== undefined ? { stopped: one.stopped } : {}),
            ...(one.failing !== undefined ? { failing: one.failing } : {}),
            ...(ran !== undefined ? { runs: ran } : {}), ...(one.cases !== undefined ? { cases: one.cases } : {}), ...(also.length > 0 ? { also_serves: also } : {}),
          };
        }),
        waits: [...automations.flatMap((one) => one.waiting.map((wait) => ({ ask_id: wait.ask_id, automation: one.key, text: wait.text, since: wait.since }))),
          ...own.map((wait) => ({ ask_id: wait.ask_id, text: wait.text, since: wait.since }))].sort((a, b) => a.since - b.since),
        moments: (watch?.turns ?? []).filter((turn) => turn.at > now() - GOAL_MOMENTS_DAYS * DAY).length,
        ...(watch !== undefined ? { looked_at: watch.looked_at } : {}), ...(working !== undefined ? { work: working } : {}),
        ...(uses !== undefined ? { reads: [...uses.kinds.map((kind) => GOAL_USE_WORDS[kind]), ...await deps.packNames(uses.packs)] } : {}),
      };
    },
    /** The trail's entries before one of them, for "Show older". */
    trail: (goal_id: string, before: string): GoalEntry[] => { have(goal_id); return deps.store.trail(goal_id, GOAL_TRAIL_PAGE, before); },
    choices: async (): Promise<GoalChoices> => {
      const models = deps.models(); const web = await deps.work.web();
      return { numbers: await deps.numbers.list(), automations: await deps.facts.choices(), packs: await deps.packs(), ...(web !== undefined ? { web: true as const } : {}), ...(models !== undefined ? { models } : {}) };
    },
    /** Read a number once, for the form: what it is today, before the owner starts from it. */
    tryNumber: (raw: { readonly number: unknown; readonly target_on: string }): Promise<GoalReading> => inTurn('try', async () => {
      const number = parseGoalNumber(raw.number);
      if ('error' in number) return refuse(number.error);
      return number.value.kind === 'recipe' ? readNumber(number.value, raw.target_on) : refuse('Only you can give this number.');
    }),

    /** Every refusal that keeping and starting this new goal would meet, with its number as it is today and nothing kept:
     *  what a goal drafted in Chat passes before its owner is asked (slice 2). */
    check: (raw: unknown, value?: number): Promise<{ readonly draft: GoalDraft; readonly reading?: GoalReading }> => inTurn('try', async () => {
      const parsed = parseGoalDraft(raw);
      if ('error' in parsed) return refuse(parsed.error);
      await checkChosen(parsed.value, undefined);
      checkDay(parsed.value.target_on);
      const reading = await firstReading(parsed.value, value);
      return { draft: parsed.value, ...(reading !== undefined ? { reading } : {}) };
    }),

    /** Keep what the owner set: a new goal (`revision` null, under an id its page made, so a save sent twice makes one
     *  goal), or a change to one. A running goal measured another way starts its pace again, from a fresh reading. */
    save: (input: { readonly goal_id: string; readonly revision: number | null; readonly draft: unknown; readonly value?: number }): Promise<Goal> =>
      inTurn(input.goal_id, async () => {
        const parsed = parseGoalDraft(input.draft);
        if ('error' in parsed) return refuse(parsed.error);
        const draft = parsed.value; const prior = deps.store.get(input.goal_id);
        if (prior === undefined && input.revision !== null) return have(input.goal_id);
        if (prior !== undefined && prior.revision !== input.revision) {
          return input.revision === null && prior.revision === 1 && same(draftOf(prior), draft) ? prior : conflict();
        }
        await checkChosen(draft, prior);
        const measured = prior?.state === 'running' && (!same(prior.number, draft.number) || !same(prior.target, draft.target) || prior.target_on !== draft.target_on);
        if (measured) checkDay(draft.target_on);
        const reading = measured ? await firstReading(draft, input.value) : undefined;
        const at = reading?.at ?? now();
        const { work: _work, paused, ...kept } = prior ?? { goal_id: input.goal_id, state: 'draft' as const, created_at: at, work: undefined, paused: undefined };
        const goal: Goal = {
          ...kept, ...draft, automations: linksOf(draft, prior, at), updated_at: at, revision: (prior?.revision ?? 0) + 1,
          ...(measured ? { paced_from: at } : {}), ...(paused !== undefined && draft.work !== undefined ? { paused } : {}),
        };
        const lines: GoalLine[] = prior === undefined ? [{ kind: 'set', text: 'You set this goal.' }] : await changeLines(prior, goal);
        // What could not come by the old day, or toward another target, is no news of this one.
        deps.store.save(goal, prior?.revision ?? null, { at, lines, ...(reading !== undefined ? { reading } : {}),
          ...(measured ? { work: { state: withoutReach(deps.store.workOf(goal.goal_id)) } } : {}) });
        deps.changed(goal.goal_id);
        if (prior !== undefined && !same(prior.number, goal.number)) await closeQuestion(goal.goal_id);
        if (prior?.work !== undefined && goal.work === undefined) await work.over(goal.goal_id, deps.store.acts(goal.goal_id, 'waiting'));
        if (goal.state === 'running') {
          const replans = prior === undefined || !same(plannedFrom(draftOf(prior)), plannedFrom(draft));
          await lookAt(goal.goal_id, replans ? { changed: true } : {}).catch(unsaid('a goal could not be looked at', goal.goal_id));
          // More turns, or another model, may be all it waited for.
          work.go();
        }
        return have(goal.goal_id);
      }),
    /** Start it, or start one that ended again: from its number as it is now. `told`: what its owner said of it in Chat, in
     *  its record before its first turn reads that.
     *  ⛔ LIVE, 2026-12-28: a goal whose date had passed was given a later one, and began without anything its owner had told it.
     *  What they said, and what they said no to, holds on. */
    start: (goal_id: string, revision: number, value?: number, told?: string): Promise<Goal> => inTurn(goal_id, async () => {
      const prior = have(goal_id);
      if (prior.revision !== revision || prior.state === 'running') return conflict();
      checkDay(prior.target_on);
      const said = told === undefined ? undefined : toldAs(told, prior.work !== undefined);
      const reading = await firstReading(prior, value);
      const at = reading?.at ?? now();
      const { ended_at: _at, ended_why: _why, paused: _paused, ...rest } = prior;
      const { chat_session_id, refused, told: before = [] } = deps.store.workOf(goal_id);
      const holds = [...before, ...(said !== undefined ? [{ at, text: said }] : [])].slice(-GOAL_TOLD_KEPT);
      const goal: Goal = { ...rest, state: 'running', started_at: at, paced_from: at, updated_at: at, revision: prior.revision + 1 };
      const from = reading?.state === 'read' ? ` ${goalAmountText(reading.value, reading.unit)} on ${day(at)}, to ${goalAmountText(goal.target.value, reading.unit)} by ${goalDateText(goal.target_on)}.${notCounted(reading)}` : '';
      deps.store.save(goal, prior.revision, {
        at, watch: null, lines: [{ kind: 'started', text: `You started it.${from}` }, ...(said !== undefined ? [goalToldLine(said, true)] : [])], ...(reading !== undefined ? { reading } : {}),
        work: { state: { ...GOAL_WORK_BEGUN, ...(chat_session_id !== undefined ? { chat_session_id } : {}), ...(refused !== undefined ? { refused } : {}), ...(holds.length > 0 ? { told: holds } : {}) } },
      });
      deps.changed(goal_id);
      await lookAt(goal_id).catch(unsaid('a goal could not be looked at', goal_id));
      return have(goal_id);
    }),
    /** The owner ends it. Its automations go on as they are (G6). */
    end: async (goal_id: string, revision: number): Promise<Goal> => {
      const prior = have(goal_id);
      if (prior.state !== 'running' || prior.revision !== revision) return conflict();
      const at = now();
      const standing = standingOf(prior, deps.store.readings(goal_id, sinceOf(prior)), at);
      const goal: Goal = { ...prior, state: 'ended', ended_at: at, ended_why: 'owner', updated_at: at, revision: revision + 1 };
      deps.store.save(goal, revision, { at, lines: [{ kind: 'ended', text: goalEndText(prior, standing, 'owner') }] });
      deps.changed(goal_id);
      await closeQuestion(goal_id);
      await work.over(goal_id, deps.store.acts(goal_id, 'waiting'));
      return goal;
    },
    /** The owner pauses its own work, or lets it go on (§5.9). Its looks and its automations go on either way. */
    pause: (goal_id: string, revision: number, paused: boolean): Promise<Goal> => inTurn(goal_id, async () => {
      const prior = have(goal_id);
      if (prior.state !== 'running' || prior.work === undefined || prior.revision !== revision) return conflict();
      if ((prior.paused !== undefined) === paused) return prior;
      const at = now(); const { paused: _paused, ...rest } = prior;
      const goal: Goal = { ...rest, ...(paused ? { paused: { at, by: 'owner' as const } } : {}), updated_at: at, revision: revision + 1 };
      deps.store.save(goal, revision, { at, lines: [{ kind: 'paused', text: paused ? 'You paused its work. Its automations go on.' : 'You let it work again.' }] });
      deps.changed(goal_id);
      await work.paused(goal);
      return goal;
    }),
    /** One its suggestion switched on, now that the goal is over: its owner keeps it, or switches it off (G6, §5.12). */
    keepAutomation: (goal_id: string, automation: string, keep: boolean): Promise<void> => inTurn(goal_id, async () => {
      const prior = have(goal_id); const link = prior.automations.find((one) => goalAutomationKey(one.ref) === automation);
      if (prior.state !== 'ended' || link?.switched_on_by_goal !== true) return conflict();
      const name = (await (await deps.facts.now()).of(link)).name;
      if (!keep) await deps.switchOff(link.ref);
      const at = now(); const { switched_on_by_goal: _flag, ...rest } = link; const now_ = have(goal_id);
      deps.store.save({ ...now_, automations: now_.automations.map((one) => (goalAutomationKey(one.ref) === automation ? rest : one)), updated_at: at, revision: now_.revision + 1 }, now_.revision,
        { at, lines: [{ kind: 'changed', automation, text: `You ${keep ? 'kept' : 'switched off'} “${name ?? 'an automation that was deleted'}”${keep ? ' on' : ''}.` }] });
      deps.changed(goal_id);
    }),
    /** The owner's answer to whether it goes on today, past its AI turns: from its page, or from the question itself, which
     *  names the day it was asked. */
    goOn: async (goal_id: string, yes: boolean, asked?: string): Promise<void> => {
      have(goal_id);
      work.goOn(goal_id, asked, yes);
      await deps.work.question.close(goal_id).catch(unsaid('a goal\'s question could not be closed', goal_id));
    },
    /** What only its owner knows, told on its page or passed on by Chat: kept in its record, and read by a turn that
     *  starts for it. `call`: Chat's, which tells it once however often it runs. */
    tell: (goal_id: string, text: string, call?: string): Promise<void> => inTurn(goal_id, async () => { work.told(goal_id, toTell(goal_id, text), call); }),
    /** What `tell` would keep, or its refusal, asked before the owner is. */
    toTell,
    /** The owner deletes something it made for them. */
    removeResult: (goal_id: string, result_id: string): boolean => {
      have(goal_id);
      const removed = deps.store.removeResult(goal_id, result_id);
      if (removed) deps.changed(goal_id);
      return removed;
    },
    remove: async (goal_id: string): Promise<boolean> => {
      // What it asked and its Chat are read before they are gone: neither outlives it.
      const acts = deps.unlocked() ? deps.store.acts(goal_id, 'waiting') : []; const chat = deps.unlocked() ? deps.store.workOf(goal_id).chat_session_id : undefined;
      const removed = deps.store.remove(goal_id); looked.delete(goal_id); began.delete(goal_id);
      if (!removed) return false;
      deps.changed(goal_id);
      await closeQuestion(goal_id);
      await work.over(goal_id, acts);
      if (chat !== undefined) await deps.forgetChat(chat).catch(unsaid('a deleted goal\'s Chat could not be deleted', goal_id));
      return true;
    },
    /** The owner's answer, from its page or from the question itself. */
    answer: (goal_id: string, value: number): Promise<void> => inTurn(goal_id, async () => {
      const goal = have(goal_id);
      if (goal.state !== 'running' || goal.number.kind !== 'owner') return refuse('This goal is not waiting for a number of yours.');
      if (goal.number.answer === 'yes_no' && value !== 0 && value !== 1) return refuse('Answer yes or no.');
      await lookAt(goal_id, { answer: value });
    }),

    /** The hourly look at every running goal, one after another. Called every minute, so the hour starts when a server
     *  does, or when it is unlocked. */
    tick: async (): Promise<void> => {
      if (closed || !deps.unlocked()) return;
      await work.tick();
      for (const { goal_id, state } of deps.store.states()) {
        if (state === 'running' && now() - (looked.get(goal_id) ?? -Infinity) >= LOOK_EVERY_MS) await lookQuietly(goal_id);
      }
    },
    /** Its own work, for the host that runs its turns and its tools. */
    work,
    /** Nothing else looks at or changes the goal meanwhile. */
    alone: inTurn,
    goalsWith, tellChanged: deps.changed,
    /** What waits in its automations now, for a turn that is about to ask for something (§5.11). */
    waitsOf: async (goal_id: string): Promise<{ readonly name: string; readonly text: string; readonly targets?: readonly string[] }[]> => {
      const goal = have(goal_id);
      return (await readLinks(await deps.facts.now(), goal)).flatMap((one) => one.waiting.map((wait) => ({
        name: one.name ?? 'An automation', text: wait.text, ...(wait.targets !== undefined ? { targets: wait.targets } : {}) })));
    },
    /** What it asked for has run after its owner's yes, or could not: why is kept with it, and the goal looks soon. */
    callEnded: (goal_id: string, run_id: string, how: { readonly ended?: GoalActKept['ended']; readonly why?: string }): void => {
      if (closed || !deps.unlocked()) return;
      const act = ownAct(goal_id, (one) => one.ref === run_id);
      if (act === undefined) return;
      if (how.ended !== undefined) deps.store.worked(goal_id, { at: now(), acts: [{ ...act, ended: how.ended, ...(how.why !== undefined ? { note: how.why } : {}) }] });
      lookSoon(goal_id);
    },
    /** An email came in: whoever it answers looks now, not within the hour. A mailbox can bring hundreds at once, so they are
     *  looked through together. */
    mailCame: (): void => {
      if (closed || mailSoon !== undefined) return;
      mailSoon = setTimeout(() => {
        mailSoon = undefined;
        if (closed || !deps.unlocked()) return;
        for (const { goal_id, state } of deps.store.states()) {
          if (state !== 'running') continue;
          try { if (answersBack(have(goal_id)).acts.length > 0) void lookQuietly(goal_id); } catch (error) { unsaid('a goal\'s mail could not be looked through', goal_id)(error); }
        }
      }, soonMs);
      mailSoon.unref?.();
    },
    /** A pack's records changed, whoever changed them: the goals whose number is read from them look soon, and read it
     *  again. A payment the owner writes down is no run of an automation. One that no look has seen since the server
     *  started finds out at its first. */
    recordsChanged: (pack: string): void => {
      for (const [goal_id, packs] of readFrom) {
        if (packs.includes(pack)) lookChanged(goal_id);
      }
    },
    /** One of the owner's tasks was changed or taken off their list: the goal that gave it looks soon. ⛔ LIVE, 2026-12-24: one
     *  they had ticked off stood on its page as still to do for an hour. */
    taskChanged: (task_id: string): void => {
      if (closed || !deps.unlocked()) return;
      for (const { goal_id, state } of deps.store.states()) {
        if (state === 'running' && deps.store.acts(goal_id, 'waiting').some((act) => act.ref === task_id)) lookChanged(goal_id);
      }
    },
    /** Whether an email the owner got came back to one that such a goal sent: it answers it then, and nobody else does (§5.4). */
    handlesMail: (ref: { readonly slug: string; readonly record_id: string; readonly received_at?: number }): boolean => writing()
      // A mailbox read for the first time brings years of mail: what came before a goal began answers nothing of it.
      .filter(({ started_at }) => ref.received_at === undefined || started_at === undefined || ref.received_at >= started_at)
      .some(({ goal_id }) => goalSentEmails(deps.store.acts(goal_id), now()).some((sent) => deps.answers(sent, ref))),
    /** Whether there is such a goal at all. */
    writesMail: (): boolean => writing().length > 0,
    /** A run of one of the owner's automations ended: counted for the goals it serves, and a failure looked at soon. */
    runEnded: (automation: string, failed: boolean, at: number): void => {
      const goals = deps.store.runEnded(automation, failed, at);
      if (failed) for (const goal_id of goals) lookSoon(goal_id);
    },
    servedBy,
    /** Whether any goal runs: without one, nobody follows what waits. */
    anyRunning: (): boolean => !closed && deps.unlocked() && deps.store.states().some(({ state }) => state === 'running'),
    /** A step began to wait for the owner: the goals it serves keep it until they look, so an answer before that look
     *  counts like any other. */
    askRaised: (step: GoalWaitNow): void => {
      const own = goalOfOwnKey(step.automation);
      if (own !== undefined) {
        const act = ownAct(own, (one) => one.ref === step.id);
        if (act !== undefined && act.ask_id !== step.ask_id) deps.store.worked(own, { at: now(), acts: [{ ...act, ask_id: step.ask_id }] });
        return;
      }
      for (const { goal_id } of servedBy(step.automation, step.playbook)) {
        began.set(goal_id, (began.get(goal_id) ?? new Map<string, GoalWaitNow>()).set(step.ask_id, step));
      }
    },
    /** An approval was answered or closed: the goals whose step it held look again. */
    askClosed: (ask_id: string): void => {
      if (closed || !deps.unlocked()) return;
      for (const { goal_id, state } of deps.store.states()) {
        if (state !== 'running') continue;
        const seen = Object.values(deps.store.watchOf(goal_id)?.automations ?? {});
        if (began.get(goal_id)?.has(ask_id) === true || seen.some((one) => Object.values(one.waiting).some((wait) => wait.ask_id === ask_id))
          || ownAct(goal_id, (act) => act.ask_id === ask_id) !== undefined) lookSoon(goal_id);
      }
    },
    /** Stops the looks and waits for the ones on their way. */
    dispose: async (): Promise<void> => {
      closed = true;
      work.dispose();
      for (const timer of [...[...soon.values()].map((set) => set.timer), mailSoon]) clearTimeout(timer);
      soon.clear();
      await Promise.all(turns.values());
    },
  };
};
export type GoalService = ReturnType<typeof createGoalService>;
