/** D-348 §8 slice 2 — path 1's offer and arming (§8.4, A2, A4, A5, §8.5).
 *
 *  The housekeeping scan's count keeps each key whose last three handlings were one call with the same settings
 *  (`ArrivalPathOnePattern`, `storage/arrival-measure-store.ts`). An offer is made of one when everything below
 *  holds, read each time it is asked for, so that it never outlives what it says:
 *
 *   - the key is a built-in type's, with a field to key on, and the three facts' things give that field the same
 *     text, which is what the trigger's `where` matches;
 *   - none of the three emails met a floor (§8.5), then or now;
 *   - a run among the three is still kept, and every one kept ran the same recipe, with its email settings naming
 *     the email the turn read and every other setting the same (A2, the settings test, from `config_snapshot`);
 *   - the recipe takes its email from the fact that starts it (`mailFactEmailSettingsOf`), and no setting it keeps
 *     names an email (it would name that one every time);
 *   - nothing it changes always asks (§8.5: a delete, a review each time, ask every time, money): such a change is
 *     never armed. What still asks is listed with why (A10).
 *
 *  D-417 slice 3 — and of the files, whose three handlings, trigger and rehearsal `arrival-file-offers.ts` reads. The
 *  settings test, what always asks, the answers and arming are here, one for both.
 *
 *  Answers: `never` ends every offer for those emails (its key) for good, whatever their settings (A5, as a dismissed
 *  chain is never suggested again for its key); ignoring one is no answer. `arm` makes nothing run: it makes the
 *  trigger on the fact's type and key (or on such a file's arrival), switched off, with the settings on a dish (the
 *  recipe's main dish when its settings are these, else one made with them), and saves a rehearsal of it against past
 *  facts (or files) for the owner to test and review (§8.4). Only that review switches it on. An offer's id is its key
 *  and its settings, so an armed pattern is not offered again, and a new way of handling the same key, unless the owner
 *  said never to it, is a new offer. */

import { createHash } from 'node:crypto';

import type Database from 'better-sqlite3';
import {
  ARRIVAL_KEY_FIELD,
  ARRIVAL_OFFER_ASK_WHY,
  ARRIVAL_OFFER_QUESTION,
  ARRIVAL_OFFER_WHAT,
  RpcError,
  arrivalKeyOf,
  getMailFactBuiltinType,
  isMailFactBuiltinTypeId,
  mailFactEmailSettingsOf,
  type ArrivalOffer,
  type ArrivalOfferArmed,
  type ArrivalOfferBase,
  type ArrivalOfferSetting,
  type MailFactBuiltinTypeId,
  type MailFactEmailRef,
  MAIL_FACT_EVENT_PATTERN,
  type MailFactTypeSpec,
  type RecipeDefinition,
  type RehearsalDocument,
  type RehearsalTarget,
  type KnownSenderDomain,
} from '@recued/contracts';
import { extractVariableDefault } from '@recued/engine';

import { arrivalFilePrecedentOf, arrivalFileRehearsalOf, type ArrivalFileSources } from './arrival-file-offers.js';
import {
  arrivalFloorOf,
  arrivalItemKeyOf,
  arrivalValueNamesItem,
  type ArrivalFloor,
  type ArrivalHandledHow,
  type ArrivalItemRef,
  type ArrivalMeasureMailRow,
} from './arrival-measure.js';
import {
  ARRIVAL_OFFER_REHEARSAL_OTHER_KEYS,
  ARRIVAL_OFFER_REHEARSAL_PER_OTHER_KEY,
  ARRIVAL_OFFER_REHEARSAL_SAME_KEY,
  ARRIVAL_OFFER_REHEARSAL_SCAN,
  arrivalCapitalized,
  arrivalRehearsalDocumentOf,
  arrivalRunsOf,
  type ArrivalOfferStart,
  type ArrivalOfferTrigger,
  type ArrivalRehearsalScenario,
  type ArrivalRunSources,
} from './arrival-offer-shared.js';
import { pastMailFactEvent } from './mail-facts/fact-writer.js';
import type { ArrivalFilePattern, ArrivalPathOnePattern } from './storage/arrival-measure-store.js';
import type { AutomationRehearsalStore } from './storage/automation-rehearsal-store.js';
import type { MailFactStore } from './storage/mail-fact-store.js';
import { recipeEventPickedOps, recipeStepWrites, type TriggerPreapprovalOpDeps } from './trigger-preapproval-ops.js';

