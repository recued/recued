/** D-419 slices 3 and 4 — the work a goal does of its own (D-419 §5.5–§5.9, §5.11, §5.12): how the owner sets
 *  it, what a turn leaves, the pointer it leaves the next one, and the tools only a goal's turn has.
 *
 *  ⛔ The server keeps the state, never the model (§5.6). The pointer is a note a model wrote, perhaps after reading a
 *  stranger's email: the next turn reads it as a note, and it grants nothing and changes nothing (§5.7). */

import type { ToolEntry } from './chat.js';
import type { GoalAutomationRef } from './goals.js';
import { GOAL_WAKES_ON_MAX, parseGoalMailKind, type GoalMailKind } from './goal-mail.js';
import { GOAL_PACK_REF, GOAL_USE_KINDS, goalUsesOperation, type GoalSourceContext, type GoalUseKind, type GoalUses } from './goal-source.js';
import { isPromptScheduleModel, type PromptModelIssue, type PromptModelOption, type PromptModelOptions, type PromptScheduleModel } from './prompt-schedule.js';

// ────────────────────────────────────────────────────────────────
// How the owner sets it
// ────────────────────────────────────────────────────────────────

/** AI turns a day, and what happens past them (§5.9; the owner's ruling, G5): one question whether to go on today, or
 *  going on without asking. */
export interface GoalQuota {
  readonly turns: number;
  readonly past: 'ask' | 'keep_going';
}
export const GOAL_TURNS_A_DAY = 10;
export const GOAL_TURNS_A_DAY_MAX = 200;
export const GOAL_QUOTA_DEFAULT: GoalQuota = { turns: GOAL_TURNS_A_DAY, past: 'ask' };
/** The most packs one goal is let use: no fewer than an owner has, since an open goal starts with all of them. */
export const GOAL_PACKS_MAX = 200;

/** What lets a goal work by itself. One without it only watches: Recued follows its number and its automations, with no
 *  AI. A goal set before this slice has none, so nothing starts to work because Recued was updated. */
