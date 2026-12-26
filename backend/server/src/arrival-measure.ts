/** D-348 §8 slice 0 — the dark measure: how often the owner handles an email of one kind the same way.
 *
 *  A housekeeping task (D-123, `kind: 'core'`). Each idle cycle it reads the owner's own chat turns that came since
 *  it last read (the app's and the messengers', A3), each row once, and keeps of each turn the ids of the emails it
 *  read and its calls' hashes, never their arguments (A8, as amended). When it read something, or its last count is
 *  a day old, it counts from what it kept: how many handlings would take each path (§8.4's settings test), how many
 *  keys reach three (A2), and of the offers and suggestions it would have made, how many matched what the owner did
 *  next. A count works out each email's key from its facts as they are then, and each run's outcome as it is then,
 *  so a fact that comes later (a template made after) and a run that settles later are counted. Nothing shows on
 *  screen: the counts are read through `recued measure` and the owner-only `chat.execution.diagnostics` rpc.
 *
 *  D-417 — and the files: a turn that read one file that arrived (`document.read`), or whose message carried one
 *  (looked up before its first round, F3), and acted handled that file, keyed by where it came and the shape of its
 *  name (F1, `arrival-file-key.ts`). An attachment read beside its own email is that email's (F2). The files are
 *  counted apart (`counts.files`), and their path-1 patterns are kept for path 1's offer (slice 3); path 2 keeps none.
 *
 *  It reads no row at or after the oldest message still pending (`scanOwnerTurnCalls`' `settled`): a turn still
 *  running shows its rows, which may come before rows already read, only once it finishes. Bounded as D-213 bounds a
 *  scan of sealed rows: pages of at most 256 rows and 75 ms, each yielding the loop, within the step's budget. It
 *  holds while the server is paused or the vault is locked, and keeps every page it read before.
 *
 *  ⚠ What it cannot see, and so does not count: runs by hand (no recipe's setting names an email yet: a
 *  `record_ref` names a Records row), a handling spread over two turns (§8.4: one turn in the first version), an
 *  undo of what a handling changed, and a blocked sender (there is no such list yet, D-410 §2). */

import { createHash } from 'node:crypto';

import type Database from 'better-sqlite3';
import {
  aiAutomationAddressOf,
  aiAutomationDomainOf,
  arrivalKeyOf,
  isMailFactBuiltinTypeId,
  isMailSendRecipe,
  isWriteRuleTool,
  lookalikeDomainOf,
  writeRuleScopeOf,
  type ChatToolCall,
  type HousekeepingCursor,
  type HousekeepingStepResult,
  type MailFact,
  type MailFactEmailRef,
  type KnownSenderDomain,
} from '@recued/contracts';
import type { AuditEntry } from '@recued/storage';

import { arrivalFileIsProgram, arrivalFileKeyOf, arrivalFolderShapeOf, type ArrivalFileWhere } from './arrival-file-key.js';
import { isReadClassifiedTool } from './chat-tool-row.js';
import { TOOLS_SEARCH_TOOL_NAME } from './chat-tools-search-name.js';
import { parseWatchedFileRecordId } from './collections/file/watched-folder-collection.js';
import { MAIL_SENDER_CHECK_FIELD, storedSenderCheck } from './collections/mail/mail-collection.js';
import { OWNER_REFUSAL_ERROR_CODES } from './execution-case-compiler.js';
import { D214_INTERNAL_TOOL_NAMES } from './execution-case-vocabulary.js';
import type { HousekeepingContext, HousekeepingTaskInstance } from './housekeeping/registry.js';
import { ChatVaultLockedError, type ChatStore, type OwnerTurnCallsRow } from './storage/chat-store.js';
import {
  arrivalTurnKeyOf,
  createArrivalMeasureStore,
  type ArrivalFilePattern,
  type ArrivalMeasureRecord,
  type ArrivalPathOnePattern,
  type ArrivalPattern,
  type ArrivalScanState,
  type StoredArrivalTurn,
} from './storage/arrival-measure-store.js';
import type { MailFactStore } from './storage/mail-fact-store.js';

export const ARRIVAL_MEASURE_TASK_ID = 'arrival-measure';
/** A change to what is counted is a new version: the next step counts again. 3: D-348 slice 2, the count keeps the
 *  path-1 patterns path 1's offer is made from. 4: slice 4a, and the path-2 patterns of one call (§8.8). 5: D-417
 *  slice 0, the files (`counts.files`). 6: a file is counted as the one that arrived, whichever copy of it a turn
 *  named (`arrival-file-rows.ts`). 7: a Gmail or Outlook attachment, whose source names no mailbox, is its email's
 *  too, and its email's floors stop it (`mailAttachmentEmailIn`). 8: slice 3, a connected folder's file is of the
 *  folder it is in too, and the files' path-1 patterns are kept. */
export const ARRIVAL_MEASURE_VERSION = 8;
/** A change to what is kept of a turn is a new version: the scan forgets its turns and reads again from the start.
 *  2: D-348 slice 3, a recipe run through `recipe.run` is kept as the recipe's own call (`arrivalCallOf`).
 *  3: a call's settings, once its run settled, are the settings the run ran with (`arrivalRunStrictOf`).
 *  4: a turn's notes and its search of its tools are no handling (`isArrivalHandlingCall`).
 *  5: D-417 slice 0, the files a turn read (`document.read`), and its calls' settings with the one file put aside.
 *  6: slice 1, and the files its message carried (`file.search` by id, `pickedFileReads`). */
export const ARRIVAL_SCAN_VERSION = 6;
/** D-213's bounds for a scan of sealed rows (`d213-scan`): 256 rows, 75 ms. */
export const ARRIVAL_MEASURE_STEP_ROWS = 256;
export const ARRIVAL_MEASURE_STEP_MS = 75;
/** A2: three handlings with one key, the same way, are a pattern. */
export const ARRIVAL_MEASURE_PATTERN = 3;
/** A count a day old is counted again: facts and runs settle after the turns that handled them. */
export const ARRIVAL_MEASURE_RECOUNT_MS = 86_400_000;
/** A message pending for longer is abandoned, and holds the scan no more. */
export const ARRIVAL_SCAN_PENDING_MAX_AGE_MS = 86_400_000;
const FACT_PAGE_EMAILS = 50;
/** D-417 — a page of a file collection's files, for the walk. */
const FILE_PAGE_ROWS = 256;

export type ArrivalCallKind = 'mail_send' | 'work' | 'calendar' | 'other';
export type ArrivalCallOutcome = 'ran' | 'refused' | 'unknown';
export type ArrivalFloor = 'auth_failed' | 'lookalike';
/** D-417 (F5) — what stops an offer or a suggestion on a file: a virus scan flagged it, it is a program or a script,
 *  a stranger dropped it through a form, or it came with mail that meets §8.5's floors. */
export type ArrivalFileFloor = ArrivalFloor | 'flagged' | 'program' | 'stranger_upload';

/** What the owner did with an item an offer or a suggestion would have been made on. */
export interface ArrivalMeasureNext {
  /** The owner handled it as the pattern would have. */
  readonly matched: number;
  /** Handled another way, or a call of it refused. */
  readonly differed: number;
  /** Not handled at all. An armed trigger (path 1) would have acted on it; a suggestion (path 2) would have gone
   *  unanswered. */
  readonly left_alone: number;
  /** Handled, but how a call of it ended is not known (it failed, nobody answered, its run is no longer kept). */
  readonly unclear: number;
  /** §8.5's floors: mail that failed authentication, or a sender whose domain only looks like one the owner knows. */
  readonly stopped_by_floor: number;
}