/** What arming makes things with: the dish and trigger handlers (`dish-handler.ts`, `triggers/handler.ts`) and the
 *  rehearsal store, bound by the composition. */
export interface ArrivalOfferArming {
  /** The recipe's main dish, or `null`. */
  mainDish(recipe_id: string): { readonly dish_id: string; readonly config_overlay: Readonly<Record<string, unknown>>; readonly enabled: boolean } | null;
  /** A dish, on, with these settings, that switches nothing on: the recipe's main dish when it has none. */
  createDish(input: { recipe_id: string; publisher_id: string; name: string; config_overlay: Record<string, unknown> }): { readonly dish_id: string };
  /** The trigger, switched off, on the dish. */
  createTrigger(input: { recipe_id: string; publisher_id: string; dish_id: string } & ArrivalOfferStart): Promise<ArrivalOfferTrigger>;
  readonly rehearsal: Pick<AutomationRehearsalStore, 'read' | 'save'>;
}

export interface ArrivalOffersDeps extends ArrivalRunSources {
  readonly db: Database.Database;
  /** The path-1 patterns the scan's last count found. */
  readonly patterns: () => readonly ArrivalPathOnePattern[];
  /** How the gates read a recipe's writes (`recipeStepWrites`), as of the call: the installed packs change. */
  readonly writes: () => TriggerPreapprovalOpDeps;
  readonly facts: Pick<MailFactStore, 'factsForEmail' | 'getThing' | 'factRecordsForThing' | 'listFactPage'>;
  readonly mailRow: (slug: string, record_id: string) => ArrivalMeasureMailRow | null;
  /** The domains in the owner's contacts, for the lookalike floor. */
  readonly knownDomains: () => Iterable<KnownSenderDomain>;
  /** D-417 slice 3 — the files' patterns, and where the files are read. Absent ⇒ no offer on a file. */
  readonly files?: ArrivalFileSources;
  /** Absent ⇒ offers are listed and refused, never armed. */
  readonly arming?: ArrivalOfferArming;
  /** The server's time zone, for the dates in a rehearsal's scenario names. */
  readonly timeZone?: () => string | undefined;
  readonly now?: () => number;
}

/** What the scan kept, and what it is read against: the composition's part of the deps (`compose-collection-context.ts`). */
export type ArrivalOfferSources = Pick<ArrivalOffersDeps, 'db' | 'patterns' | 'files' | 'audit' | 'facts' | 'mailRow' | 'knownDomains'>;

export interface ArrivalOffers {
  list(): Promise<ArrivalOffer[]>;
  never(offer_id: string): { offer_id: string };
  /** `actor` and `check` are the paired owner's, as the rehearsal store takes them (`automation-rehearsal-handler`). */
  arm(offer_id: string, request_id: string, actor: string, check: () => void): Promise<ArrivalOfferArmed>;
}

const OFFER_ID = /^aoffer_[0-9a-f]{32}$/u;

export const arrivalOfferIdOf = (pattern: Pick<OfferPattern, 'key' | 'strict'>): string =>
  `aoffer_${createHash('sha256').update(JSON.stringify([pattern.key, pattern.strict])).digest('hex').slice(0, 32)}`;

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort()
      .map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
  }
  return value;
};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** The settings a run kept that a dish must carry: every declared setting but those what arrived fills (`taken`: the
 *  email's two, or the file's one), and none that is its declared default (a snapshot carries the defaults too). */
const fixedSettingsOf = (
  recipe: RecipeDefinition,
  snapshot: Readonly<Record<string, unknown>>,
  taken: readonly string[],
): Record<string, unknown> => {
  const variables = (recipe.variables ?? {}) as Record<string, unknown>;
  const fixed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(snapshot)) {
    if (taken.includes(key) || !Object.hasOwn(variables, key) || value === undefined) continue;
    if (same(value, extractVariableDefault(variables[key]))) continue;
    fixed[key] = value;
  }
  return fixed;
};

