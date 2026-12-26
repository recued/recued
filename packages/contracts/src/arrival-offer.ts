/** D-348 §8 slice 2 — path 1's offer (§8.4, A4, A5): the owner ran one recipe on the last three emails of one key
 *  (A1), with the same settings each time (A2), and is asked whether to do it automatically. It grants nothing
 *  (§8.5): arming makes a switched-off trigger on the fact, with those settings, and a rehearsal of it against past
 *  facts; only the owner's review in rehearsal switches it on. D-417 slice 3 — or on the last three files of one key
 *  (F1: where they came and the shape of their names): the trigger starts on such a file's arrival, and the rehearsal
 *  is over past files.
 *
 *  The offer is made from what the housekeeping scan keeps of the owner's turns (`arrival-measure.ts`) and from
 *  the runs those turns made (their `config_snapshot`); see `backend/server/src/arrival-offers.ts`. */

import type { MailFactBuiltinTypeId, MailFactEmailRef } from './mail-facts.js';
import type { RecipeDefinition } from './recipe.js';

/** The path a step reads the email of the fact that started its run from (D-315 §5: the record's `fact.email`). */
export const MAIL_FACT_EVENT_EMAIL_PATH = 'context.event.payload.record.fact.email';

/** The two settings a recipe takes its email from when the owner runs it, where a fact that starts it hands it
 *  that fact's email instead: a `defaults` step whose fields take `{{context.event.payload.record.fact.email.slug}}`
 *  and `.record_id`, each falling back to one of the recipe's settings (`{{config.slug}}`, `{{config.record_id}}`),
 *  as slice 1's three recipes do. `null` ⇒ a trigger on a fact could not hand the recipe its email, so it is never
 *  offered: a trigger with the email's settings fixed would act on the same email every time. */
export const mailFactEmailSettingsOf = (
  recipe: Pick<RecipeDefinition, 'steps' | 'variables'>,
): { readonly slug: string; readonly record_id: string } | null => {
  const variables = (recipe.variables ?? {}) as Record<string, unknown>;
  const settingOf = (fields: Record<string, unknown>, part: 'slug' | 'record_id'): string | undefined => {
    for (const field of Object.values(fields)) {
      if (field === null || typeof field !== 'object') continue;
      const { value, fallback } = field as { value?: unknown; fallback?: unknown };
      if (value !== `{{${MAIL_FACT_EVENT_EMAIL_PATH}.${part}}}` || typeof fallback !== 'string') continue;
      const setting = /^\{\{config\.([A-Za-z_][A-Za-z0-9_]*)\}\}$/u.exec(fallback)?.[1];
      if (setting !== undefined && Object.hasOwn(variables, setting)) return setting;
    }
    return undefined;
  };
  for (const step of recipe.steps ?? []) {
    const { transform, fields } = step as { transform?: unknown; fields?: unknown };
    if (transform !== 'defaults' || fields === null || typeof fields !== 'object') continue;
    const slug = settingOf(fields as Record<string, unknown>, 'slug');
    const record_id = settingOf(fields as Record<string, unknown>, 'record_id');
    if (slug !== undefined && record_id !== undefined && slug !== record_id) return { slug, record_id };
  }
  return null;
};

/** D-417 slice 3 — the setting a recipe takes its file from when the owner runs it, where a file whose arrival starts
 *  it takes that setting's place: a `ternary` on a `compare` of the event's platform with `file`, giving
 *  `{{context.event.payload.record_id}}`, else the setting, as slice 2's three recipes do. `null` ⇒ a trigger on a
 *  file could not hand the recipe the file, so it is never offered. */
export const fileEventSettingOf = (recipe: Pick<RecipeDefinition, 'steps' | 'variables'>): string | null => {
  const variables = (recipe.variables ?? {}) as Record<string, unknown>;
  const startedByFile = new Set<string>();
  for (const step of (recipe.steps ?? []) as unknown as Readonly<Record<string, unknown>>[]) {
    if (step.transform === 'compare' && step.left === '{{context.event.payload.platform}}' && step.operator === 'equal'
      && step.right === 'file') startedByFile.add(`{{step.${String(step.id)}}}`);
    if (step.transform !== 'ternary' || !startedByFile.has(String(step.if))
      || step.then !== '{{context.event.payload.record_id}}' || typeof step.else !== 'string') continue;
    const setting = /^\{\{config\.([A-Za-z_][A-Za-z0-9_]*)\}\}$/u.exec(step.else)?.[1];
    if (setting !== undefined && Object.hasOwn(variables, setting)) return setting;
  }
  return null;
};

