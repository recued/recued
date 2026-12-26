/** D-410 slice 9, the Automation page's half — an AI automation's own settings, on its own page (ruling 27).
 *
 *  Its grid first (§4): one of Recued's presets, each with what it would have done in the automation's rehearsal
 *  (§1.1), or Custom, the owner's own cells. A change that loosens a cell says what that cell allows before it is
 *  kept; a change that only tightens is kept at once. Part 2, who it serves (§2): the new-sender floor and the
 *  important and blocked lists, by the same rule: what lets its AI do more is said first. Part 3, what it knows and
 *  reads (§6): its notes, from the owner's own, and its lookups of the sender's records, again by the same rule.
 *  Notify first's timings, the limits, the AI line and the digest come with slice 10, where they first act (ruling
 *  27). Its part 4 brings its limits, shown with its busiest hour and day (`ai_automation.limits.history`), and its AI
 *  line, by the same rule: a limit raised is said first, and turning the line off says the EU requires it; then when
 *  each Notify first cell tells the owner, and the short wait, which change when it acts, never what, and so are kept
 *  at once.
 *
 *  Everything here is pure. Spec: D-410 §4, §12 (slice 9), §17.1; ruling 27. */
import {
  ACTION_RANKS, AI_AUTOMATION_LEARN_APPROVALS, AI_AUTOMATION_LEARNED_FOR_MS, GRID_CELLS, GRID_PRESET_NAMES,
  INCIDENT_RANKS, NOTIFY_FIRST_TIMINGS, NOTIFY_FIRST_WAIT_MINUTES_MAX, gridCellKey, gridCells, incidentRankWords,
  notifyFirstTimingFor, notifyFirstWaitMinutes,
  type ActionRank, type AiAutomationGrid, type GridCell, type GridCellKey, type GridNotifyFirst, type GridPresetName,
  type IncidentRank, type NotifyFirstTiming,
} from './ai-automation-grid.js';
// Types alone: What it does reads these words, so a value from it would load the two in a ring (D-410 slice 10, 4c-3).
import type { AiAutomationPresetCounts } from './ai-automation-what-it-does.js';
import {
  AI_AUTOMATION_AI_LINE_DEFAULTS, AI_AUTOMATION_AI_LINE_MAX, AI_AUTOMATION_KNOWLEDGE_REVIEW_DAYS,
  AI_AUTOMATION_LIMIT_HISTORY_DAYS, AI_AUTOMATION_LIMIT_MAX,
  AI_AUTOMATION_LIMIT_RISE, AI_AUTOMATION_PERSON_REPLIES_MAX, AI_AUTOMATION_START_LIMITS, aiAutomationLimits,
  isAiAutomationLimits,
  type AiAutomationLimitCounts, type AiAutomationLimits, type DishAiAutomation,
} from './ai-automation.js';
import type { AiAutomationAutoColumn } from './ai-automation-auto.js';
// D-410 slice 10 — why Recued's checks refused a call, for the digest (types only: neither imports this module).
import type { OpTermRefusalCause } from './op-term-checks.js';
import type { AiAutomationReachRefusal } from './ai-automation-reach.js';

/** `ai_automation.rehearsal.presets` — what each of Recued's presets would have done with the calls an automation's
 *  log keeps (§1.1), for its grid's settings. */
export interface AiAutomationRehearsalPresetsRequest {
  readonly automation_id: string;
}

/** The grid's columns, as §4 heads them. */
export const AI_AUTOMATION_GRID_COLUMN_WORDS: Readonly<Record<ActionRank, string>> = {
  1: 'Look, draft', 2: 'Create inside', 3: 'Change records', 4: 'Send outside', 5: 'Pay, delete',
};

/** A cell, as the owner picks it (§4). */
export const AI_AUTOMATION_GRID_CELL_WORDS: Readonly<Record<GridCell, string>> = {
  auto: 'Auto', notify_first: 'Notify first', ask_until_learned: 'Ask until learned', ask_every_time: 'Ask every time',
  not_allowed: 'Not allowed',
};

/** The grid's choices: Recued's presets, then Custom. */
export const AI_AUTOMATION_GRID_CHOICES = [...GRID_PRESET_NAMES, 'custom'] as const;
export type AiAutomationGridChoice = typeof AI_AUTOMATION_GRID_CHOICES[number];

export const AI_AUTOMATION_GRID_CHOICE_WORDS: Readonly<Record<AiAutomationGridChoice, { readonly name: string; readonly does: string }>> = {
  balanced: { name: 'Balanced', does: 'Recued\'s default.' },
  cautious: { name: 'Cautious', does: 'Asks you more.' },
  hands_off: { name: 'Hands-off', does: 'Does the most on its own.' },
  custom: { name: 'Custom', does: 'Your own cells, starting from the grid it has.' },
};

/** Said wherever a change is weighed: in rehearsal nothing goes without the owner's yes (§1.1). */
export const AI_AUTOMATION_GRID_REHEARSAL_NOTE = 'In rehearsal it still asks you before anything goes out: what a cell'
  + ' lets it do on its own starts once Auto is on.';

/** D-410 slice 10, part 4 — said instead once Auto is on: a cell loosened acts from the next email its AI works, since a
 *  case's turn keeps the grid it started with (its source), or from a paid-documents automation's next document, whose
 *  decision reads the dish as it acts. */
export const aiAutomationGridAutoOnNote = (works?: 'paid_documents'): string => works === 'paid_documents'
  ? 'Auto is on, so what a cell lets it do on its own starts with the next document it makes.'
  : 'Auto is on, so what a cell lets it do on its own starts with the next email it works: one it is working on keeps'
    + ' the cells it started with.';

