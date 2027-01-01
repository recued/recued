/** D-419 — a goal: an outcome by a date that several of the owner's automations serve (D-419 §5).
 *
 *  The server reads the goal's number, looks every hour at what its automations did, and says whether it is on track,
 *  with no AI. The work a goal does of its own, when its owner lets it, is `goal-work.ts`.
 *
 *  ⛔ The number is never the goal's AI's (§5.2, G2): a recipe that only reads gives it, the owner does, or Recued counts
 *  the emails of one kind that others wrote (D-444). */

import { isAiAutomationPlaybookId, type AiAutomationPlaybookId } from './ai-automation-playbook.js';
import { isAssetDate } from './assets.js';
import { parseGoalMailNumber, type GoalMailChoices, type GoalMailNumber } from './goal-mail.js';
import type { GoalUses } from './goal-source.js';
import type { MailFactEmailRef } from './mail-facts.js';
import { GOAL_WHY_MAX, parseGoalWork, type GoalPackChoice, type GoalPointer, type GoalWork, type GoalWorkStanding } from './goal-work.js';
import type { PromptModelOptions } from './prompt-schedule.js';

export const GOAL_WORDS_MAX = 240;
export const GOAL_QUESTION_MAX = 240;
/** The most automations one goal follows. */
export const GOAL_AUTOMATIONS_MAX = 40;
/** The most settings its number's recipe is given, and the longest one. */
export const GOAL_CONFIG_KEYS_MAX = 40;
export const GOAL_CONFIG_TEXT_MAX = 2_000;

/** An automation of a goal, by what it is switched on as (§5.1: a dish, an AI automation included, or a scheduled
 *  prompt; private checks and watchers later). */
export type GoalAutomationRef =
  | { readonly kind: 'dish'; readonly dish_id: string }
  | { readonly kind: 'prompt'; readonly schedule_id: string };

/** One automation, one key: what a goal's links, trail and waiting approvals name it by. */
export const goalAutomationKey = (ref: GoalAutomationRef): string =>
  ref.kind === 'dish' ? `dish:${ref.dish_id}` : `prompt:${ref.schedule_id}`;

/** Which of its work counts for the goal (§5.1): all of it, or one kind of an AI automation's cases. A mailbox's
 *  automation can both answer customers and remind clients about invoices, and only the second serves getting paid. */
export type GoalCounts =
  | { readonly kind: 'all' }
  | { readonly kind: 'cases'; readonly playbook: AiAutomationPlaybookId };

export interface GoalAutomationDraft {
  readonly ref: GoalAutomationRef;
  readonly counts: GoalCounts;
  /** Why it serves the goal, in the owner's words. */
  readonly why?: string;
  /** What it finds starts the goal's own work (§5.13), for one that runs about once a day. Absent, the goal reads it the next time it
   *  works. Nothing starts from one that Recued's AI works: a mailbox's can finish a hundred times a day. */
  readonly wakes?: true;
}
export interface GoalAutomationLink extends GoalAutomationDraft {
  readonly since: number;
  /** The goal suggested switching it on and its owner said yes (§5.12). At the goal's end its page asks whether it stays
   *  (G6), until they say so or it is switched off. */
  readonly switched_on_by_goal?: true;
}
/** What the owner set of an automation, without what the server keeps beside it. */
export const goalAutomationDraftOf = ({ ref, counts, why, wakes }: GoalAutomationLink): GoalAutomationDraft =>
  ({ ref, counts, ...(why !== undefined ? { why } : {}), ...(wakes === true ? { wakes } : {}) });

export type GoalConfigValue = string | number | boolean;

/** What the goal is measured by. A recipe names one of its `output.measures` by label; the owner answers a question
 *  with a number, or with yes or no, on the days they choose (ISO weekdays, Monday 1 to Sunday 7); and emails of one kind
 *  are counted, or one value of theirs added up. */
export type GoalNumber =
  | GoalMailNumber
  | { readonly kind: 'recipe'; readonly recipe_id: string; readonly measure: string;
      readonly config: Readonly<Record<string, GoalConfigValue>> }
  | { readonly kind: 'owner'; readonly question: string; readonly answer: 'number' | 'yes_no'; readonly ask_on: readonly number[] };

