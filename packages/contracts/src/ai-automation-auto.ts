/** D-410 slice 10, part 4 — Auto switched on (§1.1, §4, §8, §15.5, §17.1).
 *
 *  A new automation starts in rehearsal: it drafts, and asks for everything ranked 2 or more. Its owner switches Auto on
 *  whenever they choose (the owner, 2026-12-11: *"Yes, your call"*), from a review of what it would do: what its grid
 *  would have done with its calls in rehearsal, or that it has made none yet; each cell that lets an action go on its own
 *  and what it allows; the rules it learned, which go at once; and its limits. Only that review's switch sets Auto
 *  (`ai_automation.auto.switch_on`), echoing what the review showed, so a review that no longer holds is read again
 *  first; a save of its settings keeps Auto as it is (`aiAutomationKeepingAuto`). Turn off Auto puts every cell back
 *  to asking, with the automation still running, and ends the rules it learned (ruling 24); switching it back to
 *  today's rules turns Auto off too. Recued keeps each time Auto was switched on, with what the owner was shown, and
 *  when and why it went off.
 *
 *  Everything here is pure. Spec: D-410 §1.1, §4, §12 (slice 10, part 4), §17.1. */
import { INCIDENT_RANKS, gridCells, type ActionRank, type AiAutomationGrid, type IncidentRank } from './ai-automation-grid.js';
import type { AiAutomationGridChoice } from './ai-automation-settings.js';
import type { AiAutomationLimits, DishAiAutomation } from './ai-automation.js';

/** A dish's AI automation as `dishes.update` writes it, Auto kept as it is: only its review's switch sets it, and Turn
 *  off Auto ends it. A request that leaves it out keeps the stored one; one that names the stored one keeps it; one
 *  that names another, or names one where none is kept, is refused (null). Switched back to today's rules, it keeps
 *  none: switching back turns Auto off. */
export const aiAutomationKeepingAuto = <T extends Pick<DishAiAutomation, 'switched_over' | 'auto'>>(
  next: T, stored: Pick<DishAiAutomation, 'auto'> | undefined,
): T | null => {
  const asked = next.auto;
  const kept = stored?.auto;
  if (asked !== undefined && (kept === undefined || asked.on_at !== kept.on_at)) return null;
  const { auto: _asked, ...without } = next;
  return (next.switched_over && kept !== undefined ? { ...without, auto: kept } : without) as T;
};

/** Why a save naming Auto was refused: Auto has a switch of its own. */
export const AI_AUTOMATION_AUTO_SET_BY_SWITCH = 'Auto is switched on from its own review (ai_automation.auto.switch_on),'
  + ' and off with Turn off Auto (ai_automation.auto.turn_off).';

// ── The review ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** `ai_automation.auto.review` — what switching an automation's Auto on would let it do. Sets nothing. */
export interface AiAutomationAutoRequest {
  readonly automation_id: string;
}

/** One column of its grid as Auto lets it act (§4): the case ranks where it acts on its own (Auto), where it tells the
 *  owner first and goes unless stopped (Notify first), and where it learns (Ask until learned). A look or a draft runs
 *  in rehearsal too, so the first column never changes. */
export interface AiAutomationAutoColumn {
  readonly action: Exclude<ActionRank, 1>;
  readonly auto: readonly IncidentRank[];
  readonly notify_first: readonly IncidentRank[];
  readonly learns: readonly IncidentRank[];
}

/** What its grid would have done with the calls it asked the owner about in rehearsal (§1.1): those ranked 2 or more,
 *  since a look or a draft goes on its own in rehearsal too, and a call refused asked nobody. */
export interface AiAutomationAutoRehearsal {
  /** Its last calls read from its log, of every kind. */
  readonly read: number;
  /** Of those, the calls it asked the owner about in rehearsal. */
  readonly total: number;
  /** Its log holds older calls than those read. */
  readonly more: boolean;
  /** Of those it asked about, the ones its grid would have let go without asking: Auto, or Notify first. */
  readonly on_its_own: number;
}

/** One rule it learned, which goes at once once Auto is on (ruling 24): what it lets go, and where it holds. */
export interface AiAutomationAutoLearned {
  readonly what: string;
  readonly where: string;
}

