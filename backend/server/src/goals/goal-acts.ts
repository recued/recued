/** D-419 slice 3 — what a goal asked its owner's yes for, and the tasks it gave them (D-419 §5.7, §5.11):
 *  what became of each, read from where the answer is kept, and whether another may be asked. Pure.
 *
 *  ⛔ A goal never goes around an approval. What waits for the owner, in the goal or in one of its automations, is not
 *  asked for again under another name, and what they refused is planned without. */

import { GOAL_BACK_TOOL, GOAL_EMAIL_TOOL, GOAL_LOOK_UP_TOOL, GOAL_SUGGEST_TOOL, assetDateAt, type GoalActState, type GoalTurnReason } from '@recued/contracts';

import { goalEmailId, type GoalCameBack, type GoalSentEmail } from './goal-email.js';
import { goalDayText, type GoalLine, type GoalWaitOutcome } from './goal-look.js';
import type { GoalWaitNow } from './goal-facts.js';
import type { GoalActKept, GoalRefused } from './goal-store.js';
import { goalAddressTarget, goalTargetAddress, goalTargetPack, goalTargetsMeet } from './goal-targets.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
/** How long a "no" without a word stands for the same person, company or record. With the owner's note, what they said
 *  decides: a changed one may be asked. */
export const GOAL_REFUSED_FOR_MS = 7 * DAY;
/** So many noes in a row to one kind of step, without a word, are a no to that kind of step. */
export const GOAL_NOES_IN_A_ROW = 3;
/** An ask is kept a moment before its approval is raised, so one this young that is nowhere yet is still being raised. And the
 *  end of an approved step is kept a moment before the goal is told of it with its reason, which a look in between would lose. */
const MOMENT_MS = 2 * MINUTE;
/** An approved step takes minutes. Past this with no end told, a server that stopped meanwhile left it untold. */
const ENDS_WITHIN_MS = 60 * MINUTE;
const REFUSED_KEPT = 40;
/** What a yes leaves nothing to decide about: after an email it waits for the answer, which wakes it itself, and an automation
 *  it suggested has to run first. ⛔ Not what else it asks for: its next step may stand on a time in their calendar, or on a
 *  record in one of their apps, and a question for the web is looked up now.
 *  LIVE, 2026-12-23 to 26: five turns started for a yes to an email, and three of them only wrote on its page that it had gone. */
const YES_IS_ALL: readonly (string | undefined)[] = [GOAL_EMAIL_TOOL, GOAL_SUGGEST_TOOL];
/** How long an answer to an email is news to the goal that sent it. */
const ANSWERS_FOR_MS = 90 * DAY;
const SUBJECT_SAID = 120;
/** How long an email waits for its answer before a turn is told that none has come, and how long once the goal has two weeks or
 *  less. Under a week, so that the look that comes once a week finds it. */
const SILENT_FOR_MS = 5 * DAY;
const SILENT_LATE_MS = 3 * DAY;
const LATE_DAYS = 14;
/** After so many emails to somebody without an answer, one more is no way forward: nothing is said of the next. */
const SILENT_IN_A_ROW = 3;

const sentence = (text: string): string => (/[.!?…]$/u.test(text) ? text : `${text}.`);

export interface GoalActsNow {
  readonly acts: readonly GoalActKept[];
  readonly lines: readonly GoalLine[];
  readonly reasons: readonly GoalTurnReason[];
}

/** What became of what still waited. `asks` are its approvals that were open at `now`, by the run each holds; `tasks`, where
 *  each task stands. Only what changed comes back. */