const plural = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`;

/** What one of Recued's presets would have done with the automation's calls in rehearsal (§1.1): "In rehearsal it
 *  would have made 12 of its last 40 calls without waiting for your yes." Said plainly when there is nothing to
 *  count. */
export const aiAutomationPresetRehearsalWords = (counts: AiAutomationPresetCounts, preset: GridPresetName): string => {
  if (counts.read === 0) return 'It has made no call yet, so there is nothing to compare.';
  if (counts.total === 0) return 'Its log kept no preset\'s choice for its calls, so there is nothing to compare.';
  const of = counts.more ? `its last ${plural(counts.total, 'call', 'calls')}` : `its ${plural(counts.total, 'call', 'calls')}`;
  return `In rehearsal it would have made ${String(counts.on_its_own[preset])} of ${of} without waiting for your yes.`;
};

/** How strict a cell is: Auto least, Not allowed most (`GRID_CELLS` runs that way). */
const strictness = (cell: GridCell): number => GRID_CELLS.indexOf(cell);

/** One cell a change moves. */
export interface AiAutomationGridChange {
  readonly incident: IncidentRank;
  readonly action: ActionRank;
  readonly from: GridCell;
  readonly to: GridCell;
}

/** The cells a new grid loosens, case rank by case rank: each lets its AI do more on its own than before, or do what
 *  was not allowed. A change none of whose cells loosens only tightens, and needs no warning. */
export const aiAutomationGridLoosened = (from: AiAutomationGrid, to: AiAutomationGrid): AiAutomationGridChange[] => {
  const before = gridCells(from);
  const after = gridCells(to);
  return INCIDENT_RANKS.flatMap((incident) => ACTION_RANKS.flatMap((action) => {
    const was = before[incident][action - 1];
    const now = after[incident][action - 1];
    return strictness(now) < strictness(was) ? [{ incident, action, from: was, to: now }] : [];
  }));
};

/** Each column's action, as a cell's words say it. */
const ACTION_SAID: Readonly<Record<ActionRank, { readonly does: string; readonly doing: string; readonly may: string }>> = {
  1: { does: 'looks and drafts', doing: 'looking and drafting', may: 'look or draft' },
  2: { does: 'creates inside Recued', doing: 'creating inside Recued', may: 'create inside Recued' },
  3: { does: 'changes records', doing: 'changing records', may: 'change records' },
  4: { does: 'sends outside', doing: 'sending outside', may: 'send outside' },
  5: { does: 'pays and deletes', doing: 'paying and deleting', may: 'pay or delete' },
};

/** What still holds in a column, whatever its cell (§4 ⚠; §5): a send goes on its own only as a reply in the case,
 *  while the reach is limited; a payment or a delete only on terms complete and in pattern, and Pay out, Buy and Refund
 *  only once the owner lifts them. */
const COLUMN_HOLDS: Partial<Record<ActionRank, string>> = {
  4: ' Only a reply in the case goes, and only while its reach is limited.',
  5: ' Only an op whose terms are complete and in pattern goes, and Pay out, Buy and Refund only once you lift them.',
};

/** What a loosened cell allows, said before the change is kept (§4; slice 9's warnings): "It sends outside on its own
 *  in Normal cases. Only a reply in the case goes, and only while its reach is limited." */
export const aiAutomationCellAllows = (change: Pick<AiAutomationGridChange, 'incident' | 'action' | 'to'>): string => {
  const where = `in ${incidentRankWords(change.incident)} cases`;
  const said = ACTION_SAID[change.action];
  const holds = COLUMN_HOLDS[change.action] ?? '';
  const days = String(Math.round(AI_AUTOMATION_LEARNED_FOR_MS / 86_400_000));
  switch (change.to) {
    case 'auto': return `It ${said.does} on its own ${where}.${holds}`;
    case 'notify_first': return `It ${said.does} ${where} after telling you first, unless you stop it.${holds}`;
    case 'ask_until_learned':
      return `It learns ${said.doing} ${where}: once you approve the same kind of action`
        + ` ${String(AI_AUTOMATION_LEARN_APPROVALS)} times, the next goes on its own for ${days} days.${holds}`;
    case 'ask_every_time': return `It may ${said.may} ${where}, asking you each time, where it was not allowed to.`;
    case 'not_allowed': return `It may never ${said.may} ${where}.`;
  }
};

/** "Routine, Normal and Important": case ranks as one list. */
const ranksListed = (ranks: readonly IncidentRank[]): string => {
  const words = ranks.map(incidentRankWords);
  return words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)!}`;
};

/** "in every case", "in Routine and Normal cases". */
const casesWhere = (ranks: readonly IncidentRank[]): string =>
  ranks.length === INCIDENT_RANKS.length ? 'in every case' : `in ${ranksListed(ranks)} cases`;

/** D-410 slice 10, part 4 — what one column of its grid does once Auto is on, for the review before the switch: where
 *  it acts on its own, where it tells the owner first, and where it learns, with what still holds in the column said
 *  once, after its last line. "It creates inside Recued on its own in Routine and Normal cases." */
export const aiAutomationAutoColumnWords = (column: AiAutomationAutoColumn): string[] => {
  const said = ACTION_SAID[column.action];
  const days = String(Math.round(AI_AUTOMATION_LEARNED_FOR_MS / 86_400_000));
  const lines: string[] = [];
  if (column.auto.length > 0) lines.push(`It ${said.does} on its own ${casesWhere(column.auto)}.`);
  if (column.notify_first.length > 0) {
    lines.push(`It ${said.does} ${casesWhere(column.notify_first)} after telling you first, unless you stop it.`);
  }
  if (column.learns.length > 0) {
    lines.push(`It learns ${said.doing} ${casesWhere(column.learns)}: once you approve the same kind of action`
      + ` ${String(AI_AUTOMATION_LEARN_APPROVALS)} times, the next goes on its own for ${days} days.`);
  }
  const holds = COLUMN_HOLDS[column.action];
  if (holds !== undefined && lines.length > 0) lines[lines.length - 1] = `${lines[lines.length - 1]!}${holds}`;
  return lines;
};

// ── Part 2 — who it serves (§2; ruling 27) ─────────────────────────────────────────────────────────────────────────

export const AI_AUTOMATION_SENDER_WORDS = {
  heading: 'Who it serves',
  lead: 'Who writes can raise a case\'s rank, or keep its AI away from their mail.',
  floor: 'A sender it has never answered starts at Normal',
  floorOn: 'Until it first replies to them, a new sender\'s cases are at least Normal, so Normal\'s row of its grid'
    + ' decides for them.',
  floorOff: 'Off, as in every preset: a new sender\'s case is ranked by what they write, as anyone\'s is.',
  important: 'Important senders',
  importantNote: 'A case from any of them is at least Important.',
  blocked: 'Blocked senders',
  blockedNote: 'Its AI does nothing with their mail: it is left for you.',
  none: 'None.',
  add: 'Add',
  remove: 'Remove',
  addHint: 'An address (ana@example.com) or a whole domain (@example.com).',
  invalid: 'That is neither an address nor a domain starting with @.',
  full: (max: number): string => `A list holds at most ${String(max)}.`,
} as const;

/** One of the two lists, by its setting's name. */
export type AiAutomationSenderList = 'important' | 'blocked';

/** What a change to who it serves lets its AI do that it could not before, each said before the change is kept
 *  (ruling 27): the new-sender floor turned off, an important sender taken off, a blocked one taken off. Empty: the
 *  change only tightens, and is kept at once. */
export const aiAutomationSendersLoosened = (
  before: Pick<DishAiAutomation, 'new_sender_floor' | 'important' | 'blocked'>,
  after: Pick<DishAiAutomation, 'new_sender_floor' | 'important' | 'blocked'>,
): string[] => {
  const gone = (list: AiAutomationSenderList): string[] => {
    const now = new Set(after[list] ?? []);
    return (before[list] ?? []).filter((entry) => !now.has(entry));
  };
  const named = (entries: readonly string[]): string => {
    const shown = entries.slice(0, 5).join(', ');
    return entries.length > 5 ? `${shown} and ${String(entries.length - 5)} more` : shown;
  };
  const out: string[] = [];
  if (before.new_sender_floor === true && after.new_sender_floor !== true) {
    out.push('A new sender\'s case is no longer at least Normal: it is ranked by what they write, so Routine\'s row of'
      + ' its grid can decide for them.');
  }
  const important = gone('important');
  if (important.length > 0) out.push(`No longer at least Important: ${named(important)}. Their cases are ranked by what they write.`);
  const blocked = gone('blocked');
  if (blocked.length > 0) out.push(`No longer blocked: ${named(blocked)}. Its AI works their mail as anyone's.`);
  return out;
};

// ── Part 3 — what it knows and reads (§6; ruling 27) ───────────────────────────────────────────────────────────────

/** `ai_automation.knowledge.read` — its notes and its lookups as its settings show them. */
export interface AiAutomationKnowledgeRequest {
  readonly automation_id: string;
}

/** One of the owner's notes, by its title. */
export interface AiAutomationNoteChoice {
  readonly memory_id: string;
  readonly title: string;
}

/** One lookup Recued declares for a sender's own records (`SENDER_LOOKUPS`), in the owner's words, and whether the
 *  app it reads is installed (null: Recued could not read it). */
export interface AiAutomationLookupChoice {
  readonly op_id: string;
  readonly finds: string;
  readonly app: string;
  readonly installed: boolean | null;
}

