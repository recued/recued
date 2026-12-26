/** What path 1's offers on emails (`arrival-offers.ts`, D-348 §8 slice 2) and on files (`arrival-file-offers.ts`,
 *  D-417 slice 3) are both made with: the runs of the three handlings, what starts an armed recipe, and the rehearsal
 *  its trigger is saved with. */

import {
  AUTOMATION_REHEARSAL_LIMITS,
  type RecipeDefinition,
  type RehearsalCase,
  type RehearsalConfiguration,
  type RehearsalDocument,
} from '@recued/contracts';
import type { AuditEntry } from '@recued/storage';

export const arrivalCapitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

// ── The runs ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Where a run and an installed recipe are read. */
export interface ArrivalRunSources {
  readonly audit: { get(run_id: string): Promise<Pick<AuditEntry, 'recipe_id' | 'config_snapshot'> | null> };
  /** The installed recipes. */
  readonly recipes: {
    get(recipe_id: string): RecipeDefinition | null;
    publisherOf(recipe_id: string): string | null;
  };
}

/** The runs the three calls made that are still kept (A2), oldest first, every one of the same installed recipe, each
 *  with the settings it ran with. */
export interface ArrivalRuns<H> {
  readonly recipe_id: string;
  readonly publisher_id: string;
  readonly recipe: RecipeDefinition;
  readonly runs: readonly { readonly handled: H; readonly snapshot: Readonly<Record<string, unknown>> }[];
}

export const arrivalRunsOf = async <H extends { readonly run_id?: string }>(
  deps: ArrivalRunSources, handled: readonly H[],
): Promise<ArrivalRuns<H> | null> => {
  const kept: { handled: H; entry: Pick<AuditEntry, 'recipe_id' | 'config_snapshot'> }[] = [];
  for (const one of handled) {
    const entry = one.run_id === undefined ? null : await deps.audit.get(one.run_id);
    if (entry !== null) kept.push({ handled: one, entry });
  }
  const recipe_id = kept[0]?.entry.recipe_id;
  if (recipe_id === undefined || kept.some(({ entry }) => entry.recipe_id !== recipe_id)) return null;
  const recipe = deps.recipes.get(recipe_id);
  const publisher_id = deps.recipes.publisherOf(recipe_id);
  if (recipe === null || publisher_id === null) return null;
  return { recipe_id, publisher_id, recipe,
    runs: kept.map(({ handled: one, entry }) => ({ handled: one, snapshot: entry.config_snapshot ?? {} })) };
};

// ── The trigger, and its rehearsal ───────────────────────────────────────────────────────────────────────────

/** What starts an armed recipe: a fact of the key, or the arrival of a file of its kind. */
export type ArrivalOfferStart = { readonly on: string; readonly where: Record<string, string> } | ArrivalFileStart;
export interface ArrivalFileStart { readonly pattern: string; readonly filter: Record<string, string | boolean> }

/** The trigger arming makes, as the rehearsal reads its configuration. */
export interface ArrivalOfferTrigger {
  readonly trigger_id: string;
  readonly pattern: string;
  readonly filter?: Readonly<Record<string, unknown>> | null;
  readonly fields?: readonly string[] | null;
  readonly watch_interval_ms?: number | null;
}

/** How many past emails of the type, or files of the collection, a rehearsal reads, newest first, beyond the three. */
export const ARRIVAL_OFFER_REHEARSAL_SCAN = 300;
/** A rehearsal's scenarios beyond the three: the same key's, then other keys', at most a few of each. */
export const ARRIVAL_OFFER_REHEARSAL_SAME_KEY = 25;
export const ARRIVAL_OFFER_REHEARSAL_OTHER_KEYS = 12;
export const ARRIVAL_OFFER_REHEARSAL_PER_OTHER_KEY = 3;

/** One past arrival, as a rehearsal shows it. */
export interface ArrivalRehearsalScenario {
  /** When it arrived, which its name opens with. */
  readonly at: number;
  /** What it was, and what the owner did with it. */
  readonly name: string;
  readonly expected: 'start' | 'skip';
  /** The event that announced it. */
  readonly event: {
    readonly platform: string; readonly slug: string; readonly entity_type: string; readonly event_kind: string;
    readonly record_id: string; readonly at: number;
    readonly record?: Readonly<Record<string, unknown>>;
    readonly prev?: Readonly<Record<string, unknown>>;
    readonly changed_fields?: readonly string[];
  };
}

/** The rehearsal a trigger is saved with, within the store's limits: the last scenarios go first. */
export const arrivalRehearsalDocumentOf = (
  title: string, trigger: ArrivalOfferTrigger, scenarios: readonly ArrivalRehearsalScenario[],
  timeZone: (() => string | undefined) | undefined,
): RehearsalDocument => {
  const dateOf = (at: number): string => {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone?.() ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
    } catch {
      return new Date(at).toISOString().slice(0, 10);
    }
  };
  const candidate: RehearsalConfiguration = {
    kind: 'trigger',
    enabled: true,
    pattern: trigger.pattern,
    filter: trigger.filter !== undefined && trigger.filter !== null && Object.keys(trigger.filter).length > 0
      ? Object.fromEntries(Object.entries(trigger.filter).filter((entry): entry is [string, string | number | boolean] =>
        typeof entry[1] === 'string' || typeof entry[1] === 'number' || typeof entry[1] === 'boolean'))
      : null,
    fields: trigger.fields !== undefined && trigger.fields !== null && trigger.fields.length > 0 ? [...trigger.fields] : null,
    watch_interval_ms: trigger.watch_interval_ms ?? null,
  };
  type CaseEvent = Extract<RehearsalCase['input'], { kind: 'event' }>['event'];
  const cases = scenarios.slice(0, AUTOMATION_REHEARSAL_LIMITS.cases).map(({ at, name, expected, event }, index): RehearsalCase => {
    const { platform, slug, entity_type, event_kind, record_id, record, prev, changed_fields } = event;
    return {
      id: `past-${index + 1}`,
      name: `${dateOf(at)} · ${name}`.slice(0, 200),
      expected,
      input: { kind: 'event', source_ready: true, chat_mail: false, event: JSON.parse(JSON.stringify(
        { platform, slug, entity_type, event_kind, record_id, at: event.at, record, prev, changed_fields })) as CaseEvent },
    };
  });
  const document = { title: arrivalCapitalized(title).slice(0, 200), candidate, cases };
  while (cases.length > 1 && Buffer.byteLength(JSON.stringify(document)) > AUTOMATION_REHEARSAL_LIMITS.document_bytes - 4096) {
    cases.pop();
  }
  return document;
};