export const settleGoalActs = (waiting: readonly GoalActKept[], from: {
  /** When its approvals were read. */
  readonly now: number;
  readonly asks: ReadonlyMap<string, Pick<GoalWaitNow, 'ask_id'>>;
  readonly outcomes: Readonly<Record<string, GoalWaitOutcome>>;
  readonly tasks: ReadonlyMap<string, 'open' | 'done' | 'gone'>;
  readonly packHere: (slug: string) => boolean;
}): GoalActsNow => {
  const acts: GoalActKept[] = []; const lines: GoalLine[] = []; const reasons = new Set<GoalTurnReason>();
  for (const act of waiting) {
    const what = sentence(act.text);
    const settle = (state: GoalActState, text: string, reason: GoalTurnReason | 'later', note?: string): void => {
      acts.push({ ...act, state, settled_at: from.now, ...(note !== undefined ? { note } : {}) });
      lines.push({ kind: act.kind === 'task' ? 'task' : 'approval', text, ...(reason === 'later' ? { later: true } : { would_start: reason }) });
      if (reason !== 'later') reasons.add(reason);
    };
    if (act.kind === 'task') {
      const at = from.tasks.get(act.ref); const pack = goalTargetPack(act.targets);
      if (at === 'done') settle('done', `You did what it asked of you: ${what}`, 'task_done');
      else if (at === 'gone') settle('gone', `A task it gave you is off your list: ${what}`, 'task_done');
      // Ticked off or not: what it was for is there, and the goal can go on with it.
      else if (pack !== undefined && from.packHere(pack)) settle('done', `“${act.opens?.name ?? pack}” is there now, as it asked.`, 'task_done');
      continue;
    }
    const open = from.asks.get(act.ref);
    if (open !== undefined) {
      if (open.ask_id !== act.ask_id) acts.push({ ...act, ask_id: open.ask_id });
      continue;
    }
    const became = from.outcomes[act.ref] ?? { outcome: 'unknown' as const };
    // What they wrote beside their answer, a yes as well: what was shown is done as shown, and the goal reads the rest.
    const said = 'note' in became && became.note !== undefined ? became.note : undefined; const note = said === undefined ? '' : ` Your note: ${sentence(said)}`;
    if (became.outcome === 'yes') {
      const untold = became.ended === 'failed' && from.now - (became.ended_at ?? 0) < MOMENT_MS;
      const ended = act.ended ?? (untold ? undefined : became.ended) ?? (became.at !== undefined && from.now - became.at >= ENDS_WITHIN_MS ? 'unsure' : undefined);
      // The call, or why it failed, is still on its way: how it ended is what counts.
      if (ended === undefined) continue;
      if (ended === 'unsure') settle('unsure', `You said yes, but Recued could not tell whether it was done: ${what} Look there before it is asked again.${note}`, 'answered', said);
      // A question for the web goes out after this, and its own line says so.
      else if (ended === 'done') settle('done', `You said yes${act.tool === GOAL_LOOK_UP_TOOL ? '' : ', and it is done'}: ${what}${note}`, said === undefined && YES_IS_ALL.includes(act.tool) ? 'later' : 'answered', said);
      else settle('failed', `You said yes, but it did not go through: ${what}${act.note === undefined ? '' : ` ${sentence(act.note)}`}${note}`, 'answered', act.note ?? said);
    } else if (became.outcome === 'no' || became.outcome === 'answered') {
      // Without a word there is nothing in it to work from: it goes on without that step (§5.11).
      settle('refused', `You said no: ${what}${note}`, said === undefined ? 'later' : 'answered', said);
    } else if (became.outcome === 'expired') settle('lapsed', `Nobody answered in time, so it was not done: ${what}`, 'answered');
    else if (from.now - act.at >= MOMENT_MS) settle('gone', `It waits for you no more, and was not done: ${what}`, 'answered');
  }
  return { acts, lines, reasons: [...reasons] };
};

/** An email the goal sent, as its mailbox knows it. One nobody can say went out counts: an answer to it says it did. */
const sentEmail = (act: GoalActKept): GoalSentEmail | undefined => {
  const to = act.tool === GOAL_EMAIL_TOOL && (act.state === 'done' || act.state === 'unsure') ? goalTargetAddress(act.targets) : undefined;
  return to === undefined || act.content === undefined ? undefined
    : { to, reconciliation_id: goalEmailId(act.goal_id, act.content), at: act.settled_at ?? act.at };
};

/** The emails it sent whose answers are still news to it. */
export const goalSentEmails = (acts: readonly GoalActKept[], now: number): GoalSentEmail[] =>
  acts.flatMap((act) => (now - act.at < ANSWERS_FOR_MS ? sentEmail(act) ?? [] : []));

const cameBackText = (to: string, { from, subject, undelivered }: GoalCameBack): string => {
  if (undelivered === true) return `Its email to ${to} did not arrive.`;
  const plain = subject.replace(/\s+/gu, ' ').trim();
  const about = plain === '' ? '.' : `: “${plain.length <= SUBJECT_SAID ? plain : `${plain.slice(0, SUBJECT_SAID - 1).trimEnd()}…`}”.`;
  return from === to ? `${to} answered its email${about}` : `${from} answered its email to ${to}${about}`;
};

