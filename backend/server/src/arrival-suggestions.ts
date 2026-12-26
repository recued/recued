/** D-348 §8.8 slice 4c — path 2's suggestion (B2, A4, A5).
 *
 *  When a fact arrives for a key whose last three handlings the scan kept as path 2's (`listPathTwoPatterns`), the
 *  draft (`arrival-drafts.ts`: the recipe an automation would run, its fixed settings kept and an AI step writing
 *  what varied) runs on the new email with every change it makes held for the owner (a trial, D-402 slice C). The
 *  reads and the AI step run; the change waits, with what the AI wrote in it, so what the owner approves is what the
 *  automation would do. It shows on the email and with the approvals.
 *
 *  A suggestion is made only when:
 *   - the email is new to the pattern: after the newest of its three, none of them or of the others the scan saw;
 *   - a trigger would hear its fact now (`ready`: a mailbox's first scan fires nothing), and it meets none of §8.5's
 *     floors (a lookalike sender, an unauthenticated one, a security notice);
 *   - the owner never said Never for this kind (A5), and fewer than five were made in the last day (A5);
 *   - the three handlings still make a draft: one recipe that takes its email from the fact, the same fixed
 *     settings each time and none naming an email, words that varied (`arrivalSettingsSplitOf`), a draft that passes
 *     the checks a saved recipe passes, nothing it changes that always asks (§8.5), and one change, outside a loop,
 *     so that one approval decides it (the first version).
 *
 *  The owner's answers: Do it approves the held change; Edit is Do it with the owner's words in place of the AI's
 *  (only where the AI's text is found once, exactly, in what the change sends; the recipients are never editable);
 *  Not this one says no to this email; Never for this kind says no and ends the pattern for good. An answer given
 *  with the approvals instead is read from the run. Each outcome is kept: accepted unchanged three times in a row
 *  brings the offer to make it an automation (A4); an edit, or a no, starts the count again, and the owner's edit is
 *  the newest example the next draft is shown.
 *
 *  Slice 4d, Make it an automation (A4, on the card from the first): the draft as it is now, saved as the owner's
 *  recipe through Kitchen's save, and armed as path 1's offer arms a recipe (`ArrivalOfferArming`): a dish with its
 *  fixed settings, a trigger on the fact's type and key made switched off, and a rehearsal of past emails saved on it in
 *  the owner's name, the suggestions the owner answered among them. No more suggestions are made for that key: once
 *  switched on, the automation would act on the same emails.
 *
 *  ⚠ What is stored here: ids, times and the run. What the owner sees (the key's value, the settings) and the
 *  owner's edits are sealed with the vault's key, as rehearsals are; what the AI wrote is read from the held run. */

import { createHash, randomUUID } from 'node:crypto';

import type Database from 'better-sqlite3';
import {
  ARRIVAL_SUGGESTIONS_PER_DAY,
  MAIL_FACT_EVENT_ENTITY_TYPE,
  MAIL_FACT_EVENT_PLATFORM,
  RpcError,
  arrivalKeyOf,
  arrivalSuggestionText,
  type ArrivalOfferSetting,
  type ArrivalSuggestion,
  type ArrivalSuggestionAnswer,
  type ArrivalSuggestionAutomated,
  type ArrivalSuggestionStatus,
  type ArrivalSuggestionWritten,
  type Checkpoint,
  type MailFactBuiltinTypeId,
  type MailFactEmailRef,
  type RecipeDefinition,
  MAIL_FACT_EVENT_PATTERN,
} from '@recued/contracts';
import { parseRecipe } from '@recued/recipes';
import type { AuditEntry, CheckpointStore } from '@recued/storage';
import type { WarehouseEvent } from '@recued/warehouse-events';

import {
  arrivalDraftRecipeOf,
  arrivalSettingLabelOf,
  arrivalSettingsSplitOf,
  type ArrivalWrittenSetting,
} from './arrival-drafts.js';
import { arrivalFloorOf, arrivalValueNamesItem, type ArrivalHandledHow } from './arrival-measure.js';
import { arrivalCapitalized } from './arrival-offer-shared.js';
import {
  arrivalPrecedentOf,
  arrivalRehearsalOf,
  arrivalRehearsalSaved,
  arrivalSameSettings,
  arrivalSettingTextOf,
  type ArrivalOfferArming,
  type ArrivalOffersDeps,
} from './arrival-offers.js';
import { heldArgs } from './ask-card-held-op-details.js';
import { validateRecipeInline } from './recipe-save-handler.js';
import type { ArrivalPathTwoPattern } from './storage/arrival-measure-store.js';
import type { PreapprovalCodec } from './storage/preapproval-codec.js';
import { recipeStepOps, recipeStepWrites, type TriggerPreapprovalOpDeps } from './trigger-preapproval-ops.js';