const labelOf = (recipe: RecipeDefinition, key: string): string => {
  const spec = ((recipe.variables ?? {}) as Record<string, unknown>)[key];
  const label = spec !== null && typeof spec === 'object' && !Array.isArray(spec) ? (spec as { label?: unknown }).label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label.trim() : key;
};

/** A setting's value as an offer or a suggestion shows it: a list's items joined by commas, a switch as it stands,
 *  anything else as JSON. */
export const arrivalSettingTextOf = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(arrivalSettingTextOf).filter((text) => text !== '').join(', ');
  return JSON.stringify(value);
};
const textOf = arrivalSettingTextOf;

/** A path-1 pattern of either kind. */
type OfferPattern = ArrivalPathOnePattern | ArrivalFilePattern;

/** What an offer and its arming take from the recipe and the runs, whatever arrived. */
interface OfferRecipe {
  readonly recipe_id: string;
  readonly publisher_id: string;
  readonly recipe: RecipeDefinition;
  /** "bills from Acme Power", "files named like “Statement 2026-12.pdf” in documents". */
  readonly what: string;
  /** The settings what arrived fills. */
  readonly taken: readonly string[];
}

interface OfferPlan extends OfferRecipe {
  readonly offer: ArrivalOffer;
  readonly overlay: Record<string, unknown>;
  /** When the newest of the three arrived. */
  readonly at: number;
  readonly start: ArrivalOfferStart;
  readonly rehearsalOf: (trigger: ArrivalOfferTrigger) => RehearsalDocument;
}

/** The text the facts' things give the key's field, the same for all of an email's facts of that key; else none. */
const keyValueOf = (facts: ArrivalOffersDeps['facts'], email: MailFactEmailRef, type: string, field: string, key: string):
  string | undefined => {
  let value: string | undefined;
  for (const fact of facts.factsForEmail(email)) {
    if (fact.type !== type || fact.thing_id === null || arrivalKeyOf(fact) !== key) continue;
    const text = facts.getThing(fact.thing_id)?.variables[field];
    if (typeof text !== 'string' || (value !== undefined && text !== value)) return undefined;
    value = text;
  }
  return value;
};

/** D-348 slice 4c — what path 1's offer and path 2's draft both read of a pattern's three handlings, as they are
 *  now: the key's type, field and value (the same text from each fact, which a trigger's `where` matches); no
 *  floor met by any of the three emails, then or now (§8.5: a contact added since can make a lookalike); the runs
 *  still kept, every one of the same installed recipe, which takes its email from the fact (A9), its email settings
 *  naming the email the turn read. The settings test is each path's own. */
export interface ArrivalPrecedent {
  readonly type: MailFactBuiltinTypeId;
  readonly key_field: string;
  readonly key_value: string;
  readonly spec: MailFactTypeSpec;
  /** "bills from Acme Power" (`ARRIVAL_OFFER_WHAT`). */
  readonly what: string;
  readonly recipe_id: string;
  readonly publisher_id: string;
  readonly recipe: RecipeDefinition;
  readonly email: { readonly slug: string; readonly record_id: string };
  /** The runs still kept, oldest first: the handling, the email its turn read, and the settings the run ran with. */
  readonly runs: readonly {
    readonly handled: ArrivalPathOnePattern['handled'][number];
    readonly read: MailFactEmailRef;
    readonly snapshot: Readonly<Record<string, unknown>>;
  }[];
}

