/** D-410 ruling 25, part 5e — the price checkpoint (§3.9). A sales reply's price is a promise the owner is held to, and
 *  Recued cannot work one out: how a price adds up is the owner's (VAT by country and by product, included or added,
 *  rounded per line or on the total; a customer's tier; delivery, packaging, a card fee). So the owner's own recipe
 *  works the price out and returns it in a fixed format, and Recued checks it twice: as it is worked out (checkpoint 1)
 *  and as the reply goes (checkpoint 2). No figure in it is one Recued adds up.
 *
 *  This module holds the format and its parse, checkpoint 1's checks that need no run (whose price it is, and the
 *  owner's ceilings), the price source the Sales settings keep, and where a reply puts the owner's own quote (step 4,
 *  `aiAutomationReplyWithQuote`). How the recipe was made (it only reads, no AI step decides what its price says, every
 *  read fresh) is the server's proof (`owner-check-recipe.ts`), as for §3.8's checks; the quote's amounts are held to
 *  the price by the server too (`aiAutomationQuoteProblems`), by the rule a reply's are.
 *
 *  Spec: D-410 §3.9, §12 (5e). */

import type { SalesLeadVariable } from './ai-automation.js';

// ────────────────────────────────────────────────────────────────
// The format
// ────────────────────────────────────────────────────────────────

/** The format's version. A price may say which it keeps (`format`); one that names another is no price on this
 *  server, so a newer format is never read as this one. */
export const AI_AUTOMATION_PRICE_FORMAT = 1;

/** One amount a reply may state, with what it is. */
export interface AiAutomationPriceFigure {
  /** What the amount is, as the reply writes it by: "10 large platters", "Delivery", "Gold member discount". */
  readonly label: string;
  /** The amount, as text with two decimals: "15.00", "-115.20". */
  readonly amount: string;
}

/** A price, as the owner's recipe returns it (§3.9). Every amount is text with two decimals, never a number, so it
 *  reads back as it was worked out. */
export interface AiAutomationPrice {
  /** An ISO 4217 code: "GBP". */
  readonly currency: string;
  /** Whose price it is, as the records it came from name them: their email address. */
  readonly customer: string;
  /** Every amount the reply may state besides the total, each with its label. A tier, a discount or VAT is one more
   *  figure, worked out by the owner's logic. One not listed may not be stated. */
  readonly figures: readonly AiAutomationPriceFigure[];
  /** What the customer pays. */
  readonly total: string;
  /** The least total the AI may agree to; absent, none lower than `total`. */
  readonly lowest_total?: string;
  /** The last day the price holds, as `2026-12-20`. */
  readonly valid_until?: string;
  /** D-410 part 5e, step 4 — the owner's own quote (§3.9): the price in their words, layout and VAT wording, which
   *  Recued puts into a reply as it is, where the turn writes {@link AI_AUTOMATION_QUOTE_MARK}
   *  (`aiAutomationReplyWithQuote`). Plain text, its lines kept. Every amount it writes in figures is one of the price's
   *  figures or its total (checkpoint 1, the server's `aiAutomationQuoteProblems`). ⛔ Never in a model's input: it is
   *  the owner's words to this customer, and may name them. */
  readonly quote_text?: string;
}

/** The most figures a price lists. */
export const AI_AUTOMATION_PRICE_FIGURES_MAX = 50;
/** D-410 part 5e, step 4 — the longest quote a price carries, in characters. */
export const AI_AUTOMATION_PRICE_QUOTE_MAX = 4_000;
/** …and where a reply puts it: the turn writes this on a line of its own, once, and Recued puts the quote there as the
 *  owner wrote it. Found in any case ("[Quote]"), so a mark the turn wrote otherwise never goes to the customer. */
export const AI_AUTOMATION_QUOTE_MARK = '[QUOTE]';
const QUOTE_MARK = /\[quote\]/giu;
const LABEL_MAX = 120;
const ADDRESS_MAX = 254;

const MONEY = /^-?\d{1,12}\.\d{2}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/u;
/** A quote keeps its lines and tabs, and no other control character. */
// eslint-disable-next-line no-control-regex
const QUOTE_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/u;
const ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u;