const DAY = 86_400_000;
/** How many earlier examples the AI step is shown for each setting it writes. */
const EXAMPLES = 3;
/** The longest owner's request the AI step is given as its instruction. */
const REQUEST_CHARS = 2_000;
/** What the AI step is told when no request of the owner's could be read. */
export const ARRIVAL_SUGGESTION_DEFAULT_INSTRUCTION = 'Write it for this email.';

export interface ArrivalSuggestionsDeps {
  readonly db: Database.Database;
  /** The path-2 patterns the scan's last count kept. */
  readonly patterns: () => readonly ArrivalPathTwoPattern[];
  readonly audit: {
    get(run_id: string): Promise<Pick<AuditEntry, 'recipe_id' | 'config_snapshot' | 'commit_status' | 'errors' | 'ask_id'> | null>;
  };
  readonly recipes: ArrivalOffersDeps['recipes'];
  /** How the gates read a recipe's writes (`recipeStepWrites`), as of the call. */
  readonly writes: () => TriggerPreapprovalOpDeps;
  readonly facts: ArrivalOffersDeps['facts'];
  readonly mailRow: ArrivalOffersDeps['mailRow'];
  readonly knownDomains: ArrivalOffersDeps['knownDomains'];
  /** Seals what the owner sees and the owner's edits (the vault's key). */
  readonly codec: PreapprovalCodec;
  /** The owner's own words in a handling's turn, or null when they cannot be read. */
  readonly requestOf?: (turn: { readonly session_id: string; readonly turn_id: string }) => Promise<string | null>;
  /** Whether a trigger would hear this fact now: a mailbox's first scan, of what was already there, fires nothing. */
  readonly ready?: (event: WarehouseEvent) => boolean;
  /** Runs the draft on the fact's email with every change held (a trial): resolves when it holds or ends. */
  readonly run: (input: {
    readonly recipe: RecipeDefinition;
    readonly config: Readonly<Record<string, unknown>>;
    readonly event: WarehouseEvent;
    readonly run_id: string;
  }) => Promise<{ readonly success: boolean; readonly awaiting_approval?: unknown }>;
  readonly checkpoints: Pick<CheckpointStore, 'listByRun'>;
  /** Answers the held change's ask; `edits` goes with the answer onto the hold (`arg_overrides`), as Reception's
   *  edit-before-approve does. */
  readonly answerAsk: (ask_id: string, option: 'approve' | 'deny', edits?: {
    readonly checkpoint_id: string;
    readonly arg_overrides: Record<string, unknown>;
    readonly detail: string;
  }) => Promise<void>;
  /** Slice 4d — what Make it an automation saves and arms with: path 1's arming, and Kitchen's save for the draft.
   *  Absent ⇒ suggestions are made and answered, never made an automation. */
  readonly arming?: ArrivalOfferArming & {
    /** Saves the draft as the owner's recipe, through the checks Kitchen's save runs: whose it is saved as. */
    saveRecipe(recipe: RecipeDefinition): { readonly recipe_id: string; readonly publisher_id: string };
  };
  /** The server's time zone, for the dates in a rehearsal's scenario names. */
  readonly timeZone?: () => string | undefined;
  readonly logger?: { warn(message: string, detail?: unknown): void };
  readonly now?: () => number;
}

export interface ArrivalSuggestions {
  /** A fact's event: suggest, when it is a new email of a kept pattern's key. Resolves once the run holds or ends. */
  consider(event: WarehouseEvent): Promise<void>;
  /** Those waiting, or every suggestion made on one email, newest first. */
  list(filter?: { readonly email?: MailFactEmailRef }): Promise<ArrivalSuggestion[]>;
  answer(suggestion_id: string, answer: ArrivalSuggestionAnswer, written?: Readonly<Record<string, string>>):
    Promise<{ suggestion_id: string; status: ArrivalSuggestionStatus }>;
  /** Slice 4d — Make it an automation, from any suggestion of the key: what the first call made, for every later one.
   *  `actor` and `check` are the paired owner's, as the rehearsal store takes them. */
  automate(suggestion_id: string, request_id: string, actor: string, check: () => void): Promise<ArrivalSuggestionAutomated>;
}

/** What the card shows that the run does not keep, sealed. */
interface Shown {
  readonly type: MailFactBuiltinTypeId;
  readonly key_value: string;
  readonly what: string;
  readonly recipe_name: string;
  readonly settings: readonly ArrivalOfferSetting[];
  /** The settings the AI writes: their keys, labels and the step that writes each. */
  readonly written: readonly { readonly key: string; readonly label: string; readonly step: string }[];
}