/** A setting of a number's recipe, for the form that sets a goal. */
export interface GoalNumberSetting {
  readonly key: string;
  readonly label: string;
  readonly type: 'text' | 'number' | 'boolean' | 'date';
  readonly help?: string;
  readonly default?: GoalConfigValue;
  readonly options?: readonly string[];
  readonly required?: true;
}
/** A number the owner's recipes can give a goal: one of a recipe's `output.measures`. */
export interface GoalNumberOption {
  readonly recipe_id: string;
  readonly name: string;
  readonly measure: string;
  /** It counts up to a day, and that day is the goal's own. */
  readonly takes_date: boolean;
  readonly settings: readonly GoalNumberSetting[];
  /** What its recipe reads: what a goal measured by it starts out being let use (G4). */
  readonly uses?: GoalUses;
}

/** Where the number has to get to, and from which side: "down" is reached at or under `value`, "up" at or over it. A
 *  yes or no is a 1 or a 0, reached at 1. */
export interface GoalTarget {
  readonly value: number;
  readonly way: 'up' | 'down';
}

/** What the owner sets (§5.3). */
export interface GoalDraft {
  /** What they want, in their words. */
  readonly words: string;
  readonly number: GoalNumber;
  readonly target: GoalTarget;
  /** The day it has to be reached by, a day of the owner's: the goal has all of it. */
  readonly target_on: string;
  readonly automations: readonly GoalAutomationDraft[];
  /** The work it does of its own. Absent: it only watches (`goal-work.ts`). */
  readonly work?: GoalWork;
}

/** D-419 §5.10. Only for the paired owner's pages. A suggestion fills the form, never starts a goal.
 * Today receives only the work the owner can act on, separate from the AI's morning inputs. */
export interface GoalIdea {
  readonly kind: 'documents' | 'quotes';
  readonly reason: string;
  readonly words: string;
  readonly number: Extract<GoalNumber, { kind: 'recipe' }>;
  readonly target: GoalTarget;
  readonly target_on: string;
}
export type GoalAction = {
  readonly id: string;
  readonly incarnation: string;
  readonly label: string;
  readonly detail: string;
} & ({ readonly kind: 'review' | 'quote' } | {
  readonly kind: 'remind';
  readonly recipient: string;
  /** Still missing, in the order the email uses. */
  readonly documents: readonly string[];
});
export interface GoalOpportunities {
  readonly ideas: readonly GoalIdea[];
  readonly actions: readonly GoalAction[];
}

export const GOAL_STATES = ['draft', 'running', 'ended'] as const;
export type GoalState = typeof GOAL_STATES[number];

/** Why a goal ended (§5.3): its number got there, its date passed, or the owner stopped it. */
export const GOAL_ENDED_WHYS = ['reached', 'date', 'owner'] as const;
export type GoalEndedWhy = typeof GOAL_ENDED_WHYS[number];

export interface Goal extends Omit<GoalDraft, 'automations'> {
  readonly goal_id: string;
  readonly state: GoalState;
  readonly automations: readonly GoalAutomationLink[];
  readonly created_at: number;
  readonly updated_at: number;
  /** When the owner started it, and when they last changed what it is measured by, its target or its date: the pace is
   *  read from the first reading since. */
  readonly started_at?: number;
  readonly paced_from?: number;
  readonly ended_at?: number;
  readonly ended_why?: GoalEndedWhy;
  /** The last day it had when it ended, once its owner has set another and until it starts again. */
  readonly ended_target_on?: string;
  /** Its own work is paused, by its owner or because its turns kept failing (§5.9). Its looks go on. */
  readonly paused?: { readonly at: number; readonly by: 'owner' | 'failures' };
  /** One more with each change, so a change made from an old page is refused, not saved over a newer one. */
  readonly revision: number;
}

/** One read of the number (§5.2). A read that failed or was incomplete is kept as that: never a zero, never a reason
 *  to call the goal reached. */