/** An amount as the format writes it: text with two decimals, at most twelve digits before them. */
export const isAiAutomationMoney = (value: unknown): value is string => typeof value === 'string' && MONEY.test(value);

/** An amount in hundredths, exactly: "859.80" is 85980. Only for an amount {@link isAiAutomationMoney} holds. */
export const aiAutomationMoneyHundredths = (amount: string): number => {
  const negative = amount.startsWith('-');
  const hundredths = Number((negative ? amount.slice(1) : amount).replace('.', ''));
  return negative ? -hundredths : hundredths;
};

/** A currency code as the format writes it: three capital letters (ISO 4217). */
export const isAiAutomationCurrency = (value: unknown): value is string => typeof value === 'string' && CURRENCY.test(value);

/** A day as `2026-12-20`, one the calendar has. */
const isDay = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const match = DAY.exec(value);
  if (match === null) return false;
  const at = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return at.toISOString().slice(0, 10) === value;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A label a reply can write an amount by: text on one line, no longer than {@link LABEL_MAX}. */
const isLabel = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= LABEL_MAX && !CONTROL.test(value);

/** An amount and its currency, as the owner's words show it: "GBP 859.80". */
export const aiAutomationMoneyWords = (currency: string, amount: string): string => `${currency} ${amount}`;

const PRICE_FIELDS: ReadonlySet<string> = new Set([
  'format', 'currency', 'customer', 'figures', 'total', 'lowest_total', 'valid_until', 'quote_text',
]);

/** The owner's quote as a price carries it: its line ends made one, and the space around it gone. */
const quoteOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value.replace(/\r\n?/gu, '\n').trim() : undefined;

/** Checkpoint 1's first check — a recipe's result read as a price, field by field (§3.9): the price, or what is wrong
 *  with it, in the owner's words. One that does not keep the format is no price. */
export const parseAiAutomationPrice = (
  value: unknown,
): { readonly ok: true; readonly price: AiAutomationPrice } | { readonly ok: false; readonly problems: readonly string[] } => {
  if (!isRecord(value)) {
    return { ok: false, problems: ['It is not a price: Recued reads a price as its currency, customer, figures and total.'] };
  }
  const problems: string[] = [];
  if (value.format !== undefined && value.format !== AI_AUTOMATION_PRICE_FORMAT) {
    // A newer format is no price here: its other fields are not read as this one's.
    return { ok: false, problems: [`It keeps price format ${JSON.stringify(value.format)}, and this server reads format ${AI_AUTOMATION_PRICE_FORMAT}.`] };
  }
  for (const key of Object.keys(value)) {
    if (!PRICE_FIELDS.has(key)) problems.push(`It holds "${key}", which a price does not have.`);
  }
  if (!isAiAutomationCurrency(value.currency)) problems.push('Its currency is a three-letter code (ISO 4217), such as "GBP".');
  if (typeof value.customer !== 'string' || value.customer.length > ADDRESS_MAX || !ADDRESS.test(value.customer.trim())) {
    problems.push('Its customer is the email address of the person the price is for.');
  }
  const figures: AiAutomationPriceFigure[] = [];
  if (!Array.isArray(value.figures) || value.figures.length > AI_AUTOMATION_PRICE_FIGURES_MAX) {
    problems.push(`Its figures are a list of at most ${AI_AUTOMATION_PRICE_FIGURES_MAX}, each a label and an amount.`);
  } else {
    const labels = new Set<string>();
    for (const figure of value.figures as unknown[]) {
      if (!isRecord(figure) || Object.keys(figure).some((key) => key !== 'label' && key !== 'amount')
        || !isLabel(figure.label) || !isAiAutomationMoney(figure.amount)) {
        problems.push('Each figure is a label, on one line, and an amount as text with two decimals, such as "15.00".');
        break;
      }
      const label = figure.label.trim();
      if (labels.has(label.toLowerCase())) {
        problems.push(`Two figures are labelled "${label}": each says what its amount is, so each has its own.`);
        break;
      }
      labels.add(label.toLowerCase());
      figures.push({ label, amount: figure.amount });
    }
  }
  const money = (field: 'total' | 'lowest_total', example: string): void => {
    const amount = value[field];
    if (amount === undefined && field === 'lowest_total') return;
    if (!isAiAutomationMoney(amount) || amount.startsWith('-')) {
      problems.push(`Its ${field} is text with two decimals, such as "${example}", and not below zero.`);
    }
  };
  money('total', '859.80');
  money('lowest_total', '820.00');
  if (value.valid_until !== undefined && !isDay(value.valid_until)) {
    problems.push('Its valid_until is a day, written as 2026-12-20.');
  }
  // Step 4 — the owner's own quote: plain text, its lines kept, and never the mark a reply puts it at.
  const quote = quoteOf(value.quote_text);
  if (value.quote_text !== undefined) {
    if (quote === undefined || quote.length === 0 || quote.length > AI_AUTOMATION_PRICE_QUOTE_MAX || QUOTE_CONTROL.test(quote)) {
      problems.push('Its quote_text is your quote as plain text, its lines kept, at most 4,000 characters.');
    } else if (new RegExp(QUOTE_MARK.source, 'iu').test(quote)) {
      problems.push(`Its quote_text holds ${AI_AUTOMATION_QUOTE_MARK}, which marks where a reply puts your quote.`);
    }
  }
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    price: {
      currency: value.currency as string,
      customer: (value.customer as string).trim(),
      figures,
      total: value.total as string,
      ...(value.lowest_total !== undefined ? { lowest_total: value.lowest_total as string } : {}),
      ...(value.valid_until !== undefined ? { valid_until: value.valid_until as string } : {}),
      ...(quote !== undefined ? { quote_text: quote } : {}),
    },
  };
};