interface AutomationRow {
  key: string;
  pattern_id: string;
  recipe_id: string;
  trigger_id: string;
  dish_id: string;
  cases: number;
  at: number;
}

interface Row {
  suggestion_id: string;
  pattern_id: string;
  key: string;
  email_slug: string;
  email_record: string;
  email_at: number;
  run_id: string | null;
  state: 'running' | 'held' | 'nothing' | 'failed';
  shown: string | null;
  edited: string | null;
  answer: ArrivalSuggestionAnswer | null;
  at: number;
}

/** One way of handling one key: a pattern's key and how its calls went (`loose`). */
export const arrivalPatternIdOf = (pattern: Pick<ArrivalPathTwoPattern, 'key' | 'loose'>): string =>
  createHash('sha256').update(JSON.stringify([pattern.key, pattern.loose])).digest('hex').slice(0, 24);

const sameEmail = (a: MailFactEmailRef, b: MailFactEmailRef): boolean =>
  a.slug === b.slug && a.record_id === b.record_id;

const emailOfEvent = (event: WarehouseEvent): MailFactEmailRef | null => {
  const fact = (event.record as { fact?: { email?: { slug?: unknown; record_id?: unknown } } } | undefined)?.fact;
  const slug = fact?.email?.slug;
  const record_id = fact?.email?.record_id;
  return typeof slug === 'string' && slug !== '' && typeof record_id === 'string' && record_id !== ''
    ? { slug, record_id } : null;
};

/** The held change's arguments with `before` (what the AI wrote) put back as `after` (the owner's words): only the
 *  text arguments it is found in, and only when it is found exactly once among them. Null when it cannot be placed. */
export const arrivalEditOverridesOf = (
  held: Readonly<Record<string, unknown>>,
  before: string,
  after: string,
): Record<string, string> | null => {
  const from = before.trim();
  if (from === '') return null;
  let found: string | undefined;
  for (const [key, value] of Object.entries(held)) {
    if (typeof value !== 'string') continue;
    const count = value.split(from).length - 1;
    if (count === 0) continue;
    if (count > 1 || found !== undefined) return null;
    found = key;
  }
  if (found === undefined) return null;
  const value = held[found] as string;
  return { [found]: value.replace(from, () => after.trim()) };
};

/** What a step of the held run wrote: the AI step's text. */
const writtenTextOf = (checkpoint: Checkpoint | undefined, step: string): string | null => {
  const value = checkpoint?.step_state?.[step];
  if (typeof value === 'string') return value;
  const result = (value as { result?: unknown } | null | undefined)?.result;
  return typeof result === 'string' ? result : null;
};

/** Whether the draft may be suggested for what it changes: nothing that always asks (§8.5, as the automation would
 *  run it, path 1's rule), and one change, at one step outside a loop, so that one approval decides all of it. A trial
 *  holds every change, a write the owner's automation would run without asking among them, so every one is counted. */
const oneChangeOf = (draft: RecipeDefinition, opDeps: TriggerPreapprovalOpDeps): boolean => {
  if (recipeStepWrites(draft, opDeps, { automation: true, event: MAIL_FACT_EVENT_PATTERN })
    .some((write) => !write.offerable)) return false;
  const writes = new Set(recipeStepWrites(draft, opDeps).map((write) => write.op));
  const at = [...recipeStepOps(draft, opDeps)].filter(([, op]) => writes.has(op)).map(([id]) => id);
  if (at.length !== 1) return false;
  const step = ((draft.steps ?? []) as unknown as Record<string, unknown>[]).find((candidate) => candidate.id === at[0]);
  return step !== undefined && step.foreach === undefined;
};

const checked = (draft: RecipeDefinition): boolean => {
  const parsed = parseRecipe(draft);
  return parsed.ok && !validateRecipeInline(parsed.recipe).issues.some((issue) => issue.severity === 'error');
};