/** What the offer is about, by type, with the key's value as the facts give it: "bills from Acme Power", read as
 *  "the last three bills from Acme Power", and a dish made for it is named so ("Bills from Acme Power"). Keyed by
 *  the closed list of built-in types, so a new type does not compile until it is given words; `null` for a type
 *  that is never offered (A1: each owner's request is its own). */
export const ARRIVAL_OFFER_WHAT: Readonly<Record<MailFactBuiltinTypeId, ((key: string) => string) | null>> = {
  purchase: (key) => `purchases from ${key}`,
  shipment: (key) => `shipments from ${key}`,
  return_refund: (key) => `returns or refunds with ${key}`,
  reservation: (key) => `reservations with ${key}`,
  bill: (key) => `bills from ${key}`,
  statement: (key) => `statements from ${key}`,
  subscription: (key) => `emails about your ${key} subscription`,
  pay_tax_document: (key) => `payslips or tax forms from ${key}`,
  lead: (key) => `leads from ${key}`,
  order_received: (key) => `orders you received on ${key}`,
  owner_request: null,
};

/** D-417 slice 3 — how a received file came, for an offer on one, by the way an arrival's event names it
 *  (`record.origin`). Any other way is never offered: a stranger's upload through a form (F5), and a file that did not
 *  arrive. */
export const ARRIVAL_OFFER_FILE_CAME: Readonly<Record<string, string>> = {
  mail_attachment: 'that came by email',
  messenger_media: 'that came in a messenger',
};

/** As `ARRIVAL_OFFER_WHAT`, for files: the newest one's name stands for the shape they share, and the folder it is in
 *  for theirs. "files named like “Statement 2026-12.pdf” in documents/Bills", or "… that came by email". */
export const arrivalOfferFilesText = (filename: string, came: { readonly folder: string } | { readonly origin: string }): string => {
  const short = (text: string): string => (text.length > 80 ? `${text.slice(0, 79)}…` : text);
  return `files named like “${short(filename)}” `
    + ('folder' in came ? `in ${short(came.folder)}` : ARRIVAL_OFFER_FILE_CAME[came.origin] ?? 'that arrived');
};

export const ARRIVAL_OFFER_QUESTION = 'Do it automatically from now on?';

/** Why a change the armed recipe makes still asks the owner each time (A10: the offer names each, and why). */
export const ARRIVAL_OFFER_ASK_WHY = {
  /** D-348 A10: a write only the owner sees, whose record the email's own values pick. */
  email_picks: 'The email that starts it picks which one it changes.',
  /** D-416 — the same, of a file's name and fields. */
  file_picks: 'The file that starts it picks which one it changes.',
  /** Every other write the run asks about, in the ask's own words (`preflight-reconciliation.ts`). */
  outside: 'It changes data outside Recued.',
} as const;

/** A setting the armed recipe would run with, as the recipe labels it. */
export interface ArrivalOfferSetting {
  readonly key: string;
  readonly label: string;
  /** The value, as text: a list's items joined by commas, anything else as JSON. */
  readonly value: string;
}

/** A change the armed recipe makes that will still ask the owner each time, and why. */
export interface ArrivalOfferAsk {
  readonly op: string;
  readonly label: string;
  readonly why: string;
}