/** D-410 part 5e, step 4 — a reply the turn wrote, with the owner's quote where it wrote the mark (§3.9): `own`, the
 *  turn's own words, which the reply's checks read; `reply`, what goes, the quote as the owner wrote it in a paragraph
 *  of its own, the turn's words around it as they were. A reply with no mark goes as it is. Refused: the mark written
 *  more than once, or in a case whose price carries no quote, so a mark never reaches the customer. */
export const aiAutomationReplyWithQuote = (
  body: string, quote: string | undefined,
): { readonly own: string; readonly reply: string; readonly quoted: boolean } | { readonly refused: 'twice' | 'no_quote' } => {
  const marks = [...body.matchAll(QUOTE_MARK)];
  if (marks.length === 0) return { own: body, reply: body, quoted: false };
  if (marks.length > 1) return { refused: 'twice' };
  if (quote === undefined) return { refused: 'no_quote' };
  const at = marks[0]!.index ?? 0;
  const before = body.slice(0, at).trimEnd();
  const after = body.slice(at + marks[0]![0].length).trimStart();
  return {
    own: [before, after].filter((part) => part.length > 0).join('\n\n'),
    reply: [before, quote, after].filter((part) => part.length > 0).join('\n\n'),
    quoted: true,
  };
};

// ────────────────────────────────────────────────────────────────
// Checkpoint 1: whose price it is, and the owner's ceilings
// ────────────────────────────────────────────────────────────────

/** The largest total the AI may agree to on its own, a Sales setting (§3.9): in one currency, above zero. Absent, no
 *  total is too large. */
export interface AiAutomationLargestTotal {
  readonly currency: string;
  readonly amount: string;
}

export const isAiAutomationLargestTotal = (value: unknown): value is AiAutomationLargestTotal =>
  isRecord(value) && Object.keys(value).every((key) => key === 'currency' || key === 'amount')
  && isAiAutomationCurrency(value.currency) && isAiAutomationMoney(value.amount)
  && aiAutomationMoneyHundredths(value.amount) > 0;

/** What checkpoint 1 holds a price to beyond its format: the case's authenticated sender, and the owner's ceilings. */
export interface AiAutomationPriceHolds {
  /** The address of the case's sender, who passed the sender check. */
  readonly sender: string;
  readonly largest_total?: AiAutomationLargestTotal;
  /** The owner's discount limit (5b's third step), in percent of the listed prices; absent, no lower total. */
  readonly discount_limit?: number;
}

/** A share of a total as the owner reads it: two decimals at most, "4.6" or "10.01". */
const shareWords = (part: number, whole: number): string => String(Math.round((part * 10_000) / whole) / 100);