export type GoalReading =
  | { readonly at: number; readonly state: 'read'; readonly value: number; readonly unit?: string; readonly by: GoalNumber['kind'];
      /** What the number leaves out, as a sentence. */
      readonly not_counted?: string; readonly run_id?: string }
  | { readonly at: number; readonly state: 'incomplete' | 'failed'; readonly why: string; readonly by: 'recipe' | 'mail';
      readonly run_id?: string };

/** Where a goal stands: the server's arithmetic, from its readings, its target and its date (§5.2).
 *  - `unread`: no complete reading yet;
 *  - `open`: a yes or no that is not a yes yet, which has no pace to read;
 *  - `early`: too soon since the start to tell;
 *  - `over`: its date has passed, and its number did not get there. */
export const GOAL_STANDINGS = ['unread', 'open', 'early', 'on_track', 'behind', 'reached', 'over'] as const;
export type GoalStandingKind = typeof GOAL_STANDINGS[number];
export interface GoalStanding {
  readonly kind: GoalStandingKind;
  /** The latest complete reading. */
  readonly now?: { readonly value: number; readonly unit?: string; readonly not_counted?: string; readonly at: number };
  /** The first complete reading: where the pace is read from. */
  readonly from?: { readonly value: number; readonly at: number };
  /** Where an even pace from the first reading to the target, or to `at_best`, had it as the day of `now` began: what `kind` is judged by. */
  readonly expected?: number;
  /** Whole days left, today counted; 0 once its date has passed. */
  readonly days_left: number;
  /** How near it can still come, where that is not all the way. */
  readonly at_best?: GoalAtBest;
}
/** How near a goal that runs can still come by its last day. Its AI says what cannot come in time any more, and why; the
 *  server adds it up. ⛔ LIVE, 2026-12-24: the AI knew each time who could not pay, and took the sum the wrong way round. */
export interface GoalAtBest {
  /** The nearest to its target. Absent for a yes or no, which then cannot be a yes in time. */
  readonly value?: number;
  /** What stands in the way, each a sentence of the AI's, the largest amount first. */
  readonly why: readonly string[];
}

/** Whether the owner answers it with yes or no: it has no amount to show and no pace. */
export const isYesNoGoal = (goal: Pick<Goal, 'number'>): boolean => goal.number.kind === 'owner' && goal.number.answer === 'yes_no';

/** Where a goal that runs stands, in the word or two its page and the owner's Chat both say. */
export const goalStandingLabel = (goal: Pick<Goal, 'number'>, { kind, at_best }: Pick<GoalStanding, 'kind' | 'at_best'>): string => {
  if (kind === 'reached') return 'Reached';
  if (kind === 'over') return 'Date passed';
  if (at_best !== undefined) return isYesNoGoal(goal) ? 'Can\'t be reached in time' : 'Can\'t be fully reached';
  if (isYesNoGoal(goal)) return 'Not yet';
  return kind === 'early' ? 'Just started' : kind === 'on_track' ? 'On track' : kind === 'behind' ? 'Behind' : 'No number yet';
};

/** How many of the reasons are said at once. */
const AT_BEST_WHYS_SAID = 3;
/** How near it can still come, for its page, its trail and the owner's phone: "At best it comes down to 800 EUR by 31 January,
 *  not to 0 EUR. Bolt agreed to pay on 15 February." `by`: its last day, as each of these writes one. */
export const goalAtBestText = (goal: Pick<Goal, 'number' | 'target'>, { now, at_best }: Pick<GoalStanding, 'now' | 'at_best'>, by: string): string => {
  if (at_best === undefined) return '';
  const amount = (value: number): string => goalAmountText(value, now?.unit);
  const more = at_best.why.length - AT_BEST_WHYS_SAID;
  return [at_best.value === undefined ? `It can't be a yes by ${by}.`
    : `At best it ${goal.target.way === 'down' ? 'comes down' : 'gets'} to ${amount(at_best.value)} by ${by}, not to ${amount(goal.target.value)}.`,
  ...at_best.why.slice(0, AT_BEST_WHYS_SAID).map((why) => (/[.!?…]$/u.test(why) ? why : `${why}.`)),
  ...(more > 0 ? [`And ${String(more)} more.`] : [])].join(' ');
};