export interface AiAutomationKnowledgeRead {
  /** For setup only. The server recognizes a repeat of the same plain note creation. */
  readonly note_create_request_ids?: true;
  /** Older owner notes exist beyond the choices available for setup. */
  readonly recent_notes_only?: true;
  /** Its notes, in its knowledge set's order, each found. */
  readonly notes: readonly AiAutomationNoteChoice[];
  /** The notes its knowledge set names that are gone from the owner's notes. */
  readonly gone: readonly string[];
  /** The owner's other notes, newest first, at most `AI_AUTOMATION_NOTE_CHOICES_MAX`. */
  readonly others: readonly AiAutomationNoteChoice[];
  /** Every lookup Recued declares, in its order. */
  readonly lookups: readonly AiAutomationLookupChoice[];
}

/** The most of the owner's other notes offered at once. */
export const AI_AUTOMATION_NOTE_CHOICES_MAX = 200;

export const AI_AUTOMATION_KNOWS_WORDS = {
  heading: 'What it knows and reads',
  lead: 'Its notes are what it may tell any customer; its lookups, which of the sender\'s own records it may read.',
  notes: 'Its notes',
  notesNote: 'Its AI reads these and may quote them to anyone who writes: keep anything meant only for you out of them.',
  none: 'None yet: it answers from the email alone, and a reply that promises anything asks you every time.',
  choose: 'Choose one of your notes',
  noOthers: 'Every one of your notes is in it already.',
  noNotes: 'You have no notes yet: write one in Data → Memory, then add it here.',
  add: 'Add',
  remove: 'Remove',
  someNote: 'One of your notes',
  full: (max: number): string => `It reads at most ${String(max)} notes: take one off to add another.`,
  gone: (count: number): string => (count === 1
    ? 'One note it was given can no longer be read, so it reads the rest.'
    : `${String(count)} notes it was given can no longer be read, so it reads the rest.`),
  takeGoneOff: 'Take them off',
  reviewedNever: 'They have never been marked reviewed.',
  reviewedOn: (day: string): string => `They were last reviewed on ${day}.`,
  reviewedNote: `Prices and policies change, so What it does counts them as out of date ${String(AI_AUTOMATION_KNOWLEDGE_REVIEW_DAYS)}`
    + ' days after their last review. Mark them Still correct once you have checked them.',
  stillCorrect: 'Still correct',
  lookups: 'Its lookups',
  lookupsNote: 'Only the sender\'s own records, and only once their mail passed its sender check.',
  lookup: (finds: string): string => `Read ${finds}`,
  notInstalled: (app: string): string => `${app} is not installed, so it finds nothing there yet.`,
  installUnread: 'Recued could not read whether its app is installed.',
  reading: 'Reading its notes and lookups…',
  unread: 'Recued could not read its notes and lookups.',
  retry: 'Try again',
} as const;

/** What a change to what it knows and reads lets its AI do that it could not before, said first (ruling 27): a note
 *  added may be quoted to any customer; a lookup added reads a sender's records. Taking either off only tightens. */
export const aiAutomationKnowsLoosened = (
  before: { readonly notes: readonly string[]; readonly lookups: readonly string[] },
  after: { readonly notes: readonly string[]; readonly lookups: readonly string[] },
  named: { readonly note: (memory_id: string) => string; readonly lookup: (op_id: string) => string; readonly publicReplies?: boolean },
): string[] => {
  const added = (was: readonly string[], now: readonly string[]): string[] => now.filter((id) => !was.includes(id));
  const notes = added(before.notes, after.notes).map((id) => `“${named.note(id)}”`);
  const out: string[] = [];
  if (notes.length > 0) {
    const listed = notes.length === 1 ? notes[0]! : `${notes.slice(0, -1).join(', ')} and ${notes.at(-1)!}`;
    out.push(named.publicReplies ? `It may quote ${listed} in public YouTube replies.` : `It may quote ${listed} to anyone who writes.`);
  }
  for (const id of added(before.lookups, after.lookups)) {
    out.push(`It reads ${named.lookup(id)} for a sender whose mail passed its check.`);
  }
  return out;
};

// ── D-410 slice 10, part 4 — its limits and its AI line (§4, §5; rulings 9, 11 and 27) ───────────────────────────────

/** `ai_automation.limits.history` — what its limits follow (§4; ruling 11): its busiest hour and day of the last 30,
 *  counted from its log as its turn counts them. Its settings work out the limits it acts within from these and the
 *  numbers set there (`aiAutomationLimits`), as its turn does, so a number typed says at once what it would mean. */
export interface AiAutomationLimitsHistoryRequest {
  readonly automation_id: string;
}
export type AiAutomationLimitsHistory = Pick<AiAutomationLimitCounts, 'busiest_hour' | 'busiest_day'>;

const times = (count: number): string => (count === 1 ? 'once' : `${String(count)} times`);

export const AI_AUTOMATION_LIMITS_WORDS = {
  heading: 'Its limits',
  lead: 'How often it may act on its own. Past either, what it would do on its own waits for you: the first asks at'
    + ' once, and the rest of that hour in one ask when the hour is up.',
  rehearsal: 'In rehearsal it asks you about everything, so they hold once Auto is on.',
  perHour: 'Times an hour',
  perDay: 'Times a day',
  rises: `Each rises with its history, to ${String(AI_AUTOMATION_LIMIT_RISE)} times its busiest hour and day of the last`
    + ` ${String(AI_AUTOMATION_LIMIT_HISTORY_DAYS)}, and never falls below the number set here.`,
  reading: 'Reading its busiest hour and day…',
  unread: 'Recued could not read its busiest hour and day, so it may act on its own more often than these now.',
  person: `Whatever they are, one person gets at most ${String(AI_AUTOMATION_PERSON_REPLIES_MAX)} replies an hour from`
    + ' it without you.',
  save: 'Save the limits',
  useRecued: 'Use Recued\'s limits',
  invalid: `Each is a whole number from 1 to ${AI_AUTOMATION_LIMIT_MAX.toLocaleString('en-US')}, an hour's no more`
    + ' than a day\'s.',
  raises: 'This lets it act on its own more often:',
  failed: 'Could not save its limits',
} as const;

/** Where its limits start, in a sentence: the owner's, else Recued's (§4; ruling 11). */
export const aiAutomationLimitsStartWords = (settings: Pick<DishAiAutomation, 'limits'>): string => {
  const start = settings.limits ?? AI_AUTOMATION_START_LIMITS;
  const both = `${times(start.per_hour)} an hour and ${times(start.per_day)} a day`;
  return settings.limits !== undefined ? `Yours: ${both}.` : `Recued's, until you set your own: ${both}.`;
};

/** The limits it acts within now, when its history raised either above where it starts (§4; ruling 11); undefined when
 *  it raised neither, and the numbers set are the ones it acts within. */
export const aiAutomationLimitsRaisedWords = (
  settings: Pick<DishAiAutomation, 'limits'>, history: AiAutomationLimitsHistory,
): string | undefined => {
  const start = settings.limits ?? AI_AUTOMATION_START_LIMITS;
  const now = aiAutomationLimits(settings, history);
  const hour = now.per_hour > start.per_hour;
  const day = now.per_day > start.per_day;
  if (!hour && !day) return undefined;
  const which = hour && day ? 'both' : hour ? 'the hour\'s' : 'the day\'s';
  return `Its history raised ${which}: it acts on its own up to ${times(now.per_hour)} an hour and`
    + ` ${times(now.per_day)} a day now.`;
};