/** Checkpoint 1's checks that need no run (§3.9), each failure in the owner's words; none, the price holds:
 *  - its customer is the case's authenticated sender, so a price from someone else's order is no price;
 *  - its total is within the largest total the AI may agree to on its own;
 *  - its lowest total is at most its total, and no further below it than the discount limit allows (with no limit set,
 *    no lower total at all), so a mistake in the recipe gives away no more than the settings do. */
export const aiAutomationPriceProblems = (price: AiAutomationPrice, holds: AiAutomationPriceHolds): string[] => {
  const problems: string[] = [];
  const words = (amount: string): string => aiAutomationMoneyWords(price.currency, amount);
  if (price.customer.trim().toLowerCase() !== holds.sender.trim().toLowerCase()) {
    problems.push(`The price is for ${price.customer}, and the email is from ${holds.sender}: a price is only for the person it is for.`);
  }
  const total = aiAutomationMoneyHundredths(price.total);
  const largest = holds.largest_total;
  if (largest !== undefined && largest.currency !== price.currency) {
    problems.push(`The price is in ${price.currency}, and the largest total you let the AI agree to is in ${largest.currency}.`);
  } else if (largest !== undefined && total > aiAutomationMoneyHundredths(largest.amount)) {
    problems.push(`The total, ${words(price.total)}, is above the largest total you let the AI agree to on its own, `
      + `${words(largest.amount)}.`);
  }
  if (price.lowest_total !== undefined) {
    const lowest = aiAutomationMoneyHundredths(price.lowest_total);
    if (lowest > total) {
      problems.push(`The lowest total, ${words(price.lowest_total)}, is above the total, ${words(price.total)}.`);
    } else if (lowest < total && holds.discount_limit === undefined) {
      problems.push(`The lowest total, ${words(price.lowest_total)}, is below the total, ${words(price.total)}, and you `
        + 'offer no discount: with no discount limit, the AI agrees to no lower total.');
    } else if (lowest < total && holds.discount_limit !== undefined) {
      // Exactly, in whole numbers: the limit has one decimal, so ten times it is a whole number.
      const limit = Math.round(holds.discount_limit * 10);
      if (lowest * 1000 < total * (1000 - limit)) {
        problems.push(`The lowest total, ${words(price.lowest_total)}, is ${shareWords(total - lowest, total)}% below the `
          + `total, ${words(price.total)}, beyond your discount limit of ${String(holds.discount_limit)}%.`);
      }
    }
  }
  return problems;
};

/** D-410 part 5e, step 5 — checkpoint 1 on a price worked out at a total agreed with the sender (§3.9, "an agreed lower
 *  price"), beyond what it holds any price to: its total is the total agreed, in the case's price's currency. Its
 *  lowest total holds nothing, as a total agreed is no room to go lower, so it is taken away. What is wrong, in the
 *  owner's words; or the agreed price. */
export const aiAutomationAgreedPrice = (
  price: AiAutomationPrice, agreed: { readonly currency: string; readonly total: string },
): { readonly price: AiAutomationPrice } | { readonly problems: readonly string[] } => {
  const given = `Given the total agreed, ${aiAutomationMoneyWords(agreed.currency, agreed.total)}, your recipe worked out`;
  if (price.currency !== agreed.currency) {
    return { problems: [`${given} a price in ${price.currency}: a price at a total agreed is in that total's currency.`] };
  }
  if (aiAutomationMoneyHundredths(price.total) !== aiAutomationMoneyHundredths(agreed.total)) {
    return {
      problems: [`${given} a total of ${aiAutomationMoneyWords(price.currency, price.total)}: a price at a total agreed`
        + ' comes to that total.'],
    };
  }
  const { lowest_total: _room, ...held } = price;
  void _room;
  return { price: held };
};

// ────────────────────────────────────────────────────────────────
// The price source
// ────────────────────────────────────────────────────────────────

/** What a price recipe's settings may take from a sales case, besides a value the owner writes: the case's sender, who
 *  passed the sender check; the email it works; and what the case has read (§7.3). Each is an input, never evidence: an
 *  order id the email names is what the recipe looks up, and the price it finds is held to the sender.
 *  Step 5 — and the total agreed with the sender (`agreed_total`, §3.9, "an agreed lower price"): empty whenever a case's
 *  price is worked out, so no case lacks it, and an amount as the format writes one ("930.00") as a reply agrees a lower
 *  total and the price is worked out at it. Never one the owner writes on a try. */