export const createArrivalSuggestions = (deps: ArrivalSuggestionsDeps): ArrivalSuggestions => {
  deps.db.exec(`
    CREATE TABLE IF NOT EXISTS arrival_suggestions (
      suggestion_id TEXT PRIMARY KEY,
      pattern_id    TEXT NOT NULL,
      key           TEXT NOT NULL,
      email_slug    TEXT NOT NULL,
      email_record  TEXT NOT NULL,
      email_at      INTEGER NOT NULL,
      run_id        TEXT,
      state         TEXT NOT NULL CHECK (state IN ('running', 'held', 'nothing', 'failed')),
      shown         TEXT,
      edited        TEXT,
      answer        TEXT CHECK (answer IS NULL OR answer IN ('do_it', 'not_this_one', 'never')),
      at            INTEGER NOT NULL,
      UNIQUE (key, email_slug, email_record)
    );
    CREATE INDEX IF NOT EXISTS arrival_suggestions_pattern ON arrival_suggestions (pattern_id, at);
    CREATE TABLE IF NOT EXISTS arrival_suggestion_never (
      key TEXT PRIMARY KEY,
      at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS arrival_suggestion_automations (
      key        TEXT PRIMARY KEY,
      pattern_id TEXT NOT NULL,
      recipe_id  TEXT NOT NULL,
      trigger_id TEXT NOT NULL,
      dish_id    TEXT NOT NULL,
      cases      INTEGER NOT NULL DEFAULT 0,
      at         INTEGER NOT NULL
    );
  `);
  const now = deps.now ?? Date.now;
  const insert = deps.db.prepare(`INSERT OR IGNORE INTO arrival_suggestions
    (suggestion_id, pattern_id, key, email_slug, email_record, email_at, state, at)
    VALUES (@suggestion_id, @pattern_id, @key, @email_slug, @email_record, @email_at, 'running', @at)`);
  const countSince = deps.db.prepare(`SELECT COUNT(*) AS n FROM arrival_suggestions
    WHERE at >= ? AND state IN ('running', 'held')`);
  const release = deps.db.prepare(`DELETE FROM arrival_suggestions WHERE suggestion_id = ?`);
  const started = deps.db.prepare(`UPDATE arrival_suggestions SET run_id = ?, shown = ? WHERE suggestion_id = ?`);
  const settle = deps.db.prepare(`UPDATE arrival_suggestions SET state = ? WHERE suggestion_id = ?`);
  const answered = deps.db.prepare(`UPDATE arrival_suggestions SET answer = ?, edited = ? WHERE suggestion_id = ?`);
  const selectOne = deps.db.prepare(`SELECT * FROM arrival_suggestions WHERE suggestion_id = ?`);
  // A row still `running` is listed once its run is held: its ask reaches the owner's approvals before the run's
  // return marks the row held, and a server stopped in between leaves it so with its ask still waiting.
  const selectHeld = deps.db.prepare(`SELECT * FROM arrival_suggestions WHERE state IN ('running', 'held')
    ORDER BY at DESC`);
  const selectEmail = deps.db.prepare(`SELECT * FROM arrival_suggestions
    WHERE state IN ('running', 'held') AND email_slug = ? AND email_record = ? ORDER BY at DESC`);
  const selectPattern = deps.db.prepare(`SELECT * FROM arrival_suggestions
    WHERE pattern_id = ? AND state = 'held' ORDER BY at, suggestion_id`);
  const selectNever = deps.db.prepare(`SELECT 1 FROM arrival_suggestion_never WHERE key = ?`);
  const insertNever = deps.db.prepare(`INSERT OR IGNORE INTO arrival_suggestion_never (key, at) VALUES (?, ?)`);
  const selectAutomation = deps.db.prepare(`SELECT * FROM arrival_suggestion_automations WHERE key = ?`);
  const insertAutomation = deps.db.prepare(`INSERT OR IGNORE INTO arrival_suggestion_automations
    (key, pattern_id, recipe_id, trigger_id, dish_id, at) VALUES (@key, @pattern_id, @recipe_id, @trigger_id, @dish_id, @at)`);
  const updateAutomationCases = deps.db.prepare(`UPDATE arrival_suggestion_automations SET cases = ? WHERE key = ?`);

  /** The day's suggestions (A5), the reservation of this one with them: one transaction, so two facts at once
   *  cannot both take the fifth place, and one email is suggested once for a key. */
  const reserve = deps.db.transaction((row: Pick<Row, 'suggestion_id' | 'pattern_id' | 'key' | 'email_slug'
    | 'email_record' | 'email_at' | 'at'>): boolean => {
    const { n } = countSince.get(row.at - DAY) as { n: number };
    if (n >= ARRIVAL_SUGGESTIONS_PER_DAY) return false;
    return insert.run(row).changes === 1;
  });

  /** Where a suggestion is, from its run: an answer given here or with the approvals is read the same way. */
  const statusOf = async (row: Row): Promise<ArrivalSuggestionStatus> => {
    const entry = row.run_id === null ? null : await deps.audit.get(row.run_id);
    if (entry === null) return 'failed';
    if (entry.commit_status === 'succeeded') return row.edited !== null ? 'edited' : 'accepted';
    if (entry.commit_status === 'failed') {
      const codes = new Set((entry.errors ?? []).map((error) => error.code));
      if (codes.has('RECIPE_POLICY_DENIED')) return 'declined';
      if (codes.has('RECIPE_APPROVAL_TIMEOUT')) return 'lapsed';
      return 'failed';
    }
    // Answered on the card, its run not done yet (the send still going): what the owner said, so that no place, the
    // owner's other device among them, offers the answers again.
    if (row.answer === 'do_it') return row.edited !== null ? 'edited' : 'accepted';
    if (row.answer !== null) return 'declined';
    return 'waiting';
  };

  /** A4: this pattern's suggestions accepted unchanged in a row, up to `upTo`; an edit or a no starts it again, and
   *  one still waiting, lapsed (no answer is no no) or failed after the answer leaves it as it is. */
  const inARowOf = async (pattern_id: string, upTo?: string): Promise<number> => {
    let count = 0;
    for (const row of selectPattern.all(pattern_id) as Row[]) {
      const status = await statusOf(row);
      if (status === 'accepted') count += 1;
      else if (status === 'edited' || status === 'declined') count = 0;
      if (row.suggestion_id === upTo) break;
    }
    return count;
  };

  /** The owner's edits of this pattern's suggestions, oldest first: the newest examples a draft is shown. */
  const editsOf = async (pattern_id: string): Promise<Record<string, string>[]> => {
    const edits: Record<string, string>[] = [];
    for (const row of selectPattern.all(pattern_id) as Row[]) {
      if (row.edited === null || (await statusOf(row)) !== 'edited') continue;
      try {
        edits.push(await deps.codec.open(row.edited) as Record<string, string>);
      } catch (error) {
        deps.logger?.warn('arrival suggestion: an edit could not be read', { error });
      }
    }
    return edits;
  };

  /** The owner's requests in the three turns, newest first, each once. */
  const instructionOf = async (pattern: ArrivalPathTwoPattern): Promise<string> => {
    const requests: string[] = [];
    for (const handled of [...pattern.handled].reverse()) {
      let text: string | null = null;
      try {
        text = (await deps.requestOf?.({ session_id: handled.session_id, turn_id: handled.turn_id })) ?? null;
      } catch (error) {
        deps.logger?.warn('arrival suggestion: a request could not be read', { error });
      }
      const trimmed = text?.trim().slice(0, REQUEST_CHARS) ?? '';
      if (trimmed !== '' && !requests.includes(trimmed)) requests.push(trimmed);
    }
    return requests.length > 0 ? requests.join('\n') : ARRIVAL_SUGGESTION_DEFAULT_INSTRUCTION;
  };

  /** The draft for `pattern` as it is now, or null when its handlings no longer make one. */
  const draftOf = async (pattern: ArrivalPathTwoPattern, pattern_id: string) => {
    const precedent = await arrivalPrecedentOf(deps, pattern);
    if (precedent === null) return null;
    const split = arrivalSettingsSplitOf(precedent.recipe, precedent.runs.map((run) => run.snapshot), precedent.email);
    if (split === null) return null;
    // A setting kept the same each time that names an email would name that one every time (path 1's rule).
    if (precedent.runs.some((run) => arrivalValueNamesItem(split.fixed, run.read)
      || arrivalValueNamesItem(split.fixed, run.handled.email))) return null;
    const instruction = await instructionOf(pattern);
    const edits = await editsOf(pattern_id);
    const written = split.written.map((setting: ArrivalWrittenSetting) => ({
      ...setting,
      examples: [...setting.examples, ...edits.flatMap((edit) => (typeof edit[setting.key] === 'string'
        && edit[setting.key]!.trim() !== '' ? [edit[setting.key]!] : []))].slice(-EXAMPLES),
      instruction,
    }));
    const recipe_name = typeof precedent.recipe.metadata?.name === 'string' && precedent.recipe.metadata.name.trim() !== ''
      ? precedent.recipe.metadata.name.trim() : precedent.recipe_id;
    const draft = arrivalDraftRecipeOf({
      recipe: precedent.recipe,
      email: precedent.email,
      written,
      recipe_id: `from-your-handling-${pattern_id.slice(0, 16)}`,
      name: `${recipe_name}, as you did for ${precedent.what}`,
      description: `${recipe_name}, for each new one of the ${precedent.what}, as you handled the last three.`,
    });
    if (draft === null || !checked(draft) || !oneChangeOf(draft, deps.writes())) return null;
    const shown: Shown = {
      type: precedent.type,
      key_value: precedent.key_value,
      what: precedent.what,
      recipe_name,
      settings: Object.entries(split.fixed)
        .map(([key, value]) => ({ key, label: arrivalSettingLabelOf(precedent.recipe, key), value: arrivalSettingTextOf(value) }))
        .filter((setting) => setting.value !== ''),
      written: split.written.map((setting) => ({ key: setting.key, label: setting.label, step: `write_${setting.key}` })),
    };
    return { draft, config: { ...split.fixed }, shown, precedent };
  };

  const suggest = async (pattern: ArrivalPathTwoPattern, email: MailFactEmailRef, event: WarehouseEvent):
    Promise<void> => {
    const pattern_id = arrivalPatternIdOf(pattern);
    const suggestion_id = randomUUID();
    const at = now();
    if (!reserve({ suggestion_id, pattern_id, key: pattern.key, email_slug: email.slug, email_record: email.record_id,
      email_at: event.at, at })) return;
    let made: Awaited<ReturnType<typeof draftOf>>;
    try {
      made = await draftOf(pattern, pattern_id);
    } catch (error) {
      deps.logger?.warn('arrival suggestion: the draft could not be made', { error });
      made = null;
    }
    if (made === null) {
      release.run(suggestion_id);
      return;
    }
    const run_id = randomUUID();
    started.run(run_id, await deps.codec.seal(made.shown), suggestion_id);
    let state: Row['state'];
    try {
      const result = await deps.run({ recipe: made.draft, config: made.config, event, run_id });
      state = result.awaiting_approval !== undefined ? 'held' : result.success ? 'nothing' : 'failed';
    } catch (error) {
      deps.logger?.warn('arrival suggestion: the draft did not run', { error });
      state = 'failed';
    }
    settle.run(state, suggestion_id);
  };

  /** The held change's checkpoint, while it waits. */
  const holdOf = async (run_id: string): Promise<Checkpoint | undefined> =>
    (await deps.checkpoints.listByRun(run_id)).find((checkpoint) => checkpoint.gated_step_id !== undefined);

  const viewOf = async (row: Row): Promise<ArrivalSuggestion | null> => {
    if (row.shown === null || row.run_id === null) return null;
    let shown: Shown;
    try {
      shown = await deps.codec.open(row.shown) as Shown;
    } catch (error) {
      deps.logger?.warn('arrival suggestion: it could not be read', { error });
      return null;
    }
    const status = await statusOf(row);
    const automation = selectAutomation.get(row.key) as AutomationRow | undefined;
    const entry = status === 'waiting' ? await deps.audit.get(row.run_id) : null;
    const hold = status === 'waiting' ? await holdOf(row.run_id) : undefined;
    const held = hold !== undefined ? heldArgs(hold) : undefined;
    const edited = row.edited !== null ? await deps.codec.open(row.edited).catch(() => null) as Record<string, string> | null
      : null;
    const written: ArrivalSuggestionWritten[] = shown.written.flatMap((setting) => {
      const text = edited?.[setting.key] ?? writtenTextOf(hold, setting.step);
      if (text === null) return [];
      return [{ key: setting.key, label: setting.label, text,
        ...(held !== undefined ? { editable: arrivalEditOverridesOf(held, text, text) !== null } : {}) }];
    });
    return {
      suggestion_id: row.suggestion_id,
      type: shown.type,
      key_value: shown.key_value,
      recipe_name: shown.recipe_name,
      text: arrivalSuggestionText(shown.what),
      email: { slug: row.email_slug, record_id: row.email_record },
      email_at: row.email_at,
      settings: shown.settings,
      written,
      run_id: row.run_id,
      ...(typeof entry?.ask_id === 'string' ? { ask_id: entry.ask_id } : {}),
      status,
      accepted_in_a_row: await inARowOf(row.pattern_id, row.suggestion_id),
      ...(selectNever.get(row.key) !== undefined ? { never: true as const } : {}),
      ...(automation !== undefined ? { automation: { recipe_id: automation.recipe_id, trigger_id: automation.trigger_id,
        dish_id: automation.dish_id } } : {}),
      at: row.at,
    };
  };

  /** The emails this pattern's suggestions were made on, as the owner answered them, for the rehearsal (§8.4): approved
   *  is the same as the three (the automation is meant to start on it), and a no is refused; one never answered was
   *  left alone, and one still waiting is not known yet (often the card the owner pressed it on). */
  const answeredOf = async (pattern_id: string): Promise<{
    answered: { email: MailFactEmailRef; how: ArrivalHandledHow }[]; waiting: MailFactEmailRef[];
  }> => {
    const answered: { email: MailFactEmailRef; how: ArrivalHandledHow }[] = [];
    const waiting: MailFactEmailRef[] = [];
    for (const row of selectPattern.all(pattern_id) as Row[]) {
      const email = { slug: row.email_slug, record_id: row.email_record };
      const status = await statusOf(row);
      if (status === 'waiting') waiting.push(email);
      else if (status === 'accepted' || status === 'edited' || status === 'failed') answered.push({ email, how: 'same' });
      else if (status === 'declined') answered.push({ email, how: 'refused' });
    }
    return { answered, waiting };
  };

  const automate = async (row: Row, request_id: string, actor: string, check: () => void):
    Promise<ArrivalSuggestionAutomated> => {
    const made = selectAutomation.get(row.key) as AutomationRow | undefined;
    if (made !== undefined) {
      return { suggestion_id: row.suggestion_id, recipe_id: made.recipe_id, trigger_id: made.trigger_id, dish_id: made.dish_id,
        rehearsal: made.cases > 0 ? { saved: true, cases: made.cases }
          : { saved: false, reason: 'It was made before. Rehearse it from its page.' } };
    }
    if (selectNever.get(row.key) !== undefined) {
      throw new RpcError('conflict', 'You said never for this kind of email.', 409);
    }
    const arming = deps.arming;
    if (arming === undefined) throw new RpcError('not_configured', 'Making an automation is unavailable on this server.', 503);
    const pattern = deps.patterns().find((candidate) => candidate.key === row.key
      && arrivalPatternIdOf(candidate) === row.pattern_id);
    const drafted = pattern === undefined ? null : await draftOf(pattern, row.pattern_id);
    if (pattern === undefined || drafted === null) {
      throw new RpcError('conflict', 'This suggestion no longer holds: its emails, its recipe or its runs have changed.', 409);
    }
    check();
    const { draft, config, precedent } = drafted;
    const { recipe_id, publisher_id } = arming.saveRecipe(draft);
    // Its main dish when that runs with these settings (a press that stopped after making it), else one made with them.
    const main = arming.mainDish(recipe_id);
    const dish_id = main !== null && main.enabled && arrivalSameSettings(main.config_overlay, config)
      ? main.dish_id
      : arming.createDish({ recipe_id, publisher_id, name: main === null ? '' : arrivalCapitalized(precedent.what),
        config_overlay: { ...config } }).dish_id;
    const trigger = await arming.createTrigger({
      recipe_id,
      publisher_id,
      dish_id,
      on: `mail_fact.${precedent.type}`,
      where: { [precedent.key_field]: precedent.key_value },
    });
    insertAutomation.run({ key: row.key, pattern_id: row.pattern_id, recipe_id, trigger_id: trigger.trigger_id, dish_id,
      at: now() });
    const { answered, waiting } = await answeredOf(row.pattern_id);
    const others = [...answered, ...pattern.others.filter((other) => !answered.some((answer) => sameEmail(answer.email,
      other.email)))];
    const rehearsal = await arrivalRehearsalSaved(arming, () => arrivalRehearsalOf(deps, {
      pattern: { key: pattern.key, handled: pattern.handled, others },
      type: precedent.type,
      spec: precedent.spec,
      what: precedent.what,
      unknown: waiting,
    }, trigger), trigger.trigger_id, { request_id, actor, check });
    if (rehearsal.saved) updateAutomationCases.run(rehearsal.cases, row.key);
    return { suggestion_id: row.suggestion_id, recipe_id, trigger_id: trigger.trigger_id, dish_id, rehearsal };
  };

  /** One at a time per key: a second press waits for the first and gets what it made. */
  const automating = new Map<string, Promise<ArrivalSuggestionAutomated>>();

  return {
    consider: async (event) => {
      if (event.platform !== MAIL_FACT_EVENT_PLATFORM || event.entity_type !== MAIL_FACT_EVENT_ENTITY_TYPE) return;
      const email = emailOfEvent(event);
      if (email === null || (deps.ready !== undefined && !deps.ready(event))) return;
      const patterns = deps.patterns().filter((pattern) => pattern.type === event.slug);
      if (patterns.length === 0) return;
      const keys = new Set(deps.facts.factsForEmail(email).flatMap((fact) => {
        const key = arrivalKeyOf(fact);
        return key === undefined ? [] : [key];
      }));
      for (const pattern of patterns) {
        if (!keys.has(pattern.key) || selectNever.get(pattern.key) !== undefined
          || selectAutomation.get(pattern.key) !== undefined) continue;
        if (pattern.handled.some((handled) => sameEmail(handled.email, email)
          || (handled.read_as !== undefined && sameEmail(handled.read_as, email)))) continue;
        if (pattern.others.some((other) => sameEmail(other.email, email))) continue;
        if (!(event.at > Math.max(...pattern.handled.map((handled) => handled.email_at)))) continue;
        if (arrivalFloorOf(deps.mailRow(email.slug, email.record_id), [...deps.knownDomains()]) !== undefined) continue;
        try {
          await suggest(pattern, email, event);
        } catch (error) {
          deps.logger?.warn('arrival suggestion: it could not be made', { error });
        }
      }
    },

    list: async (filter) => {
      const rows = (filter?.email !== undefined
        ? selectEmail.all(filter.email.slug, filter.email.record_id)
        : selectHeld.all()) as Row[];
      const out: ArrivalSuggestion[] = [];
      for (const row of rows) {
        // Still running: listed once its run is held for the owner, or answered. Before that it has nothing to show.
        if (row.state === 'running' && row.answer === null && row.run_id !== null
          && (await deps.audit.get(row.run_id))?.commit_status !== 'awaiting_approval') continue;
        const view = await viewOf(row);
        if (view === null) continue;
        if (filter?.email !== undefined || view.status === 'waiting') out.push(view);
      }
      return out;
    },

    answer: async (suggestion_id, answer, written) => {
      const row = selectOne.get(suggestion_id) as Row | undefined;
      if (row === undefined || (row.state !== 'held' && row.state !== 'running') || row.run_id === null) {
        throw new RpcError('not_found', 'There is no such suggestion.', 404);
      }
      const entry = await deps.audit.get(row.run_id);
      if (entry?.commit_status !== 'awaiting_approval' || typeof entry.ask_id !== 'string' || row.answer !== null) {
        throw new RpcError('conflict', 'This suggestion was answered already.', 409);
      }
      if (answer !== 'do_it') {
        answered.run(answer, null, suggestion_id);
        try {
          await deps.answerAsk(entry.ask_id, 'deny');
        } catch (error) {
          answered.run(null, null, suggestion_id);
          throw error;
        }
        if (answer === 'never') insertNever.run(row.key, now());
        return { suggestion_id, status: 'declined' };
      }
      // Do it, with the owner's words in place of the AI's where they differ (Edit).
      const hold = await holdOf(row.run_id);
      const shown = row.shown === null ? null : await deps.codec.open(row.shown) as Shown;
      if (hold === undefined || shown === null) throw new RpcError('conflict', 'This suggestion was answered already.', 409);
      let args: Record<string, unknown> = heldArgs(hold);
      const overrides: Record<string, string> = {};
      const edits: Record<string, string> = {};
      for (const [key, text] of Object.entries(written ?? {})) {
        const setting = shown.written.find((candidate) => candidate.key === key);
        if (setting === undefined) throw new RpcError('bad_request', 'Only what the AI wrote can be changed.', 400);
        if (typeof text !== 'string' || text.trim() === '') {
          throw new RpcError('bad_request', `Write the ${setting.label.toLowerCase()}, or say Not this one.`, 400);
        }
        const before = writtenTextOf(hold, setting.step);
        if (before === null || before.trim() === text.trim()) continue;
        const placed = arrivalEditOverridesOf(args, before, text);
        if (placed === null) throw new RpcError('bad_request', `The ${setting.label.toLowerCase()} cannot be changed here.`, 400);
        Object.assign(overrides, placed);
        args = { ...args, ...placed };
        edits[key] = text.trim();
      }
      const edited = Object.keys(edits).length > 0;
      answered.run('do_it', edited ? await deps.codec.seal(edits) : null, suggestion_id);
      try {
        await deps.answerAsk(entry.ask_id, 'approve', edited ? {
          checkpoint_id: hold.checkpoint_id,
          arg_overrides: overrides,
          detail: `Approved the suggestion with your change to what the AI wrote (${Object.keys(edits).map((key) =>
            shown.written.find((setting) => setting.key === key)?.label ?? key).join(', ')}).`,
        } : undefined);
      } catch (error) {
        answered.run(null, null, suggestion_id);
        throw error;
      }
      return { suggestion_id, status: edited ? 'edited' : 'accepted' };
    },

    automate: async (suggestion_id, request_id, actor, check) => {
      const row = selectOne.get(suggestion_id) as Row | undefined;
      if (row === undefined || (row.state !== 'held' && row.state !== 'running') || row.shown === null) {
        throw new RpcError('not_found', 'There is no such suggestion.', 404);
      }
      const running = automating.get(row.key);
      if (running !== undefined) return { ...(await running), suggestion_id };
      const started = automate(row, request_id, actor, check).finally(() => automating.delete(row.key));
      automating.set(row.key, started);
      return started;
    },
  };
};