export const arrivalPrecedentOf = async (
  deps: Pick<ArrivalOffersDeps, 'facts' | 'mailRow' | 'knownDomains' | 'audit' | 'recipes'>,
  pattern: Pick<ArrivalPathOnePattern, 'key' | 'type' | 'handled'>,
): Promise<ArrivalPrecedent | null> => {
  const type = pattern.type;
  if (!isMailFactBuiltinTypeId(type)) return null;
  const key_field = ARRIVAL_KEY_FIELD[type];
  const whatOf = ARRIVAL_OFFER_WHAT[type];
  const spec = getMailFactBuiltinType(type);
  if (key_field === null || whatOf === null || spec === undefined || pattern.handled.length !== 3) return null;
  const known = [...deps.knownDomains()];
  for (const handled of pattern.handled) {
    if (handled.floor !== undefined || handled.run_id === undefined) return null;
    if (arrivalFloorOf(deps.mailRow(handled.email.slug, handled.email.record_id), known) !== undefined) return null;
  }
  let key_value: string | undefined;
  for (const handled of pattern.handled) {
    const value = keyValueOf(deps.facts, handled.email, type, key_field, pattern.key);
    if (value === undefined || (key_value !== undefined && value !== key_value)) return null;
    key_value = value;
  }
  // The runs the three calls made (A2): the recipe, and its settings.
  const ran = await arrivalRunsOf(deps, pattern.handled);
  if (ran === null) return null;
  const { recipe_id, publisher_id, recipe } = ran;
  const email = mailFactEmailSettingsOf(recipe);
  if (email === null) return null;
  const runs: ArrivalPrecedent['runs'][number][] = [];
  for (const { handled, snapshot } of ran.runs) {
    const read = handled.read_as ?? handled.email;
    if (snapshot[email.slug] !== read.slug || snapshot[email.record_id] !== read.record_id) return null;
    runs.push({ handled, read, snapshot });
  }
  return { type, key_field, key_value: key_value!, spec, what: whatOf(key_value!), recipe_id, publisher_id, recipe, email, runs };
};

// ── The rehearsal: past facts of the type, as their emails made them (§8.4) ──────────────────────────────────

type How = ArrivalHandledHow | 'own' | 'left_alone';
const HOW_WORDS: Readonly<Record<How, string>> = {
  own: 'one of the three you ran it on',
  same: 'you ran it the same way',
  other: 'you handled it another way',
  refused: 'you refused what it asked',
  unclear: 'how your handling ended is not known',
  left_alone: 'you left it alone',
};
const FLOOR_WORDS: Readonly<Record<ArrivalFloor, string>> = {
  auth_failed: 'its sender failed the sender check',
  lookalike: 'its sender’s address looks like one you know',
};

/** An event without its email's own data: a filter cannot read it (`where` takes the thing's variables), and it is the
 *  bulk of a fact. */
const withoutMailData = (event: NonNullable<ReturnType<typeof pastMailFactEvent>>): ArrivalRehearsalScenario['event'] => {
  const { record } = event as { record?: Record<string, unknown> };
  return record?.fact !== null && typeof record?.fact === 'object'
    ? { ...event, record: { ...record, fact: { ...(record.fact as Record<string, unknown>), data: null } } } : event;
};

/** D-348 §8.4 — the rehearsal a trigger armed from the owner's handling is saved with: the three emails handled, then
 *  others of the type, the key's own and other keys', each with what the owner did with it and whether the trigger is
 *  meant to start. Path 1's offer arms with it (slice 2), and path 2's automation (slice 4d). */