export const AI_AUTOMATION_PRICE_INPUTS = [
  'sender', 'subject', 'text', 'need', 'scope', 'timeframe', 'budget', 'agreed_total',
] as const;
export type AiAutomationPriceInput = typeof AI_AUTOMATION_PRICE_INPUTS[number];

/** The inputs the owner may write on a try: every one but the total agreed, which only a reply's agreeing gives. */
export const AI_AUTOMATION_PRICE_WRITTEN_INPUTS = AI_AUTOMATION_PRICE_INPUTS.filter((input) => input !== 'agreed_total');
// The case's readings are the sales playbook's lead variables, each by its own name.
type ReadingInputsAreLeadVariables = Exclude<SalesLeadVariable, AiAutomationPriceInput> extends never ? true : never;
const READING_INPUTS_ARE_LEAD_VARIABLES: ReadingInputsAreLeadVariables = true;
void READING_INPUTS_ARE_LEAD_VARIABLES;

export const isAiAutomationPriceInput = (value: unknown): value is AiAutomationPriceInput =>
  (AI_AUTOMATION_PRICE_INPUTS as readonly unknown[]).includes(value);

/** Each input, as the form names it. */
export const AI_AUTOMATION_PRICE_INPUT_WORDS: Readonly<Record<AiAutomationPriceInput, string>> = {
  sender: 'the sender\'s address', subject: 'the email\'s subject', text: 'the email\'s text',
  need: 'what they want', scope: 'how many or how much', timeframe: 'when they want it', budget: 'their budget',
  agreed_total: 'the total agreed with the sender',
};

/** D-410 part 5e, step 5 — whether a price source's recipe takes the total agreed with the sender (§3.9): only then is a
 *  price worked out at a lower total a reply agrees, and its quote put in. */
export const aiAutomationPriceTakesAgreedTotal = (source: AiAutomationPriceSourceDraft): boolean =>
  Object.values(source.config).some((from) => from === 'agreed_total');

/** Where a sales case's price comes from (§3.9): a recipe of the owner's that only reads, its settings each from one of
 *  the case's inputs or a value the owner writes, and the output whose data is the price, by its label. */
export interface AiAutomationPriceSource {
  readonly recipe_id: string;
  readonly config: Readonly<Record<string, AiAutomationPriceInput | { readonly value: string }>>;
  readonly section: string;
  /** The recipe as it was proven and tried (`ownerCheckRecipeSha256`), stamped by the server, never the owner's to set:
   *  a recipe changed since gives no price until the source is set again, which proves and tries it again. */
  readonly recipe_hash: string;
}

/** A price source as the form sends it to be tried or kept, before the server stamps it. */
export type AiAutomationPriceSourceDraft = Omit<AiAutomationPriceSource, 'recipe_hash'>;

const SETTINGS_MAX = 40;
const VALUE_MAX = 500;

/** A price source, read closed: as kept (`stamped`, its hash Recued's) or as the form sends it (no hash). */
export function parseAiAutomationPriceSource(value: unknown, stamped: true):
  { readonly ok: true; readonly source: AiAutomationPriceSource } | { readonly ok: false; readonly reason: string };
export function parseAiAutomationPriceSource(value: unknown, stamped: false):
  { readonly ok: true; readonly source: AiAutomationPriceSourceDraft } | { readonly ok: false; readonly reason: string };