/** What a change to its limits lets it do on its own that it could not before, said first (ruling 27): either limit it
 *  acts within rising, as its history has them (none read: as they start). Empty: the change lowers them, or leaves
 *  them where its history holds them, and is kept at once. */
export const aiAutomationLimitsLoosened = (
  before: Pick<DishAiAutomation, 'limits'>, after: Pick<DishAiAutomation, 'limits'>,
  history: AiAutomationLimitsHistory = { busiest_hour: 0, busiest_day: 0 },
): string[] => {
  const was = aiAutomationLimits(before, history);
  const now = aiAutomationLimits(after, history);
  const out: string[] = [];
  if (now.per_hour > was.per_hour) {
    out.push(`It may act on its own up to ${times(now.per_hour)} an hour, not ${times(was.per_hour)}.`);
  }
  if (now.per_day > was.per_day) out.push(`It may act on its own up to ${times(now.per_day)} a day, not ${times(was.per_day)}.`);
  return out;
};

/** The limits as typed in its settings, or null when either is not a whole number from 1 to the most, or the hour's is
 *  more than the day's: the server's own test (`isAiAutomationLimits`). */
export const aiAutomationLimitsTyped = (per_hour: string, per_day: string): AiAutomationLimits | null => {
  const whole = (typed: string): number => (/^\s*\d{1,9}\s*$/u.test(typed) ? Number(typed.trim()) : Number.NaN);
  const limits = { per_hour: whole(per_hour), per_day: whole(per_day) };
  return isAiAutomationLimits(limits) ? limits : null;
};

export const AI_AUTOMATION_AI_LINE_WORDS = {
  heading: 'Its AI line',
  lead: 'Each reply it sends ends with this line, so whoever reads it knows an AI wrote it.',
  recued: 'Recued\'s words. Write your own in their place, then save.',
  own: 'Your own words.',
  off: 'Off: its replies do not say an AI wrote them.',
  save: 'Save the line',
  useRecued: 'Use Recued\'s words',
  turnOff: 'Turn it off',
  turnOn: 'Turn it on',
  long: `At most ${String(AI_AUTOMATION_AI_LINE_MAX)} characters.`,
  offAsk: 'Turn off its AI line?',
  offWhy: 'Since 2 August 2026, the EU\'s AI Act requires telling people they are dealing with an AI, unless it is'
    + ' obvious (Article 50(1)). Its replies would no longer say an AI wrote them.',
  offCancel: 'Keep the line',
  failed: 'Could not save its AI line',
} as const;

/** What keeping the AI line typed in its settings sets (§5; ruling 9, Q10): the owner's own words; `undefined`,
 *  Recued's in its voice (typed as Recued's own words); `''`, none (nothing typed), which turning it off asks about
 *  first; or null when it is the line its replies carry already. */
export const aiAutomationAiLineTyped = (settings: Pick<DishAiAutomation, 'voice'>, typed: string): string | undefined | null => {
  const line = typed.trim();
  const own = settings.voice?.ai_line?.trim();
  const next = line === AI_AUTOMATION_AI_LINE_DEFAULTS[settings.voice?.speaks_for ?? 'business'] ? undefined : line;
  return next === own ? null : next;
};

// ── D-410 slice 10, part 4 — when its Notify first cells tell the owner (§4.1; ruling 9) ─────────────────────────────

/** One Notify first cell of its grid, with when it tells the owner: the owner's timing for it, else Recued's (§4.1). */
export interface AiAutomationNotifyFirstCell {
  readonly incident: IncidentRank;
  readonly action: ActionRank;
  readonly key: GridCellKey;
  readonly timing: NotifyFirstTiming;
}

/** Its grid's Notify first cells, row by row, each with its timing. */
export const aiAutomationNotifyFirstCells = (grid: AiAutomationGrid): AiAutomationNotifyFirstCell[] => {
  const cells = gridCells(grid);
  return INCIDENT_RANKS.flatMap((incident) => ACTION_RANKS
    .filter((action) => cells[incident][action - 1] === 'notify_first')
    .map((action) => ({ incident, action, key: gridCellKey(incident, action), timing: notifyFirstTimingFor(grid, incident, action) })));
};

/** A cell of its grid as the grid names it: "Normal cases, Send outside". */
export const aiAutomationGridCellWords = (incident: IncidentRank, action: ActionRank): string =>
  `${incidentRankWords(incident)} cases, ${AI_AUTOMATION_GRID_COLUMN_WORDS[action]}`;

/** Each timing, as the owner picks it, and what it does (§4.1). Each message's call goes an hour after the message reaches
 *  the owner (*recommended*; the owner cannot set the hour yet). */
export const AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS: Readonly<Record<NotifyFirstTiming, { readonly name: string; readonly does: string }>> = {
  short_wait: { name: 'After a short wait', does: 'Its own notice at once, and it goes after the wait unless you stop it.' },
  your_day: {
    name: 'In Your day',
    does: 'Listed in your morning message, and it goes an hour after that reaches you unless you stop it.',
  },
  close_the_day: {
    name: 'In Close the day',
    does: 'Listed in your evening notice, and it goes an hour after that reaches you unless you stop it.',
  },
};

export const AI_AUTOMATION_NOTIFY_FIRST_WORDS = {
  heading: 'When it tells you first',
  lead: 'A Notify first cell tells you what it is about to do, then does it unless you stop it. Each picks when it tells'
    + ' you.',
  rehearsal: 'In rehearsal it asks you about everything, so these hold once Auto is on.',
  messages: 'While that message is off, or reaches you only in the app, what waits for it asks you instead.',
  save: 'Save the timings',
  wait: 'Minutes the short wait lasts',
  waitRange: `From 1 to ${NOTIFY_FIRST_WAIT_MINUTES_MAX.toLocaleString('en-US')}, a day: a longer wait is what Your day and`
    + ' Close the day are for.',
  saveWait: 'Save the wait',
  useRecued: 'Use Recued\'s wait',
  invalid: `A whole number of minutes from 1 to ${NOTIFY_FIRST_WAIT_MINUTES_MAX.toLocaleString('en-US')}.`,
  failed: 'Could not save when it tells you',
} as const;

/** Whose its short wait is, and how long. */
export const aiAutomationNotifyFirstWaitWords = (grid: AiAutomationGrid): string => {
  const minutes = notifyFirstWaitMinutes(grid);
  const said = `${String(minutes)} minute${minutes === 1 ? '' : 's'}`;
  return grid.notify_first?.wait_minutes !== undefined ? `Yours: ${said}.` : `Recued's, until you set your own: ${said}.`;
};

/** The short wait as typed, or null when it is not a whole number of minutes from 1 to a day: only what the server keeps. */
export const aiAutomationNotifyFirstWaitTyped = (typed: string): number | null => {
  if (!/^\s*\d{1,4}\s*$/u.test(typed)) return null;
  const minutes = Number(typed.trim());
  return minutes >= 1 && minutes <= NOTIFY_FIRST_WAIT_MINUTES_MAX ? minutes : null;
};

/** Its grid's Notify first settings with the owner's choices (§4.1): each timing chosen, the others as they were (a
 *  timing stays with its cell while the cell is set to something else), and the wait (null: Recued's; absent: as it
 *  was). Undefined when nothing is left to keep. */