/** Why a goal's turn starts (§5.5). A look finds the first ten, and a goal that only watches counts them. The others are
 *  the work's own: the last turn named a next piece, its owner told it something, did a task it gave them or let it go on,
 *  Recued stopped in the middle of its last turn, an email it sent was answered or did not arrive, its number came nearer
 *  by what it had said cannot come in time, or what its owner let start it came: an email of a kind they named, or something one
 *  of its automations found. */
export const GOAL_TURN_REASONS = ['started', 'failing', 'stuck', 'switched_off', 'behind', 'caught_up', 'moved', 'answered', 'changed', 'check',
  'went_on', 'looked_up', 'told', 'task_done', 'let_go_on', 'interrupted', 'replied', 'returned', 'came_after_all', 'email', 'found'] as const;
export type GoalTurnReason = typeof GOAL_TURN_REASONS[number];
/** Each as its owner reads it, in the goal's Chat and on its page. */
const TURN_REASON_WORDS: Readonly<Record<GoalTurnReason, string>> = {
  started: 'you started it',
  failing: 'one of its automations started to fail',
  stuck: 'work got stuck in one of its automations',
  switched_off: 'one of its automations was switched off or deleted',
  behind: 'it fell behind an even pace',
  caught_up: 'it caught up with an even pace',
  moved: 'its number changed while it still asked you something',
  answered: 'you answered something it waited for',
  changed: 'you changed it',
  check: 'it was time to look again',
  went_on: 'its last turn had more to do',
  looked_up: 'what it asked the web was looked up',
  told: 'you told it something',
  task_done: 'a task it gave you is done, or off your list',
  let_go_on: 'you let it go on',
  interrupted: 'its last turn was cut short',
  replied: 'somebody answered an email it sent',
  returned: 'an email it sent did not arrive',
  came_after_all: 'its number moved by as much as it had said could not come in time',
  email: 'an email came in that you let wake it',
  found: 'one of its automations found something',
};
/** Why a turn started: "you changed it; it was time to look again". */
export const goalTurnWhyWords = (why: readonly GoalTurnReason[]): string => why.map((reason) => TURN_REASON_WORDS[reason]).join('; ');

export const GOAL_ENTRY_KINDS = ['set', 'started', 'changed', 'number', 'standing', 'automation', 'approval', 'check', 'date', 'ended',
  'result', 'task', 'turn', 'quota', 'paused', 'told', 'reply', 'email'] as const;
export type GoalEntryKind = typeof GOAL_ENTRY_KINDS[number];
/** One line of a goal's trail, in words the server writes for the owner. */
export interface GoalEntry {
  readonly entry_id: string;
  readonly at: number;
  readonly kind: GoalEntryKind;
  readonly text: string;
  /** The automation it is about ({@link goalAutomationKey}). */
  readonly automation?: string;
  readonly would_start?: GoalTurnReason;
  /** The email it is about, and what it was read to. */
  readonly email?: MailFactEmailRef & { readonly thing_id: string };
  /** The line a turn ends with: why it started, the pointer it left, and the turn in the goal's own Chat. */
  readonly turn?: { readonly why: readonly GoalTurnReason[]; readonly pointer?: GoalPointer; readonly turn_id?: string };
}

/** A step of one of its automations, or of its own work, that waits for the owner, as its page lists it: an approval of
 *  the app's, answered where every approval is (§5.11: the goal never answers one). */
export interface GoalWaiting {
  readonly ask_id: string;
  /** Whose step it is ({@link goalAutomationKey}); absent when it is the goal's own. */
  readonly automation?: string;
  readonly text: string;
  readonly since: number;
}

/** One of its automations as it is now (§5.10). */
export interface GoalAutomationStanding {
  readonly key: string;
  /** Its name as the app writes it; absent once it was deleted. */
  readonly name?: string;
  readonly on: boolean;
  /** Why it is off, when it was not the owner who switched it off. */
  readonly stopped?: string;
  /** Why its latest runs failed. */
  readonly failing?: string;
  readonly stuck: readonly string[];
  /** Its runs that ended since it was linked. */
  readonly runs?: { readonly ended: number; readonly failed: number; readonly last_at?: number };
  /** An AI automation's cases that count: how many are open, and when one last moved. */
  readonly cases?: { readonly open: number; readonly last_at?: number };
  /** The owner's other goals it serves, by their words. */
  readonly also_serves?: readonly string[];
}