/** What came back to the emails it sent (§5.4), each said once: with several emails to one person, for the last of them.
 *  `acts`: all it asked, the newest first. */
export const goalAnswersBack = (acts: readonly GoalActKept[], cameBack: (sent: GoalSentEmail) => GoalCameBack | undefined, now: number): GoalActsNow => {
  const said = new Set(acts.flatMap((act) => act.came_back?.record_id ?? []));
  const changed: GoalActKept[] = []; const lines: GoalLine[] = []; const reasons = new Set<GoalTurnReason>();
  for (const act of acts) {
    const sent = now - act.at < ANSWERS_FOR_MS ? sentEmail(act) : undefined; const came = sent === undefined ? undefined : cameBack(sent);
    if (sent === undefined || came === undefined || said.has(came.record_id) || came.received_at <= (act.came_back?.received_at ?? 0)) continue;
    const reason = came.undelivered === true ? 'returned' as const : 'replied' as const;
    said.add(came.record_id); reasons.add(reason);
    changed.push({ ...act, came_back: came, came_back_at: now }); lines.push({ kind: 'reply', text: cameBackText(sent.to, came), would_start: reason });
  }
  return { acts: changed, lines, reasons: [...reasons] };
};

/** The emails it sent that nobody has answered, each with the whole days since. It is news to one turn, and to another only
 *  after as long again: a turn that found nothing to ask them for is not sent after them each time. `acts`: all it asked, the
 *  newest first. `silentSince`: from when nobody there has answered, or nothing once somebody did or where that is not known.
 *
 *  ⛔ LIVE, 2026-12-27: told only that the email had gone, agnes-3.0-flash wrote to a client who had been silent for ten days in
 *  2 of 14 replays, and in 20 of 28 once it was told of this (internal design notes). */
export const goalSilences = (acts: readonly GoalActKept[], silentSince: (sent: GoalSentEmail) => number | undefined, from: {
  readonly now: number;
  readonly days_left: number;
  /** Whom a step of its automations would reach that waits for the owner's yes. */
  readonly waiting: readonly string[];
}): ReadonlyMap<string, number> => {
  const after = from.days_left <= LATE_DAYS ? SILENT_LATE_MS : SILENT_FOR_MS; const silent = new Map<string, number>();
  const emails = acts.filter((act) => act.tool === GOAL_EMAIL_TOOL); const toWhom = (act: GoalActKept): string | undefined => goalTargetAddress(act.targets);
  for (const to of new Set(emails.map(toWhom))) {
    if (to === undefined || from.waiting.includes(goalAddressTarget(to))) continue;
    const theirs = emails.filter((act) => toWhom(act) === to);
    // An email that still waits for the owner's yes asks them already, and a no to one is no to writing to them, while it stands.
    if (theirs.some((act) => act.state === 'waiting' || (act.state === 'refused' && from.now - (act.settled_at ?? act.at) < GOAL_REFUSED_FOR_MS))) continue;
    const sent = theirs.filter((act) => act.state === 'done'); const [act] = sent; const heard = sent.findIndex((one) => one.came_back !== undefined);
    // One that came back says so itself, also once its report is too old to be looked for.
    if (act === undefined || heard === 0 || (heard === -1 ? sent.length : heard) >= SILENT_IN_A_ROW || from.now - act.at >= ANSWERS_FOR_MS) continue;
    const email = sentEmail(act); const since = email === undefined ? undefined : silentSince(email);
    if (since !== undefined && from.now - Math.max(since, act.silence_told_at ?? 0) >= after) silent.set(act.act_id, Math.floor((from.now - since) / DAY));
  }
  return silent;
};

/** What its owner refused in its automations, kept while it stands. */
export const goalRefusals = (kept: readonly GoalRefused[] | undefined, more: readonly Omit<GoalRefused, 'at'>[], now: number): GoalRefused[] =>
  [...(kept ?? []).filter((one) => now - one.at < GOAL_REFUSED_FOR_MS), ...more.map((one) => ({ at: now, ...one }))].slice(-REFUSED_KEPT);