export interface GoalWork {
  readonly uses: GoalUses;
  readonly quota: GoalQuota;
  /** The model its turns use, as a scheduled prompt has one (G1). Absent: the one Chat starts with. */
  readonly model?: PromptScheduleModel;
  /** The kinds of email that wake it (D-444), each as it comes in. Only for one that may read the owner's mail. */
  readonly wakes_on?: readonly GoalMailKind[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOnly = (value: Record<string, unknown>, known: readonly string[]): boolean => Object.keys(value).every((key) => known.includes(key));

/** What the owner set, closed. The error is a sentence for the form. */
export const parseGoalWork = (raw: unknown): { readonly value: GoalWork } | { readonly error: string } => {
  if (!isRecord(raw) || !hasOnly(raw, ['uses', 'quota', 'model', 'wakes_on'])) return { error: 'Choose whether Recued works on this goal, or only watches it.' };
  const { uses, quota, model, wakes_on } = raw;
  if (!isRecord(uses) || !hasOnly(uses, ['kinds', 'packs']) || !Array.isArray(uses.kinds) || !Array.isArray(uses.packs)
    || uses.kinds.some((kind) => !(GOAL_USE_KINDS as readonly unknown[]).includes(kind)) || new Set(uses.kinds).size !== uses.kinds.length
    || uses.packs.some((pack) => typeof pack !== 'string' || !GOAL_PACK_REF.test(pack)) || new Set(uses.packs).size !== uses.packs.length) {
    return { error: 'Choose what this goal may use from the list.' };
  }
  if (uses.packs.length > GOAL_PACKS_MAX) return { error: `A goal can use at most ${String(GOAL_PACKS_MAX)} packs.` };
  if (!isRecord(quota) || !hasOnly(quota, ['turns', 'past']) || !Number.isInteger(quota.turns)
    || (quota.turns as number) < 1 || (quota.turns as number) > GOAL_TURNS_A_DAY_MAX) {
    return { error: `Set how many AI turns a day it gets, from 1 to ${String(GOAL_TURNS_A_DAY_MAX)}.` };
  }
  if (quota.past !== 'ask' && quota.past !== 'keep_going') return { error: 'Choose what happens when its AI turns for the day are used up.' };
  if (model !== undefined && !isPromptScheduleModel(model)) return { error: 'Choose its model from the list.' };
  if (wakes_on !== undefined && !Array.isArray(wakes_on)) return { error: 'Choose which emails wake it.' };
  const wakes: GoalMailKind[] = [];
  for (const one of wakes_on ?? []) {
    const kind = parseGoalMailKind(one);
    if ('error' in kind) return kind;
    if (!wakes.some((other) => JSON.stringify(other) === JSON.stringify(kind.value))) wakes.push(kind.value);
  }
  if (wakes.length > GOAL_WAKES_ON_MAX) return { error: `At most ${String(GOAL_WAKES_ON_MAX)} kinds of email can wake a goal.` };
  if (wakes.length > 0 && !(uses.kinds as unknown[]).includes('mail')) return { error: 'Let it read your mail too, or no email can wake it.' };
  return { value: {
    uses: { kinds: GOAL_USE_KINDS.filter((kind) => (uses.kinds as unknown[]).includes(kind)), packs: [...(uses.packs as string[])].sort() },
    quota: { turns: quota.turns as number, past: quota.past }, ...(model !== undefined ? { model } : {}), ...(wakes.length > 0 ? { wakes_on: wakes } : {}),
  } };
};

/** What several of a goal's parts read, together: where its settings start from (G4). */
export const goalUsesTogether = (all: readonly (GoalUses | undefined)[]): GoalUses => ({
  kinds: GOAL_USE_KINDS.filter((kind) => all.some((uses) => uses?.kinds.includes(kind) === true)),
  packs: [...new Set(all.flatMap((uses) => uses?.packs ?? []))].sort(),
});

/** A pack a goal can be let use: one that keeps records here, or one that reaches a connected app. */
export interface GoalPackChoice {
  readonly pack: string;
  readonly name: string;
  readonly kind: 'records' | 'app';
  /** It reaches an app through several accounts, none of them its default: a goal cannot use it until its owner picks one. */
  readonly pick_account?: true;
}
/** What a goal reads by itself, as its owner is told it. */
export const GOAL_USE_WORDS: Readonly<Record<GoalUseKind, string>> = {
  mail: 'Your mail', calendar: 'Your calendar', files: 'Your files', contacts: 'Your contacts', web: 'The web',
};
/** Said beside those, for a goal with an automation that runs by itself: what one found may come from where the goal may not look
 *  (§5.13). Recued's AI works none of these: its emails and cases are read where they are. */
export const GOAL_FINDS_WORDS = 'What its automations find';
export const goalUsesNames = (uses: GoalUses, packs: readonly GoalPackChoice[]): string[] => [
  ...uses.kinds.map((kind) => GOAL_USE_WORDS[kind]),
  ...uses.packs.map((pack) => packs.find((one) => one.pack === pack)?.name ?? 'a pack that is not here any more'),
];

/** Everything Chat may read that a goal can be let read: what an open one starts with (§5.13). ⛔ Never the web: a question for
 *  it goes out without a yes, so only the owner adds that. */
export const goalUsesAll = (packs: readonly GoalPackChoice[]): GoalUses => ({
  kinds: GOAL_USE_KINDS.filter((kind) => kind !== 'web'), packs: packs.flatMap((one) => (one.pick_account === true ? [] : [one.pack])).sort().slice(0, GOAL_PACKS_MAX),
});
/** What a goal's number and its automations work with already, as far as a goal can be let use it, and its owner's mail: without
 *  that it writes to nobody and reads no answer. Nothing for an open goal, whose parts do not say where to look.
 *  ⛔ TRIED, 2026-12-31: for "everything my clients owe me is paid" an AI that names only what its user named left the Invoice Book
 *  alone, so nothing could have reminded anybody. */
export const goalUsesKnown = (packs: readonly GoalPackChoice[], parts: readonly (GoalUses | undefined)[]): GoalUses => {
  const { kinds, packs: used } = goalUsesTogether(parts); const may = new Set(goalUsesAll(packs).packs);
  const known = { kinds, packs: used.filter((pack) => may.has(pack)) };
  return goalUsesEmpty(known) ? known : goalUsesTogether([known, { kinds: ['mail'], packs: [] }]);
};
export const goalUsesEmpty = ({ kinds, packs }: GoalUses): boolean => kinds.length + packs.length === 0;
/** What one list has and another has not. */
export const goalUsesBeyond = (uses: GoalUses, other: GoalUses): GoalUses => ({
  kinds: uses.kinds.filter((kind) => !other.kinds.includes(kind)), packs: uses.packs.filter((pack) => !other.packs.includes(pack)),
});

/** What holds a goal's model back. */
export type GoalModelIssue = PromptModelIssue | 'unavailable';
/** What holds a model back now, from the accounts it may use as they stand. Nothing while one of them is ready, or only
 *  rests a moment. `model`: absent for the one Chat starts with. */
export const goalModelIssue = (options: PromptModelOptions, model: PromptScheduleModel | undefined): GoalModelIssue | undefined => {
  const from = model ?? options.default_source;
  const may = (from === 'automatic' ? [options.slot_1, options.slot_2] : from === 'slot_1' || from === 'slot_2' ? [options[from]] : options[from])
    .filter((one): one is PromptModelOption => one !== undefined);
  if (may.some(({ status }) => status === 'ready' || status === 'cooldown')) return undefined;
  const why = new Set(may.map(({ status }) => status).filter((status): status is Exclude<PromptModelIssue, 'mixed'> =>
    status === 'account_limit' || status === 'daily_limit' || status === 'reconnect'));
  return why.size > 1 ? 'mixed' : [...why][0] ?? 'unavailable';
};
/** The AI a new goal starts with (G1). Without `use`, the one Chat starts with; with it, that one is not set up and this
 *  one is, as in a new Chat. Nothing while none is.
 *  ⛔ Never the connected pool, whose accounts its owner may pay for: only they choose that. */
export const goalModelStart = (options: PromptModelOptions | undefined): { readonly use?: PromptScheduleModel } | undefined => {
  if (options === undefined) return undefined;
  const there = (model?: PromptScheduleModel): boolean => goalModelIssue(options, model) !== 'unavailable';
  if (there()) return {};
  const use = (['slot_1', 'slot_2', 'free_pool'] as const).find(there);
  return use === undefined ? undefined : { use };
};
/** A new goal's own work before its owner changes any of it (G4, G5): it reads what its number and its automations work with
 *  and the owner's mail, or everything where those do not say where to look, for ten AI turns a day, and asks past them. */
export const goalWorkStart = (
  { packs, models }: { readonly packs: readonly GoalPackChoice[]; readonly models?: PromptModelOptions }, parts: readonly (GoalUses | undefined)[],
): GoalWork => {
  const known = goalUsesKnown(packs, parts); const model = goalModelStart(models)?.use;
  return { uses: goalUsesEmpty(known) ? goalUsesAll(packs) : known, quota: GOAL_QUOTA_DEFAULT, ...(model !== undefined ? { model } : {}) };
};

// ────────────────────────────────────────────────────────────────
// What a turn leaves
// ────────────────────────────────────────────────────────────────

/** The pointer every turn ends with (§5.7): a bookmark for the next one, never the truth. Where the goal stands and what
 *  is already done are not in it: the server reads both fresh each time. */
export interface GoalPointer {
  /** Another turn follows, or it waits. What the server settled, whatever the turn asked for (§5.6). */
  readonly next: 'work' | 'wait';
  /** The next piece of work; or, while it waits, what it does once that comes. */
  readonly then: string;
  /** What it waits for. */
  readonly waiting_for?: string;
  /** When it looks again if nothing wakes it sooner: at most {@link GOAL_WAIT_DAYS_MAX} days on. */
  readonly until?: number;
  /** What the turn did not look at, or cut (§5.7, rule 2). */
  readonly left_out?: string;
}
export const GOAL_WAIT_DAYS_MAX = 7;
export const GOAL_POINTER_TEXT_MAX = 600;

/** A part of what is left that cannot come by the goal's last day any more, as its turn says it with its end (§5.2). The
 *  server adds these up (`GoalStanding.at_best`): a model names them right, and gets the sum wrong. */
export interface GoalOutOfReach {
  /** In the unit of the goal's number; absent for a yes or no. */
  readonly amount?: number;
  /** Who or what, and why. */
  readonly why: string;
}
export const GOAL_OUT_OF_REACH_MAX = 10;

/** Something a goal made for its owner, kept on its page: a list, a comparison, notes for a call, a draft. */
export interface GoalResult {
  readonly result_id: string;
  readonly title: string;
  readonly text: string;
  readonly at: number;
  /** When a later turn wrote it again. */
  readonly changed_at?: number;
  /** What it looked up on the web: `title` is the question. */
  readonly web?: true;
}
export const GOAL_RESULT_TITLE_MAX = 120;
export const GOAL_RESULT_TEXT_MAX = 20_000;
/** What the owner tells a goal at once, and how many of these its turns are given. */
export const GOAL_TOLD_MAX = 1_000;
/** Who else has to act for a goal, as its owner said it in Chat (§3, amended 2026-12-24). */
export const GOAL_WAITS_ON_MAX = 500;
export const GOAL_TOLD_KEPT = 10;
/** The most results one goal keeps: past them, a turn writes over one it no longer needs. */
export const GOAL_RESULTS_MAX = 60;
export const GOAL_TASK_TITLE_MAX = 200;
/** Why something serves a goal, in a sentence. */
export const GOAL_WHY_MAX = 240;

/** What became of something a goal asked its owner, or gave them to do. `unsure`: they said yes, and nothing says whether it
 *  was done. `lapsed`: nobody answered in time. `gone`: a task that was deleted, or an approval nothing kept says the end of. */
export const GOAL_ACT_STATES = ['waiting', 'done', 'refused', 'failed', 'unsure', 'lapsed', 'gone'] as const;
export type GoalActState = typeof GOAL_ACT_STATES[number];
/** What the page where the owner connects an account is called, to them and to a goal. */
export const GOAL_OPENS_CONNECTIONS = 'Connections';
/** The page where the owner can do what a task asks (§5.12): a pack's, one of their automations', or the one where they
 *  connect an account. The server settles it from the name a turn gave, so it is never an address a model wrote. */
export type GoalOpens = { readonly name: string } & ({ readonly kind: 'pack'; readonly slug: string } | { readonly kind: 'connections' } | GoalAutomationRef);
/** One thing a goal asked its owner's yes for, or a task it gave them. */
export interface GoalAct {
  readonly act_id: string;
  readonly at: number;
  readonly kind: 'ask' | 'task';
  /** As the owner reads it: "Email to billing@acme.example: Invoice 2031". */
  readonly text: string;
  /** A task's own id, in the owner's list, and the page it opens. */
  readonly task_id?: string;
  readonly opens?: GoalOpens;
  readonly state: GoalActState;
  /** The owner's own words with their answer, or why it failed. */
  readonly note?: string;
  readonly settled_at?: number;
}

/** Why no turn starts now, though the goal is let work. */
export const GOAL_HELD_BACK = ['paused', 'failures', 'ai_paused', 'server_paused', 'quota', 'model'] as const;
export type GoalHeldBack = typeof GOAL_HELD_BACK[number];

/** A goal's own work as its page shows it (§5.10). */
export interface GoalWorkStanding {
  /** `working`: a turn runs now. `next`: one is about to. `waiting`: it sleeps until something wakes it. */
  readonly state: 'working' | 'next' | 'waiting';
  readonly held_back?: GoalHeldBack;
  /** Which account trouble holds its model back. */
  readonly model_issue?: GoalModelIssue;
  /** When its next turn starts, when that is not at once: one that failed is tried again later. */
  readonly next_at?: number;
  readonly pointer?: GoalPointer;
  /** Its owner answered something since its last turn, with nothing in it to decide at once: by when its next one takes that up. */
  readonly takes_up_by?: number;
  readonly turns_today: number;
  /** How many it has today: its quota, once more for each time the owner let it go on. */
  readonly turns_allowed: number;
  /** The newest first. */
  readonly results: readonly GoalResult[];
  /** What it asked and gave to do, the newest first: all that waits, and the latest that do not. */
  readonly acts: readonly GoalAct[];
  /** The goal's own Chat, once a turn ran in it. */
  readonly chat_session_id?: string;
}

/** Why its model cannot be used, for its trail, its page and Chat. */
export const goalModelIssueText = (issue: GoalModelIssue): string => {
  switch (issue) {
    case 'daily_limit': return 'Its AI account reached its limit for today. It goes on when it can be used again.';
    case 'account_limit': return 'Its AI account reached its limit. It goes on when it can be used again.';
    case 'reconnect': return 'Its AI account has to be connected again, in Settings. Until then it cannot work.';
    case 'mixed': return 'None of its AI accounts can be used now. It goes on when one can.';
    default: return 'No AI account it can use is set up, in Settings. Until then it cannot work.';
  }
};
/** What holds it back, for its page and Chat. */
export const goalHeldBackText = ({ held_back, model_issue, turns_allowed }: Pick<GoalWorkStanding, 'held_back' | 'model_issue' | 'turns_allowed'>): string | undefined => {
  switch (held_back) {
    case undefined: return undefined;
    case 'paused': return 'You paused its work. Recued still watches its number and its automations.';
    case 'failures': return 'It stopped after three turns in a row that failed.';
    case 'ai_paused': return 'AI is paused on this server, so it only watches until you let AI go on.';
    case 'server_paused': return 'Recued is paused, so it waits until you let it go on.';
    case 'quota': return `It used its ${turns_allowed === 1 ? 'one AI turn' : `${String(turns_allowed)} AI turns`} for today. It goes on tomorrow morning, or today if you let it.`;
    default: return goalModelIssueText(model_issue ?? 'unavailable');
  }
};

// ────────────────────────────────────────────────────────────────
// The tools only a goal's turn has. ⚠ Model-facing: internal design notes.
// ────────────────────────────────────────────────────────────────

export const GOAL_RECORD_TOOL = 'goal.record';
export const GOAL_KEEP_TOOL = 'goal.keep_result';
export const GOAL_RESULT_TOOL = 'goal.read_result';
export const GOAL_TASK_TOOL = 'goal.add_task';
export const GOAL_BACK_TOOL = 'goal.take_back';
export const GOAL_EMAIL_TOOL = 'goal.send_email';
export const GOAL_LOOK_UP_TOOL = 'goal.look_up';
export const GOAL_AUTOMATIONS_TOOL = 'goal.automations';
export const GOAL_SUGGEST_TOOL = 'goal.suggest';
export const GOAL_END_TOOL = 'goal.end_turn';
export const GOAL_EMAIL_SUBJECT_MAX = 300;
export const GOAL_EMAIL_TEXT_MAX = 20_000;
/** Why it took something back, as its owner reads it in the goal's trail. */
export const GOAL_BACK_WHY_MAX = 300;
export const GOAL_LOOK_UP_MAX = 400;

const text = (maxLength: number, description: string): Record<string, unknown> => ({ type: 'string', minLength: 1, maxLength, description });

/** The turn's first call, made for it: what the goal's automations are at, what waits, what it asked, gave and kept. A
 *  result and not the turn's message, so the people in it reach the model as every result's do (D-412). */
export const GOAL_RECORD_TOOL_ENTRY: ToolEntry = {
  name: GOAL_RECORD_TOOL, tier: 1,
  description: 'Where this goal stands: its automations, what waits in them and what they found, what you asked the user and what they'
    + ' answered, the tasks and results you left, and what happened lately. It is read for you as each turn begins; read it again only when you need to.',
  arg_schema: { type: 'object', properties: {} },
  topic_tags: ['goal'], classification: 'read', concurrency_safe: true, risk_tier: 'read',
};

export const GOAL_KEEP_TOOL_ENTRY: ToolEntry = {
  name: GOAL_KEEP_TOOL, tier: 1,
  description: 'Keep something you made for the user on this goal\'s page, where they read it: a list, a comparison, notes for a call,'
    + ' a draft. Give the whole text. To correct or add to an earlier result, name it in replaces and write all of it again.',
  arg_schema: {
    type: 'object', required: ['title', 'text'], properties: {
      title: text(GOAL_RESULT_TITLE_MAX, 'What it is, in a few words: "Call list for 3 clients".'),
      text: text(GOAL_RESULT_TEXT_MAX, 'The result itself, in Markdown. Say where a fact comes from when the user may want to check it:'
        + ' name the email or file in words, such as who wrote it and when, and link those words to its source_url.'),
      replaces: { type: 'string', description: 'The id of an earlier result this one takes the place of.' },
    },
  },
  topic_tags: ['goal'], classification: 'write', concurrency_safe: false, risk_tier: 'write',
};

export const GOAL_RESULT_TOOL_ENTRY: ToolEntry = {
  name: GOAL_RESULT_TOOL, tier: 1,
  description: 'Read the whole text of a result kept on this goal, or of something one of its automations found, by its id.',
  arg_schema: { type: 'object', required: ['result_id'], properties: { result_id: { type: 'string', description: 'The id, as your record gives it.' } } },
  topic_tags: ['goal'], classification: 'read', concurrency_safe: true, risk_tier: 'read',
};

export const GOAL_TASK_TOOL_ENTRY: ToolEntry = {
  name: GOAL_TASK_TOOL, tier: 1,
  description: 'Put a task on the user\'s own task list: something only they can do or know, such as a call, a decision or a fact that'
    + ' stands nowhere. You are told when they have done it, and what they tell you is in your record.',
  arg_schema: {
    type: 'object', required: ['title'], properties: {
      title: text(GOAL_TASK_TITLE_MAX, 'What to do, starting with a verb: "Call Acme about invoice 2031".'),
      due_on: { type: 'string', description: 'The day to do it by, YYYY-MM-DD, when it matters.' },
      note: text(2_000, 'What they need to know to do it.'),
      opens: text(200, `When it is done on the page of a pack or an automation: its name, word for word as ${GOAL_AUTOMATIONS_TOOL} gives it. To connect an account: "${GOAL_OPENS_CONNECTIONS}". The task then links to that page.`),
    },
  },
  topic_tags: ['goal', 'task'], classification: 'write', concurrency_safe: false, risk_tier: 'write',
};

/** What a goal asked or gave stays in front of its owner until they act. What no longer holds goes as soon as a turn sees
 *  it, so they are asked for nothing the goal has no more use for (live, 2026-12-22: a client had paid, and the reminder
 *  still waited for a yes). It reaches only the goal's own, and only what nobody answered or did. */
export const GOAL_BACK_TOOL_ENTRY: ToolEntry = {
  name: GOAL_BACK_TOOL, tier: 1,
  description: 'Take back something you asked the user for, or a task you gave them, that they have not answered or done yet, once it no'
    + ' longer holds: what it was about has happened, or you now know better and will ask for something else. It leaves their list at'
    + ' once, and nothing of it is done.',
  arg_schema: {
    type: 'object', required: ['id', 'why'], properties: {
      id: { type: 'string', description: 'Its id in the record, under you_asked or tasks_you_gave.' },
      why: text(GOAL_BACK_WHY_MAX, 'Why it no longer holds, for the user to read: "Acme paid on Monday."'),
    },
  },
  topic_tags: ['goal'], classification: 'write', concurrency_safe: false, risk_tier: 'write',
};

export const GOAL_EMAIL_TOOL_ENTRY: ToolEntry = {
  name: GOAL_EMAIL_TOOL, tier: 1,
  description: 'Write an email from the user\'s own mailbox. It is not sent now: the user reads all of it first, and it goes only if'
    + ' they say yes. If its reader has written to the user, read their last email first. Write it so that it can go as it is, with nothing left for'
    + ' someone to fill in. Any price, discount or promise in it is the user\'s own: one you have read, or that they told you. When one is'
    + ' missing, do not make it up: leave them a task to decide it, with what you would propose, and write the email once they have.'
    + ' Its last line is a short sign-off alone, such as "Kind regards": Recued does not know the user\'s'
    + ' name. Only when an email greets them by name, sign with that.',
  arg_schema: {
    type: 'object', required: ['to', 'subject', 'text'], properties: {
      to: { type: 'string', description: 'The one address it goes to.' },
      subject: text(GOAL_EMAIL_SUBJECT_MAX, 'Its subject.'),
      text: text(GOAL_EMAIL_TEXT_MAX, 'Its text, in plain text, as its reader will see it.'),
      from: { type: 'string', description: 'The address of the user\'s mailbox to send it from, when they have several.' },
      answers: {
        type: 'object', required: ['slug', 'record_id'], description: 'The email this one replies to, as mail.search and mail.read name it.',
        properties: { slug: { type: 'string' }, record_id: { type: 'string' } },
      },
    },
  },
  topic_tags: ['goal', 'mail'], classification: 'write', concurrency_safe: false, risk_tier: 'write',
};

/** The web is kept apart (G4): the turn that reads the owner's things writes a question, and one that is given nothing but the
 *  question looks it up. One with a name in it that the goal read, and that its owner did not say, asks them first
 *  (`goal-names.ts`). What still slips into a question, they read in the trail. */
export const GOAL_LOOK_UP_TOOL_ENTRY: ToolEntry = {
  name: GOAL_LOOK_UP_TOOL, tier: 1,
  description: 'Ask the web one question. It is looked up only after you call goal.end_turn, by another AI that sees only your question, and'
    + ' what it found is in your record at your next turn. So write a question that says all it needs, in the language of the goal, with'
    + ' the country or town when the answer depends on it. Name nobody and nothing private in it: no clients, contacts, addresses or'
    + ' amounts. Only when the answer depends on a name, such as what one company does, name it: then the user is asked first, and it is'
    + ' looked up once they say yes. The user reads each question.',
  arg_schema: {
    type: 'object', required: ['question'], properties: {
      question: text(GOAL_LOOK_UP_MAX, 'The whole question: "What does a hall for 140 people in Seville cost for an evening in June?"'),
    },
  },
  topic_tags: ['goal'], classification: 'write', concurrency_safe: false, risk_tier: 'write',
};

/** What a goal can suggest about an automation (§5.12). */
export const GOAL_SUGGESTS = ['add', 'change', 'switch_on', 'switch_off'] as const;
export type GoalSuggests = typeof GOAL_SUGGESTS[number];

export const GOAL_AUTOMATIONS_TOOL_ENTRY: ToolEntry = {
  name: GOAL_AUTOMATIONS_TOOL, tier: 1,
  description: 'The user\'s automations, by name: those of this goal, with their settings, when they run and what they ask first; the user\'s'
    + ' others; and ready-made ones of their packs that are not switched on yet. Say in about what you look for: it then shows the ones that'
    + ' fit with their settings, and packs the user could add.',
  arg_schema: { type: 'object', properties: {
    about: text(200, 'What an automation should do, in a few English words: "remind clients unpaid invoices".'),
  } },
  topic_tags: ['goal'], classification: 'read', concurrency_safe: true, risk_tier: 'read',
};

export const GOAL_SUGGEST_TOOL_ENTRY: ToolEntry = {
  name: GOAL_SUGGEST_TOOL, tier: 1,
  description: 'Suggest an automation to the user: to add one to this goal, or to change, switch on or switch off one they have. Do so when the'
    + ' same work has to happen again and again: an automation does it on its own, where you would ask each time. The user reads what it'
    + ` does, when it runs, its settings and your why, and only their yes does it. Look with ${GOAL_AUTOMATIONS_TOOL} first, and name it and its`
    + ' settings as they stand there. Put all it needs in one suggestion. After their yes, let it run before you suggest a change to it.',
  arg_schema: {
    type: 'object', required: ['do', 'automation', 'why'], properties: {
      do: { type: 'string', enum: [...GOAL_SUGGESTS], description: '"add" puts it in this goal and switches it on. "change" is for its settings or its times.' },
      automation: text(200, 'Its name, word for word.'),
      settings: { type: 'object', additionalProperties: true, description: 'Only the settings that have to differ, by their key: {"days_overdue": 14}. The rest stay as they are.' },
      when: text(100, 'When it runs, as five cron fields on the user\'s clock: "0 9 * * 1-5" is weekdays at 9:00. Leave it out for one that starts'
        + ' by itself, or to keep its times.'),
      why: text(GOAL_WHY_MAX, 'Why it helps this goal, for the user to read, in one sentence in the language of the goal.'),
    },
  },
  topic_tags: ['goal'], classification: 'write', concurrency_safe: false, risk_tier: 'write',
};

/** Who or what has to come first, for a goal that waits. */
export const GOAL_WAITS_ON = ['user', 'somebody_else', 'date'] as const;

export const GOAL_END_TOOL_ENTRY: ToolEntry = {
  name: GOAL_END_TOOL, tier: 1,
  description: 'End this turn. Call it last, once, in every turn, when you have seen everything you asked to read. Say "work" when there is a useful piece of work you can do now without'
    + ' the user: another turn starts for it. Say "wait" when everything left needs a reply, a date or the user. The user reads what you'
    + ' write here, so say "you" for them and name no tool.',
  arg_schema: {
    type: 'object', required: ['next', 'then', 'out_of_reach'], properties: {
      next: { type: 'string', enum: ['work', 'wait'] },
      then: text(GOAL_POINTER_TEXT_MAX, 'Always: what you do next, as the user reads it on the goal\'s page, so speak to them: "Once you say yes, I'
        + ' look for Acme\'s answer." or "Now I compare the two offers." Your next turn reads it too, and remembers nothing else of this one.'),
      waiting_on: { type: 'string', enum: [...GOAL_WAITS_ON], description: 'With "wait": who or what has to come first. "user" only when they were asked,'
        + ' by a step that waits for their yes or by a task: they see no question in a note.' },
      waiting_for: text(GOAL_POINTER_TEXT_MAX, 'With "wait": what you wait for, such as "your yes to the email to Acme".'),
      until: { type: 'string', description: `With "wait": when to look again if nothing comes, as YYYY-MM-DD or YYYY-MM-DDTHH:MM on the user\'s clock,`
        + ` at most ${String(GOAL_WAIT_DAYS_MAX)} days on.` },
      left_out: text(GOAL_POINTER_TEXT_MAX, 'What you did not look at or left out, so your next turn does not take it for done.'),
      out_of_reach: {
        type: 'array', maxItems: GOAL_OUT_OF_REACH_MAX, description: 'Always: the part of what is left that cannot come by the goal\'s last day any more, for a reason you read: whoever it depends on is'
          + ' closed until later, or has agreed a later day. Not what is only late, unlikely or unanswered. [] when all of it still can. Recued adds it up, works out how near the goal'
          + ' can still come, and shows that first on its page.',
        items: {
          type: 'object', required: ['why'], properties: {
            amount: { type: 'number', description: 'How much of what is left it is, in the unit of the goal\'s number: 800 for an unpaid invoice of 800 EUR. Leave it out where the goal is a yes or no.' },
            why: text(GOAL_WHY_MAX, 'Who or what, and why, in one sentence for the user: "Bolt agreed to pay on 15 February."'),
          },
        },
      },
    },
  },
  topic_tags: ['goal'], classification: 'write', concurrency_safe: false, risk_tier: 'write',
};

/** Reachable by name in the tool registry, so a held email runs once the owner says yes, and listed nowhere but a goal's
 *  own turn: not in the owner's Chat, the tool lookup, the MCP wire or a grant picker. Any other source is refused them. */
export const GOAL_ONLY_TOOL_ENTRIES: readonly ToolEntry[] = [
  GOAL_RECORD_TOOL_ENTRY, GOAL_KEEP_TOOL_ENTRY, GOAL_RESULT_TOOL_ENTRY, GOAL_TASK_TOOL_ENTRY, GOAL_BACK_TOOL_ENTRY, GOAL_EMAIL_TOOL_ENTRY,
  GOAL_LOOK_UP_TOOL_ENTRY, GOAL_AUTOMATIONS_TOOL_ENTRY, GOAL_SUGGEST_TOOL_ENTRY, GOAL_END_TOOL_ENTRY];
const GOAL_ONLY_TOOLS: ReadonlySet<string> = new Set(GOAL_ONLY_TOOL_ENTRIES.map((entry) => entry.name));
export const isGoalOnlyTool = (name: string): boolean => GOAL_ONLY_TOOLS.has(name);

/** What each thing the owner ticks lets a goal's turn call: what it reads by itself, and what asks them every time. */
const KIND_TOOLS: Readonly<Record<GoalUseKind, { readonly reads: readonly string[]; readonly asks: readonly string[] }>> = {
  mail: { reads: ['mail.search', 'mail.read'], asks: [GOAL_EMAIL_TOOL] },
  calendar: { reads: ['calendar.search'], asks: ['calendar.create', 'calendar.update'] },
  files: { reads: ['file.search', 'document.search', 'document.read'], asks: [] },
  contacts: { reads: ['contact.search', 'contact.read'], asks: ['contact.write'] },
  web: { reads: [GOAL_LOOK_UP_TOOL], asks: [] },
};
/** What every goal's turn does by itself: it stays with the owner (§5.8). */
const OWN_TOOLS: readonly string[] = [GOAL_RECORD_TOOL, GOAL_KEEP_TOOL, GOAL_RESULT_TOOL, GOAL_TASK_TOOL, GOAL_BACK_TOOL, GOAL_AUTOMATIONS_TOOL, GOAL_END_TOOL];
const OPERATION_TOOL = 'recued_op_';
/** Finds the operations of the packs it may use; what it finds is refused here all the same when it is none of them. */
const LOOKUP_TOOL = 'tools.search';

/** Whether a tool is an operation of a pack the owner ticked for the goal. */
export const isGoalPackTool = (goal: GoalSourceContext, tool: string): boolean =>
  tool.startsWith(OPERATION_TOOL) && goalUsesOperation(goal, tool.slice(OPERATION_TOOL.length));

/** Whether a goal's turn may make a call at all: the closed list, read from the turn's own source at every gate. A yes here
 *  still asks the owner whenever the call sends or changes anything ({@link goalCallAsks}).
 *  ⛔ A turn that looks something up has the web's own actions and nothing of the goal's or the owner's. */
export const goalTurnAdmitsTool = (goal: GoalSourceContext, tool: string): boolean => (goal.looks_up === true ? isGoalPackTool(goal, tool)
  : OWN_TOOLS.includes(tool)
    || tool === GOAL_SUGGEST_TOOL
    || goal.uses.kinds.some((kind) => KIND_TOOLS[kind].reads.includes(tool) || KIND_TOOLS[kind].asks.includes(tool))
    || (tool === LOOKUP_TOOL && goal.uses.packs.length > 0)
    || isGoalPackTool(goal, tool));

/** Whether a goal's call waits for the owner's yes (G3): whatever is not a read of what they ticked and not kept with
 *  them. An unknown tool asks. */
export const goalCallAsks = (tool: string, classification: 'read' | 'write' | 'unknown'): boolean => {
  if (OWN_TOOLS.includes(tool)) return false;
  if (tool.startsWith(OPERATION_TOOL) || tool === LOOKUP_TOOL) return classification !== 'read';
  return !Object.values(KIND_TOOLS).some((kind) => kind.reads.includes(tool));
};

/** Whether a call can take something to an app or the web without anyone seeing it first: a pack's recipe, an action of it that
 *  only reads, or a question for the web. A web address in one has to be one the turn read. */
export const goalCallGoesUnseen = (tool: string, classification: 'read' | 'write' | 'unknown'): boolean =>
  tool.includes('/') || tool === GOAL_LOOK_UP_TOOL || (tool.startsWith(OPERATION_TOOL) && classification !== 'write');

/** The tools only a goal has, for one turn: writing an email comes with mail. */
export const goalOnlyToolEntriesFor = (goal: GoalSourceContext): readonly ToolEntry[] =>
  GOAL_ONLY_TOOL_ENTRIES.filter((entry) => goalTurnAdmitsTool(goal, entry.name));

/** What the model is told when a call names a web address it read nowhere. */
export const goalAddressRefused = (addresses: readonly string[], looksUp = false): string =>
  `Not done: ${addresses.map((one) => JSON.stringify(one)).join(', ')} ${addresses.length === 1 ? 'is a web address' : 'are web addresses'} you read nowhere.`
  + (looksUp ? ' Open an address only as it stands in the question or in what you found, word for word. Search for the page you need.'
    : ' A goal uses a web address only as it stands in what it read, word for word. Read the one you need first, or leave this to the user as a task.');

/** What the model is told when it names a tool that is not the goal's. */
export const GOAL_TOOL_REFUSED = 'This goal may not use that. Use only the tools you are offered, and leave the rest to the user as a task.';