export interface AiAutomationAutoReview {
  readonly automation_id: string;
  /** The automation as its owner named it. Absent: no name could be read. */
  readonly automation_name?: string;
  /** Switched over: only then may Auto be on. */
  readonly switched_over: boolean;
  /** When Auto was switched on. Absent: it is in rehearsal. */
  readonly on_at?: number;
  /** Its grid: one of Recued's presets, or the owner's own cells. */
  readonly grid: AiAutomationGridChoice;
  readonly rehearsal: AiAutomationAutoRehearsal;
  /** The columns where Auto lets it act, in order; none when every cell from the second column on asks. */
  readonly columns: readonly AiAutomationAutoColumn[];
  readonly learned: readonly AiAutomationAutoLearned[];
  /** The limits it acts within now (§4; ruling 11). */
  readonly limits: AiAutomationLimits;
  /** The limits start from the owner's own, not Recued's. */
  readonly limits_owner?: true;
  /** What `ai_automation.auto.switch_on` echoes: what this review showed that Auto would act on (its cells, its
   *  timings, the owner's limits and its rules), never its counts, which move with each call. */
  readonly review_digest: string;
}

/** `ai_automation.auto.switch_on` — the owner's yes to a review: refused when the review no longer holds. */
export interface AiAutomationAutoSwitchOnRequest {
  readonly automation_id: string;
  readonly review_digest: string;
}
/** Auto is on, since `on_at` (the earlier switch's, when it was on already). */
export interface AiAutomationAutoSwitchedOn {
  readonly on_at: number;
}

/** `ai_automation.auto.turn_off` — Turn off Auto: every cell asks again, and the rules it learned end. */
export interface AiAutomationAutoTurnOffRequest {
  readonly automation_id: string;
}
/** `turned_off`: false when it was off already, and nothing changed. */
export interface AiAutomationAutoTurnedOff {
  readonly turned_off: boolean;
  /** The learned rules it ended. */
  readonly rules_ended: number;
}

/** Why Auto went off, as Recued keeps it: Turn off Auto, or the automation switched back to today's rules. */
export type AiAutomationAutoOffWhy = 'turned_off' | 'switched_back';

/** The words for a switch refused because the review moved since the owner read it. */
export const AI_AUTOMATION_AUTO_REVIEW_MOVED = 'What it would do changed since you read it. Read it again before you'
  + ' switch Auto on.';
/** The words for a switch refused because the automation keeps today's rules. */
export const AI_AUTOMATION_AUTO_NOT_SWITCHED_OVER = 'It keeps today\'s rules, so no AI works its emails. Switch it over'
  + ' first.';

/** The columns where Auto lets its grid act (§4), from its cells: each from the second column on that holds an Auto, a
 *  Notify first or an Ask until learned cell. */
export const aiAutomationAutoColumns = (grid: AiAutomationGrid): AiAutomationAutoColumn[] => {
  const cells = gridCells(grid);
  return ([2, 3, 4, 5] as const).flatMap((action) => {
    const where = (cell: string): IncidentRank[] => INCIDENT_RANKS.filter((rank) => cells[rank][action - 1] === cell);
    const column = { action, auto: where('auto'), notify_first: where('notify_first'), learns: where('ask_until_learned') };
    return column.auto.length + column.notify_first.length + column.learns.length > 0 ? [column] : [];
  });
};

const plural = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`;

/** What its grid would have done in rehearsal, in a sentence: "Of the last 12 calls it asked you about in rehearsal,
 *  its grid would have made 9 without asking." Said plainly when there is nothing to count. */
export const aiAutomationAutoRehearsalWords = (rehearsal: AiAutomationAutoRehearsal): string => {
  if (rehearsal.read === 0) return 'It has made no call in rehearsal yet, so there is nothing to compare.';
  if (rehearsal.total === 0) return 'None of its calls in rehearsal asked you, so there is nothing to compare.';
  if (rehearsal.total === 1) {
    return `It asked you about one call in rehearsal, which its grid would have ${rehearsal.on_its_own === 1
      ? 'made without asking' : 'asked you about too'}.`;
  }
  const of = `the ${rehearsal.more ? 'last ' : ''}${String(rehearsal.total)} calls`;
  return `Of ${of} it asked you about in rehearsal, its grid would have made ${String(rehearsal.on_its_own)} without asking.`;
};

const times = (count: number): string => count === 1 ? 'once' : `${String(count)} times`;

/** Its limits, in a sentence: what would go on its own past them waits for the owner (§4; ruling 11). */
export const aiAutomationAutoLimitsWords = (limits: AiAutomationLimits): string =>
  `It acts on its own at most ${times(limits.per_hour)} an hour and ${times(limits.per_day)} a day; past that, what`
  + ' would go waits for you.';

/** Said when no cell from the second column on acts on its own or learns. */
export const AI_AUTOMATION_AUTO_NOTHING_MORE = 'Every cell of its grid asks you, so switching Auto on lets it do nothing'
  + ' more on its own.';