export interface ArrivalMeasureCounts {
  readonly turns: {
    /** The owner's own turns that made calls. */
    readonly with_calls: number;
    /** …of which some call was not a read. */
    readonly with_handling: number;
    /** Rows whose calls could not be read back. */
    readonly unreadable: number;
  };
  readonly handlings: {
    /** A turn that read exactly one email by its id (a pick, or `mail.read`): a handling of it (A7). */
    readonly one_item: number;
    readonly no_item: number;
    readonly several_items: number;
    /** A later turn on an email already handled: the first is its handling (one turn, §8.4). */
    readonly more_turns_same_item: number;
  };
  /** Of the handlings (the first turn on each email), how they ended. */
  readonly outcomes: {
    /** Every call ran. */
    readonly clean: number;
    /** A call of it was refused: the count starts again (§5 Q4). */
    readonly refused: number;
    /** Neither: counted for nothing either way. */
    readonly unclear: number;
  };
  readonly items: {
    /** The email handled has no mail fact: it stays in Chat (A1). */
    readonly no_fact: number;
    /** It has facts, none with a key (an owner's request, a shipment that names no merchant). */
    readonly no_key: number;
    readonly keyed: number;
    /** …under more than one key (an email with several facts). */
    readonly several_keys: number;
    /** Of the keyed: mail §8.5 would offer nothing on. */
    readonly auth_failed: number;
    readonly lookalike: number;
  };
  readonly keys: {
    /** Keys of the facts of emails the owner handled. */
    readonly handled: number;
    /** …that reached three handlings the same way. */
    readonly reached_three: number;
  };
  readonly patterns: {
    /** One call, every setting the same each time or the item (§8.4): armed. */
    readonly path1: number;
    /** One call with a setting that needed judgment: what A9's recipes would move to path 1. */
    readonly path2_one_call: number;
    readonly path2_several_calls: number;
    /** Every one-call pattern, by what its call does: the order A9's recipes are built in. */
    readonly one_call_by_kind: Readonly<Record<ArrivalCallKind, number>>;
  };
  readonly next: { readonly path1: ArrivalMeasureNext; readonly path2: ArrivalMeasureNext };
  /** By fact type (each type the owner made counts as `custom`). */
  readonly by_type: Readonly<Record<string, { readonly handled: number; readonly reached_three: number }>>;
  /** Days from the first turn read to the last. */
  readonly span_days: number;
  /** D-417 slice 0 — the files, counted apart from the emails. */
  readonly files: ArrivalMeasureFileCounts;
}

/** D-417 slice 0 — the files the owner's turns read, counted as the emails are. */
export interface ArrivalMeasureFileCounts {
  /** Files read that are no handling of a file. */
  readonly read: {
    /** An attachment read beside its own email: that email's handling (F2), as before D-417. */
    readonly with_its_email: number;
    /** A file that did not arrive (`arrivalFileWhereOf`): what Recued made, a download, the owner's own upload. */
    readonly not_arrived: number;
    /** No longer stored. */
    readonly gone: number;
  };
  readonly handlings: {
    /** A turn that read exactly one arrival, a file, and acted. */
    readonly one_file: number;
    /** A later turn on a file already handled: the first is its handling (one turn, as an email's). */
    readonly more_turns_same_file: number;
    /** F2: an attachment read alone whose email has a mail fact with a key counts for that email. Counted here and
     *  kept out of the emails' walk: the turn's calls name the file, and path 1 arms a recipe that takes the email. */
    readonly for_its_email: number;
  };
  /** Of the handlings (the first turn on each file), how they ended. */
  readonly outcomes: ArrivalMeasureCounts['outcomes'];
  readonly items: {
    readonly keyed: number;
    /** No name, or neither an extension nor a type (F1). */
    readonly no_key: number;
    /** Of the keyed: what F5 would offer and suggest nothing on. */
    readonly flagged: number;
    readonly program: number;
    readonly stranger_upload: number;
    readonly auth_failed: number;
    readonly lookalike: number;
  };
  readonly keys: ArrivalMeasureCounts['keys'];
  readonly patterns: ArrivalMeasureCounts['patterns'];
  readonly next: ArrivalMeasureCounts['next'];
  /** By where they came: how each came, for a received file (`mail_attachment`, …); `folder`, for a watched folder's
   *  (never its name). */
  readonly by_where: Readonly<Record<string, { readonly handled: number; readonly reached_three: number }>>;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends object ? Mutable<T[K]> : T[K] };

const emptyNext = (): Mutable<ArrivalMeasureNext> =>
  ({ matched: 0, differed: 0, left_alone: 0, unclear: 0, stopped_by_floor: 0 });

const emptyPatterns = (): Mutable<ArrivalMeasureCounts['patterns']> =>
  ({ path1: 0, path2_one_call: 0, path2_several_calls: 0, one_call_by_kind: { mail_send: 0, work: 0, calendar: 0, other: 0 } });

export const emptyArrivalMeasureCounts = (): Mutable<ArrivalMeasureCounts> => ({
  turns: { with_calls: 0, with_handling: 0, unreadable: 0 },
  handlings: { one_item: 0, no_item: 0, several_items: 0, more_turns_same_item: 0 },
  outcomes: { clean: 0, refused: 0, unclear: 0 },
  items: { no_fact: 0, no_key: 0, keyed: 0, several_keys: 0, auth_failed: 0, lookalike: 0 },
  keys: { handled: 0, reached_three: 0 },
  patterns: emptyPatterns(),
  next: { path1: emptyNext(), path2: emptyNext() },
  by_type: {},
  span_days: 0,
  files: {
    read: { with_its_email: 0, not_arrived: 0, gone: 0 },
    handlings: { one_file: 0, more_turns_same_file: 0, for_its_email: 0 },
    outcomes: { clean: 0, refused: 0, unclear: 0 },
    items: { keyed: 0, no_key: 0, flagged: 0, program: 0, stranger_upload: 0, auth_failed: 0, lookalike: 0 },
    keys: { handled: 0, reached_three: 0 },
    patterns: emptyPatterns(),
    next: { path1: emptyNext(), path2: emptyNext() },
    by_where: {},
  },
});

// ── One call, as the measure keeps it: two hashes and a kind, never its arguments ──────────────────────────────

/** A call that handles what its turn read: anything but a Tier-1 read, and but what does nothing to the email: the
 *  host's notes (`context.*`), the model's own notes about its turn (D-214's `request.dissection`, `outcome.report`)
 *  and a search of its tools (`tools.search`). Live (slice 3), the model searched its tools and noted its request
 *  before the first forward and only noted it before the next two, and the scan read three handlings of one call
 *  each as three ways. A call that failed before it ran (an error, no run) is none: the turn's next call is the
 *  handling. */
export const isArrivalHandlingCall = (call: ChatToolCall): boolean =>
  !(call.tier === 1 && isReadClassifiedTool(call.tool_name))
  && !call.tool_name.startsWith('context.') && !D214_INTERNAL_TOOL_NAMES.has(call.tool_name)
  && call.tool_name !== TOOLS_SEARCH_TOOL_NAME
  && !(call.status === 'error' && call.run_id === undefined);

/** A recipe id without its publisher, as the recipe store keys one (`resolveRecipeId`). */
const bareRecipeRef = (ref: string): string => {
  const slash = ref.indexOf('/');
  return slash <= 0 || slash === ref.length - 1 ? ref : ref.slice(slash + 1);
};

/** D-348 slice 3 — a recipe run through `recipe.run` is that recipe's own call. Chat offers the model both: the
 *  recipe's tool (`recued-core/forward-mail`, Tier 2, its settings as its arguments) and `recipe.run` naming it
 *  (`recipe_id`, its settings in `config`). Live, the model forwarded the first of three bills with the one and the
 *  second with the other, and the scan read one recipe run with one set of settings as two ways, so nothing was
 *  offered. Both are read as the recipe, by its id without its publisher, with its settings. A recipe the model wrote
 *  inline (`recipe`) is its own and stays `recipe.run`, as does a call naming none. */
export const arrivalCallOf = (call: Pick<ChatToolCall, 'tool_name' | 'tier' | 'args'>): Pick<ChatToolCall, 'tool_name' | 'args'> => {
  if (call.tool_name === 'recipe.run') {
    const args = call.args !== null && typeof call.args === 'object' && !Array.isArray(call.args)
      ? call.args as Record<string, unknown> : {};
    if (args.recipe !== undefined || typeof args.recipe_id !== 'string' || args.recipe_id.trim() === '') return call;
    return { tool_name: bareRecipeRef(args.recipe_id.trim()), args: args.config ?? {} };
  }
  return call.tier === 2 ? { tool_name: bareRecipeRef(call.tool_name), args: call.args } : call;
};