export const arrivalRehearsalOf = (
  deps: Pick<ArrivalOffersDeps, 'facts' | 'mailRow' | 'knownDomains' | 'timeZone'>,
  plan: {
    readonly pattern: Pick<ArrivalPathOnePattern, 'key' | 'handled' | 'others'>;
    readonly type: string;
    readonly spec: MailFactTypeSpec;
    readonly what: string;
    /** Emails whose handling is not known yet (a suggestion still waiting, slice 4d): left out. */
    readonly unknown?: readonly MailFactEmailRef[];
  },
  trigger: ArrivalOfferTrigger,
): RehearsalDocument => {
  const { pattern, type, spec } = plan;
  const known = [...deps.knownDomains()];
  const own = new Set(pattern.handled.map((handled) => arrivalItemKeyOf(handled.email)));
  const unknown = new Set((plan.unknown ?? []).map(arrivalItemKeyOf));
  const how = new Map(pattern.others.map((other) => [arrivalItemKeyOf(other.email), other.how] as const));
  const seen = new Set<string>();
  const scenariosOf = (email: MailFactEmailRef, email_at: number): { key: string | undefined; made: ArrivalRehearsalScenario[] } => {
    const made: ArrivalRehearsalScenario[] = [];
    let key: string | undefined;
    const emailKey = arrivalItemKeyOf(email);
    for (const fact of deps.facts.factsForEmail(email)) {
      if (fact.type !== type || fact.thing_id === null || seen.has(`${fact.thing_id}\u0000${emailKey}`)) continue;
      seen.add(`${fact.thing_id}\u0000${emailKey}`);
      const thing = deps.facts.getThing(fact.thing_id);
      if (thing === null) continue;
      const event = pastMailFactEvent(spec, thing, deps.facts.factRecordsForThing(fact.thing_id), email);
      if (event === null) continue;
      const factKey = arrivalKeyOf(fact);
      key ??= factKey;
      const handled: How = own.has(emailKey) ? 'own' : how.get(emailKey) ?? 'left_alone';
      const floor = handled === 'own' ? undefined : arrivalFloorOf(deps.mailRow(email.slug, email.record_id), known);
      const sameKey = factKey === pattern.key;
      // The owner did the same for another key: the trigger is not meant to start on it, nor to skip it.
      if (!sameKey && handled === 'same') continue;
      const value = textOf(thing.variables[ARRIVAL_KEY_FIELD[type as MailFactBuiltinTypeId] ?? '']) || 'no name';
      made.push({
        at: email_at,
        name: `${value} · ${HOW_WORDS[handled]}${floor === undefined ? '' : `, but ${FLOOR_WORDS[floor]}`}`,
        expected: floor === undefined && sameKey && (handled === 'own' || handled === 'same') ? 'start' : 'skip',
        event: withoutMailData(event),
      });
    }
    return { key, made };
  };
  const owns: ArrivalRehearsalScenario[] = [];
  for (const handled of pattern.handled) owns.push(...scenariosOf(handled.email, handled.email_at).made);
  const sameKey: ArrivalRehearsalScenario[] = [];
  const otherKeys: ArrivalRehearsalScenario[] = [];
  const perOtherKey = new Map<string, number>();
  let before: { email_at: number; slug: string; record_id: string } | undefined;
  let read = 0;
  while (read < ARRIVAL_OFFER_REHEARSAL_SCAN) {
    const page = deps.facts.listFactPage({ type, limit: 50, ...(before !== undefined ? { before } : {}) });
    for (const entry of page.emails) {
      read++;
      if (own.has(arrivalItemKeyOf(entry.email)) || unknown.has(arrivalItemKeyOf(entry.email))) continue;
      const { key, made } = scenariosOf(entry.email, entry.email_at);
      if (key === pattern.key) sameKey.push(...made);
      else if (key !== undefined) {
        const taken = perOtherKey.get(key) ?? 0;
        if (taken >= ARRIVAL_OFFER_REHEARSAL_PER_OTHER_KEY) continue;
        perOtherKey.set(key, taken + made.length);
        otherKeys.push(...made);
      }
    }
    const tail = page.emails.at(-1);
    if (!page.more || tail === undefined) break;
    before = { email_at: tail.email_at, slug: tail.email.slug, record_id: tail.email.record_id };
  }
  return arrivalRehearsalDocumentOf(`${plan.what}: past emails`, trigger, [
    ...owns,
    ...sameKey.slice(0, ARRIVAL_OFFER_REHEARSAL_SAME_KEY),
    ...otherKeys.slice(0, ARRIVAL_OFFER_REHEARSAL_OTHER_KEYS),
  ], deps.timeZone);
};

/** Saves an armed trigger's rehearsal in the owner's name (§8.4), as path 1's offer and path 2's automation (slice 4d)
 *  report it: never failing the arming, which is done; the trigger is there, switched off, to rehearse from its page. */