/** What an offer says whatever arrived. */
export interface ArrivalOfferBase {
  /** Stable while the same pattern holds: its key and its settings (A2). */
  readonly offer_id: string;
  readonly recipe_id: string;
  readonly recipe_name: string;
  /** "You ran “Forward an email” on the last three bills from Acme Power, with the same settings each time." */
  readonly text: string;
  readonly question: string;
  /** What it would run with: every setting the runs gave but what comes from the email (its two settings) or the
   *  file (its one). */
  readonly settings: readonly ArrivalOfferSetting[];
  /** The changes that will still ask each time (A10). A change that always asks (a delete, one reviewed each
   *  time, one set to ask every time, one that may move money) is never armed, so it is never here (§8.5). */
  readonly asks: readonly ArrivalOfferAsk[];
  /** Where it shows in Chat (A5): under the third handling's answer. */
  readonly turn: { readonly session_id: string; readonly turn_id: string };
}

export interface ArrivalEmailOffer extends ArrivalOfferBase {
  readonly type: MailFactBuiltinTypeId;
  /** The key (A1): the fact's field that says whom it is from, and its value exactly as the three facts give it,
   *  which is what the trigger's `where` matches. */
  readonly key_field: string;
  readonly key_value: string;
  /** The three emails, oldest first. */
  readonly emails: readonly { readonly email: MailFactEmailRef; readonly email_at: number }[];
}

/** D-417 slice 3 — an offer on files of one kind. */
export interface ArrivalFileOffer extends ArrivalOfferBase {
  readonly type: 'file';
  /** The shape the names share (F1), which the trigger's filter matches: `statement #-#.pdf`. */
  readonly name_shape: string;
  /** The three files, oldest first. */
  readonly files: readonly { readonly file_ref: string; readonly filename: string; readonly received_at: number }[];
}

export type ArrivalOffer = ArrivalEmailOffer | ArrivalFileOffer;

export interface ArrivalOfferArmed {
  readonly offer_id: string;
  /** The trigger, switched off, on the fact's type and key, or on such a file's arrival. */
  readonly trigger_id: string;
  /** The dish it runs with: the recipe's main dish when its settings are these, else one made with them. */
  readonly dish_id: string;
  /** The rehearsal saved for it: the past facts or files it would start on, and the near misses (§8.4). `saved: false`
   *  when it could not be saved; the trigger is there, switched off, to rehearse from its page. */
  readonly rehearsal:
    | { readonly saved: true; readonly cases: number }
    | { readonly saved: false; readonly reason: string };
}

/** D-348 §8.8 slice 4c — path 2's suggestion (B2): the draft (the recipe an automation would run, `arrival-drafts.ts`)
 *  run on a new email of the key, every change it makes held, so the owner sees what the automation would do before
 *  anything happens. At most this many a day, over every pattern (A5), counted over the last 24 hours. */
export const ARRIVAL_SUGGESTIONS_PER_DAY = 5;

/** A5's answers on the card; Edit is Do it with the owner's change to what the AI wrote. */
export const ARRIVAL_SUGGESTION_ANSWERS = ['do_it', 'not_this_one', 'never'] as const;
export type ArrivalSuggestionAnswer = (typeof ARRIVAL_SUGGESTION_ANSWERS)[number];

/** A4: how many suggestions accepted unchanged in a row bring the offer to make it an automation. */
export const ARRIVAL_SUGGESTION_ACCEPTED_FOR_OFFER = 3;

/** Where a suggestion is: `waiting` for the owner; `accepted` as it was, `edited` with the owner's change, `declined`
 *  (Not this one, or Never for this kind), `lapsed` (never answered: not a no, D-325 §7), or `failed` after the
 *  answer. */
export const ARRIVAL_SUGGESTION_STATUSES = ['waiting', 'accepted', 'edited', 'declined', 'lapsed', 'failed'] as const;
export type ArrivalSuggestionStatus = (typeof ARRIVAL_SUGGESTION_STATUSES)[number];

/** A setting the AI wrote for this email, as the held run will use it. */
export interface ArrivalSuggestionWritten {
  readonly key: string;
  /** The recipe's own label for it ("Note"). */
  readonly label: string;
  readonly text: string;
  /** Whether the owner can change it before it runs: the text is found once, exactly, in what the held change
   *  sends. Absent once the suggestion is answered. */
  readonly editable?: boolean;
}