export const arrivalCallKindOf = (tool_name: string): ArrivalCallKind => {
  // D-348 slice 1 — "Forward an email" sends, and "Make a task from an email" writes work; D-417 slice 2 — so do
  // "Send a file by email" and "Make a task from a file".
  if (isMailSendRecipe(tool_name) || /send-composed-mail|mail-send|mail-post|mail\.(send|forward|reply)/.test(tool_name)) return 'mail_send';
  if (tool_name.startsWith('work.') || /(?:^|\/)make-task-from-(?:mail|file)$/u.test(tool_name)) return 'work';
  if (tool_name.startsWith('calendar.')) return 'calendar';
  return 'other';
};

const RECIPIENT_FIELDS = ['to', 'cc', 'bcc'] as const;

/** A2 — whom a call reaches, per field: addresses only, without case, sorted. */
export const arrivalRecipientsOf = (args: unknown): Record<(typeof RECIPIENT_FIELDS)[number], string[]> => {
  const record = args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  const of = (value: unknown): string[] => {
    const found = new Set<string>();
    const add = (item: unknown): void => {
      if (Array.isArray(item)) { item.forEach(add); return; }
      if (item !== null && typeof item === 'object') {
        const named = item as { address?: unknown; email?: unknown };
        add(named.address ?? named.email);
        return;
      }
      if (typeof item !== 'string') return;
      for (const part of item.split(/[,;]/)) {
        const address = aiAutomationAddressOf(part);
        if (address.includes('@')) found.add(address);
      }
    };
    add(value);
    return [...found].sort();
  };
  return { to: of(record.to), cc: of(record.cc), bcc: of(record.bcc) };
};

/** A2 on path 2 — the same way: the same operation, on the same scope, to the same recipients; never a value that
 *  differs on every send (a reply's `in_reply_to`, a `reconciliation_id`, an attachment's id). */
export const arrivalLooseCallOf = (call: Pick<ChatToolCall, 'tool_name' | 'args'>): string => {
  const scope = isWriteRuleTool(call.tool_name) ? writeRuleScopeOf(call.tool_name, call.args) ?? null : null;
  const recipients = arrivalRecipientsOf(call.args);
  return JSON.stringify([call.tool_name, scope, recipients.to, recipients.cc, recipients.bcc]);
};

const ITEM = '\u0000item';

/** D-417 — a file a turn read, by its reference (`file:<32 hex>`, or a watched folder's `file:local:…`). */
export interface ArrivalFileItemRef { readonly file_ref: string }
/** What a turn's calls are read against: the one email it read, or (D-417) the one file. */
export type ArrivalItemRef = MailFactEmailRef | ArrivalFileItemRef;

/** Every setting, with the item's own id put aside: a value that is the email's record id, or is built from it,
 *  comes from the item; the mailbox's name, when a value is exactly it. D-417 — a file's reference, or a value built
 *  from it; a file's folder is no setting a recipe takes, so it stays. Object keys sorted. */
const settingsOf = (value: unknown, item: ArrivalItemRef | undefined): unknown => {
  if (typeof value === 'string') {
    if (item === undefined) return value;
    // A file's reference is long enough never to occur by chance inside another value.
    if ('file_ref' in item) return value.split(item.file_ref).join(`${ITEM}.file_ref`);
    if (value === item.slug) return `${ITEM}.slug`;
    if (value === item.record_id) return `${ITEM}.record_id`;
    // An id short enough to occur by chance inside another value is put aside only whole.
    return item.record_id.length >= 6 ? value.split(item.record_id).join(`${ITEM}.record_id`) : value;
  }
  if (Array.isArray(value)) return value.map(entry => settingsOf(entry, item));
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map(key => [key, settingsOf(record[key], item)]));
  }
  return value;
};

/** D-348 slice 2 — whether a value names the email (D-417 slice 3, or the file), as the settings test puts it aside:
 *  it is the email's mailbox or id, or holds its id. Path 1's offer refuses a fixed setting that does: armed, it would
 *  name that one email every time. */
export const arrivalValueNamesItem = (value: unknown, item: ArrivalItemRef): boolean =>
  JSON.stringify(settingsOf(value, item)) !== JSON.stringify(settingsOf(value, undefined));

/** §8.4's settings test, per call: equal across the occasions exactly when every setting was the same each time,
 *  or named the item each time. */
export const arrivalStrictCallOf = (call: Pick<ChatToolCall, 'tool_name' | 'args'>, item: ArrivalItemRef | undefined): string =>
  JSON.stringify([call.tool_name, settingsOf(call.args, item)]);

/** D-348 slice 3 — §8.4's settings test for a call that made a run: the recipe, and the settings the run ran with.
 *  The model spells one run's settings several ways, and live it did, one forward to the next: one address as a list
 *  through the recipe's own tool and as text through `recipe.run`, Cc given empty or left out. The run reads them
 *  as one (`handleExecute` reads a list setting given as text as the list it spells, and a setting left out takes
 *  its default), and the offer compares what the runs ran with; so does this. Nothing without a snapshot. */
export const arrivalRunStrictOf = (
  entry: Pick<AuditEntry, 'recipe_id' | 'config_snapshot'> | null,
  item: ArrivalItemRef | undefined,
): string | undefined => {
  const snapshot = entry?.config_snapshot;
  if (typeof entry?.recipe_id !== 'string' || entry.recipe_id === '' || snapshot === null || typeof snapshot !== 'object'
    || Array.isArray(snapshot)) return undefined;
  return arrivalStrictCallOf({ tool_name: bareRecipeRef(entry.recipe_id), args: snapshot }, item);
};

const digest = (text: string): string => createHash('sha256').update(text).digest('hex');

/** How a run a call made ended, for the count: ran, refused by the owner (or policy for them), or not known. */
export const arrivalRunOutcomeOf = (entry: Pick<AuditEntry, 'commit_status' | 'errors'> | null): ArrivalCallOutcome => {
  if (entry === null) return 'unknown';
  if (entry.commit_status === 'succeeded') return 'ran';
  return (entry.errors ?? []).some(error => OWNER_REFUSAL_ERROR_CODES.has(error.code)) ? 'refused' : 'unknown';
};

// ── The turns ───────────────────────────────────────────────────────────────────────────────────────────────

interface MeasuredCall {
  readonly loose: string;
  /** Its arguments' settings, until its run is found settled: then the settings the run ran with. */
  strict: string;
  readonly kind: ArrivalCallKind;
  readonly run_id?: string;
  outcome: ArrivalCallOutcome;
}

export interface ArrivalTurn {
  readonly session_id: string;
  readonly turn_id: string;
  readonly ts: number;
  readonly first_message_id: string;
  readonly items: Map<string, MailFactEmailRef>;
  /** D-417 slice 0 — the files it read, by their reference, in the order it read them. */
  readonly files: Set<string>;
  readonly calls: MeasuredCall[];
}

export const arrivalItemKeyOf = (ref: MailFactEmailRef): string => `${ref.slug}\u0000${ref.record_id}`;

const RECEIVED_FILES_SLUG = 'received';
const RECEIVED_FILE_REF = /^file:[0-9a-f]{32}$/u;

/** D-417 — the collection a file's reference names: the received files (`file:<32 hex>`) or a watched folder
 *  (`file:local:…`). `undefined` for anything else, a connected drive's file included: no event says one arrived. */
export const arrivalFileSlugOf = (file_ref: string): string | undefined =>
  (RECEIVED_FILE_REF.test(file_ref) ? RECEIVED_FILES_SLUG : parseWatchedFileRecordId(file_ref)?.slug);

/** What the settings test puts aside in a turn's calls (§8.4): the one email it has read, else (D-417) the one file.
 *  An email read beside a file stays the item, as it was before files were kept. */
const strictItemOf = (turn: ArrivalTurn): ArrivalItemRef | undefined => {
  if (turn.items.size === 1) return turn.items.values().next().value;
  return turn.items.size === 0 && turn.files.size === 1 ? { file_ref: turn.files.values().next().value! } : undefined;
};

/** A turn not kept yet, from its first row. */
export const newArrivalTurn = (row: OwnerTurnCallsRow): ArrivalTurn => ({
  session_id: row.session_id, turn_id: row.turn_id, ts: row.ts, first_message_id: row.message_id,
  items: new Map(), files: new Set(), calls: [],
});

/** A kept turn, to fold more of its rows into or to count. */
export const arrivalTurnOf = (stored: StoredArrivalTurn): ArrivalTurn => ({
  session_id: stored.session_id, turn_id: stored.turn_id, ts: stored.ts, first_message_id: stored.first_message_id,
  items: new Map(stored.items.map(ref => [arrivalItemKeyOf(ref), ref])),
  files: new Set(stored.files ?? []),
  calls: stored.calls.map(call => ({ ...call })),
});