/** A goal in the list at the top of the Automation page. */
export interface GoalSummary {
  readonly goal: Goal;
  readonly standing: GoalStanding;
  /** The latest try to read its number, when that one gave none. */
  readonly unread?: Extract<GoalReading, { state: 'incomplete' | 'failed' }>;
  /** What waits for the owner in its automations, as the last look saw it. */
  readonly waiting: { readonly count: number; readonly since?: number };
  /** Since which day its question waits for the owner's answer. */
  readonly answer_due?: string;
}

/** What starting a goal again can mean when its number counts from a first day (§5.14): more time for the same goal, or a new
 *  period from nothing. Nothing in the goal says which, so its owner does. */
export interface GoalAgain {
  /** The day it has counted from. Absent when what came since then is its target already: no goal starts there. */
  readonly go_on_from?: string;
  /** The day a new count begins: the one after its last day, or today while that is still to come. */
  readonly anew_from: string;
}

/** One thing its number counts, by the emails about it: since when, and how much where a value is added up. ⛔ Nothing of what
 *  they say: it stays once the emails are deleted. */
export interface GoalCountedThing {
  readonly at: number;
  readonly amount?: number;
  /** What was read from its emails, while they are here. */
  readonly thing_id?: string;
}
/** The most of them its page lists. */
export const GOAL_COUNTED_SHOWN = 100;

/** How far back a goal's page counts the moments that needed a decision. */
export const GOAL_MOMENTS_DAYS = 7;
export interface GoalPage extends GoalSummary {
  readonly automations: readonly GoalAutomationStanding[];
  /** The oldest first. */
  readonly waits: readonly GoalWaiting[];
  /** The oldest first. */
  readonly readings: readonly GoalReading[];
  /** The newest first. */
  readonly trail: readonly GoalEntry[];
  /** Looks in the last {@link GOAL_MOMENTS_DAYS} days that found something to decide: what a turn would have been for. */
  readonly moments: number;
  readonly looked_at?: number;
  /** Its own work, when it is let do any. */
  readonly work?: GoalWorkStanding;
  /** What it is let read by itself, as its owner is told it. */
  readonly reads?: readonly string[];
  /** The emails that wake it, as its owner is told of them. */
  readonly wakes?: readonly string[];
  readonly again?: GoalAgain;
  /** What its number counts, when it counts emails: how many things, and the newest of them. */
  readonly counted?: { readonly total: number; readonly latest: readonly GoalCountedThing[] };
}

/** An automation the owner can put in a goal. */
export interface GoalAutomationChoice {
  readonly ref: GoalAutomationRef;
  readonly name: string;
  readonly on: boolean;
  /** An AI automation's kinds of case, so a goal can count one of them. */
  readonly cases?: readonly AiAutomationPlaybookId[];
  /** What it reads: what a goal it is in starts out being let use (G4). */
  readonly uses?: GoalUses;
}
export interface GoalChoices {
  readonly numbers: readonly GoalNumberOption[];
  readonly automations: readonly GoalAutomationChoice[];
  /** The packs a goal can be let use, beside mail, the calendar, files and contacts. */
  readonly packs: readonly GoalPackChoice[];
  /** Something here can search the web, so a goal can be let ask it. */
  readonly web?: true;
  /** The AI its own work can use, as it stands now. */
  readonly models?: PromptModelOptions;
  /** The kinds of email its number can count and that can wake it. Absent where the server reads none, or knew neither yet. */
  readonly mail?: GoalMailChoices;
  /** Its own work reads what its automations find (§5.13). A server from before that says nothing. */
  readonly finds?: true;
}