export interface ArrivalSuggestion {
  readonly suggestion_id: string;
  readonly type: MailFactBuiltinTypeId;
  readonly key_value: string;
  readonly recipe_name: string;
  /** "Prepared as you handled the last three bills from Acme Power." */
  readonly text: string;
  /** The new email it was run on. */
  readonly email: MailFactEmailRef;
  readonly email_at: number;
  /** What stays as it was each time: whom it reaches among them. Never changed on the card. */
  readonly settings: readonly ArrivalOfferSetting[];
  /** What the AI wrote for this email. */
  readonly written: readonly ArrivalSuggestionWritten[];
  readonly run_id: string;
  /** The held change's ask, while it waits (it is also with the approvals). */
  readonly ask_id?: string;
  readonly status: ArrivalSuggestionStatus;
  /** Suggestions of this pattern accepted unchanged in a row, up to this one's answer (A4); an edit or a no starts it
   *  again. */
  readonly accepted_in_a_row: number;
  /** The owner said Never for this kind: no more are suggested, and it cannot be made an automation. */
  readonly never?: true;
  /** Slice 4d: the automation made from this kind of email, once the owner made it one (from any of its cards). */
  readonly automation?: ArrivalSuggestionAutomation;
  readonly at: number;
}

/** D-348 §8.8 slice 4d — the automation made from a suggestion's kind of email (A4: Make it an automation, on the card
 *  from the first suggestion): the draft saved as the owner's recipe, and a trigger on the fact's type and key, made
 *  switched off, as path 1's offer arms one. No more suggestions are made for that key: the automation is its own. */
export interface ArrivalSuggestionAutomation {
  /** The owner's recipe the draft was saved as (in Kitchen). */
  readonly recipe_id: string;
  readonly trigger_id: string;
  readonly dish_id: string;
}

export interface ArrivalSuggestionAutomated extends ArrivalSuggestionAutomation {
  readonly suggestion_id: string;
  /** The rehearsal saved on the trigger: the past emails of the type, the three handlings and the suggestions answered
   *  among them (§8.4). `saved: false` when it could not be saved; the trigger is there to rehearse from its page. */
  readonly rehearsal: ArrivalOfferArmed['rehearsal'];
}

/** "Prepared as you handled the last three bills from Acme Power." */
export const arrivalSuggestionText = (what: string): string => `Prepared as you handled the last three ${what}.`;

/** An owner chooses a real arrival as the example. The server derives the
 * pattern, folder or sender and mailbox again when saving it. */
export interface ExpectedFileExample {
  record_id: string;
  filename: string;
  pattern: string;
  source: string;
  version: string;
}
export interface ExpectedFilePage {
  slug: string;
  before?: { received_at: number; record_id: string };
}
export interface ExpectedFileTiming {
  frequency: 'daily' | 'weekly' | 'monthly';
  /** Sunday = 0 for weekly. Monthly days 29–31 use the last day of a shorter month. */
  day?: number;
  time: string;
  time_zone: string;
}
export interface ExpectedCsvSource {
  slug: string;
  record_id: string;
  version: string;
}
export interface ExpectedCsvSettings {
  key: string;
  columns: string[];
  /** Latest date in this ISO date column must be in the reporting window. */
  date_column?: string;
}
export interface ExpectedCsvPreview {
  columns: string[];
  rows: number;
  hash: string;
}
export interface ExpectedCsvReport {
  filename: string;
  at: number;
  issue?: string;
  changes?: {
    added: number; removed: number; changed: number;
    examples: { key: string; column: string; before: string; after: string }[];
    token: string;
  };
}
export interface ExpectedFileInput extends ExpectedFileTiming, ExpectedCsvSource {
  csv?: ExpectedCsvSettings & { hash: string };
}
export interface ExpectedFileView extends ExpectedFileTiming {
  id: string;
  filename: string;
  pattern: string;
  source: string;
  status: 'waiting' | 'arrived' | 'checking' | 'missing' | 'review';
  csv?: ExpectedCsvSettings;
  report?: ExpectedCsvReport;
  due_at: number;
  last_arrival_at?: number;
}
export interface ExpectedFilesView {
  watches: ExpectedFileView[];
  sources: { slug: string; label: string }[];
  time_zone: string;
}