export const storedArrivalTurnOf = (turn: ArrivalTurn): StoredArrivalTurn => ({
  session_id: turn.session_id, turn_id: turn.turn_id, ts: turn.ts, first_message_id: turn.first_message_id,
  items: [...turn.items.values()], ...(turn.files.size > 0 ? { files: [...turn.files] } : {}),
  calls: turn.calls.map(call => ({ ...call })),
});

/** Fold one row of an owner's turn into the turn: the emails it read by their id, and its other calls, each kept
 *  as its hashes the moment it is read. An item a call names is put aside against the one email read so far.
 *  D-417 — and the files it read (`document.read`) or looked up by their id (`file.search`), by their reference, a
 *  page of one counted once: whether a file arrived, and whose it is, are read when counting, as it is stored then
 *  (`arrivalFileWhereOf`). A search that found files names none the turn was about. */
export const addArrivalTurnRow = (turn: ArrivalTurn, row: OwnerTurnCallsRow): void => {
  for (const call of row.calls) {
    if (call.tool_name === 'mail.read') {
      const args = call.args as { slug?: unknown; record_id?: unknown } | null;
      if (call.status === 'ok' && typeof args?.slug === 'string' && typeof args.record_id === 'string') {
        const ref = { slug: args.slug, record_id: args.record_id };
        turn.items.set(arrivalItemKeyOf(ref), ref);
      }
      continue;
    }
    if (call.tool_name === 'document.read' || call.tool_name === 'file.search') {
      const args = call.args as { file_ref?: unknown; file_id?: unknown } | null;
      const file_ref = call.tool_name === 'document.read' ? args?.file_ref : args?.file_id;
      if (call.status === 'ok' && typeof file_ref === 'string' && arrivalFileSlugOf(file_ref) !== undefined) turn.files.add(file_ref);
      continue;
    }
    if (!isArrivalHandlingCall(call)) continue;
    const item = strictItemOf(turn);
    const as = arrivalCallOf(call);
    turn.calls.push({
      loose: digest(arrivalLooseCallOf(as)),
      strict: digest(arrivalStrictCallOf(as, item)),
      kind: arrivalCallKindOf(as.tool_name),
      ...(call.run_id !== undefined ? { run_id: call.run_id } : {}),
      // A call with no run of its own ran when it said `ok`; one that waited on a plan, or never finished, is
      // not known here. A call with a run is settled by its run.
      outcome: call.run_id !== undefined || call.awaiting_plan_id !== undefined || call.status !== 'ok' ? 'unknown' : 'ran',
    });
  }
};

/** The owner's handling of one email: the first turn that read it alone and made calls. */
export interface ArrivalHandling {
  readonly ts: number;
  /** Its calls' A2 signatures, in no order. */
  readonly loose: string;
  /** One call ⇒ its settings (§8.4). */
  readonly strict?: string;
  readonly kind: ArrivalCallKind | 'several';
  readonly outcome: 'clean' | 'refused' | 'unclear';
  /** D-348 slice 2 — where it was made, for path 1's offer: the owner's turn, the email it read by its id (where it
   *  was then: a provider may have moved it since), and its one call's run. Not counted. */
  readonly turn?: { readonly session_id: string; readonly turn_id: string };
  readonly read?: MailFactEmailRef;
  readonly run_id?: string;
}

export const arrivalHandlingOf = (turn: ArrivalTurn): ArrivalHandling => {
  const only = turn.calls.length === 1 ? turn.calls[0]! : undefined;
  return {
    ts: turn.ts,
    loose: turn.calls.map(call => call.loose).sort().join('|'),
    ...(only ? { strict: only.strict } : {}),
    kind: only ? only.kind : 'several',
    outcome: turn.calls.some(call => call.outcome === 'refused') ? 'refused'
      : turn.calls.every(call => call.outcome === 'ran') ? 'clean' : 'unclear',
    turn: { session_id: turn.session_id, turn_id: turn.turn_id },
    ...(turn.items.size === 1 ? { read: turn.items.values().next().value! } : {}),
    ...(only?.run_id !== undefined ? { run_id: only.run_id } : {}),
  };
};

// ── The walk: one key's facts, in the order their emails arrived ─────────────────────────────────────────────

/** What the walk reads of an arrival: how the owner handled it, if at all, and whether a floor stops it. */
export interface ArrivalWalkOccasion {
  readonly handling?: ArrivalHandling;
  readonly floor?: ArrivalFloor | ArrivalFileFloor;
}

export interface ArrivalOccasion extends ArrivalWalkOccasion {
  readonly email: MailFactEmailRef;
  readonly email_at: number;
  readonly floor?: ArrivalFloor;
}

/** D-417 slice 0 — a file of a key, as the walk meets it. */
interface ArrivalFileOccasion extends ArrivalWalkOccasion {
  readonly record_id: string;
  readonly received_at: number;
}

/** Walk one key's facts. A pattern forms at the third handling the same way (A2), on path 1 when the last three
 *  were one call with the same settings, else on path 2; every fact after it is one an offer (path 1) or a
 *  suggestion (path 2) would have met, and is counted by what the owner did with it. A refusal starts the count
 *  again; a fact left alone does not break it; a handling of unknown outcome counts for neither. Returns whether
 *  the key reached three. D-348 slice 2 — `live.path1`: the last three occasions of a pattern still on path 1 at
 *  the end of the key's facts, oldest first, the ones path 1's offer is made from. Slice 4a — `live.path2`: the
 *  same of a pattern still on path 2, when each of the three was one call (§8.8's first version). D-417 slice 0 — a
 *  file key's files walk alike, into the files' counts. */
export const walkArrivalKey = <O extends ArrivalWalkOccasion>(
  occasions: readonly O[],
  counts: Pick<Mutable<ArrivalMeasureCounts>, 'next' | 'patterns'>,
  live?: { path1?: readonly O[]; path2?: readonly O[] },
): boolean => {
  let run: O[] = [];
  let pattern: { readonly path: 1 | 2; readonly loose: string; readonly strict?: string } | undefined;
  let reached = false;
  for (const occasion of occasions) {
    const handling = occasion.handling;
    if (pattern !== undefined) {
      const next = pattern.path === 1 ? counts.next.path1 : counts.next.path2;
      if (occasion.floor !== undefined) next.stopped_by_floor++;
      else if (handling === undefined) next.left_alone++;
      else if (handling.outcome === 'unclear') next.unclear++;
      else if (handling.outcome === 'clean'
        && (pattern.path === 1 ? handling.strict === pattern.strict : handling.loose === pattern.loose)) next.matched++;
      else next.differed++;
    }
    if (handling === undefined || handling.outcome === 'unclear') continue;
    if (handling.outcome === 'refused') { run = []; pattern = undefined; continue; }
    if (run.length > 0 && handling.loose !== run[0]!.handling!.loose) { run = []; pattern = undefined; }
    run.push(occasion);
    if (run.length < ARRIVAL_MEASURE_PATTERN) continue;
    const last = run.slice(-ARRIVAL_MEASURE_PATTERN).map(entry => entry.handling!);
    const oneCall = last.every(entry => entry.strict !== undefined);
    const path = oneCall && last.every(entry => entry.strict === last[0]!.strict) ? 1 : 2;
    if (pattern === undefined) {
      if (path === 1) counts.patterns.path1++;
      else if (oneCall) counts.patterns.path2_one_call++;
      else counts.patterns.path2_several_calls++;
      if (oneCall && last[0]!.kind !== 'several') counts.patterns.one_call_by_kind[last[0]!.kind]++;
    }
    pattern = { path, loose: handling.loose, ...(path === 1 ? { strict: last[0]!.strict! } : {}) };
    reached = true;
  }
  if (live !== undefined && pattern !== undefined) {
    const last = run.slice(-ARRIVAL_MEASURE_PATTERN);
    if (pattern.path === 1) live.path1 = last;
    else if (last.every(occasion => occasion.handling?.strict !== undefined)) live.path2 = last;
  }
  return reached;
};

// ── The task ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface ArrivalMeasureMailRow {
  readonly hot_fields: Readonly<Record<string, unknown>>;
  /** When it came, as its mailbox says. */
  readonly received_at?: number;
}