const amounts = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const cents = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** A goal's number as its page and its trail write it: "7,200 EUR", "2,750.50 EUR", "45%", "1,250". */
export const goalAmountText = (value: number, unit?: string): string => {
  if (unit === undefined || unit === '') return amounts.format(value);
  if (unit === '%') return `${amounts.format(value)}%`;
  const money = /^[A-Z]{3}$/u.test(unit) && !Number.isInteger(Math.round(value * 100) / 100);
  return `${(money ? cents : amounts).format(value)} ${unit}`;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const textOf = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text.length > 0 && text.length <= max ? text : undefined;
};
const unknownKey = (value: Record<string, unknown>, known: readonly string[]): string | undefined =>
  Object.keys(value).find((key) => !known.includes(key));
const ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,199}$/u;

type Parsed<T> = { readonly value: T } | { readonly error: string };

export const parseGoalAutomationRef = (raw: unknown): Parsed<GoalAutomationRef> => {
  if (isRecord(raw)) {
    if (raw.kind === 'dish' && typeof raw.dish_id === 'string' && ID.test(raw.dish_id) && unknownKey(raw, ['kind', 'dish_id']) === undefined) {
      return { value: { kind: 'dish', dish_id: raw.dish_id } };
    }
    if (raw.kind === 'prompt' && typeof raw.schedule_id === 'string' && ID.test(raw.schedule_id)
      && unknownKey(raw, ['kind', 'schedule_id']) === undefined) {
      return { value: { kind: 'prompt', schedule_id: raw.schedule_id } };
    }
  }
  return { error: 'Choose an automation from the list.' };
};

const parseCounts = (raw: unknown, ref: GoalAutomationRef): Parsed<GoalCounts> => {
  if (raw === undefined || (isRecord(raw) && raw.kind === 'all' && unknownKey(raw, ['kind']) === undefined)) return { value: { kind: 'all' } };
  if (isRecord(raw) && raw.kind === 'cases' && isAiAutomationPlaybookId(raw.playbook) && unknownKey(raw, ['kind', 'playbook']) === undefined) {
    if (ref.kind !== 'dish') return { error: 'Only an AI automation has kinds of cases to count.' };
    return { value: { kind: 'cases', playbook: raw.playbook } };
  }
  return { error: 'Choose which of its work counts: all of it, or one kind of case.' };
};

const parseAutomations = (raw: unknown): Parsed<readonly GoalAutomationDraft[]> => {
  if (raw === undefined) return { value: [] };
  if (!Array.isArray(raw)) return { error: 'Choose its automations from the list.' };
  if (raw.length > GOAL_AUTOMATIONS_MAX) return { error: `A goal follows at most ${String(GOAL_AUTOMATIONS_MAX)} automations.` };
  const seen = new Set<string>(); const out: GoalAutomationDraft[] = [];
  for (const item of raw) {
    if (!isRecord(item) || unknownKey(item, ['ref', 'counts', 'why', 'wakes']) !== undefined || (item.wakes !== undefined && item.wakes !== true)) {
      return { error: 'Choose its automations from the list.' };
    }
    const ref = parseGoalAutomationRef(item.ref);
    if ('error' in ref) return ref;
    const key = goalAutomationKey(ref.value);
    if (seen.has(key)) return { error: 'An automation can be in a goal only once.' };
    seen.add(key);
    const counts = parseCounts(item.counts, ref.value);
    if ('error' in counts) return counts;
    const why = item.why === undefined || item.why === '' ? undefined : textOf(item.why, GOAL_WHY_MAX);
    if (item.why !== undefined && item.why !== '' && why === undefined) return { error: `Keep why it helps under ${String(GOAL_WHY_MAX)} characters.` };
    out.push({ ref: ref.value, counts: counts.value, ...(why !== undefined ? { why } : {}), ...(item.wakes === true ? { wakes: true } : {}) });
  }
  return { value: out };
};

const parseConfig = (raw: unknown): Parsed<Readonly<Record<string, GoalConfigValue>>> => {
  if (raw === undefined) return { value: {} };
  if (!isRecord(raw) || Object.keys(raw).length > GOAL_CONFIG_KEYS_MAX) return { error: 'The settings of its number are not valid.' };
  const out: Record<string, GoalConfigValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    const plain = typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
      || (typeof value === 'string' && value.length <= GOAL_CONFIG_TEXT_MAX);
    // A reference would be read against the run, not kept as the owner wrote it.
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,99}$/u.test(key) || !plain || (typeof value === 'string' && value.includes('{{'))) {
      return { error: `The setting ${key.slice(0, 60)} of its number is not valid.` };
    }
    out[key] = value as GoalConfigValue;
  }
  return { value: out };
};