export const aiAutomationNotifyFirstWith = (
  grid: AiAutomationGrid,
  change: {
    readonly timings?: Readonly<Partial<Record<GridCellKey, NotifyFirstTiming>>>;
    readonly wait_minutes?: number | null;
  },
): GridNotifyFirst | undefined => {
  const timings = { ...(grid.notify_first?.timings ?? {}), ...(change.timings ?? {}) };
  const wait = change.wait_minutes === undefined ? grid.notify_first?.wait_minutes : change.wait_minutes ?? undefined;
  const next: GridNotifyFirst = {
    ...(Object.keys(timings).length > 0 ? { timings } : {}),
    ...(wait !== undefined ? { wait_minutes: wait } : {}),
  };
  return Object.keys(next).length > 0 ? next : undefined;
};

// ── D-410 slice 10, part 4 — the messages its Notify first cells wait for (§4.1) ───────────────────────────────────

/** A message a Notify first cell can wait for: "Your day", the daily stream's message, or Close the day, D-343's evening
 *  notice. */
export type AiAutomationDayMessageTiming = Exclude<NotifyFirstTiming, 'short_wait'>;
export const AI_AUTOMATION_DAY_MESSAGE_TIMINGS = [
  'your_day', 'close_the_day',
] as const satisfies readonly AiAutomationDayMessageTiming[];

/** What else "Your day" brings each time, as Today names its parts; and (D-410 slice 10) the digest, when it goes daily. */
export type AiAutomationDayMessagePart = 'agenda' | 'coming_up' | 'due_today' | 'reminders' | 'suggestions' | 'automations';
export const AI_AUTOMATION_DAY_MESSAGE_PARTS = [
  'agenda', 'coming_up', 'due_today', 'reminders', 'suggestions', 'automations',
] as const satisfies readonly AiAutomationDayMessagePart[];

/** A message as the server has it: on or off; whether its delivery reaches the owner on a channel of theirs besides the
 *  app, whether it is on or not (what waits for it waits only while it is on and does, else it asks, §4.1); the time it
 *  goes (HH:MM, in the server's zone); and what else it brings each time ("Your day"'s parts that are on; Close the
 *  day's none, since it always lists the day and asks what the owner did). */
export interface AiAutomationDayMessage {
  readonly on: boolean;
  readonly reaches: boolean;
  readonly time: string;
  readonly brings: readonly AiAutomationDayMessagePart[];
}

/** `ai_automation.notify_first.messages`, asked with nothing: each message, or null when this server cannot tell. */
export interface AiAutomationDayMessages {
  readonly your_day: AiAutomationDayMessage | null;
  readonly close_the_day: AiAutomationDayMessage | null;
}

export const AI_AUTOMATION_DAY_MESSAGE_NAMES: Readonly<Record<AiAutomationDayMessageTiming, string>> = {
  your_day: 'Your day', close_the_day: 'Close the day',
};

const DAY_MESSAGE_PART_WORDS: Readonly<Record<AiAutomationDayMessagePart, string>> = {
  agenda: 'the Agenda', coming_up: 'Coming up', due_today: 'Due today', reminders: 'your reminders',
  suggestions: 'AI suggestions', automations: 'what your AI automations did',
};

const listed = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;

export const AI_AUTOMATION_DAY_MESSAGE_WORDS = {
  /** Where its message goes is set on Today. */
  where: 'Choose where it goes on Today',
  whereHref: '#today/stream',
  turnOn: (timing: AiAutomationDayMessageTiming): string => `Turn on ${AI_AUTOMATION_DAY_MESSAGE_NAMES[timing]}`,
  keep: 'Turn it on',
  keepAndSave: (count: number): string => (count === 1 ? 'Turn it on and save' : 'Turn both on and save'),
  /** Saving timings that wait for a message that is off turns it on: said first. */
  chosenOff: (timings: readonly AiAutomationDayMessageTiming[]): string =>
    `${listed(timings.map((timing) => AI_AUTOMATION_DAY_MESSAGE_NAMES[timing]))} ${timings.length === 1 ? 'is' : 'are'} off:`
      + ` saving these timings turns ${timings.length === 1 ? 'it' : 'them'} on.`,
  failed: (timing: AiAutomationDayMessageTiming): string => `Could not turn on ${AI_AUTOMATION_DAY_MESSAGE_NAMES[timing]}`,
  unread: 'Recued could not read whether Your day and Close the day are on.',
} as const;

/** How a message stands for what waits for it: on and reaching the owner beyond the app, it carries what waits for it;
 *  otherwise what waits for it asks instead. */
export const aiAutomationDayMessageStateWords = (
  timing: AiAutomationDayMessageTiming, message: AiAutomationDayMessage,
): string => {
  const name = AI_AUTOMATION_DAY_MESSAGE_NAMES[timing];
  if (!message.on) return `${name} is off, so what waits for it asks you instead.`;
  return message.reaches ? `${name} is on, at ${message.time}.`
    : `${name} reaches you only in the app, so what waits for it asks you instead.`;
};

/** What turning a message on brings, said first (§4.1): when it goes, what else it carries each time, and, when it would
 *  reach the owner only in the app, that what waits for it would still ask. "Your day" goes only on a day it has
 *  something to list (a stream's empty message is not sent); Close the day goes every evening, as it always asks. */
export const aiAutomationDayMessageBringsWords = (
  timing: AiAutomationDayMessageTiming, message: AiAutomationDayMessage,
): string => {
  const name = AI_AUTOMATION_DAY_MESSAGE_NAMES[timing];
  const parts = AI_AUTOMATION_DAY_MESSAGE_PARTS.filter((part) => message.brings.includes(part))
    .map((part) => DAY_MESSAGE_PART_WORDS[part]);
  const goes = timing === 'your_day'
    ? `Turning on ${name} sends it at ${message.time} each day it has something to list: `
      + `${listed([...parts, 'what waits for it'])}.`
    : `Turning on ${name} sends it every day at ${message.time}, quiet days included, to ask what you did, and it lists what`
      + ' waits for it.';
  return message.reaches ? goes
    : `${goes} It would reach you only in the app, so what waits for it would still ask you until you choose where it goes`
      + ' on Today.';
};

/** The messages its Notify first cells wait for, in the grid's order of timings: those of `timings` other than the short
 *  wait, once each. */
export const aiAutomationDayMessagesUsed = (timings: Iterable<NotifyFirstTiming>): AiAutomationDayMessageTiming[] => {
  const used = new Set(timings);
  return AI_AUTOMATION_DAY_MESSAGE_TIMINGS.filter((timing) => used.has(timing));
};

// ── D-410 slice 10, part 4, step 4c-3 — when its Notify first cells tell the owner, as What it does says it ──────────