/** D-417 — a file, as the scan reads it where it is stored now. */
export interface ArrivalMeasureFileRow {
  /** Its collection: the received files, or a watched folder. */
  readonly slug: string;
  readonly record_id: string;
  readonly received_at: number;
  readonly hot_fields: Readonly<Record<string, unknown>>;
  /** Where it came from: an attachment's names its email (`mail-attachment-source-id.ts`). */
  readonly source_id: string;
  /** An attachment of an email the owner sent, or is still writing (`mailSentByOwner`): it did not arrive. */
  readonly sent?: true;
}

/** D-417 — the received files that arrived, by how each came; a new version of one counts as the one. What Recued
 *  made (`tool_output`), what was fetched (the downloads, from the web or a connection), the owner's own upload and
 *  a recovered archive did not arrive: one read beside an email is part of handling that email, not a second item. */
const ARRIVAL_FILE_ORIGINS: ReadonlyMap<string, string> = new Map([
  ['mail_attachment', 'mail_attachment'], ['mail_attachment_version', 'mail_attachment'],
  ['messenger_media', 'messenger_media'],
  ['reception_drop', 'reception_drop'], ['reception_drop_version', 'reception_drop'],
  // A watched folder's file brought into Chat, as a copy whose source names no folder (`folder-file-attachments.ts`).
  ['watched_folder', 'watched_folder'],
]);

/** D-417 (F1) — where a file came, when it arrived: a watched folder's own file, by its folder and the folder it is in
 *  there; a received file, by how it came. `undefined` for a file that did not arrive (`ARRIVAL_FILE_ORIGINS`), nor one
 *  that went out: every forward's Sent copy brings the file in again, which would count as one more the owner left. */
export const arrivalFileWhereOf = (
  row: Pick<ArrivalMeasureFileRow, 'slug' | 'record_id' | 'hot_fields' | 'sent'>,
): ArrivalFileWhere | undefined => {
  const watched = parseWatchedFileRecordId(row.record_id);
  if (watched !== null) return { folder: row.slug, inside: arrivalFolderShapeOf(watched.path) };
  const origin = ARRIVAL_FILE_ORIGINS.get(String(row.hot_fields.origin ?? ''));
  return origin === undefined || row.sent === true ? undefined : { origin };
};

/** §8.5's floors (D-410 §2), from the email's mail row: its sender failed authentication, or its sender's domain looks
 *  like one the owner knows and is not (`known`; `lookalikeDomainOf`). */
export const arrivalFloorOf = (row: ArrivalMeasureMailRow | null, known: readonly KnownSenderDomain[]): ArrivalFloor | undefined => {
  if (row === null) return undefined;
  if (storedSenderCheck(row.hot_fields[MAIL_SENDER_CHECK_FIELD]) === 'fail') return 'auth_failed';
  const domain = aiAutomationDomainOf(aiAutomationAddressOf(row.hot_fields.from));
  return domain !== '' && lookalikeDomainOf(domain, known) !== undefined ? 'lookalike' : undefined;
};

/** D-417 (F2) — the email an attachment came with; `undefined` for any other file. */
export const attachmentEmailOf = (
  row: ArrivalMeasureFileRow, deps: Pick<ArrivalMeasureDeps, 'attachmentEmail'>,
): ReturnType<ArrivalMeasureDeps['attachmentEmail']> => {
  const where = arrivalFileWhereOf(row);
  return where !== undefined && 'origin' in where && where.origin === 'mail_attachment' ? deps.attachmentEmail(row.source_id) : undefined;
};

/** D-417 (F5) — what stops an offer or a suggestion on a file, as it is stored now: a virus scan flagged it, it is a
 *  program or a script, a stranger dropped it through a form, or it came with mail that meets §8.5's floors. A blocked
 *  contact waits for a list of them (D-410 §2). */
export const arrivalFileFloorOf = (
  row: ArrivalMeasureFileRow, deps: Pick<ArrivalMeasureDeps, 'attachmentEmail' | 'mailRow'>, known: readonly KnownSenderDomain[],
): ArrivalFileFloor | undefined => {
  if (row.hot_fields.scan_status === 'flagged') return 'flagged';
  if (arrivalFileIsProgram(row.hot_fields.filename, row.hot_fields.mime_type)) return 'program';
  const where = arrivalFileWhereOf(row);
  if (where !== undefined && 'origin' in where && where.origin === 'reception_drop') return 'stranger_upload';
  const email = attachmentEmailOf(row, deps);
  return email === undefined || email.slug === null ? undefined : arrivalFloorOf(deps.mailRow(email.slug, email.record_id), known);
};

/** D-348 slice 2 — how the owner handled an email, beside a path-1 pattern: the same way (a clean run with its
 *  settings), another way, refused, or of unknown outcome. */
export type ArrivalHandledHow = 'same' | 'other' | 'refused' | 'unclear';
/** D-417 slice 3 — and a file: or with the email it came with (F2). */
export type ArrivalFileHandledHow = ArrivalHandledHow | 'with_email';

export const arrivalHandledHowOf = (handling: ArrivalHandling, strict: string): ArrivalHandledHow =>
  handling.outcome === 'refused' ? 'refused'
    : handling.outcome === 'unclear' ? 'unclear'
      : handling.strict === strict ? 'same' : 'other';

/** D-348 slice 4a — as `arrivalHandledHowOf`, beside a path-2 pattern: the same way (`loose`), whatever its
 *  settings. */
export const arrivalHandledWayOf = (handling: ArrivalHandling, loose: string): ArrivalHandledHow =>
  handling.outcome === 'refused' ? 'refused'
    : handling.outcome === 'unclear' ? 'unclear'
      : handling.loose === loose ? 'same' : 'other';

/** The most of a type's other handled emails a pattern keeps, newest handled first. */
export const ARRIVAL_PATTERN_OTHERS_MAX = 200;

export interface ArrivalMeasureDeps {
  readonly db: Database.Database;
  readonly chat: { readonly scanOwnerTurnCalls: NonNullable<ChatStore['scanOwnerTurnCalls']> };
  readonly audit: { get(run_id: string): Promise<Pick<AuditEntry, 'commit_status' | 'errors' | 'recipe_id' | 'config_snapshot'> | null> };
  readonly facts: Pick<MailFactStore, 'factsForEmails' | 'emailMovedTo' | 'listFactPage'>;
  /** The stored email, or `null` when it is gone. */
  readonly mailRow: (slug: string, record_id: string) => ArrivalMeasureMailRow | null;
  /** The domains in the owner's contacts: what a lookalike is measured against (D-410 §2). */
  readonly knownDomains: () => Iterable<KnownSenderDomain>;
  /** D-417 — a file a turn read, by the reference the turn gave, as the file that arrived is stored now
   *  (`arrival-file-rows.ts`): two references can be one file. `null` when it is gone. */
  readonly fileRow: (file_ref: string) => ArrivalMeasureFileRow | null;
  /** D-417 (F2) — the email an attachment's source names, in the mailbox that holds it; its `slug` is `null` when that
   *  cannot be told, and the answer `undefined` for a source that is no email's (`mailAttachmentEmailIn`). */
  readonly attachmentEmail: (source_id: string) => { readonly slug: string | null; readonly record_id: string } | undefined;
  /** D-417 — a page of one file collection's files that came at or after `since`, newest first, after `before`. */
  readonly fileRows: (slug: string, page: {
    readonly since: number;
    readonly limit: number;
    readonly before?: { readonly received_at: number; readonly record_id: string };
  }) => readonly ArrivalMeasureFileRow[];
  readonly isVaultUnlocked: () => boolean;
  readonly isServerPaused?: () => boolean;
  readonly yieldToLoop?: () => Promise<void>;
  readonly log?: (line: string) => void;
}

/** Why a step stopped short: it cannot look now (the server paused, the vault locked), or its time ran out. */
class ArrivalMeasureHeld extends Error {
  constructor(readonly reason: 'no_work' | 'budget_exhausted') { super(reason); }
}

const typeBucketOf = (type: string): string => (isMailFactBuiltinTypeId(type) ? type : 'custom');

/** What Settings → Housekeeping shows. Where the scan goes on from is its own, kept with each page it read. */
const cursorOf = (scan: ArrivalScanState | undefined): HousekeepingCursor =>
  ({ kind: 'time', last_seen_at: scan?.after?.ts ?? 0 });