export function parseAiAutomationPriceSource(value: unknown, stamped: boolean):
  { readonly ok: true; readonly source: AiAutomationPriceSourceDraft } | { readonly ok: false; readonly reason: string } {
  const fields = stamped ? ['recipe_id', 'config', 'section', 'recipe_hash'] : ['recipe_id', 'config', 'section'];
  if (!isRecord(value) || Object.keys(value).some((key) => !fields.includes(key))) {
    return { ok: false, reason: `a price source holds ${fields.join(', ')}` };
  }
  if (typeof value.recipe_id !== 'string' || value.recipe_id.trim().length === 0 || value.recipe_id.length > 200) {
    return { ok: false, reason: 'a price source names the recipe that works out the price' };
  }
  const config = value.config;
  if (!isRecord(config) || Object.keys(config).length > SETTINGS_MAX || !Object.entries(config).every(([setting, from]) =>
    setting.length > 0 && setting.length <= 200 && (isAiAutomationPriceInput(from)
      || (isRecord(from) && Object.keys(from).length === 1 && typeof from.value === 'string' && from.value.length <= VALUE_MAX)))) {
    return {
      ok: false,
      reason: `a price recipe's settings each take one of ${AI_AUTOMATION_PRICE_INPUTS.join(', ')}, or a value you write`,
    };
  }
  if (!isLabel(value.section)) return { ok: false, reason: 'a price source names the recipe\'s output that is the price, by its label' };
  if (stamped && (typeof value.recipe_hash !== 'string' || !/^[0-9a-f]{64}$/u.test(value.recipe_hash))) {
    return { ok: false, reason: 'a price source\'s stamp is Recued\'s, set as it is tried and kept' };
  }
  const draft: AiAutomationPriceSourceDraft = {
    recipe_id: value.recipe_id,
    config: Object.fromEntries(Object.entries(config).map(([setting, from]) =>
      [setting, isAiAutomationPriceInput(from) ? from : { value: (from as { value: string }).value }])),
    section: value.section,
  };
  return { ok: true, source: stamped ? { ...draft, recipe_hash: value.recipe_hash as string } as AiAutomationPriceSource : draft };
}

/** Two price sources the same, the stamp included. */
export const sameAiAutomationPriceSource = (a: AiAutomationPriceSource | undefined, b: AiAutomationPriceSource | undefined): boolean => {
  if (a === undefined || b === undefined) return a === b;
  if (a.recipe_id !== b.recipe_id || a.section !== b.section || a.recipe_hash !== b.recipe_hash) return false;
  const keys = Object.keys(a.config);
  if (keys.length !== Object.keys(b.config).length) return false;
  return keys.every((setting) => {
    const x = a.config[setting];
    const y = b.config[setting];
    if (y === undefined) return false;
    return typeof x === 'string' || typeof y === 'string' ? x === y : x!.value === y.value;
  });
};

/** What a sales case gives a price recipe: the sender, the email, and the case's readings, whichever it has. */
export type AiAutomationPriceInputs = Readonly<Partial<Record<AiAutomationPriceInput, string>>>;

/** The recipe's settings from the case's inputs (§3.9), or the inputs it names that the case does not have: a recipe
 *  given less than it needs works out no price. An input left empty is one the case does not have. Step 5 — but the
 *  total agreed, which is empty whenever no reply agreed one: a recipe that takes it works the full price out then. */
export const aiAutomationPriceConfig = (
  source: AiAutomationPriceSourceDraft, inputs: AiAutomationPriceInputs,
): { readonly config: Record<string, string> } | { readonly missing: readonly AiAutomationPriceInput[] } => {
  const config: Record<string, string> = {};
  const missing: AiAutomationPriceInput[] = [];
  for (const [setting, from] of Object.entries(source.config)) {
    if (typeof from !== 'string') { config[setting] = from.value; continue; }
    if (from === 'agreed_total') { config[setting] = inputs.agreed_total ?? ''; continue; }
    const value = inputs[from];
    if (value === undefined || value.trim().length === 0) {
      if (!missing.includes(from)) missing.push(from);
      continue;
    }
    config[setting] = value;
  }
  return missing.length > 0 ? { missing } : { config };
};