export const parseGoalNumber = (raw: unknown): Parsed<GoalNumber> => {
  if (isRecord(raw) && raw.kind === 'recipe' && unknownKey(raw, ['kind', 'recipe_id', 'measure', 'config']) === undefined) {
    const measure = textOf(raw.measure, 200);
    if (typeof raw.recipe_id !== 'string' || !ID.test(raw.recipe_id) || measure === undefined) return { error: 'Choose the number to follow from the list.' };
    const config = parseConfig(raw.config);
    if ('error' in config) return config;
    return { value: { kind: 'recipe', recipe_id: raw.recipe_id, measure, config: config.value } };
  }
  if (isRecord(raw) && raw.kind === 'owner' && unknownKey(raw, ['kind', 'question', 'answer', 'ask_on']) === undefined) {
    const question = textOf(raw.question, GOAL_QUESTION_MAX);
    if (question === undefined) return { error: `Write the question to ask you, up to ${String(GOAL_QUESTION_MAX)} characters.` };
    if (raw.answer !== 'number' && raw.answer !== 'yes_no') return { error: 'Choose whether you answer with a number, or with yes or no.' };
    const days = raw.ask_on;
    if (!Array.isArray(days) || days.length === 0 || days.some((day) => !Number.isInteger(day) || day < 1 || day > 7) || new Set(days).size !== days.length) {
      return { error: 'Choose at least one day of the week to be asked on.' };
    }
    return { value: { kind: 'owner', question, answer: raw.answer, ask_on: [...(days as number[])].sort((a, b) => a - b) } };
  }
  if (isRecord(raw) && raw.kind === 'mail') return parseGoalMailNumber(raw);
  return { error: 'Choose what the goal is measured by: a number from the list, your emails, or a question you answer.' };
};

/** A draft from the owner's form or a caller, closed. The error is a sentence for the form. Whether its date is still
 *  to come is the server's to say, when it starts. */
export const parseGoalDraft = (raw: unknown): Parsed<GoalDraft> => {
  if (!isRecord(raw)) return { error: 'Say what you want to reach.' };
  const extra = unknownKey(raw, ['words', 'number', 'target', 'target_on', 'automations', 'work']);
  if (extra !== undefined) return { error: `A goal does not take ${extra.slice(0, 60)}.` };
  const words = textOf(raw.words, GOAL_WORDS_MAX);
  if (words === undefined) return { error: `Say what you want to reach, up to ${String(GOAL_WORDS_MAX)} characters.` };
  const number = parseGoalNumber(raw.number);
  if ('error' in number) return number;
  const target = raw.target;
  if (!isRecord(target) || unknownKey(target, ['value', 'way']) !== undefined || typeof target.value !== 'number' || !Number.isFinite(target.value)
    || (target.way !== 'up' && target.way !== 'down')) {
    return { error: 'Set the number to reach.' };
  }
  if (number.value.kind === 'owner' && number.value.answer === 'yes_no' && (target.value !== 1 || target.way !== 'up')) {
    return { error: 'A yes or no question is reached on yes.' };
  }
  if (!isAssetDate(raw.target_on)) return { error: 'Set the day to reach it by.' };
  if (number.value.kind === 'mail' && number.value.since > raw.target_on) return { error: 'The first day that counts comes after the day to reach it by.' };
  const automations = parseAutomations(raw.automations);
  if ('error' in automations) return automations;
  const work = raw.work === undefined ? undefined : parseGoalWork(raw.work);
  if (work !== undefined && 'error' in work) return work;
  if (work === undefined && automations.value.some((one) => one.wakes === true)) return { error: 'Let Recued work on it too, or what an automation finds starts nothing.' };
  return { value: { words, number: number.value, target: { value: target.value, way: target.way }, target_on: raw.target_on,
    automations: automations.value, ...(work !== undefined ? { work: work.value } : {}) } };
};