/** The no with its owner's note that still stands over what a turn wants to ask: their newest answer about the same person,
 *  company, record or automation, where a turn has come and gone since. That one worked from the note. A later one hears it once
 *  more before it asks (§5.11). ⛔ LIVE, 2026-12-25: two days after "leave an invoice to Shop email as long as it still has a
 *  reminder to send", a turn that had read this reasoned that it no longer held, and asked for the same email. */
export const goalNoted = (targets: readonly string[], from: {
  readonly acts: readonly GoalActKept[]; readonly mine: readonly string[];
  /** When the turn before this one began. */
  readonly turned_at: number | undefined;
}): GoalActKept | undefined => {
  const when = (act: GoalActKept): number => act.settled_at ?? act.at;
  const [newest] = from.acts.filter((act) => act.kind === 'ask' && !['waiting', 'gone', 'lapsed'].includes(act.state) && goalTargetsMeet(targets, act.targets, from.mine))
    .sort((a, b) => when(b) - when(a));
  return newest?.state === 'refused' && newest.note !== undefined && from.turned_at !== undefined && when(newest) <= from.turned_at ? newest : undefined;
};

/** Why a goal may not ask for something now, said to its turn, or nothing when it may. */
export const goalAskRefused = (wants: { readonly tool: string; readonly targets: readonly string[]; readonly content: string }, from: {
  readonly now: number;
  readonly time_zone: string;
  /** The owner's own addresses. */
  readonly mine: readonly string[];
  /** Everything it asked before. */
  readonly acts: readonly GoalActKept[];
  /** What waits in its automations, each with the automation's name. */
  readonly waiting: readonly { readonly name: string; readonly text: string; readonly targets?: readonly string[] }[];
  readonly refused: readonly GoalRefused[];
}): string | undefined => {
  const meets = (targets: readonly string[] | undefined): boolean => goalTargetsMeet(wants.targets, targets ?? [], from.mine);
  const day = (at: number): string => (assetDateAt(at, from.time_zone) === assetDateAt(from.now, from.time_zone) ? 'today' : `on ${goalDayText(at, from.time_zone)}`);
  const held = from.waiting.find((step) => meets(step.targets));
  if (held !== undefined) {
    return `Not asked. The automation “${held.name}” already waits for the user's yes on this: ${sentence(held.text)}`
      + ' Leave it to that step, and do not do it another way. You are told what they answer.';
  }
  const asks = from.acts.filter((act) => act.kind === 'ask');
  /** The same thing, whatever is said about it, or word for word the same step. */
  const again = (act: GoalActKept): boolean => act.content === wants.content || meets(act.targets);
  const stands = (act: GoalActKept): boolean => from.now - (act.settled_at ?? act.at) < GOAL_REFUSED_FOR_MS;
  const open = asks.find((act) => act.state === 'waiting' && again(act));
  if (open !== undefined) {
    return `Not asked. The user has not answered what you already asked ${day(open.at)}: ${sentence(open.text)} Wait for their answer. Only if what you`
      + ` asked no longer holds, take it back first with ${GOAL_BACK_TOOL}, by its id ${open.act_id}.`;
  }
  const no = asks.find((act) => act.state === 'refused' && again(act) && (act.note === undefined ? stands(act) : act.content === wants.content));
  if (no !== undefined) {
    return `Not asked. The user said no to this ${day(no.settled_at ?? no.at)}: ${sentence(no.text)}${no.note === undefined ? '' : ` Their note: ${sentence(no.note)}`}`
      + ' Go on without it.';
  }
  // One it took back itself was never answered, so it is no yes between them.
  const last = asks.filter((act) => act.tool === wants.tool && act.state !== 'waiting' && act.state !== 'gone')
    .sort((a, b) => (b.settled_at ?? b.at) - (a.settled_at ?? a.at)).slice(0, GOAL_NOES_IN_A_ROW);
  if (last.length === GOAL_NOES_IN_A_ROW && stands(last[0]!) && last.every((act) => act.state === 'refused' && act.note === undefined)) {
    return `Not asked. The user said no the last ${String(GOAL_NOES_IN_A_ROW)} times you asked for this kind of step. Go on without it.`;
  }
  const refused = from.refused.find((one) => from.now - one.at < GOAL_REFUSED_FOR_MS && meets(one.targets));
  if (refused !== undefined) {
    return `Not asked. The user said no to this in an automation ${day(refused.at)}: ${sentence(refused.text)} Do not do it another way.`;
  }
  return undefined;
};