/** "a", "a or b", "a, b or c". */
const orListed = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items.at(-1) ?? ''}`;

/** When its Notify first cells tell the owner, for What it does (§17.3; §4.1): a sentence for each timing its cells use,
 *  saying what they do and where, how it tells the owner, and when it goes unless stopped; in rehearsal, as it will once
 *  Auto is on. A message read as on and reaching the owner is said with its time; one that is off, or reaches the owner
 *  only in the app, What it does says apart, as a gap. */
export interface AiAutomationNotifyFirstTells {
  readonly timing: NotifyFirstTiming;
  readonly text: string;
}
export const aiAutomationNotifyFirstTellsWords = (
  grid: AiAutomationGrid, autoOn: boolean, messages?: AiAutomationDayMessages,
): AiAutomationNotifyFirstTells[] => {
  const cells = aiAutomationNotifyFirstCells(grid);
  return NOTIFY_FIRST_TIMINGS.flatMap((timing): AiAutomationNotifyFirstTells[] => {
    const these = cells.filter((cell) => cell.timing === timing);
    if (these.length === 0) return [];
    // What its cells of this timing do, column by column, each with the cases it does it in.
    const does = ACTION_RANKS.flatMap((action) => {
      const ranks = these.filter((cell) => cell.action === action).map((cell) => cell.incident);
      return ranks.length === 0 ? []
        : [`${ACTION_SAID[action].does} ${casesWhere(ranks)}`];
    });
    const before = `${autoOn ? 'Before' : 'Once Auto is on, before'} it ${orListed(does)}, it`;
    if (timing === 'short_wait') {
      const minutes = notifyFirstWaitMinutes(grid);
      return [{
        timing,
        text: `${before} tells you what it is about to do in a notice of its own, and goes ahead ${String(minutes)}`
          + ` minute${minutes === 1 ? '' : 's'} later unless you stop it.`,
      }];
    }
    const message = messages?.[timing];
    const at = message?.on === true && message.reaches ? ` at ${message.time}` : '';
    const where = timing === 'your_day' ? `Your day, your morning message${at}` : `Close the day, your evening notice${at}`;
    return [{
      timing,
      text: `${before} lists what it is about to do in ${where}, and goes ahead an hour after that reaches you unless`
        + ' you stop it.',
    }];
  });
};

// ── D-410 slice 10 — the digest (§8, §11 Q3; ruling 27) ─────────────────────────────────────────────────────────────

/** How often the digest goes (§11 Q3, ruling 4): in "Your day", in "Your week", or not at all; daily by default (§8).
 *  Its own setting, apart from the old Coming up message's, which the server still calls `digest`. */
export const AI_AUTOMATION_DIGEST_CHOICES = ['daily', 'weekly', 'off'] as const;
export type AiAutomationDigestChoice = typeof AI_AUTOMATION_DIGEST_CHOICES[number];
export const AI_AUTOMATION_DIGEST_DEFAULT: AiAutomationDigestChoice = 'daily';
export const isAiAutomationDigestChoice = (value: unknown): value is AiAutomationDigestChoice =>
  typeof value === 'string' && (AI_AUTOMATION_DIGEST_CHOICES as readonly string[]).includes(value);

/** What it counts: the 24 hours before its message, or the 7 days. */
export type AiAutomationDigestSpan = 'day' | 'week';
export const AI_AUTOMATION_DIGEST_SPAN_MS: Readonly<Record<AiAutomationDigestSpan, number>> = {
  day: 24 * 60 * 60 * 1000, week: 7 * 24 * 60 * 60 * 1000,
};

/** What one AI automation did in the span, as its server counts it (§8; §7.2, §7.3). */
export interface AiAutomationDigestCounts {
  /** What went without the owner, by the grid's column, 2 to 5 (a draft is not counted): its cells' Auto, a rule it
   *  learned, and Notify first's calls that went. Never in rehearsal, where nothing goes on its own. */
  readonly on_its_own: Readonly<Partial<Record<ActionRank, number>>>;
  /** Support cases resolved; `resolved_unconfirmed` is how many of them closed without the customer's confirmation (7
   *  quiet days after a fix went out), which the digest lists apart (§7.2). */
  readonly resolved: number;
  readonly resolved_unconfirmed: number;
  /** Cases its playbook handed to the owner. D-410 slice 12e, its eighth part — as its step hands one over, in every
   *  playbook: those with no escalated state of their own too (an invoice, an errand, a store's order, a tenant's
   *  request, rent), which were not counted before. Never a case the owner held already, nor one they took over. */
  readonly escalated: number;
  /** Sales cases that became a lead. */
  readonly leads: number;
  /** D-410 slice 12a (§7.5) — follow-up cases closed with no answer after their last follow-up. */
  readonly no_answer: number;
  /** …and those closed because the follow-up their turn was asked for did not go in time (the turn did not start, say):
   *  said apart, since the follow-up the owner gave it never went, and the digest is where the owner hears of it. */
  readonly follow_up_unsent: number;
  /** D-410 slice 12c (§7.5, ruling 30) — its errands that closed: bills paid (the owner's Paid, or their commitment marked
   *  done), renewals the owner kept, and subscriptions their company confirmed cancelled. One whose date passed, or that
   *  was closed elsewhere, is not counted: the digest says only what happened. */
  readonly errands_paid: number;
  readonly errands_kept: number;
  readonly errands_cancelled: number;
  /** D-410 slice 12e, its eighth part (§7.5; rulings 32 and 34) — its tenants' repairs: reported to the owner, as its
   *  step handed each to them (`repair`); sent to their contractor, Recued's email to them gone on the owner's yes; and
   *  done, as the tenant or the owner said. Each case once in a digest, as every end is: counted by repair, never by
   *  contractor, whom two repairs may share. A day the contractor gave is not counted: the owner's no to its notice can
   *  say it was not this repair's. */
  readonly repairs_reported: number;
  readonly repairs_contractor_asked: number;
  readonly repairs_done: number;
  /** …and its tenants reminded of their rent: a reminder gone, each tenancy once in a digest. Rent paid is not counted:
   *  Rental Book knows of a payment only once the owner records it (ruling 34). */
  readonly rent_reminded: number;
  /** Calls its grid does not allow, refused. A pause, or a case the owner holds, is no refusal. */
  readonly refused: number;
  /** D-410 slice 10 (§8) — the calls Recued's checks refused after its grid let them through: a record check's, or its
   *  reach's, by cause. */
  readonly checks_refused?: Readonly<Partial<Record<AiAutomationDigestRefusalCause, number>>>;
  /** …and the calls that ran on the owner's word, no proof behind them (§3.4, 9 and 10), by op in the owner's words, most
   *  first: where proof needs another source. */
  readonly on_owner_word?: readonly { readonly op: string; readonly count: number }[];
  /** Emails it read that had nothing to answer. */
  readonly nothing_to_answer: number;
}

/** D-410 slice 10 (§8) — why Recued's checks refused one of an automation's calls, as its digest counts them: a record
 *  check's cause (`OpTermRefusal`), or its reach's. A refusal by its own grid (Not allowed) is `refused`. */
export type AiAutomationDigestRefusalCause = OpTermRefusalCause | AiAutomationReachRefusal;

/** Each cause, as the digest says it: about the call and its record, never naming either, so the line can go to any
 *  channel the owner picks. In this order where two have the same count. */
const DIGEST_REFUSAL_SAID: Readonly<Record<AiAutomationDigestRefusalCause, string>> = {
  not_its_counterparty: 'it was for someone its record does not name',
  not_the_cases: 'its record was not the sender\'s',
  more_than_due: 'the amount was more than its record still has due',
  not_the_amount: 'the amount was not its record\'s',
  currency_differs: 'the currency was not its record\'s',
  amount_unreadable: 'the amount could not be read as money',
  already_done: 'its record was settled already',
  under_way: 'something settling its record was under way',
  condition: 'its record did not meet its pack\'s condition',
  owner_check: 'a check of yours did not vouch for it',
  not_free: 'the time it asked for was not free',
  // D-410 slice 12a, step 1 — the stop list (Purpose, §3.2).
  stop_list: 'it was a message nobody asked for, to someone on your stop list',
  record_missing: 'its record was not there',
  record_unreadable: 'Recued could not read its record',
  not_in_reach: 'it asked to read what you have not let it read',
  not_a_sender_lookup: 'Recued could not point its lookup at the sender',
  sender_not_checked: 'the sender\'s email did not pass its sender check',
};
const DIGEST_REFUSAL_CAUSES = Object.keys(DIGEST_REFUSAL_SAID) as AiAutomationDigestRefusalCause[];
export const isAiAutomationDigestRefusalCause = (value: unknown): value is AiAutomationDigestRefusalCause =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(DIGEST_REFUSAL_SAID, value);

/** One automation in the digest: its name, and what it did, or that Recued could not read it. */
export interface AiAutomationDigestEntry {
  /** D-410 slice 10, the digest's third step, its third part (§17.1) — its dish, which the sentences counted from its
   *  log link to. Absent: they link nowhere. */
  readonly automation_id?: string;
  readonly name: string;
  readonly counts: AiAutomationDigestCounts | 'unreadable';
}

/** D-410 slice 10, the digest's third step, its third part (§8, §17.1) — what a digest counted of an automation's log,
 *  which the sentence saying it links to: what went on its own (`on_its_own`), or the calls its grid refused
 *  (`refused`), in the `span` before `at`. The log then shows those entries alone, as the digest counted them. */
export const AI_AUTOMATION_LOG_COUNTED_KINDS = ['on_its_own', 'refused'] as const;
export type AiAutomationLogCountedKind = typeof AI_AUTOMATION_LOG_COUNTED_KINDS[number];
export interface AiAutomationLogCounted {
  readonly kind: AiAutomationLogCountedKind;
  readonly span: AiAutomationDigestSpan;
  /** When the digest read it: its span ends here. */
  readonly at: number;
}
const isLogCountedKind = (value: unknown): value is AiAutomationLogCountedKind =>
  typeof value === 'string' && (AI_AUTOMATION_LOG_COUNTED_KINDS as readonly string[]).includes(value);
const isDigestSpan = (value: unknown): value is AiAutomationDigestSpan => value === 'day' || value === 'week';
export const isAiAutomationLogCounted = (value: unknown): value is AiAutomationLogCounted => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const counted = value as Record<string, unknown>;
  return Object.keys(counted).every((key) => key === 'kind' || key === 'span' || key === 'at')
    && isLogCountedKind(counted.kind) && isDigestSpan(counted.span)
    && typeof counted.at === 'number' && Number.isSafeInteger(counted.at) && counted.at >= 0;
};
/** What an address's three parts say a log shows (`<kind>/<span>/<at>`, `at` in decimal ms), or null for any other. */
export const aiAutomationLogCountedFrom = (kind: string, span: string, at: string): AiAutomationLogCounted | null => {
  if (!isLogCountedKind(kind) || !isDigestSpan(span) || !/^\d{1,16}$/u.test(at)) return null;
  const counted = { kind, span, at: Number(at) };
  return isAiAutomationLogCounted(counted) ? counted : null;
};

/** The collection of a digest's link to an automation's log, as a mention of the message's (D-338 §11) names it: the app
 *  opens its `ref` at the log, showing what the digest counted. */
export const AI_AUTOMATION_LOG_MENTION = 'ai_automation_log';
/** An automation's dish id, as the log's link carries it. */
const LOG_DISH_ID = /^dsh_[A-Za-z0-9_-]{1,120}$/u;
/** The link's `ref.id`: `<dish>.<kind>.<span>.<at>`. A dish id holds no dot. */
export const aiAutomationLogMentionId = (automation_id: string, counted: AiAutomationLogCounted): string =>
  `${automation_id}.${counted.kind}.${counted.span}.${String(counted.at)}`;
export const parseAiAutomationLogMentionId = (id: string):
  { readonly automation_id: string; readonly counted: AiAutomationLogCounted } | null => {
  const parts = id.split('.');
  if (parts.length !== 4 || !LOG_DISH_ID.test(parts[0]!)) return null;
  const counted = aiAutomationLogCountedFrom(parts[1]!, parts[2]!, parts[3]!);
  return counted === null ? null : { automation_id: parts[0]!, counted };
};

export const AI_AUTOMATION_DIGEST_WORDS = {
  /** The section's heading in "Your day" or "Your week". */
  heading: (span: AiAutomationDigestSpan): string =>
    `Your AI automations, the last ${span === 'day' ? '24 hours' : '7 days'}`,
  unreadable: 'Recued could not read what it did.',
} as const;

/** Each column's action, done. */
const ACTION_DONE: Readonly<Record<Exclude<ActionRank, 1>, string>> = {
  2: 'created inside Recued', 3: 'changed records', 4: 'sent outside', 5: 'paid or deleted',
};
const DIGEST_RANKS = [2, 3, 4, 5] as const;
const countOf = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`;