/** Why a case has no price, when its recipe needs inputs it does not have: "it has not read how many or how much". */
export const aiAutomationPriceMissingWords = (missing: readonly AiAutomationPriceInput[]): string => {
  const words = missing.map((input) => AI_AUTOMATION_PRICE_INPUT_WORDS[input]);
  const list = words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)!}`;
  return `your price recipe needs ${list}, which this case does not have yet`;
};

// ────────────────────────────────────────────────────────────────
// A case's price (part 5e, step 2)
// ────────────────────────────────────────────────────────────────

/** D-410 part 5e, step 2 — a sales case's price, worked out as its newest email arrived (§3.9) and sealed with the
 *  case: the price checkpoint 1 held, or why it has none in the owner's words, with the inputs of the case it needed
 *  and did not have. `at`: when it was worked out. */
export type AiAutomationCasePrice =
  | { readonly price: AiAutomationPrice; readonly at: number }
  | { readonly none: readonly string[]; readonly missing?: readonly AiAutomationPriceInput[]; readonly at: number };

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
] as const;

/** A day as a reply writes it: "2026-12-20" is "20 December 2026". One that is not a day stays as it is. */
export const aiAutomationDayWords = (day: string): string => {
  if (!isDay(day)) return day;
  const [year, month, date] = day.split('-');
  return `${Number(date)} ${MONTHS[Number(month) - 1]!} ${year!}`;
};

/** D-410 part 5e — a price in the owner's words, row by row: each figure by its label, then its total, its lowest total
 *  and the day it holds to. The Sales settings show a tried price by them, and a case's header its own (step 2). */
export const aiAutomationPriceRows = (price: AiAutomationPrice): ReadonlyArray<{ readonly label: string; readonly value: string }> => {
  const money = (amount: string): string => aiAutomationMoneyWords(price.currency, amount);
  return [
    ...price.figures.map((figure) => ({ label: figure.label, value: money(figure.amount) })),
    { label: 'Total', value: money(price.total) },
    ...(price.lowest_total !== undefined ? [{ label: 'Lowest total', value: money(price.lowest_total) }] : []),
    ...(price.valid_until !== undefined ? [{ label: 'Valid until', value: aiAutomationDayWords(price.valid_until) }] : []),
  ];
};

/** D-410 part 5e, step 2 — a case's price as its header shows the owner (§3.9: "the case says why in the owner's
 *  words"): its rows, or with none, why, each reason a sentence of its own. Undefined for what is not a case's price
 *  (sent by a server of another version), which the header leaves out rather than showing something wrong. */
export const aiAutomationCasePriceWords = (casePrice: AiAutomationCasePrice): {
  readonly heading: string;
  readonly rows: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly why: readonly string[];
  /** Step 4 — the owner's own quote, as a reply puts it in. */
  readonly quote?: string;
} | undefined => {
  const value: unknown = casePrice;
  if (!isRecord(value) || typeof value.at !== 'number' || !Number.isFinite(value.at)) return undefined;
  if ('price' in value) {
    const parsed = parseAiAutomationPrice(value.price);
    return parsed.ok
      ? {
        heading: `Price (${aiAutomationMoneyWords(parsed.price.currency, parsed.price.total)})`,
        rows: aiAutomationPriceRows(parsed.price),
        why: [],
        ...(parsed.price.quote_text !== undefined ? { quote: parsed.price.quote_text } : {}),
      }
      : undefined;
  }
  const { none } = value;
  if (!Array.isArray(none) || !none.every((reason) => typeof reason === 'string')) return undefined;
  const why = (none as readonly string[]).map((reason) => reason.replace(/^No price: /u, ''))
    .filter((reason) => reason.length > 0)
    .map((reason) => `${reason[0]!.toUpperCase()}${reason.slice(1)}`);
  return { heading: 'No price', rows: [], why: why.length > 0 ? why : ['Your price recipe gave none.'] };
};

// ────────────────────────────────────────────────────────────────
// Trying and keeping a price source
// ────────────────────────────────────────────────────────────────

/** An email in one of the owner's mailboxes, by its mailbox and its record. */
export interface AiAutomationPriceEmailRef {
  readonly slug: string;
  readonly record_id: string;
}

/** `ai_automation.price_source.try` — a price source tried as its form does before keeping it (§3.9): its recipe proven
 *  and run on the inputs an email gives (its sender, subject and text, and what its case in this automation has read),
 *  with any the owner writes over them. Sets nothing. */
export interface AiAutomationPriceTryRequest {
  readonly automation_id: string;
  readonly price_source: AiAutomationPriceSourceDraft;
  readonly email?: AiAutomationPriceEmailRef;
  readonly inputs?: AiAutomationPriceInputs;
}

/** What a try found: the inputs the recipe was given, the price it worked out when it kept the format, and what
 *  checkpoint 1 refused, in the owner's words. No problem: the price holds, and the source may be kept. */
export interface AiAutomationPriceTry {
  readonly inputs: AiAutomationPriceInputs;
  readonly price?: AiAutomationPrice;
  readonly problems: readonly string[];
  /** The email's sender did not pass its sender check: a case from it has no price, whatever the recipe works out. */
  readonly sender_unchecked?: true;
  /** The recipe asks Recued's AI at every run: twice for each reply, as the email arrives and as the reply goes. */
  readonly asks_ai?: true;
  /** D-410 part 5e, step 5 — its recipe takes the total agreed and the price has room below its total: the price it
   *  works out at the price's lowest total, the least a reply may agree, held as a reply's agreed price is. */
  readonly agreed?: AiAutomationPriceTryAgreed;
}

/** A try's price at its lowest total (step 5): that total, the price the recipe worked out at it, and what checkpoint 1
 *  refused there, in the owner's words. */
export interface AiAutomationPriceTryAgreed {
  readonly total: string;
  readonly price?: AiAutomationPrice;
  readonly problems: readonly string[];
}

/** Whether a try holds, so that its source may be kept: a price, nothing refused, and nothing refused at its lowest
 *  total either (step 5). */
export const aiAutomationPriceTryHolds = (tried: AiAutomationPriceTry): boolean =>
  tried.price !== undefined && tried.problems.length === 0 && (tried.agreed === undefined || tried.agreed.problems.length === 0);

/** `ai_automation.price_source.set` — keep a price source, tried first as {@link AiAutomationPriceTryRequest} says, or
 *  take the automation's away (`null`). Only a source whose try holds is kept ({@link aiAutomationPriceTryHolds}). */
export interface AiAutomationPriceSetRequest {
  readonly automation_id: string;
  readonly price_source: AiAutomationPriceSourceDraft | null;
  readonly email?: AiAutomationPriceEmailRef;
  readonly inputs?: AiAutomationPriceInputs;
}

export interface AiAutomationPriceSet {
  readonly kept: boolean;
  /** The try it was kept on, or refused for; absent when the source was taken away. */
  readonly tried?: AiAutomationPriceTry;
  /** The automation's price source now. */
  readonly price_source: AiAutomationPriceSource | null;
}

/** The longest an input the owner writes may be: an email's text, at most. */
export const AI_AUTOMATION_PRICE_INPUT_MAX = 20_000;

/** The inputs a try is given, read closed: each one of {@link AI_AUTOMATION_PRICE_WRITTEN_INPUTS}, as text. */
export const parseAiAutomationPriceInputs = (value: unknown): AiAutomationPriceInputs | undefined => {
  if (!isRecord(value)) return undefined;
  const inputs: Partial<Record<AiAutomationPriceInput, string>> = {};
  for (const [input, text] of Object.entries(value)) {
    if (!isAiAutomationPriceInput(input) || input === 'agreed_total' || typeof text !== 'string'
      || text.length > AI_AUTOMATION_PRICE_INPUT_MAX) {
      return undefined;
    }
    inputs[input] = text;
  }
  return inputs;
};

/** A dish's AI automation as `dishes.update` writes it, the price source kept as it is (§3.9): it is set only by
 *  `ai_automation.price_source.set`, which tries it first. A request that leaves it out keeps the stored one; one that
 *  names the stored one keeps it; one that names another, or names one where none is kept, is refused (null). */
export const aiAutomationKeepingPriceSource = <T extends { readonly sales?: { readonly price_source?: AiAutomationPriceSource } }>(
  next: T, stored: { readonly sales?: { readonly price_source?: AiAutomationPriceSource } } | undefined,
): T | null => {
  const asked = next.sales?.price_source;
  const kept = stored?.sales?.price_source;
  if (asked !== undefined) return sameAiAutomationPriceSource(asked, kept) ? next : null;
  if (kept === undefined) return next;
  return { ...next, sales: { ...(next.sales ?? {}), price_source: kept } };
};

/** Why a dish's price source was refused: it is set by trying it. */
export const AI_AUTOMATION_PRICE_SOURCE_SET_BY_TRY =
  'A price source is kept from its own form, which tries it on an email first (ai_automation.price_source.set).';