export const arrivalRehearsalSaved = async (
  arming: Pick<ArrivalOfferArming, 'rehearsal'>,
  documentOf: () => RehearsalDocument,
  trigger_id: string,
  owner: { readonly request_id: string; readonly actor: string; readonly check: () => void },
): Promise<ArrivalOfferArmed['rehearsal']> => {
  const { request_id, actor, check } = owner;
  try {
    const document = documentOf();
    if (document.cases.length === 0) return { saved: false, reason: 'No past email of this kind could be rehearsed.' };
    const target: RehearsalTarget = { kind: 'trigger', id: trigger_id };
    const view = await arming.rehearsal.read(target, actor, check);
    if (!view.supported) return { saved: false, reason: view.reason ?? 'This trigger cannot be rehearsed.' };
    await arming.rehearsal.save({ target, expected_revision: view.revision, expected_live_digest: view.live_digest, request_id,
      document }, actor, check);
    return { saved: true, cases: document.cases.length };
  } catch (error) {
    return { saved: false, reason: error instanceof Error ? error.message : 'The rehearsal could not be saved.' };
  }
};

/** Whether two settings hold the same values, keys in any order. */
export const arrivalSameSettings = (a: unknown, b: unknown): boolean => same(a, b);

export const createArrivalOffers = (deps: ArrivalOffersDeps): ArrivalOffers => {
  deps.db.exec(`
    CREATE TABLE IF NOT EXISTS arrival_offer_answers (
      offer_id   TEXT PRIMARY KEY,
      answer     TEXT NOT NULL CHECK (answer IN ('never', 'armed')),
      key        TEXT,
      trigger_id TEXT,
      dish_id    TEXT,
      cases      INTEGER NOT NULL DEFAULT 0,
      at         INTEGER NOT NULL
    );
  `);
  const selectAnswers = deps.db.prepare(`SELECT offer_id, answer, key FROM arrival_offer_answers`);
  const selectAnswer = deps.db.prepare(`SELECT * FROM arrival_offer_answers WHERE offer_id = ?`);
  const insertNever = deps.db.prepare(`INSERT OR IGNORE INTO arrival_offer_answers (offer_id, answer, key, at) VALUES (?, 'never', ?, ?)`);
  const insertArmed = deps.db.prepare(`INSERT OR REPLACE INTO arrival_offer_answers (offer_id, answer, trigger_id, dish_id, cases, at)
    VALUES (?, 'armed', ?, ?, 0, ?)`);
  const updateCases = deps.db.prepare(`UPDATE arrival_offer_answers SET cases = ? WHERE offer_id = ?`);
  const now = deps.now ?? Date.now;

  /** What an offer says and its arming runs with, whatever arrived: the settings test (A2), and nothing it changes that
   *  always asks (§8.5). `event` is what starts it, `why` what an ask on a choice of its says, and a run's `items`
   *  what its turn was about, which no setting it keeps may name. */
  const offeredOf = (
    pattern: OfferPattern, of: OfferRecipe, event: string, why: string,
    runs: readonly { readonly snapshot: Readonly<Record<string, unknown>>; readonly items: readonly ArrivalItemRef[] }[],
  ): { readonly base: ArrivalOfferBase; readonly overlay: Record<string, unknown> } | null => {
    const { recipe_id, recipe, what, taken } = of;
    let overlay: Record<string, unknown> | undefined;
    for (const { snapshot, items } of runs) {
      const fixed = fixedSettingsOf(recipe, snapshot, taken);
      if (items.some((item) => arrivalValueNamesItem(fixed, item))) return null;
      if (overlay === undefined) overlay = fixed;
      else if (!same(overlay, fixed)) return null;
    }
    // What it changes: nothing that always asks (§8.5); what still asks, and why (A10).
    const opDeps = deps.writes();
    const writes = recipeStepWrites(recipe, opDeps, { automation: true, event });
    if (overlay === undefined || writes.some((write) => !write.offerable)) return null;
    const picked = recipeEventPickedOps(recipe, opDeps, event);
    const recipe_name = typeof recipe.metadata?.name === 'string' && recipe.metadata.name.trim() !== ''
      ? recipe.metadata.name.trim() : recipe_id;
    const last = pattern.handled.at(-1)!;
    return {
      overlay,
      base: {
        offer_id: arrivalOfferIdOf(pattern),
        recipe_id,
        recipe_name,
        text: `You ran “${recipe_name}” on the last three ${what}, with the same settings each time.`,
        question: ARRIVAL_OFFER_QUESTION,
        settings: Object.entries(overlay)
          .map(([key, value]): ArrivalOfferSetting => ({ key, label: labelOf(recipe, key), value: textOf(value) }))
          .filter((setting) => setting.value !== ''),
        asks: writes.map((write) => ({ op: write.op, label: write.label, why: picked.has(write.op) ? why : ARRIVAL_OFFER_ASK_WHY.outside })),
        turn: { session_id: last.session_id, turn_id: last.turn_id },
      },
    };
  };

  const emailPlanOf = async (pattern: ArrivalPathOnePattern): Promise<OfferPlan | null> => {
    const precedent = await arrivalPrecedentOf(deps, pattern);
    if (precedent === null) return null;
    const { type, key_field, key_value, spec, what, recipe_id, publisher_id, recipe, email, runs } = precedent;
    const of: OfferRecipe = { recipe_id, publisher_id, recipe, what, taken: [email.slug, email.record_id] };
    const offered = offeredOf(pattern, of, MAIL_FACT_EVENT_PATTERN, ARRIVAL_OFFER_ASK_WHY.email_picks,
      runs.map(({ handled, read, snapshot }) => ({ snapshot, items: [read, handled.email] })));
    if (offered === null) return null;
    return {
      ...of,
      offer: { ...offered.base, type, key_field, key_value, emails: pattern.handled.map((handled) => ({ email: handled.email, email_at: handled.email_at })) },
      overlay: offered.overlay,
      at: pattern.handled.at(-1)!.email_at,
      start: { on: `mail_fact.${type}`, where: { [key_field]: key_value } },
      rehearsalOf: (trigger) => arrivalRehearsalOf(deps, { pattern, type, spec, what }, trigger),
    };
  };

  const filePlanOf = async (sources: ArrivalFileSources, pattern: ArrivalFilePattern): Promise<OfferPlan | null> => {
    const precedent = await arrivalFilePrecedentOf(deps, sources, pattern);
    if (precedent === null) return null;
    const { what, recipe_id, publisher_id, recipe, setting, name_shape, files, start, runs } = precedent;
    const of: OfferRecipe = { recipe_id, publisher_id, recipe, what, taken: [setting] };
    const offered = offeredOf(pattern, of, start.pattern, ARRIVAL_OFFER_ASK_WHY.file_picks,
      runs.map(({ handled: { file_ref, read_as }, snapshot }) => ({ snapshot,
        items: [{ file_ref }, ...(read_as !== undefined ? [{ file_ref: read_as }] : [])] })));
    if (offered === null) return null;
    return {
      ...of,
      offer: { ...offered.base, type: 'file', name_shape, files },
      overlay: offered.overlay,
      at: files.at(-1)!.received_at,
      start,
      rehearsalOf: (trigger) => arrivalFileRehearsalOf(deps, sources, { pattern, what }, trigger),
    };
  };

  const patterns = (): OfferPattern[] => [...deps.patterns(), ...(deps.files?.patterns() ?? [])];
  const planOf = async (pattern: OfferPattern): Promise<OfferPlan | null> =>
    ('kind' in pattern ? deps.files === undefined ? null : filePlanOf(deps.files, pattern) : emailPlanOf(pattern));
  /** What the three were, for an error's words. */
  const thingsOf = (pattern: OfferPattern): string => ('kind' in pattern ? 'files' : 'emails');

  /** The offers answered, and the keys the owner said never to: A5's "Never for this kind" ends every offer for
   *  those emails or files, whatever their settings, as a dismissed chain is never suggested again for its key (§5). */
  const answered = (): { readonly offers: Set<string>; readonly never: Set<string> } => {
    const rows = selectAnswers.all() as { offer_id: string; answer: string; key: string | null }[];
    return {
      offers: new Set(rows.map((row) => row.offer_id)),
      never: new Set(rows.flatMap((row) => (row.answer === 'never' && row.key !== null ? [row.key] : []))),
    };
  };

  const patternOf = (offer_id: string): OfferPattern => {
    if (!OFFER_ID.test(offer_id)) throw new RpcError('bad_request', 'Choose an offer from the list.', 400);
    const pattern = patterns().find((entry) => arrivalOfferIdOf(entry) === offer_id);
    if (pattern === undefined) {
      throw new RpcError('not_found', 'This offer is gone: the way you handle these has changed since.', 404);
    }
    return pattern;
  };

  const busy = new Map<string, Promise<ArrivalOfferArmed>>();

  const arm = async (offer_id: string, request_id: string, actor: string, check: () => void): Promise<ArrivalOfferArmed> => {
    const row = selectAnswer.get(offer_id) as { answer: string; trigger_id: string | null; dish_id: string | null; cases: number } | undefined;
    if (row?.answer === 'armed' && row.trigger_id !== null && row.dish_id !== null) {
      return { offer_id, trigger_id: row.trigger_id, dish_id: row.dish_id, rehearsal: row.cases > 0
        ? { saved: true, cases: row.cases }
        : { saved: false, reason: 'It was armed before. Rehearse it from its page.' } };
    }
    const pattern = patternOf(offer_id);
    if (row?.answer === 'never' || answered().never.has(pattern.key)) {
      throw new RpcError('conflict', `You said never to these ${thingsOf(pattern)}.`, 409);
    }
    const arming = deps.arming;
    if (arming === undefined) throw new RpcError('not_configured', 'Arming is unavailable on this server.', 503);
    const plan = await planOf(pattern);
    if (plan === null) {
      throw new RpcError('conflict', `This offer no longer holds. Its ${thingsOf(pattern)}, its recipe or its runs have changed.`, 409);
    }
    check();
    // The dish: the recipe's main one when it runs with these settings, else one made with them (§8.7, slice 1's
    // open item: arming). A main dish switched off is the owner's: a new one is made rather than switching it on.
    const main = arming.mainDish(plan.recipe_id);
    const dish_id = main === null
      ? arming.createDish({ recipe_id: plan.recipe_id, publisher_id: plan.publisher_id, name: '', config_overlay: plan.overlay }).dish_id
      : main.enabled && same(fixedSettingsOf(plan.recipe, main.config_overlay, plan.taken), plan.overlay)
        ? main.dish_id
        : arming.createDish({ recipe_id: plan.recipe_id, publisher_id: plan.publisher_id, name: arrivalCapitalized(plan.what),
          config_overlay: plan.overlay }).dish_id;
    const trigger = await arming.createTrigger({ recipe_id: plan.recipe_id, publisher_id: plan.publisher_id, dish_id, ...plan.start });
    insertArmed.run(offer_id, trigger.trigger_id, dish_id, now());
    const rehearsal = await arrivalRehearsalSaved(arming, () => plan.rehearsalOf(trigger), trigger.trigger_id,
      { request_id, actor, check });
    if (rehearsal.saved) updateCases.run(rehearsal.cases, offer_id);
    return { offer_id, trigger_id: trigger.trigger_id, dish_id, rehearsal };
  };

  return {
    list: async () => {
      const skip = answered();
      const plans: OfferPlan[] = [];
      for (const pattern of patterns()) {
        if (skip.offers.has(arrivalOfferIdOf(pattern)) || skip.never.has(pattern.key)) continue;
        const plan = await planOf(pattern);
        if (plan !== null) plans.push(plan);
      }
      return plans.sort((a, b) => b.at - a.at).map((plan) => plan.offer);
    },
    never: (offer_id) => {
      insertNever.run(offer_id, patternOf(offer_id).key, now());
      return { offer_id };
    },
    arm: (offer_id, request_id, actor, check) => {
      // One at a time per offer: a second press waits for the first and gets what it made.
      const running = busy.get(offer_id);
      if (running !== undefined) return running;
      const started = arm(offer_id, request_id, actor, check).finally(() => busy.delete(offer_id));
      busy.set(offer_id, started);
      return started;
    },
  };
};