/** A sentence of an automation's line, and what it counted of its log, which it links to; none for the rest. */
interface DigestSentence {
  readonly text: string;
  readonly counted?: AiAutomationLogCountedKind;
}

/** What one automation did, in the digest's words: what it did on its own, its cases' ends, the emails with nothing to
 *  answer, what its grid refused, what Recued's checks refused (by cause, most first), and what ran on the owner's
 *  word (by op), each said only when there is some. Empty when it did none of them. */
export const aiAutomationDigestSaid = (counts: AiAutomationDigestCounts): string[] =>
  digestSentences(counts).map(({ text }) => text);

/** …each with what it counted of the automation's log: what went on its own, and what its grid refused. The rest are
 *  counted elsewhere (its cases' ends, its messages, Recued's checks, the owner's word), which no log in the app holds. */
const digestSentences = (counts: AiAutomationDigestCounts): DigestSentence[] => {
  const done = DIGEST_RANKS.flatMap((rank) => {
    const count = counts.on_its_own[rank] ?? 0;
    return count > 0 ? [`${ACTION_DONE[rank]} ${count === 1 ? 'once' : `${String(count)} times`}`] : [];
  });
  const unconfirmed = Math.min(counts.resolved_unconfirmed, counts.resolved);
  const ends = [
    ...(counts.resolved > 0 ? [`${countOf(counts.resolved, 'case', 'cases')} resolved${unconfirmed > 0
      ? `, ${String(unconfirmed)} of ${counts.resolved === 1 ? 'it' : 'them'} without the customer's confirmation` : ''}`] : []),
    ...(counts.escalated > 0 ? [`${countOf(counts.escalated, 'case', 'cases')} handed to you`] : []),
    ...(counts.leads > 0 ? [countOf(counts.leads, 'new lead', 'new leads')] : []),
    // D-410 slice 12a (§7.5) — its follow-ups' ends: one that never went is never said as one nobody answered.
    ...(counts.no_answer > 0
      ? [`${countOf(counts.no_answer, 'message', 'messages')} it followed up got no answer`] : []),
    ...(counts.follow_up_unsent > 0 ? [`${countOf(counts.follow_up_unsent, 'case', 'cases')} closed when ${
      counts.follow_up_unsent === 1 ? 'its follow-up' : 'their follow-ups'} did not go`] : []),
    // D-410 slice 12c (§7.5) — its errands' ends: a subscription is said cancelled only on its company's word.
    ...(counts.errands_paid > 0 ? [`${countOf(counts.errands_paid, 'bill', 'bills')} paid`] : []),
    ...(counts.errands_kept > 0 ? [`${countOf(counts.errands_kept, 'renewal', 'renewals')} kept`] : []),
    ...(counts.errands_cancelled > 0
      ? [`${countOf(counts.errands_cancelled, 'subscription', 'subscriptions')} cancelled`] : []),
    // D-410 slice 12e, its eighth part — its tenants' repairs and rent, by repair and by tenancy.
    ...(counts.repairs_reported > 0 ? [`${countOf(counts.repairs_reported, 'repair', 'repairs')} reported to you`] : []),
    ...(counts.repairs_contractor_asked > 0 ? [`${countOf(counts.repairs_contractor_asked, 'repair', 'repairs')} sent to ${
      counts.repairs_contractor_asked === 1 ? 'its contractor' : 'their contractors'}`] : []),
    ...(counts.repairs_done > 0 ? [`${countOf(counts.repairs_done, 'repair', 'repairs')} done`] : []),
    ...(counts.rent_reminded > 0 ? [`${countOf(counts.rent_reminded, 'tenant', 'tenants')} reminded of their rent`] : []),
  ];
  const said = (text: string): DigestSentence => ({ text });
  return [
    ...(done.length > 0 ? [{ text: `On its own, it ${listed(done)}.`, counted: 'on_its_own' as const }] : []),
    ...(ends.length > 0 ? [said(`${ends.join('; ')}.`)] : []),
    ...(counts.nothing_to_answer > 0 ? [said(`${countOf(counts.nothing_to_answer, 'email', 'emails')} had nothing to answer.`)] : []),
    ...(counts.refused > 0
      ? [{ text: `It refused ${countOf(counts.refused, 'call', 'calls')} its grid does not allow.`, counted: 'refused' as const }] : []),
    ...checksRefusedSaid(counts.checks_refused ?? {}).map(said),
    ...ownerWordSaid(counts.on_owner_word ?? []).map(said),
  ];
};

/** "Recued refused 3 of its calls: 2 because …; 1 because …", or, for one cause, "… 2 of its calls because …". */
const checksRefusedSaid = (refused: Readonly<Partial<Record<AiAutomationDigestRefusalCause, number>>>): string[] => {
  const causes = DIGEST_REFUSAL_CAUSES.map((cause) => ({ cause, count: refused[cause] ?? 0 }))
    .filter(({ count }) => Number.isSafeInteger(count) && count > 0).sort((a, b) => b.count - a.count);
  const total = causes.reduce((sum, { count }) => sum + count, 0);
  if (causes.length === 0) return [];
  const calls = total === 1 ? 'one of its calls' : `${String(total)} of its calls`;
  return [causes.length === 1 ? `Recued refused ${calls} because ${DIGEST_REFUSAL_SAID[causes[0]!.cause]}.`
    : `Recued refused ${calls}: ${causes.map(({ cause, count }) => `${String(count)} because ${DIGEST_REFUSAL_SAID[cause]}`).join('; ')}.`];
};

/** "It ran on your word, with no proof behind it: Create a refund (2 times); Send an invoice (once)." */
const ownerWordSaid = (ops: readonly { readonly op: string; readonly count: number }[]): string[] => {
  const said = ops.filter(({ count }) => Number.isSafeInteger(count) && count > 0)
    .map(({ op, count }) => `${op} (${count === 1 ? 'once' : `${String(count)} times`})`);
  return said.length === 0 ? [] : [`It ran on your word, with no proof behind it: ${said.join('; ')}.`];
};

/** The digest's section of a day message (§8): its heading, then a line for each automation with anything to say, by
 *  name; nothing at all when none has. An automation Recued could not read says so. */
export const aiAutomationDigestLines = (
  span: AiAutomationDigestSpan, entries: readonly AiAutomationDigestEntry[],
): string[] => {
  const lines = entries.flatMap((entry): string[] => {
    const said = entry.counts === 'unreadable' ? [AI_AUTOMATION_DIGEST_WORDS.unreadable] : aiAutomationDigestSaid(entry.counts);
    return said.length === 0 ? [] : [`${entry.name}: ${said.join(' ')}`];
  });
  return lines.length === 0 ? [] : [AI_AUTOMATION_DIGEST_WORDS.heading(span), ...lines];
};

/** A link in a message's text (D-338 §11): its words, and the record they open. */
export interface AiAutomationDigestMention {
  readonly text: string;
  readonly ref: { readonly collection: string; readonly id: string };
}

/** D-410 slice 10, the digest's third step, its third part (§17.1) — the section's links, in the order its lines say
 *  them: each sentence counted from an automation's log, without its full stop, opens that log showing what it counted
 *  in the `span` before `at`. A sentence counted elsewhere, an automation Recued could not read, and one with no dish
 *  named link nowhere. The app finds each in the text after the one before it. */
export const aiAutomationDigestMentions = (
  span: AiAutomationDigestSpan, at: number, entries: readonly AiAutomationDigestEntry[],
): AiAutomationDigestMention[] => entries.flatMap((entry): AiAutomationDigestMention[] => {
  const automation_id = entry.automation_id;
  if (automation_id === undefined || !LOG_DISH_ID.test(automation_id) || entry.counts === 'unreadable') return [];
  return digestSentences(entry.counts).flatMap(({ text, counted }) => counted === undefined ? [] : [{
    text: text.replace(/\.$/u, ''),
    ref: { collection: AI_AUTOMATION_LOG_MENTION, id: aiAutomationLogMentionId(automation_id, { kind: counted, span, at }) },
  }]);
});

/** D-410 slice 10, the digest's third step, its second part (§8; §3.4, 9; §3.8) — how many of the owner's own settings
 *  stand apart from Recued's proposals, as the gate reads them now. The digest says how many there are, under what the
 *  automations did; the log keeps when each was set, and what the owner was told. */
export interface OwnerSettingsCount {
  /** Actions whose rank the owner set below Recued's proposal. */
  readonly ranked_below: number;
  /** Actions the owner lifted, for their terms as they are now, so they may run without asking every time. */
  readonly lifted: number;
  /** Recued's checks, each on one action, turned off with nothing in their place. */
  readonly checks_off: number;
  /** Recued's checks, each on one action, with one of the owner's in their place. */
  readonly checks_in_place: number;
  /** The owner's own checks in place of none of Recued's: they only refuse more. */
  readonly checks_added: number;
}

export const OWNER_SETTINGS_WORDS = {
  /** A count that could not be read, said so: never as none. */
  unreadable: 'Recued could not count the actions and checks you set apart from its proposals.',
} as const;

/** "You have set one action below Recued's proposal, lifted 2 actions so they may run without asking, turned off one of
 *  Recued's checks, put a check of yours in place of one of Recued's and added 3 checks of your own." Each part only when
 *  there is some; nothing when every one is as Recued proposes. */
export const ownerSettingsSaid = (count: OwnerSettingsCount): string | undefined => {
  const some = (value: number): number => (Number.isSafeInteger(value) && value > 0 ? value : 0);
  const ranked = some(count.ranked_below);
  const lifted = some(count.lifted);
  const off = some(count.checks_off);
  const inPlace = some(count.checks_in_place);
  const added = some(count.checks_added);
  const parts = [
    ...(ranked > 0 ? [`set ${ranked === 1 ? 'one action' : `${String(ranked)} actions`} below Recued's proposal`] : []),
    ...(lifted > 0 ? [lifted === 1 ? 'lifted one action so it may run without asking'
      : `lifted ${String(lifted)} actions so they may run without asking`] : []),
    ...(off > 0 ? [`turned off ${off === 1 ? 'one' : String(off)} of Recued's checks`] : []),
    ...(inPlace > 0 ? [inPlace === 1 ? 'put a check of yours in place of one of Recued\'s'
      : `put checks of yours in place of ${String(inPlace)} of Recued's`] : []),
    ...(added > 0 ? [`added ${added === 1 ? 'one check' : `${String(added)} checks`} of your own`] : []),
  ];
  return parts.length === 0 ? undefined : `You have ${listed(parts)}.`;
};