export const createArrivalMeasureTask = (deps: ArrivalMeasureDeps): HousekeepingTaskInstance => {
  const store = createArrivalMeasureStore(deps.db);
  const yieldToLoop = deps.yieldToLoop ?? ((): Promise<void> => new Promise(resolve => setImmediate(resolve)));
  const log = deps.log ?? ((line: string): void => console.warn(line));
  // Two steps at once would fold one page twice.
  let stepping = false;

  const step = async (ctx: HousekeepingContext, budget_ms: number, signal: AbortSignal | undefined): Promise<HousekeepingStepResult> => {
    const now = ctx.now;
    const deadline = now() + budget_ms;
    const gate = (): void => {
      if (deps.isServerPaused?.() === true || !deps.isVaultUnlocked()) throw new ArrivalMeasureHeld('no_work');
      if (signal?.aborted === true || now() >= deadline) throw new ArrivalMeasureHeld('budget_exhausted');
    };
    /** Count work against the page; at its end, yield the loop and look again whether to go on. */
    const stepper = (): ((units?: number) => Promise<void>) => {
      let started = now(), units = 0;
      return async (spent = 1) => {
        units += spent;
        if (units < ARRIVAL_MEASURE_STEP_ROWS && now() - started < ARRIVAL_MEASURE_STEP_MS) return;
        await yieldToLoop();
        gate();
        started = now(); units = 0;
      };
    };

    /** A page's rows, folded into the turns they belong to, kept or new. */
    const foldPage = (rows: readonly OwnerTurnCallsRow[]): StoredArrivalTurn[] => {
      const keys = new Map<string, { session_id: string; turn_id: string }>();
      for (const row of rows) keys.set(arrivalTurnKeyOf(row), { session_id: row.session_id, turn_id: row.turn_id });
      const kept = store.turnsOf([...keys.values()]);
      const turns = new Map<string, ArrivalTurn>();
      for (const row of rows) {
        const key = arrivalTurnKeyOf(row);
        let turn = turns.get(key);
        if (turn === undefined) {
          const stored = kept.get(key);
          turns.set(key, turn = stored !== undefined ? arrivalTurnOf(stored) : newArrivalTurn(row));
        }
        addArrivalTurnRow(turn, row);
      }
      return [...turns.values()].map(storedArrivalTurnOf);
    };

    const count = async (scan: ArrivalScanState, before: ArrivalMeasureRecord | undefined): Promise<void> => {
      const began = now();
      const counts = emptyArrivalMeasureCounts();
      const spend = stepper();
      const known = [...deps.knownDomains()];
      const floorOf = (row: ArrivalMeasureMailRow | null): ArrivalFloor | undefined => arrivalFloorOf(row, known);
      const senderOf = (row: ArrivalMeasureMailRow | null): string | undefined => {
        const address = row === null ? '' : aiAutomationAddressOf(row.hot_fields.from);
        return address.includes('@') ? address : undefined;
      };

      // 1. The turns kept, oldest first.
      const turns = store.listTurns().map(arrivalTurnOf);
      counts.turns.with_calls = turns.length;
      counts.turns.unreadable = scan.unreadable;
      counts.span_days = turns.length > 0 ? Math.round((turns.at(-1)!.ts - turns[0]!.ts) / 86_400_000) : 0;

      // 2. How the runs their calls made ended, for each not found settled before, and the settings each ran with.
      const settled = new Map<string, ArrivalTurn>();
      for (const turn of turns) {
        const item = strictItemOf(turn);
        for (const call of turn.calls) {
          if (call.run_id === undefined || call.outcome !== 'unknown') continue;
          const entry = await deps.audit.get(call.run_id);
          const outcome = arrivalRunOutcomeOf(entry);
          if (outcome !== 'unknown') {
            call.outcome = outcome;
            const ran = arrivalRunStrictOf(entry, item);
            if (ran !== undefined) call.strict = digest(ran);
            settled.set(arrivalTurnKeyOf(turn), turn);
          }
          await spend();
        }
      }

      // 3. The handlings of one arrival: the first turn on each. D-417 slice 0 — a file a turn read is an arrival when
      //    it arrived (`arrivalFileWhereOf`) and is no attachment of an email the turn read too (F2: that email's).
      const files = counts.files;
      const fileRows = new Map<string, ArrivalMeasureFileRow | null>();
      const fileRowOf = (file_ref: string): ArrivalMeasureFileRow | null => {
        if (!fileRows.has(file_ref)) fileRows.set(file_ref, deps.fileRow(file_ref));
        return fileRows.get(file_ref)!;
      };
      /** F2 — read alone, an attachment counts for its email when the email has a mail fact with a key (A1), where
       *  the email is now. One whose mailbox cannot be told cannot be looked up: it is a file. */
      const forItsEmail = new Map<string, boolean>();
      const countsForItsEmail = (row: ArrivalMeasureFileRow): boolean => {
        const known = forItsEmail.get(row.record_id);
        if (known !== undefined) return known;
        const source = attachmentEmailOf(row, deps);
        let keyed = false;
        if (source !== undefined && source.slug !== null) {
          let email: MailFactEmailRef = { slug: source.slug, record_id: source.record_id };
          let facts = deps.facts.factsForEmails(email.slug, [email.record_id]);
          if (facts.length === 0) {
            const moved = deps.facts.emailMovedTo(email);
            if (moved !== null) { email = moved; facts = deps.facts.factsForEmails(moved.slug, [moved.record_id]); }
          }
          let sender: string | undefined;
          if (facts.some(fact => !isMailFactBuiltinTypeId(fact.type))) sender = senderOf(deps.mailRow(email.slug, email.record_id));
          keyed = facts.some(fact => arrivalKeyOf(fact, isMailFactBuiltinTypeId(fact.type) ? undefined : sender) !== undefined);
        }
        forItsEmail.set(row.record_id, keyed);
        return keyed;
      };
      const handlingOf = new Map<string, { ref: MailFactEmailRef; handling: ArrivalHandling }>();
      const fileHandlingOf = new Map<string, { row: ArrivalMeasureFileRow; file_ref: string; handling: ArrivalHandling }>();
      // D-417 slice 3 — the attachments handled with their email, by their collection, for a file pattern's others.
      const handledWithEmail = new Map<string, string>();
      for (const turn of turns) {
        if (turn.calls.length === 0) continue;
        counts.turns.with_handling++;
        const arrived = new Map<string, { row: ArrivalMeasureFileRow; file_ref: string }>();
        for (const file_ref of turn.files) {
          const row = fileRowOf(file_ref);
          await spend();
          if (row === null) { files.read.gone++; continue; }
          if (arrivalFileWhereOf(row) === undefined) { files.read.not_arrived++; continue; }
          const email = attachmentEmailOf(row, deps);
          if (email !== undefined && [...turn.items.values()]
            .some(ref => ref.record_id === email.record_id && (email.slug === null || ref.slug === email.slug))) {
            files.read.with_its_email++;
            handledWithEmail.set(row.record_id, row.slug);
            continue;
          }
          arrived.set(row.record_id, { row, file_ref });
        }
        const read = turn.items.size + arrived.size;
        if (read === 0) { counts.handlings.no_item++; continue; }
        if (read > 1) { counts.handlings.several_items++; continue; }
        if (arrived.size === 1) {
          const { row, file_ref } = arrived.values().next().value!;
          if (countsForItsEmail(row)) {
            files.handlings.for_its_email++;
            handledWithEmail.set(row.record_id, row.slug);
            continue;
          }
          files.handlings.one_file++;
          if (fileHandlingOf.has(row.record_id)) { files.handlings.more_turns_same_file++; continue; }
          const handling = arrivalHandlingOf(turn);
          files.outcomes[handling.outcome]++;
          fileHandlingOf.set(row.record_id, { row, file_ref, handling });
          continue;
        }
        counts.handlings.one_item++;
        const ref = turn.items.values().next().value!;
        const key = arrivalItemKeyOf(ref);
        if (handlingOf.has(key)) { counts.handlings.more_turns_same_item++; continue; }
        // Counted over the handlings, the first turn on each email, as the items below and the walk are.
        const handling = arrivalHandlingOf(turn);
        counts.outcomes[handling.outcome]++;
        handlingOf.set(key, { ref, handling });
      }

      // 4. The facts of the emails handled, as they are now. An email a provider moved is found where it is now.
      const bySlug = new Map<string, string[]>();
      for (const { ref } of handlingOf.values()) {
        const ids = bySlug.get(ref.slug) ?? [];
        ids.push(ref.record_id);
        bySlug.set(ref.slug, ids);
      }
      const factsOf = new Map<string, MailFact[]>();
      for (const [slug, ids] of bySlug) {
        for (let at = 0; at < ids.length; at += ARRIVAL_MEASURE_STEP_ROWS) {
          for (const fact of deps.facts.factsForEmails(slug, ids.slice(at, at + ARRIVAL_MEASURE_STEP_ROWS))) {
            const key = arrivalItemKeyOf(fact.email);
            factsOf.set(key, [...(factsOf.get(key) ?? []), fact]);
          }
          await spend(Math.min(ARRIVAL_MEASURE_STEP_ROWS, ids.length - at));
        }
      }
      const handledByEmail = new Map<string, ArrivalHandling>();
      const handledKeys = new Map<string, string>();
      // D-348 slice 2 — each type's handled emails, where they are now, for a pattern's near misses.
      const handledOfType = new Map<string, Map<string, MailFactEmailRef>>();
      for (const [key, { ref, handling }] of handlingOf) {
        let email = ref;
        let facts = factsOf.get(key) ?? [];
        if (facts.length === 0) {
          const moved = deps.facts.emailMovedTo(ref);
          if (moved !== null) { email = moved; facts = deps.facts.factsForEmails(moved.slug, [moved.record_id]); }
        }
        await spend();
        if (facts.length === 0) { counts.items.no_fact++; continue; }
        const row = deps.mailRow(email.slug, email.record_id);
        const keys = new Map<string, string>();
        for (const fact of facts) {
          const factKey = arrivalKeyOf(fact, isMailFactBuiltinTypeId(fact.type) ? undefined : senderOf(row));
          if (factKey !== undefined) keys.set(factKey, fact.type);
        }
        if (keys.size === 0) { counts.items.no_key++; continue; }
        counts.items.keyed++;
        if (keys.size > 1) counts.items.several_keys++;
        const floor = floorOf(row);
        if (floor === 'auth_failed') counts.items.auth_failed++;
        if (floor === 'lookalike') counts.items.lookalike++;
        handledByEmail.set(arrivalItemKeyOf(email), handling);
        for (const [factKey, type] of keys) {
          handledKeys.set(factKey, type);
          const ofType = handledOfType.get(type) ?? new Map<string, MailFactEmailRef>();
          ofType.set(arrivalItemKeyOf(email), email);
          handledOfType.set(type, ofType);
          const bucket = counts.by_type[typeBucketOf(type)] ??= { handled: 0, reached_three: 0 };
          bucket.handled++;
        }
      }
      handlingOf.clear();
      counts.keys.handled = handledKeys.size;

      // 5. Every fact of those keys, handled or not, newest first by email.
      const occasionsOf = new Map<string, ArrivalOccasion[]>();
      const seen = new Set<string>();
      for (const type of new Set(handledKeys.values())) {
        let after: { email_at: number; slug: string; record_id: string } | undefined;
        for (;;) {
          gate();
          const page = deps.facts.listFactPage({ type, limit: FACT_PAGE_EMAILS, ...(after !== undefined ? { before: after } : {}) });
          for (const entry of page.emails) {
            const emailKey = arrivalItemKeyOf(entry.email);
            let row: ArrivalMeasureMailRow | null | undefined;
            const rowOf = (): ArrivalMeasureMailRow | null => (row === undefined ? (row = deps.mailRow(entry.email.slug, entry.email.record_id)) : row);
            for (const fact of entry.facts) {
              if (fact.type !== type) continue;
              const factKey = arrivalKeyOf(fact, isMailFactBuiltinTypeId(fact.type) ? undefined : senderOf(rowOf()));
              if (factKey === undefined || !handledKeys.has(factKey) || seen.has(`${factKey}\u0000${emailKey}`)) continue;
              seen.add(`${factKey}\u0000${emailKey}`);
              const handling = handledByEmail.get(emailKey);
              const floor = floorOf(rowOf());
              const occasions = occasionsOf.get(factKey) ?? [];
              occasions.push({ email: entry.email, email_at: entry.email_at,
                ...(handling !== undefined ? { handling } : {}), ...(floor !== undefined ? { floor } : {}) });
              occasionsOf.set(factKey, occasions);
            }
            await spend();
          }
          const tail = page.emails.at(-1);
          if (!page.more || tail === undefined) break;
          after = { email_at: tail.email_at, slug: tail.email.slug, record_id: tail.email.record_id };
        }
      }
      seen.clear();

      // 6. The walk. D-348 slice 2 — and the keys still on path 1 at the end of their facts, kept for its offer;
      // slice 4a — those still on path 2, for its draft and suggestions.
      const patterns: ArrivalPattern[] = [];
      for (const [factKey, occasions] of occasionsOf) {
        occasions.sort((a, b) => a.email_at - b.email_at
          || (a.email.slug < b.email.slug ? -1 : a.email.slug > b.email.slug ? 1 : 0)
          || (a.email.record_id < b.email.record_id ? -1 : a.email.record_id > b.email.record_id ? 1 : 0));
        const live: { path1?: readonly ArrivalOccasion[]; path2?: readonly ArrivalOccasion[] } = {};
        if (walkArrivalKey(occasions, counts, live)) {
          counts.keys.reached_three++;
          counts.by_type[typeBucketOf(handledKeys.get(factKey)!)]!.reached_three++;
        }
        const handledOf = (three: readonly ArrivalOccasion[] | undefined): ArrivalPathOnePattern['handled'] =>
          (three ?? []).flatMap(occasion => {
            const turn = occasion.handling?.turn;
            const read = occasion.handling?.read;
            return turn === undefined ? [] : [{
              email: occasion.email, email_at: occasion.email_at, session_id: turn.session_id, turn_id: turn.turn_id,
              ...(read !== undefined && arrivalItemKeyOf(read) !== arrivalItemKeyOf(occasion.email) ? { read_as: read } : {}),
              ...(occasion.handling?.run_id !== undefined ? { run_id: occasion.handling.run_id } : {}),
              ...(occasion.floor !== undefined ? { floor: occasion.floor } : {}),
            }];
          });
        /** The type's other handled emails, newest kept, each as `how` places it beside the pattern. */
        const othersOf = (type: string, handled: ArrivalPathOnePattern['handled'],
          how: (handling: ArrivalHandling) => ArrivalHandledHow): ArrivalPathOnePattern['others'] => {
          const own = new Set(handled.map(entry => arrivalItemKeyOf(entry.email)));
          return [...(handledOfType.get(type)?.entries() ?? [])]
            .filter(([emailKey]) => !own.has(emailKey))
            .slice(-ARRIVAL_PATTERN_OTHERS_MAX)
            .map(([emailKey, email]) => ({ email, how: how(handledByEmail.get(emailKey)!) }));
        };
        const strict = live.path1?.at(-1)?.handling?.strict;
        const handled = handledOf(live.path1);
        if (strict !== undefined && handled.length === ARRIVAL_MEASURE_PATTERN) {
          const type = handledKeys.get(factKey)!;
          patterns.push({ key: factKey, type, strict, handled,
            others: othersOf(type, handled, handling => arrivalHandledHowOf(handling, strict)) });
        }
        const loose = live.path2?.at(-1)?.handling?.loose;
        const handledTwo = handledOf(live.path2);
        if (loose !== undefined && handledTwo.length === ARRIVAL_MEASURE_PATTERN) {
          const type = handledKeys.get(factKey)!;
          patterns.push({ path: 2, key: factKey, type, loose, handled: handledTwo,
            others: othersOf(type, handledTwo, handling => arrivalHandledWayOf(handling, loose)) });
        }
        await spend(occasions.length);
      }

      // 7. D-417 slice 0 — the files handled: each one's key (F1) and what would stop an offer on it (F5), as each is
      //    stored now, and the oldest arrival of each collection they are in, where the walk's pages stop.
      const fileFloorOf = (row: ArrivalMeasureFileRow): ArrivalFileFloor | undefined => arrivalFileFloorOf(row, deps, known);
      const fileKeys = new Map<string, { readonly where: ArrivalFileWhere; readonly slug: string }>();
      const bucketOf = (where: ArrivalFileWhere): string => ('folder' in where ? 'folder' : where.origin);
      const fileSince = new Map<string, number>();
      const handledKeyOf = new Map<string, string>();
      for (const { row } of fileHandlingOf.values()) {
        const where = arrivalFileWhereOf(row)!;
        const key = arrivalFileKeyOf(where, row.hot_fields.filename, row.hot_fields.mime_type);
        await spend();
        if (key === undefined) { files.items.no_key++; continue; }
        files.items.keyed++;
        const floor = fileFloorOf(row);
        if (floor !== undefined) files.items[floor]++;
        (files.by_where[bucketOf(where)] ??= { handled: 0, reached_three: 0 }).handled++;
        fileKeys.set(key, { where, slug: row.slug });
        handledKeyOf.set(row.record_id, key);
        fileSince.set(row.slug, Math.min(fileSince.get(row.slug) ?? row.received_at, row.received_at));
      }
      files.keys.handled = fileKeys.size;

      // 8. Every file of those keys since the oldest handled, handled or not, a page at a time from the newest: one
      //    that came before a key's first handling changes nothing in its walk.
      const fileOccasionsOf = new Map<string, ArrivalFileOccasion[]>();
      const addFileOccasion = (key: string, row: ArrivalMeasureFileRow): void => {
        const handling = fileHandlingOf.get(row.record_id)?.handling;
        const floor = fileFloorOf(row);
        const occasions = fileOccasionsOf.get(key) ?? [];
        occasions.push({ record_id: row.record_id, received_at: row.received_at,
          ...(handling !== undefined ? { handling } : {}), ...(floor !== undefined ? { floor } : {}) });
        fileOccasionsOf.set(key, occasions);
      };
      for (const [slug, since] of fileSince) {
        let before: { received_at: number; record_id: string } | undefined;
        for (;;) {
          gate();
          const page = deps.fileRows(slug, { since, limit: FILE_PAGE_ROWS, ...(before !== undefined ? { before } : {}) });
          for (const row of page) {
            const where = arrivalFileWhereOf(row);
            const key = where === undefined ? undefined : arrivalFileKeyOf(where, row.hot_fields.filename, row.hot_fields.mime_type);
            // A handled one keeps the key it was handled under: it may have been renamed between the two reads.
            const kept = handledKeyOf.get(row.record_id) ?? key;
            handledKeyOf.delete(row.record_id);
            if (kept !== undefined && fileKeys.has(kept)) addFileOccasion(kept, row);
            await spend();
          }
          const tail = page.at(-1);
          if (page.length < FILE_PAGE_ROWS || tail === undefined) break;
          before = { received_at: tail.received_at, record_id: tail.record_id };
        }
      }
      // One archived since it was handled, or gone from its folder since it was brought into Chat, is in no page: its
      // handling still counts.
      for (const [record_id, key] of handledKeyOf) addFileOccasion(key, fileHandlingOf.get(record_id)!.row);

      // 9. The walk, as the emails' (A2), into the files' counts. Slice 3 — and the keys still on path 1 at the end of
      //    their files, kept for its offer. Path 2's are counted, not kept: nothing is suggested on a file (§3.5).
      for (const [key, occasions] of fileOccasionsOf) {
        occasions.sort((a, b) => a.received_at - b.received_at
          || (a.record_id < b.record_id ? -1 : a.record_id > b.record_id ? 1 : 0));
        const { where, slug } = fileKeys.get(key)!;
        const live: { path1?: readonly ArrivalFileOccasion[] } = {};
        if (walkArrivalKey(occasions, files, live)) {
          files.keys.reached_three++;
          files.by_where[bucketOf(where)]!.reached_three++;
        }
        const strict = live.path1?.at(-1)?.handling?.strict;
        if (strict !== undefined) {
          const own = new Set(live.path1!.map(occasion => occasion.record_id));
          const others: ArrivalFilePattern['others'][number][] = [];
          for (const [file_ref, of] of handledWithEmail) if (of === slug && !own.has(file_ref)) others.push({ file_ref, how: 'with_email' });
          for (const [file_ref, { row, handling }] of fileHandlingOf) {
            if (row.slug === slug && !own.has(file_ref)) others.push({ file_ref, how: arrivalHandledHowOf(handling, strict) });
          }
          patterns.push({ kind: 'file', key, where, strict, others: others.slice(-ARRIVAL_PATTERN_OTHERS_MAX),
            handled: live.path1!.map(({ record_id, received_at, floor, handling }) => {
              const read_as = fileHandlingOf.get(record_id)!.file_ref;
              return { file_ref: record_id, received_at, ...handling!.turn!,
                ...(read_as !== record_id ? { read_as } : {}),
                ...(handling!.run_id !== undefined ? { run_id: handling!.run_id } : {}),
                ...(floor !== undefined ? { floor } : {}) };
            }) });
        }
        await spend(occasions.length);
      }

      gate();
      const record: ArrivalMeasureRecord = { version: ARRIVAL_MEASURE_VERSION, measured_at: now(), took_ms: now() - began, counts };
      store.keepCount(record, [...settled.values()].map(storedArrivalTurnOf), scan.after, patterns);
      // A line when the counts moved, not one for every count that found them the same.
      if (before?.version !== ARRIVAL_MEASURE_VERSION || JSON.stringify(before.counts) !== JSON.stringify(counts)) {
        const { files } = counts;
        log(`[arrival-measure] counted: ${counts.handlings.one_item} handlings of one email, `
          + `${counts.keys.reached_three} of ${counts.keys.handled} keys reached three; ${files.handlings.one_file} of one file, `
          + `${files.keys.reached_three} of ${files.keys.handled} (${record.took_ms} ms)`);
      }
    };

    try {
      gate();
      let scan = store.readScan();
      if (scan === undefined || scan.version !== ARRIVAL_SCAN_VERSION) {
        store.reset(ARRIVAL_SCAN_VERSION);
        scan = store.readScan()!;
      }
      // 1. What came since, page by page, each kept with the place it moves the scan to.
      for (;;) {
        const page = await deps.chat.scanOwnerTurnCalls({
          ...(scan.after !== undefined ? { after: scan.after } : {}),
          settled: { pending_max_age_ms: ARRIVAL_SCAN_PENDING_MAX_AGE_MS },
          limit: ARRIVAL_MEASURE_STEP_ROWS, max_ms: ARRIVAL_MEASURE_STEP_MS, now,
        });
        if (page.through !== undefined) {
          scan = { ...scan, after: page.through, unreadable: scan.unreadable + page.unreadable, dirty: true };
          store.keepPage(foldPage(page.rows), scan);
        }
        if (page.next === undefined) break;
        await yieldToLoop();
        gate();
      }
      // 2. A count: when something was read since the last, a conversation the owner deleted took turns with it, or
      //    the last is a day old or of another version.
      const record = store.read();
      if (scan.dirty || record?.version !== ARRIVAL_MEASURE_VERSION
        || record.counts.turns.with_calls !== store.countTurns()
        || now() - record.measured_at >= ARRIVAL_MEASURE_RECOUNT_MS) {
        await count(scan, record);
      }
      return { status: 'complete', cursor: cursorOf(store.readScan()) };
    } catch (error) {
      // Paused, locked or out of time: every page read is kept, and the next step goes on from there.
      if (error instanceof ArrivalMeasureHeld) return { status: 'yield', reason: error.reason, cursor: cursorOf(store.readScan()) };
      if (error instanceof ChatVaultLockedError) return { status: 'yield', reason: 'no_work', cursor: cursorOf(store.readScan()) };
      throw error;
    }
  };

  return {
    meta: {
      id: ARRIVAL_MEASURE_TASK_ID,
      description: 'Counts how you handle each kind of email and file in your chats, to find what you do the same way '
        + 'each time; it only counts.',
      interruptible: true,
      kind: 'core',
      tags: ['kind:core', 'domain:chat', 'surface:deterministic'],
    },
    step: async (ctx, _cursor, budget_ms, signal) => {
      if (stepping) return { status: 'yield', reason: 'no_work', cursor: cursorOf(store.readScan()) };
      stepping = true;
      try {
        return await step(ctx, budget_ms, signal);
      } finally {
        stepping = false;
      }
    },
  };
};
