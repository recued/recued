/** D-410 ruling 16 — THE OWNER'S OWN CHECKS (spec §3.8). Recued's record checks are what it recommends, not the only
 *  way. They compare a call with the record its vendor shows, so they need a pack that declares that record's read. A
 *  company with no such API, or one no pack covers (a firm on paper and email, a strict company whose approvals live in
 *  its own system), writes its own checks, per op, from evidence it already keeps; the gate stays the same: at the
 *  checkpoint Recued reads the evidence, the check's matches say how it must agree with the call, and Recued enforces.
 *
 *  ⛔ THE OWNER POINTS; RECUED COMPARES (§3.4, 10). A check names where its evidence is and which of its values must
 *  agree with which of the call's. Recued reads the source itself, fresh, at each call, and makes every comparison: the
 *  same value, at most, one of, within a time. A check whose matches tie nothing of the call to its source is refused
 *  when it is written: it would vouch for any call.
 *
 *  ⛔ GUARDS NO CHECK CAN DROP (§3.8). Who said it is known (an op runs on the owner's own connection); never the AI
 *  (an op's fields, never a model's words); nothing Recued made vouches (a record a run nobody watched made or changed);
 *  each piece of evidence vouches once (the host's ledger binds it to one action); read fresh.
 *
 *  Slice 9's first part: an op of an installed pack as the source (the company's own system, or its records in Data),
 *  each piece of evidence used once, and Recued's checks turned off or put a check of the owner's own in place of. A
 *  check vouches only once its test has refused the wrong calls (the next part); until then what it lets through runs
 *  on the owner's word. Spec: D-410 §3.8, §3.4 (rules 5, 9 to 12), §12 (slice 9). */

import type { ContractRowLike, ScanFn } from './contract-dispatch.js';
import { OP_TERMS, type OpRoleSource, type OpTermDeclaration, type OpTermId, type SettlesRecord } from './op-terms.js';
import { formatMinorAmount } from './payout-ledger.js';
import {
  argAtPath, asCurrencyCode, isRecuedRecordCheck, recuedRecordChecksOf, sameRoleValue, toMinorUnits, valueAtPath,
  type OpTermRefusal, type OpTermRefusalCause, type RecuedRecordCheck,
} from './op-term-checks.js';

/** Rows keyed `(ingredient_id, operation_id, check_id)`: global to the owner, as D-211's are, and kept apart from
 *  D-211's row, which every writer replaces whole (a page that knows nothing of checks would erase them). */
export const OWNER_CHECK_SCOPE = 'owner_op_check';

export const OWNER_CHECK_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const NAME_MAX = 80;
const MATCHES_MAX = 10;
const DAYS_MAX = 3650;
const DAY_MS = 86_400_000;
/** A date a little ahead of the server's clock is another machine's clock, not a date to come. */
const CLOCK_SKEW_MS = 5 * 60_000;

// ════════════════════════════════════════════════════════════════
// What a check is
// ════════════════════════════════════════════════════════════════

/** Where a check's evidence is: one of an installed pack's reads, the company's own system or its records in Data. */
export interface OwnerCheckOpSource {
  readonly kind: 'op';
  /** The ingredient whose read it is. */
  readonly ingredient_id: string;
  /** Its operation key: a read, so the check moves nothing. */
  readonly operation: string;
  /** The read's arguments, each from one of the call's, by its path (`body.reference`), as a pack's declaration names
   *  one. */
  readonly args: Readonly<Record<string, string>>;
  /** The connection it reads on, as Connections names it. Absent: the call's own, for a read of the call's own pack. */
  readonly connection?: string;
  /** Where the record is in what the read returns. */
  readonly record_at?: string;
}
/** D-410 ruling 16, part 2 — where a check's evidence is: an email from one of the people the owner names, as D-315
 *  read it into a mail fact about the call's own thing (an approval of this bill). The firm on paper and email's own
 *  approvals. */
export interface OwnerCheckMailFactSource {
  readonly kind: 'mail_fact';
  /** The fact's type: a built-in one, or the owner's own (D-315). */
  readonly type: string;
  /** Who may vouch: the addresses the owner names, their own people, each whole. */
  readonly from: readonly string[];
  /** Which thing the call is about: the type's identity variables, each from one of the call's values by its path, or
   *  a value the owner writes (`{ value }`, such as the issuer's name). */
  readonly identity: Readonly<Record<string, string | { readonly value: string }>>;
}
/** D-410 ruling 16, part 5 — where a check's evidence is: a recipe on this server that only reads, through installed
 *  packs' reads, with no AI step and none of Recued's own stores (§3.8: "a recipe that only reads and runs no AI step,
 *  its output compared"). Recued runs it as the owner's own run, every read fresh, and one of its output sections is
 *  the evidence. The company's own logic over its own systems: a remaining budget, an approval spread over two reads. */
export interface OwnerCheckRecipeSource {
  readonly kind: 'recipe';
  /** The installed recipe it runs. */
  readonly recipe_id: string;
  /** Its settings, each from one of the call's values by its path, or a value the owner writes (`{ value }`). */
  readonly config: Readonly<Record<string, string | { readonly value: string }>>;
  /** The output section whose data is the evidence, by its label. */
  readonly section: string;
  /** Where the record is in that section's data. */
  readonly record_at?: string;
  /** The recipe as the check was written for it (`hashRecipe`), stamped by the server, never the owner's to set: a
   *  recipe changed since vouches for nothing until the check is written again, which proves it again. */
  readonly recipe_hash?: string;
}

/** D-410 ruling 16, part 5c — where a check's evidence is: a colleague's yes (§3.8: "Recued asks a colleague the owner
 *  names, and their yes is the evidence. The action waits for it as it waits for an ask (§4), and their no refuses
 *  it"). The first of the people named to answer decides: a yes vouches for this one action, a no refuses it, and no
 *  answer in time refuses it, saying so. Their yes covers the call's own arguments and nothing else, so the check
 *  compares no values: they see the action itself. */
export interface OwnerCheckPersonSource {
  readonly kind: 'person';
  /** Who may answer: the addresses the owner names, each whole. Never one the action is for. */
  readonly from: readonly string[];
  /** How long an action waits for their answer, in hours: {@link OWNER_CHECK_PERSON_HOURS} when not said. */
  readonly within_hours?: number;
}

export type OwnerCheckSource = OwnerCheckOpSource | OwnerCheckMailFactSource | OwnerCheckRecipeSource | OwnerCheckPersonSource;

/** How long an action waits for a colleague's answer when the check does not say, and the longest it may: a week. */
export const OWNER_CHECK_PERSON_HOURS = 24;
export const OWNER_CHECK_PERSON_HOURS_MAX = 168;

/** D-410 ruling 16, part 5 — one of the owner's recipes a check may take its evidence from
 *  (`collection.operation.ownerCheckRecipes`): proven, as a check on it is when written, to only read, ask no AI and read
 *  none of Recued's own stores. The outputs a check may name, by their labels, and the settings it fills. */
export interface OwnerCheckRecipeOption {
  readonly recipe_id: string;
  readonly name: string;
  /** The outputs a check may name: never one whose values an AI step decides (ruling 18). */
  readonly sections: readonly string[];
  readonly settings: readonly string[];
  /** Ruling 18 — of those, the ones whose record an AI step chose: a check on one must compare one of its values with
   *  the same value of the call (`same`: its payee, its order), so the record stays tied to the call. */
  readonly selected_sections?: readonly string[];
  /** Ruling 18 — it asks Recued's AI at every run, so at every call a check on it reads it: one model call each time. */
  readonly asks_ai?: true;
}

/** How one of the source's values must agree with the call. Recued makes each comparison; none compares the call with
 *  itself, since every one reads its source. */
export type OwnerCheckMatch =
  /** The same value: an order id, a payee, a currency. */
  | { readonly kind: 'same'; readonly call: string; readonly source: string }
  /** The call's amount within what the source approved, both read as money in one currency. */
  | {
      readonly kind: 'at_most'; readonly call: string; readonly source: string;
      readonly call_unit: 'minor' | 'major'; readonly source_unit: 'minor' | 'major';
      readonly currency: { readonly call: string } | { readonly source: string } | { readonly code: string };
    }
  /** One of the values the owner lists, such as a state "approved". */
  | { readonly kind: 'one_of'; readonly source: string; readonly values: readonly (string | number | boolean)[] }
  /** A date within so many days before the call. */
  | { readonly kind: 'within_days'; readonly source: string; readonly days: number };

/** A check as the owner writes it. No source: the Recued checks it replaces are turned off, with nothing in their place. */
export interface OwnerCheckInput {
  readonly check_id: string;
  /** The owner's name for it ("Finance's approval"), which its refusals say. */
  readonly name: string;
  /** The Recued checks it stands in for. None: it only adds. */
  readonly replaces?: readonly RecuedRecordCheck[];
  readonly source?: OwnerCheckSource;
  readonly matches?: readonly OwnerCheckMatch[];
  /** Where its evidence's own id is in the record, by which each piece vouches once. */
  readonly evidence_id?: string;
  /** A source that keeps its own count (an internal API's remaining budget, compared at most) may vouch at every read,
   *  since each read is new. */
  readonly each_read?: boolean;
  /** D-410 ruling 18 — Recued's AI confirms each call this check vouches for, before a lift lets it run without asking.
   *  Not part of what the check's test proves (`ownerCheckDefinitionHash`): it can only take a pass away. */
  readonly ai_confirm?: OwnerCheckAiConfirmSetting;
  /** D-410 ruling 21 — the check of the same action to try when this one finds nothing (or cannot read its source), by
   *  its id: a fallback chain, as long as the owner likes (`ownerCheckChains`). Evidence that is there but does not
   *  vouch ends the chain; a colleague is asked last. */
  readonly fallback?: string;
}

/** D-410 ruling 18, the AI's second confirmation on a check (§3.8). Its no turns the check's pass into the owner's ask,
 *  as no answer at all does (the owner, 2026-12-05: "Ask you"); its yes adds nothing. `watch_for`: what to watch for,
 *  in the owner's words ("a request to pay a new bank account"); without them, anything unusual. */
export interface OwnerCheckAiConfirmSetting {
  readonly watch_for?: string;
}

/** At most this long, what the owner tells the AI to watch for. */
export const OWNER_CHECK_WATCH_FOR_MAX = 300;

/** What the AI's second confirmation reads: the check (its name, the owner's words), the call as the gate sees it,
 *  what the check read, and the email its run started from, which its sender wrote. */
export interface OwnerCheckAiConfirmInput {
  readonly check: { readonly check_id: string; readonly name: string; readonly watch_for?: string };
  readonly action: {
    readonly ingredient_id: string; readonly operation_id: string; readonly description?: string;
    readonly args: Readonly<Record<string, unknown>>;
  };
  readonly record?: unknown;
  readonly email?: { readonly slug: string; readonly record_id: string };
}

/** Its answer: confirmed, or not and why, in a few words for the owner's ask. */
export type OwnerCheckAiConfirmation = { readonly confirmed: true } | { readonly confirmed: false; readonly because: string };
export type OwnerCheckAiConfirm = (input: OwnerCheckAiConfirmInput) => Promise<OwnerCheckAiConfirmation>;

/** At most this long, the reason a model gives for not confirming, as the ask shows it. */
export const OWNER_CHECK_AI_BECAUSE_MAX = 200;

/** A model's answer as a confirmation: confirmed only by `"confirm": true`, exactly. Anything else is a no, with the
 *  model's reason on one line, or a reason of Recued's own when it gave none: toward caution (ruling 18). */
export const parseOwnerCheckAiConfirmation = (body: unknown): OwnerCheckAiConfirmation => {
  let value = body;
  if (typeof value === 'string') {
    const text = value.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '');
    try { value = JSON.parse(text); } catch { return { confirmed: false, because: 'its answer could not be read' }; }
  }
  if (!isRecord(value)) return { confirmed: false, because: 'its answer could not be read' };
  if (value.confirm === true) return { confirmed: true };
  const said = typeof value.because === 'string' ? value.because.replace(/\s+/gu, ' ').trim() : '';
  const because = said.length === 0 ? 'it did not confirm the call'
    : said.length > OWNER_CHECK_AI_BECAUSE_MAX ? `${said.slice(0, OWNER_CHECK_AI_BECAUSE_MAX - 1)}…` : said;
  return { confirmed: false, because };
};

/** The record a check compares within what its source read: at its `record_at`, for an op's or a recipe's. Its verdict
 *  reads it so, and the AI's second confirmation is shown exactly that. */
export const ownerCheckRecordOf = (check: Pick<OwnerCheckInput, 'source'>, read: unknown): unknown => {
  const recordAt = check.source?.kind === 'op' || check.source?.kind === 'recipe' ? check.source.record_at : undefined;
  return recordAt !== undefined && read !== undefined ? valueAtPath(read, recordAt) : read;
};

/** D-410 ruling 21 — at most this many checks in one fallback chain. */
export const OWNER_CHECK_CHAIN_MAX = 5;

/** D-410 ruling 21 — whether a check that did not vouch lets its chain try the next check: only when it found nothing,
 *  or could not read its source (or keep count of its evidence). Evidence that is there and does not vouch — it
 *  contradicts the call, another action used it, a run nobody watched made it, its sender is whom the call is for, a
 *  colleague said no — ends the chain: a suspicious call never slides on to weaker evidence. */
export const ownerCheckFallsThrough = (verdict: OwnerCheckVerdict): boolean =>
  !verdict.passed && (verdict.why === 'missing' || verdict.why === 'unreadable' || verdict.why === 'no_ledger');

const replacedKey = (check: Pick<OwnerCheckInput, 'replaces'>): string => [...(check.replaces ?? [])].sort().join(',');

/** D-410 ruling 21 — the owner's checks as fallback chains. Each check no other names as its fallback heads a chain,
 *  followed by the check it falls back to, and so on. Within a chain the checks that read are tried in the owner's
 *  order, and a colleague's yes is asked last. Every check of a chain that cannot be read as one is `broken`: a
 *  fallback that names no check of the action, a cycle, a check two others fall back to, more than one colleague,
 *  more than `OWNER_CHECK_CHAIN_MAX` checks, a check with no source in a chain of several, or checks that stand in for
 *  different ones of Recued's (a link that does not compare what the head replaced would let it through). */
export const ownerCheckChains = <T extends OwnerCheckInput>(checks: readonly T[]): {
  readonly chains: T[][]; readonly broken: string[];
} => {
  const byId = new Map(checks.map((check) => [check.check_id, check]));
  const before = new Map<string, number>();
  for (const check of checks) {
    if (check.fallback !== undefined) before.set(check.fallback, (before.get(check.fallback) ?? 0) + 1);
  }
  const chains: T[][] = [];
  const reached = new Set<string>();
  const broken = new Set<string>();
  for (const head of checks) {
    if (before.has(head.check_id)) continue;
    const links: T[] = [];
    let bad = false;
    for (let at: T | undefined = head; at !== undefined;) {
      if (reached.has(at.check_id) || links.length >= OWNER_CHECK_CHAIN_MAX) { bad = true; break; }
      reached.add(at.check_id);
      links.push(at);
      if ((before.get(at.check_id) ?? 0) > 1) bad = true;
      if (at.fallback === undefined) break;
      at = byId.get(at.fallback);
      if (at === undefined) bad = true;
    }
    const colleagues = links.filter((check) => check.source?.kind === 'person');
    if (colleagues.length > 1 || (links.length > 1 && links.some((check) => check.source === undefined))
      || links.some((check) => replacedKey(check) !== replacedKey(links[0]!))) bad = true;
    if (bad) { for (const check of links) broken.add(check.check_id); continue; }
    chains.push([...links.filter((check) => check.source?.kind !== 'person'), ...colleagues]);
  }
  // A cycle has no head: none of its checks was reached.
  for (const check of checks) if (!reached.has(check.check_id)) broken.add(check.check_id);
  return { chains, broken: [...broken].sort() };
};

/** D-410 ruling 21 — why the owner's checks, as they would be written, do not form chains, in the owner's words. */
export const ownerCheckChainProblems = (checks: readonly OwnerCheckInput[]): string[] => {
  const byId = new Map(checks.map((check) => [check.check_id, check]));
  const problems = new Set<string>();
  const named = (check_id: string): string => `"${byId.get(check_id)?.name ?? check_id}"`;
  const before = new Map<string, string[]>();
  for (const check of checks) {
    if (check.fallback === undefined) continue;
    if (!byId.has(check.fallback)) problems.add(`${named(check.check_id)} falls back to a check this action does not have.`);
    before.set(check.fallback, [...(before.get(check.fallback) ?? []), check.check_id]);
  }
  for (const [check_id, from] of before) {
    if (from.length > 1) problems.add(`${named(check_id)} can be the fallback of one check only: ${from.map(named).join(' and ')} both name it.`);
  }
  const { chains, broken } = ownerCheckChains(checks);
  for (const check_id of broken) {
    const check = byId.get(check_id)!;
    if (check.source === undefined && (check.fallback !== undefined || before.has(check_id))) {
      problems.add(`${named(check_id)} reads nothing, so it can be in no chain.`);
    }
  }
  if (broken.length > 0 && problems.size === 0) {
    const inCycle = checks.some((check) => broken.includes(check.check_id) && check.fallback !== undefined
      && broken.includes(check.fallback));
    // Read each chain from its head again, for what made it break.
    for (const head of checks.filter((check) => !before.has(check.check_id) && broken.includes(check.check_id))) {
      const links: OwnerCheckInput[] = [];
      for (let at: OwnerCheckInput | undefined = head; at !== undefined && links.length <= OWNER_CHECK_CHAIN_MAX;) {
        if (links.includes(at)) break;
        links.push(at);
        at = at.fallback !== undefined ? byId.get(at.fallback) : undefined;
      }
      if (links.length > OWNER_CHECK_CHAIN_MAX) problems.add(`A chain is at most ${OWNER_CHECK_CHAIN_MAX} checks.`);
      if (links.filter((check) => check.source?.kind === 'person').length > 1) {
        problems.add('A chain asks at most one colleague: name several people in that one check instead.');
      }
      if (links.some((check) => replacedKey(check) !== replacedKey(links[0]!))) {
        problems.add('Every check in a chain stands in for the same of Recued\'s checks, or one that does not would let '
          + 'through what it does not compare.');
      }
    }
    if (problems.size === 0 && (inCycle || chains.length === 0)) problems.add('Its fallbacks come back around to it.');
    if (problems.size === 0) problems.add('Its fallbacks do not form a chain Recued can read.');
  }
  return [...problems];
};

/** Why a check's AI confirmation cannot be kept as written, in the owner's words. */
const aiConfirmProblems = (value: unknown, source: unknown): string[] => {
  if (value === undefined) return [];
  if (!isRecord(value) || Object.keys(value).some((key) => key !== 'watch_for')) {
    return ['Its AI confirmation says only what to watch for.'];
  }
  if (source === undefined) return ['A check with no source vouches for nothing, so its AI has nothing to confirm.'];
  const words = value.watch_for;
  if (words !== undefined && (typeof words !== 'string' || words.trim().length === 0 || words.length > OWNER_CHECK_WATCH_FOR_MAX)) {
    return [`What its AI watches for is up to ${OWNER_CHECK_WATCH_FOR_MAX} characters.`];
  }
  return [];
};

/** A check as its row keeps it: with its op, the terms it was written for, and what the owner was told. */
export interface OwnerCheck extends OwnerCheckInput {
  readonly ingredient_id: string;
  readonly operation_id: string;
  /** The op's terms as the gate read them when the check was written (`opLiftTermsHash`). What it replaces holds only
   *  while they are the same: a pack update brings Recued's checks back until the owner looks again. */
  readonly terms_hash: string;
  /** The warning the owner confirmed, when it replaces or turns off one of Recued's checks. */
  readonly words?: string;
  readonly written_at?: number;
}

// ════════════════════════════════════════════════════════════════
// Written: what the owner may write, and what they are told
// ════════════════════════════════════════════════════════════════

/** Which of Recued's record checks an op's terms make on every call. */
export const recuedRecordChecksOfTerms = (terms: readonly OpTermDeclaration[] | undefined): readonly RecuedRecordCheck[] => {
  const all = new Set((terms ?? []).flatMap((declaration) => recuedRecordChecksOf(declaration)));
  return (['payee', 'amount', 'twice', 'conditions', 'case'] as const).filter((check) => all.has(check));
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isPath = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 200;
const isUnit = (value: unknown): value is 'minor' | 'major' => value === 'minor' || value === 'major';

const matchProblems = (match: unknown, at: string): string[] => {
  if (!isRecord(match)) return [`${at} is not a match.`];
  switch (match.kind) {
    case 'same':
      return [
        ...(isPath(match.call) ? [] : [`${at} names no call value.`]),
        ...(isPath(match.source) ? [] : [`${at} names no value of its source.`]),
      ];
    case 'at_most': {
      const currency = match.currency;
      const currencyOk = isRecord(currency) && (
        (Object.keys(currency).length === 1 && isPath(currency.call))
        || (Object.keys(currency).length === 1 && isPath(currency.source))
        || (Object.keys(currency).length === 1 && asCurrencyCode(currency.code) !== undefined));
      return [
        ...(isPath(match.call) ? [] : [`${at} names no call amount.`]),
        ...(isPath(match.source) ? [] : [`${at} names no amount of its source.`]),
        ...(isUnit(match.call_unit) && isUnit(match.source_unit) ? [] : [`${at} says each amount's unit, minor or major.`]),
        ...(currencyOk ? [] : [`${at} says which currency: the call's, the source's, or a code such as USD.`]),
      ];
    }
    case 'one_of':
      return [
        ...(isPath(match.source) ? [] : [`${at} names no value of its source.`]),
        ...(Array.isArray(match.values) && match.values.length > 0 && match.values.length <= 20
          && match.values.every((value) => (typeof value === 'string' && value.length > 0) || typeof value === 'number'
            || typeof value === 'boolean') ? [] : [`${at} lists the values it may be.`]),
      ];
    case 'within_days':
      return [
        ...(isPath(match.source) ? [] : [`${at} names no date of its source.`]),
        ...(Number.isSafeInteger(match.days) && (match.days as number) > 0 && (match.days as number) <= DAYS_MAX
          ? [] : [`${at} says within how many days, 1 to ${DAYS_MAX}.`]),
      ];
    default:
      return [`${at} is not a kind of match Recued makes: same, at most, one of or within days.`];
  }
};

const isAddress = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value.trim());

/** What is wrong with a recipe source's shape, in the owner's words. What the recipe does (it only reads, asks no AI,
 *  reads none of Recued's own stores) is the server's to prove, which holds the recipe. */
const recipeSourceProblems = (source: Record<string, unknown>): string[] => {
  const problems: string[] = [];
  if (typeof source.recipe_id !== 'string' || source.recipe_id.trim().length === 0 || source.recipe_id.length > 200) {
    problems.push('Its source names the recipe it runs.');
  }
  const config = source.config;
  if (!isRecord(config) || Object.keys(config).length > 40 || !Object.entries(config).every(([setting, value]) =>
    setting.length > 0 && (isPath(value) || (isRecord(value) && Object.keys(value).length === 1
      && typeof value.value === 'string' && value.value.length <= 500)))) {
    problems.push('Its recipe\'s settings each take one of the call\'s values, by its path, or a value you write.');
  }
  if (typeof source.section !== 'string' || source.section.trim().length === 0 || source.section.length > 200) {
    problems.push('Its source names the recipe\'s output that is the evidence, by its label.');
  }
  if (source.record_at !== undefined && !isPath(source.record_at)) problems.push('Where its record is, is a path.');
  if (source.recipe_hash !== undefined && (typeof source.recipe_hash !== 'string' || source.recipe_hash.length === 0)) {
    problems.push('Its recipe\'s stamp is Recued\'s.');
  }
  const known = new Set(['kind', 'recipe_id', 'config', 'section', 'record_at', 'recipe_hash']);
  if (Object.keys(source).some((key) => !known.has(key))) problems.push('Its source says something Recued does not read.');
  return problems;
};

/** What is wrong with a mail fact source, in the owner's words. */
const mailFactSourceProblems = (source: Record<string, unknown>): string[] => {
  const problems: string[] = [];
  if (typeof source.type !== 'string' || source.type.trim().length === 0 || source.type.length > 80) {
    problems.push('Its source names the kind of mail fact it reads.');
  }
  const from = source.from;
  if (!Array.isArray(from) || from.length === 0 || from.length > 20 || !from.every(isAddress)
    || new Set(from.map((address) => String(address).trim().toLowerCase())).size !== from.length) {
    problems.push('Its source names who may vouch: 1 to 20 email addresses, each whole, each once.');
  }
  const identity = source.identity;
  if (!isRecord(identity) || Object.keys(identity).length === 0 || !Object.entries(identity).every(([variable, value]) =>
    variable.length > 0 && (isPath(value) || (isRecord(value) && Object.keys(value).length === 1
      && typeof value.value === 'string' && value.value.trim().length > 0)))) {
    problems.push('Its source names which thing the call is about: each of its identity\'s values, from the call or written.');
  } else if (!Object.values(identity).some((value) => typeof value === 'string')) {
    problems.push('Its source finds the thing by at least one of the call\'s values, or any email would do.');
  }
  const known = new Set(['kind', 'type', 'from', 'identity']);
  if (Object.keys(source).some((key) => !known.has(key))) problems.push('Its source says something Recued does not read.');
  return problems;
};

/** What is wrong with a colleague's yes as a source, in the owner's words. */
const personSourceProblems = (source: Record<string, unknown>): string[] => {
  const problems: string[] = [];
  const from = source.from;
  if (!Array.isArray(from) || from.length === 0 || from.length > 20 || !from.every(isAddress)
    || new Set(from.map((address) => String(address).trim().toLowerCase())).size !== from.length) {
    problems.push('Its source names who may approve: 1 to 20 email addresses, each whole, each once.');
  }
  const hours = source.within_hours;
  if (hours !== undefined && !(Number.isSafeInteger(hours) && (hours as number) >= 1
    && (hours as number) <= OWNER_CHECK_PERSON_HOURS_MAX)) {
    problems.push(`It says how long an action waits for their answer: 1 to ${OWNER_CHECK_PERSON_HOURS_MAX} hours.`);
  }
  const known = new Set(['kind', 'from', 'within_hours']);
  if (Object.keys(source).some((key) => !known.has(key))) problems.push('Its source says something Recued does not read.');
  return problems;
};

/** What is wrong with a check the owner wrote for an op with these terms, in the owner's words; empty when nothing is. */
export const ownerCheckProblems = (input: unknown, terms: readonly OpTermDeclaration[] | undefined): string[] => {
  if (!isRecord(input)) return ['A check is an object.'];
  const problems: string[] = [];
  if (typeof input.check_id !== 'string' || !OWNER_CHECK_ID.test(input.check_id)) {
    problems.push('Its id is lower-case letters, digits, - and _, up to 64.');
  }
  if (typeof input.name !== 'string' || input.name.trim().length === 0 || input.name.length > NAME_MAX) {
    problems.push(`Its name is up to ${NAME_MAX} characters.`);
  }
  if ((terms ?? []).length === 0) {
    problems.push('This op declares no term, and checks of your own come first to ops that do.');
  }
  problems.push(...aiConfirmProblems(input.ai_confirm, input.source));
  // D-410 ruling 21 — its fallback: another check of the same action, by its id.
  if (input.fallback !== undefined) {
    if (typeof input.fallback !== 'string' || !OWNER_CHECK_ID.test(input.fallback)) problems.push('Its fallback names a check by its id.');
    else if (input.fallback === input.check_id) problems.push('It cannot fall back to itself.');
    else if (input.source === undefined) problems.push('A check with no source reads nothing, so it falls back to nothing.');
  }
  const has = new Set(recuedRecordChecksOfTerms(terms));
  const replaces = input.replaces;
  if (replaces !== undefined) {
    if (!Array.isArray(replaces) || !replaces.every(isRecuedRecordCheck) || new Set(replaces).size !== replaces.length) {
      problems.push('What it replaces is a list of Recued\'s checks: payee, amount, twice, conditions or case.');
    } else {
      for (const check of replaces) if (!has.has(check)) problems.push(`This op has no Recued check of its ${check} to replace.`);
    }
  }
  const source = input.source;
  if (source === undefined) {
    if (!Array.isArray(replaces) || replaces.length === 0) {
      problems.push('A check with no source only turns Recued\'s checks off, so it names which.');
    }
    if (input.matches !== undefined || input.evidence_id !== undefined || input.each_read !== undefined) {
      problems.push('A check with no source compares nothing.');
    }
    return problems;
  }
  // D-410 ruling 16, part 5c — a colleague's yes covers the whole action, once: nothing to compare, no id to name.
  if (isRecord(source) && source.kind === 'person') {
    problems.push(...personSourceProblems(source));
    if (input.matches !== undefined || input.evidence_id !== undefined || input.each_read !== undefined) {
      problems.push('A colleague\'s yes covers the whole action and vouches once: it compares no values and names no id.');
    }
    if (Object.keys(input).some((key) => !CHECK_KEYS.has(key))) problems.push('It says something Recued does not read.');
    return problems;
  }
  if (isRecord(source) && source.kind === 'mail_fact') {
    problems.push(...mailFactSourceProblems(source));
    if (input.evidence_id !== undefined || input.each_read !== undefined) {
      problems.push('An email vouches once, by its own fact: it names no id and never vouches again.');
    }
  } else if (isRecord(source) && source.kind === 'recipe') {
    problems.push(...recipeSourceProblems(source));
  } else if (!isRecord(source) || source.kind !== 'op') {
    problems.push('Its source is one of an installed pack\'s reads, a recipe that only reads, a mail fact or a colleague\'s yes.');
  } else {
    if (typeof source.ingredient_id !== 'string' || source.ingredient_id.trim().length === 0) problems.push('Its source names no pack.');
    if (typeof source.operation !== 'string' || source.operation.trim().length === 0) problems.push('Its source names no read.');
    if (!isRecord(source.args) || !Object.entries(source.args).every(([key, value]) => key.length > 0 && isPath(value))) {
      problems.push('Its source\'s arguments each take one of the call\'s values, by its path.');
    }
    if (source.connection !== undefined && !isPath(source.connection)) problems.push('Its source\'s connection is a name.');
    if (source.record_at !== undefined && !isPath(source.record_at)) problems.push('Where its record is, is a path.');
    const known = new Set(['kind', 'ingredient_id', 'operation', 'args', 'connection', 'record_at']);
    if (Object.keys(source).some((key) => !known.has(key))) problems.push('Its source says something Recued does not read.');
  }
  const matches = input.matches;
  if (!Array.isArray(matches) || matches.length === 0 || matches.length > MATCHES_MAX) {
    problems.push(`It compares 1 to ${MATCHES_MAX} of its source's values.`);
  } else {
    matches.forEach((match, index) => problems.push(...matchProblems(match, `Its match ${index + 1}`)));
    // ⛔ A check that ties nothing of the call to its source vouches for any call (rule 10's 1=1).
    if (!matches.some((match) => isRecord(match) && (match.kind === 'same' || match.kind === 'at_most'))) {
      problems.push('It compares at least one of the call\'s values with its source, or it would vouch for any call.');
    }
  }
  if (input.each_read !== undefined && typeof input.each_read !== 'boolean') problems.push('Whether it may vouch again is yes or no.');
  if (isRecord(source) && (source.kind === 'op' || source.kind === 'recipe') && input.each_read !== true
    && !isPath(input.evidence_id)) {
    problems.push('It names where its evidence\'s id is, so each piece vouches once.');
  }
  if (Object.keys(input).some((key) => !CHECK_KEYS.has(key))) problems.push('It says something Recued does not read.');
  return problems;
};

/** What a check as the owner writes it may say. */
const CHECK_KEYS: ReadonlySet<string> = new Set(['check_id', 'name', 'replaces', 'source', 'matches', 'evidence_id', 'each_read',
  'ai_confirm', 'fallback']);

const NOUNS: Partial<Record<OpTermId, { readonly who: string; readonly act: string; readonly over: string; readonly twice: string }>> = {
  pay_out: { who: 'payee', act: 'pay a new account', over: 'pay more than is due', twice: 'pay a bill twice' },
  refund: { who: 'customer', act: 'refund someone who did not pay', over: 'refund more than was paid',
    twice: 'refund a charge twice' },
};
const nounsOf = (terms: readonly OpTermDeclaration[] | undefined): NonNullable<(typeof NOUNS)[OpTermId]> =>
  (terms ?? []).map((declaration) => NOUNS[declaration.term]).find((nouns) => nouns !== undefined)
    ?? { who: 'counterparty', act: 'act for someone new', over: 'act for more than is due', twice: 'act on a record twice' };
const recordOf = (terms: readonly OpTermDeclaration[] | undefined): string =>
  (terms ?? []).map((declaration) => declaration.settles?.record).find((record) => record !== undefined) ?? 'record';

/** What each of Recued's checks compares, in the owner's words. */
const CHECK_NAMES: Readonly<Record<RecuedRecordCheck, (who: string) => string>> = {
  payee: (who) => `the ${who}`,
  amount: () => 'the amount',
  twice: () => 'paying twice',
  conditions: () => 'the pack\'s own conditions',
  case: () => 'the case\'s sender',
};

const listed = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** The warning a check that replaces or turns off one of Recued's checks is written past: what it no longer compares,
 *  and what that opens (§3.4, 9; §3.8). Undefined for a check that only adds, which needs none. */
export const ownerCheckWarning = (input: {
  readonly check: OwnerCheckInput; readonly terms: readonly OpTermDeclaration[] | undefined;
}): string | undefined => {
  const replaces = input.check.replaces ?? [];
  if (replaces.length === 0) return undefined;
  const nouns = nounsOf(input.terms);
  const record = recordOf(input.terms);
  const matches = input.check.matches ?? [];
  const sourceOf = (declaration: OpTermDeclaration, piece: 'counterparty' | 'amount'): string[] => (piece === 'counterparty'
    ? (declaration.counterparty?.from ?? []) : declaration.measure?.amount !== undefined ? [declaration.measure.amount] : [])
    .flatMap((source) => ('arg' in source ? [source.arg] : []));
  const payeePaths = new Set((input.terms ?? []).flatMap((declaration) => sourceOf(declaration, 'counterparty')));
  const amountPaths = new Set((input.terms ?? []).flatMap((declaration) => sourceOf(declaration, 'amount')));
  const compares = (paths: ReadonlySet<string>, kinds: readonly string[]): boolean =>
    input.check.source !== undefined && matches.some((match) => kinds.includes(match.kind) && 'call' in match && paths.has(match.call));
  const opens: Record<RecuedRecordCheck, () => string | undefined> = {
    payee: () => compares(payeePaths, ['same']) ? undefined
      : `It does not compare the ${nouns.who}: a stranger's email could have it ${nouns.act}.`,
    amount: () => compares(amountPaths, ['same', 'at_most']) ? undefined
      : `It does not compare the amount: a stranger's email could have it ${nouns.over}.`,
    twice: () => input.check.source !== undefined && input.check.each_read !== true ? undefined
      : `Nothing stops a second one: it could ${nouns.twice}.`,
    conditions: () => `The pack's own conditions no longer apply, such as a ${record} the vendor has not authorised.`,
    case: () => `It does not compare the case's sender: a stranger's email could have it act on someone else's ${record}.`,
  };
  const names = listed(replaces.map((check) => CHECK_NAMES[check](nouns.who)));
  // D-410 ruling 16, part 5c — a colleague sees the action itself, so nothing goes uncompared by a stranger's email:
  // what opens is whatever they approve (§18, 4: "a colleague who approves a forged invoice opens it").
  if (input.check.source?.kind === 'person') {
    return [`Your check "${input.check.name}" stands in for Recued's check of ${names}. Recued no longer compares them`
      + ` itself: what your colleague approves runs, so a colleague who approves a forged ${record} opens it.`,
    'What it lets through runs on your word until it is tested.'].join(' ');
  }
  const what = replaces.map((check) => opens[check]()).filter((line): line is string => line !== undefined);
  if (input.check.source === undefined) {
    return [`Recued no longer checks ${names} for this op. A call that check would have refused goes on to the op's other`
      + ' settings, on your word, so its lift or its cell may let it run without asking.', ...what].join(' ');
  }
  return [`Your check "${input.check.name}" stands in for Recued's check of ${names}.`, ...what,
    'What it lets through runs on your word until its test has refused the wrong calls.'].join(' ');
};

// ════════════════════════════════════════════════════════════════
// Read: a row as the gate takes it
// ════════════════════════════════════════════════════════════════

const isMatch = (value: unknown): value is OwnerCheckMatch => matchProblems(value, 'it').length === 0;

/** A row's check, or undefined when it cannot be read as one: such a row refuses every call of its op until the owner
 *  fixes it (a check nobody can read vouches for nothing, and might have refused). */
export const ownerCheckOfRow = (row: ContractRowLike): OwnerCheck | undefined => {
  const [ingredient_id, operation_id, check_id] = row.segments;
  const value = row.value;
  if (ingredient_id === undefined || operation_id === undefined || check_id === undefined) return undefined;
  if (typeof value.name !== 'string' || typeof value.terms_hash !== 'string' || value.terms_hash.length === 0) return undefined;
  const replaces = value.replaces;
  if (replaces !== undefined && (!Array.isArray(replaces) || !replaces.every(isRecuedRecordCheck))) return undefined;
  const source = value.source;
  const opSource = isRecord(source) && source.kind === 'op';
  const mailSource = isRecord(source) && source.kind === 'mail_fact';
  const recipeSource = isRecord(source) && source.kind === 'recipe';
  const personSource = isRecord(source) && source.kind === 'person';
  if (source !== undefined && !(opSource && typeof source.ingredient_id === 'string'
    && typeof source.operation === 'string' && isRecord(source.args)
    && Object.values(source.args).every((path) => typeof path === 'string')
    && (source.connection === undefined || typeof source.connection === 'string')
    && (source.record_at === undefined || typeof source.record_at === 'string'))
    && !(mailSource && mailFactSourceProblems(source).length === 0)
    && !(recipeSource && recipeSourceProblems(source).length === 0)
    && !(personSource && personSourceProblems(source).length === 0)) return undefined;
  const matches = value.matches;
  if (matches !== undefined && (!Array.isArray(matches) || !matches.every(isMatch))) return undefined;
  // A colleague's yes compares nothing and vouches once; every other source compares at least one value.
  if (personSource && (matches !== undefined || value.evidence_id !== undefined || value.each_read !== undefined)) return undefined;
  if (source !== undefined && !personSource && (!Array.isArray(matches) || matches.length === 0)) return undefined;
  if (source === undefined && (!Array.isArray(replaces) || replaces.length === 0)) return undefined;
  if (value.evidence_id !== undefined && typeof value.evidence_id !== 'string') return undefined;
  if (opSource && value.each_read !== true && typeof value.evidence_id !== 'string') return undefined;
  // D-410 ruling 18 — a confirmation that cannot be read makes the whole check unreadable: it refuses, never vouches.
  const aiConfirm = value.ai_confirm;
  if (aiConfirm !== undefined && (source === undefined || aiConfirmProblems(aiConfirm, source).length > 0)) return undefined;
  // D-410 ruling 21 — a fallback that is not a check's id makes the check unreadable: it refuses, never vouches.
  if (value.fallback !== undefined && (typeof value.fallback !== 'string' || !OWNER_CHECK_ID.test(value.fallback)
    || value.fallback === check_id)) return undefined;
  return {
    ingredient_id, operation_id, check_id, name: value.name, terms_hash: value.terms_hash,
    ...(replaces !== undefined ? { replaces: replaces as RecuedRecordCheck[] } : {}),
    ...(source !== undefined ? { source: source as unknown as OwnerCheckSource } : {}),
    ...(matches !== undefined ? { matches: matches as OwnerCheckMatch[] } : {}),
    ...(typeof value.evidence_id === 'string' ? { evidence_id: value.evidence_id } : {}),
    ...(value.each_read === true ? { each_read: true } : {}),
    ...(isRecord(aiConfirm) ? { ai_confirm: typeof aiConfirm.watch_for === 'string' ? { watch_for: aiConfirm.watch_for } : {} } : {}),
    ...(typeof value.fallback === 'string' ? { fallback: value.fallback } : {}),
    ...(typeof value.words === 'string' ? { words: value.words } : {}),
  };
};

/** Every check the owner wrote for an op, and the ids of rows that cannot be read as one. */
export const readOwnerChecks = (args: {
  readonly scan?: ScanFn; readonly ingredient_id: string; readonly operation_id: string;
}): { readonly checks: readonly OwnerCheck[]; readonly unreadable: readonly string[] } => {
  if (args.scan === undefined) return { checks: [], unreadable: [] };
  const checks: OwnerCheck[] = [];
  const unreadable: string[] = [];
  for (const row of args.scan(OWNER_CHECK_SCOPE, [args.ingredient_id, args.operation_id])) {
    if (row.segments.length !== 3 || row.segments[0] !== args.ingredient_id || row.segments[1] !== args.operation_id) continue;
    const check = ownerCheckOfRow(row);
    if (check === undefined) unreadable.push(row.segments[2] ?? '');
    else checks.push(check);
  }
  return { checks: checks.sort((a, b) => a.check_id.localeCompare(b.check_id)), unreadable };
};

// ════════════════════════════════════════════════════════════════
// At the gate: does the evidence vouch for the call?
// ════════════════════════════════════════════════════════════════

/** What the check's source read returned, as the gate's own reads say it. */
export type OwnerCheckRead = { readonly found: true; readonly record: unknown } | { readonly found: false } | { readonly unreadable: string };

export type OwnerCheckVerdict =
  | { readonly passed: true; readonly evidence_id?: string }
  | {
      readonly passed: false;
      readonly why: 'unreadable' | 'missing' | 'mismatch' | 'no_evidence_id' | 'used' | 'made_by_run' | 'no_ledger' | 'cannot'
        | 'declined' | 'expired' | 'cannot_ask' | 'withdrawn';
      readonly says: string;
      readonly fix: string;
    };

const asTime = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value;
  if (typeof value !== 'string' || value.trim().length === 0) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

/** Why one match fails, in words that name the fields it compared and never a value (the caller may be a model). */
const matchFails = (
  match: OwnerCheckMatch, args: Readonly<Record<string, unknown>>, record: unknown, now: number,
): string | undefined => {
  switch (match.kind) {
    case 'same': {
      const theirs = valueAtPath(record, match.source);
      const ours = argAtPath(args, match.call);
      return theirs !== undefined && ours !== undefined && sameRoleValue(ours, theirs) ? undefined
        : `its "${match.source}" is not the call's "${match.call}"`;
    }
    case 'at_most': {
      const code = 'code' in match.currency ? asCurrencyCode(match.currency.code)
        : 'call' in match.currency ? asCurrencyCode(argAtPath(args, match.currency.call))
          : asCurrencyCode(valueAtPath(record, match.currency.source));
      if (code === undefined) return 'the currency to compare the amounts in cannot be read';
      const ours = toMinorUnits(argAtPath(args, match.call), match.call_unit, code);
      const theirs = toMinorUnits(valueAtPath(record, match.source), match.source_unit, code);
      if (ours === undefined || theirs === undefined) return `the call's "${match.call}" or its "${match.source}" is not an amount`;
      return ours <= theirs ? undefined : `the call's "${match.call}" is more than its "${match.source}"`;
    }
    case 'one_of': {
      const theirs = valueAtPath(record, match.source);
      return theirs !== undefined && match.values.some((value) => sameRoleValue(theirs, value)) ? undefined
        : `its "${match.source}" is not ${listed(match.values.map((value) => String(value))).replace(/ and ([^,]*)$/, ' or $1')}`;
    }
    case 'within_days': {
      const at = asTime(valueAtPath(record, match.source));
      if (at === undefined) return `its "${match.source}" is not a date`;
      return at <= now + CLOCK_SKEW_MS && now - at <= match.days * DAY_MS ? undefined
        : `its "${match.source}" is not within the last ${match.days} days`;
    }
  }
};

/** Does the check's evidence vouch for this call? Every match must hold, and a check that vouches once must find its
 *  evidence's id. The words name the check and the fields, never a value. */
export const ownerCheckVerdict = (input: {
  readonly check: OwnerCheck; readonly args: Readonly<Record<string, unknown>>; readonly read: OwnerCheckRead; readonly now: number;
  /** The piece's own id, when its source gives one (a mail fact's), in place of a path into the record. */
  readonly evidence_id?: string;
}): OwnerCheckVerdict => {
  const { check, read } = input;
  const name = check.name;
  if ('unreadable' in read) {
    return { passed: false, why: 'unreadable', says: `Recued could not read what "${name}" checks: ${read.unreadable}.`,
      fix: `Make it readable to Recued, then try again.` };
  }
  const record = read.found ? ownerCheckRecordOf(check, read.record) : undefined;
  if (record === undefined || record === null) {
    return { passed: false, why: 'missing', says: `Nothing vouches for this call: "${name}" found none for it.`,
      fix: `Get "${name}" for this call, then try again.` };
  }
  for (const match of check.matches ?? []) {
    const fails = matchFails(match, input.args, record, input.now);
    if (fails !== undefined) {
      return { passed: false, why: 'mismatch', says: `"${name}" does not vouch for this call: ${fails}.`,
        fix: `Correct the call, or get "${name}" that covers it, then try again.` };
    }
  }
  if (check.each_read === true) return { passed: true };
  if (input.evidence_id !== undefined) return { passed: true, evidence_id: input.evidence_id };
  const id = check.evidence_id === undefined ? undefined : valueAtPath(record, check.evidence_id);
  if ((typeof id !== 'string' || id.length === 0) && (typeof id !== 'number' || !Number.isFinite(id))) {
    return { passed: false, why: 'no_evidence_id', says: `"${name}" read nothing it can vouch with only once.`,
      fix: `Point it at its evidence's id, on the op's page, then try again.` };
  }
  return { passed: true, evidence_id: String(id) };
};

/** A refusal for evidence another action has used already: each piece vouches once (§3.8). */
export const ownerCheckUsedVerdict = (check: Pick<OwnerCheck, 'name'>): Extract<OwnerCheckVerdict, { passed: false }> => ({
  passed: false, why: 'used', says: `"${check.name}" has vouched for another action already: each piece of it vouches once.`,
  fix: `Get "${check.name}" for this call, then try again.`,
});

/** A refusal for evidence a run nobody watched made or changed: nothing Recued made vouches, so an automation cannot
 *  write its own approval (§3.8; §3.4, 12). */
export const ownerCheckMadeByRunVerdict = (check: Pick<OwnerCheck, 'name'>): Extract<OwnerCheckVerdict, { passed: false }> => ({
  passed: false, why: 'made_by_run', says: `"${check.name}" read a record a run nobody watched made or changed, and nothing Recued made vouches.`,
  fix: `Have a person give "${check.name}" for this call, then try again.`,
});

/** A refusal for a check that vouches once where Recued keeps no ledger of the evidence used: it cannot keep its word. */
export const ownerCheckNoLedgerVerdict = (check: Pick<OwnerCheck, 'name'>): Extract<OwnerCheckVerdict, { passed: false }> => ({
  passed: false, why: 'no_ledger', says: `Recued keeps no record here of what "${check.name}" vouched for, so it cannot vouch only once.`,
  fix: 'Run it on your server, where Recued keeps that record.',
});

/** A refusal for evidence its source says cannot vouch, whatever it says (§3.8): an email whose sender was not
 *  authenticated, one from the owner's own mailbox or from the one the action is for, a value the AI read. */
export const ownerCheckCannotVerdict = (
  check: Pick<OwnerCheck, 'name'>, cannot: string,
): Extract<OwnerCheckVerdict, { passed: false }> => ({
  passed: false, why: 'cannot', says: `"${check.name}" found one, but ${cannot}, so it vouches for nothing.`,
  fix: `Get "${check.name}" for this call from one of the people it names, then try again.`,
});

/** D-410 ruling 16, part 5c — a refusal for an action the colleague asked said no to: their no refuses it (§3.8). The
 *  words name the check, never the colleague: the caller may be a model, and the owner's log names who answered. */
export const ownerCheckPersonDeclinedVerdict = (check: Pick<OwnerCheck, 'name'>): Extract<OwnerCheckVerdict, { passed: false }> => ({
  passed: false, why: 'declined', says: `"${check.name}" was not given: the colleague asked said no to this action.`,
  fix: 'Change what it does, or run it again to ask again.',
});

/** D-410 ruling 16, part 5c — a refusal for an action nobody answered in time: it did not run, and says so. */
export const ownerCheckPersonExpiredVerdict = (
  check: Pick<OwnerCheck, 'name'>, hours: number,
): Extract<OwnerCheckVerdict, { passed: false }> => ({
  passed: false, why: 'expired', says: `"${check.name}" got no answer within ${hours} hours, so this action did not run.`,
  fix: 'Run it again to ask again.',
});

/** D-410 ruling 16, part 5c-3 — a refusal for an action the owner stopped waiting on (Approvals' Cancel): it did not
 *  run, and says so. The owner never answers in the colleague's place; stopping the wait only refuses. */
export const ownerCheckPersonWithdrawnVerdict = (check: Pick<OwnerCheck, 'name'>): Extract<OwnerCheckVerdict, { passed: false }> => ({
  passed: false, why: 'withdrawn', says: `"${check.name}" was not given: you stopped waiting for it, so this action did not run.`,
  fix: 'Run it again to ask again.',
});

/** D-410 ruling 16, part 5c — a refusal for a call Recued cannot hold for a colleague's answer: neither a run of a
 *  recipe nor (ruling 22) a call of the owner's own conversations, which wait under their hold's id; or a server that
 *  asks nobody. It cannot run without their yes, so it does not run. */
export const ownerCheckPersonCannotAskVerdict = (check: Pick<OwnerCheck, 'name'>): Extract<OwnerCheckVerdict, { passed: false }> => ({
  passed: false, why: 'cannot_ask', says: `"${check.name}" waits for a colleague's yes, which Recued can wait for only in a run `
    + 'of a recipe or a call from your own conversations.',
  fix: 'Run it from a recipe or your own chat, or turn the check off on the op\'s page in its pack.',
});

/** A refusal for a row that cannot be read as a check: it refuses until the owner fixes it on the op's page. */
export const ownerCheckUnreadableRowVerdict = (check_id: string): Extract<OwnerCheckVerdict, { passed: false }> => ({
  passed: false, why: 'unreadable', says: `A check you wrote for this op ("${check_id}") cannot be read, so it vouches for nothing.`,
  fix: 'Fix or remove it on the op\'s page in its pack, then try again.',
});

/** The evidence's place in the host's ledger: one source, read on one connection. */
export const ownerCheckSourceKey = (source: OwnerCheckSource, connection: string): string =>
  source.kind === 'mail_fact' ? `mail_fact:${source.type}`
    : source.kind === 'recipe' ? `recipe:${source.recipe_id}#${source.section}`
      // A colleague's yes is its own ask, whose id no other ask shares.
      : source.kind === 'person' ? 'person'
        : `${source.ingredient_id}.${source.operation}@${connection}`;

/** What a check read, as a refusal names it: a pack's read by its op, a mail fact by its type. */
export const ownerCheckReadName = (check: Pick<OwnerCheck, 'source' | 'ingredient_id' | 'operation_id'>): string =>
  check.source === undefined ? `${check.ingredient_id}.${check.operation_id}`
    : check.source.kind === 'mail_fact' ? `mail_fact:${check.source.type}`
      : check.source.kind === 'recipe' ? `recipe:${check.source.recipe_id}`
        : check.source.kind === 'person' ? 'person'
          : `${check.source.ingredient_id}.${check.source.operation}`;

/** A check's refusal, as the gate refuses a call its record contradicts (§3.4, 11 and 12): the call's record when its
 *  terms name one, and the read the check waited on. */
export const ownerCheckRefusal = (input: {
  readonly check: OwnerCheck;
  readonly verdict: Extract<OwnerCheckVerdict, { passed: false }>;
  readonly terms: readonly OpTermDeclaration[] | undefined;
  readonly record_id?: string;
}): OpTermRefusal => {
  const declaration = input.terms?.[0];
  const kind: SettlesRecord = (input.terms ?? []).map((term) => term.settles?.record).find((record) => record !== undefined) ?? 'request';
  const read_op = ownerCheckReadName(input.check);
  return {
    cause: 'owner_check', term: declaration?.term ?? 'change_record',
    record: { kind, read_op, ...(input.record_id !== undefined ? { id: input.record_id } : {}) },
    words: input.verdict.says, fix: input.verdict.fix,
  };
};

// ════════════════════════════════════════════════════════════════
// What the audit keeps, and the host's ledger
// ════════════════════════════════════════════════════════════════

/** D-410 ruling 16 — what the owner's checks did for one call, on its audit row (§8): the Recued checks it was passed
 *  over for, and each of the owner's checks that ran. It runs on the owner's word when a Recued check was passed over
 *  with no tested check of the owner's in its place, or a check of the owner's not yet tested let it through. */
export interface GatewayOwnerChecksAudit {
  readonly passed_over?: readonly { readonly check: RecuedRecordCheck; readonly cause: OpTermRefusalCause }[];
  /** Each that ran: whether it vouched, with what, and whether its test stood (part 3), so it vouched as evidence. */
  readonly ran?: readonly {
    readonly check_id: string; readonly passed: boolean; readonly evidence_id?: string; readonly tested?: true;
    /** D-410 ruling 22, step 3a — its name and the kind of its evidence, as the gate read them, for the Automation
     *  pages' history. */
    readonly name?: string;
    readonly kind?: 'op' | 'mail_fact' | 'recipe' | 'person';
  }[];
  readonly on_owner_word?: true;
}

/** D-410 ruling 16, part 2 — one piece of evidence a source that is not a pack's read holds for a call: its own id, the
 *  values the check's matches read, and why it cannot vouch whatever it says, if it cannot. */
export interface OwnerCheckPiece {
  /** Its own id (a mail fact's). Absent: the check's `evidence_id` path into the record names it, or, for a check that
   *  may vouch at every read, nothing does (part 5's recipe). */
  readonly evidence_id?: string;
  readonly record: Readonly<Record<string, unknown>>;
  readonly cannot?: string;
}

/** What the host read for such a source: its pieces for this call, newest first, or why it could not read them. */
export type OwnerCheckSourceRead = { readonly unreadable: string } | { readonly pieces: readonly OwnerCheckPiece[] };

/** D-410 ruling 16, part 2 — the host's reader of a check's evidence that is not a pack's read: mail facts, and (part
 *  5) a recipe's output. The gate tells it the call's counterparty (nobody vouches for an action toward themselves)
 *  and the values the check compares (a value the AI read never vouches). */
export type OwnerCheckSourceReader = (input: {
  readonly source: Exclude<OwnerCheckSource, OwnerCheckOpSource | OwnerCheckPersonSource>;
  readonly args: Readonly<Record<string, unknown>>;
  readonly counterparty: readonly string[];
  readonly compares: readonly string[];
}) => Promise<OwnerCheckSourceRead>;

/** The variables a check compares, by the first segment of each path into its record (`approved` of
 *  `approved.amount`), and those that name its thing: a value the AI read in any of them never vouches. */
export const ownerCheckCompares = (check: Pick<OwnerCheck, 'matches' | 'source'>): readonly string[] => [...new Set([
  ...(check.matches ?? []).flatMap((match) => [match.source,
    ...(match.kind === 'at_most' && 'source' in match.currency ? [match.currency.source] : [])]),
  ...(check.source?.kind === 'mail_fact' ? Object.keys(check.source.identity) : []),
].map((path) => path.split('.')[0]!))];

/** D-410 ruling 16 — the host's ledger of the evidence each action used, so each piece vouches once (§3.8). The gate
 *  asks before asking the owner (one used already is refused then), and binds it just before the action runs, after
 *  any ask: a call held for the owner's yes has used nothing yet. */
export interface OwnerCheckEvidenceHooks {
  /** Has an action other than this one used this piece of evidence? */
  usedByAnother(input: { readonly source: string; readonly evidence_id: string; readonly action: string }): boolean;
  /** Bind it to this action, just before it runs: true when it is this action's now (it was not used, or this action
   *  used it, as a run's step tried again does), false when another action took it first. */
  claim(input: {
    readonly source: string; readonly evidence_id: string; readonly action: string;
    readonly ingredient_id: string; readonly operation_id: string; readonly check_id: string;
  }): boolean;
}

// ════════════════════════════════════════════════════════════════
// Part 5c: a colleague's yes
// ════════════════════════════════════════════════════════════════

/** D-410 ruling 16, part 5c — a call the gate holds for a colleague's yes, as it tells the host: which check, who may
 *  answer, how long it waits, and the action the answer is for. The host records the ask; the run waits as for a
 *  peer's answer (D-234 `awaiting_peer`), which the owner cannot give, only cancel or wait on. */
export interface OwnerCheckPersonHold {
  readonly ingredient_id: string;
  readonly operation_id: string;
  readonly connection_name: string;
  readonly check_id: string;
  /** The check's name ("Finance's approval"), which the ask and its refusal say. */
  readonly name: string;
  readonly from: readonly string[];
  readonly within_hours: number;
  /** The action: its run, step, op and arguments (their hash). A yes covers it and nothing else. */
  readonly action: string;
  /** Whom the action is for (its counterparty, read from the call): none of them may answer for it. */
  readonly counterparty: readonly string[];
  /** Part 5c-2 — the action in words, as the colleague is asked about it (`ownerCheckPersonActionRows`). */
  readonly details: readonly OwnerCheckPersonActionRow[];
}

export interface OwnerCheckPersonActionRow { readonly label: string; readonly value: string }

const ACTION_ROW_MAX = 200;
const clipped = (text: string): string => (text.length <= ACTION_ROW_MAX ? text : `${text.slice(0, ACTION_ROW_MAX - 1)}…`);
const roleValues = (sources: readonly OpRoleSource[] | undefined, args: Readonly<Record<string, unknown>>): string[] =>
  (sources ?? []).flatMap((source) => ('arg' in source ? [argAtPath(args, source.arg)] : []))
    .flatMap((value) => (typeof value === 'string' || typeof value === 'number' ? [String(value).trim()] : []))
    .filter((value) => value.length > 0);

/** D-410 ruling 16, part 5c-2 — the action a colleague is asked to approve, in words: what it does, to whom, how much,
 *  for which record, through which of the owner's packs and accounts (§3.8). ⛔ Only the values the op's own terms name
 *  are read, at the paths its pack declares for those roles: never the call's other arguments, which a colleague has no
 *  business seeing and an author never offered for review. */
export const ownerCheckPersonActionRows = (input: {
  readonly terms: readonly OpTermDeclaration[] | undefined;
  readonly args: Readonly<Record<string, unknown>>;
  /** The pack's name, and the op's key in it. */
  readonly pack: string;
  readonly operation: string;
  /** The owner's account it acts on, as Connections names it. */
  readonly connection: string;
}): OwnerCheckPersonActionRow[] => {
  const terms = input.terms ?? [];
  const rows: OwnerCheckPersonActionRow[] = [];
  const add = (label: string, value: string | undefined): void => {
    if (value === undefined || value.trim().length === 0) return;
    const row = { label, value: clipped(value.trim()) };
    if (!rows.some((kept) => kept.label === row.label && kept.value === row.value)) rows.push(row);
  };
  const words = [...new Set(terms.map((declaration) => OP_TERMS[declaration.term]?.words)
    .filter((word): word is string => typeof word === 'string'))];
  add('What', `${words.length > 0 ? words.join(', ') : 'An action'}: ${input.operation}, in ${input.pack}`);
  for (const declaration of terms) {
    for (const who of roleValues(declaration.counterparty?.from, input.args)) add('To', who);
    const measure = declaration.measure;
    if (measure?.amount !== undefined && 'arg' in measure.amount) {
      const amount = argAtPath(input.args, measure.amount.arg);
      if (measure.kind === 'count') {
        add('How many', typeof amount === 'number' || typeof amount === 'string' ? String(amount) : undefined);
      } else {
        const currency = measure.currency === undefined ? undefined
          : 'code' in measure.currency ? asCurrencyCode(measure.currency.code)
            : 'arg' in measure.currency ? asCurrencyCode(argAtPath(input.args, measure.currency.arg)) : undefined;
        const minor = currency === undefined ? undefined : toMinorUnits(amount, measure.unit ?? 'minor', currency);
        add('Amount', minor === undefined || currency === undefined ? undefined : formatMinorAmount(String(minor), currency));
      }
    }
    if (declaration.settles !== undefined && 'arg' in declaration.settles.from) {
      const id = argAtPath(input.args, declaration.settles.from.arg);
      if (typeof id === 'string' || typeof id === 'number') add('For', `${declaration.settles.record} ${String(id)}`);
    }
    for (const record of roleValues(declaration.record?.from, input.args)) add('Record', record);
  }
  add('Account', input.connection);
  return rows.slice(0, 12);
};

/** D-410 ruling 16, part 5c-2 — a colleague's ask's id: the notification block's `[#ask-…]` tag carries it in the
 *  email's subject, and this prefix tells it from the owner's asks, which the colleague's never is. */
export const OWNER_CHECK_PERSON_ASK_PREFIX = 'ask-person-';
export const isOwnerCheckPersonAskId = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(OWNER_CHECK_PERSON_ASK_PREFIX) && value.length > OWNER_CHECK_PERSON_ASK_PREFIX.length;

/** D-410 ruling 16, part 5c-2 — what a colleague may answer, matched exactly from their reply (D-158's
 *  `parseEmailReply`: "do not approve" never reads as "approve"). */
export const OWNER_CHECK_PERSON_OPTIONS = [
  { id: 'approve', label: 'Approve' },
  { id: 'do_not_approve', label: 'Do not approve' },
] as const;

/** The newest answer to a check's ask for one action, as the host keeps it. */
export type OwnerCheckPersonAnswer =
  | { readonly state: 'none' }
  | { readonly state: 'pending'; readonly ask_id: string }
  | { readonly state: 'yes'; readonly ask_id: string; readonly by: string }
  | { readonly state: 'no'; readonly ask_id: string; readonly by: string }
  | { readonly state: 'expired'; readonly ask_id: string }
  /** Part 5c-3 — the owner stopped waiting (Approvals' Cancel): refused, never answered in the colleague's place. */
  | { readonly state: 'withdrawn'; readonly ask_id: string };

/** D-410 ruling 16, part 5c-3 — a run waiting for a colleague's yes, as Approvals and the run's page show it: the
 *  check, whom it asked, the action in words, and until when it waits. The owner may cancel the wait, never answer it:
 *  answering in their place would be the owner's word, not the check. */
export interface OwnerCheckPersonWait {
  readonly ask_id: string;
  readonly run_id: string;
  readonly ingredient_id: string;
  readonly operation_id: string;
  readonly check_id: string;
  /** The check's name. */
  readonly name: string;
  readonly from: readonly string[];
  readonly details: readonly OwnerCheckPersonActionRow[];
  readonly asked_at: number;
  /** When no reply refuses the action. It ends nothing once one of them wrote back (`wrote_back_at`). */
  readonly expires_at: number;
  /** 2026-12-25 — when one of them first wrote back something other than an answer: a question is no silence, so the wait
   *  has no time limit since. One of them answers, or the owner stops waiting. An automatic reply (out of office) is no
   *  word of theirs, and leaves the time limit as it was. */
  readonly wrote_back_at?: number;
  /** Whom it has been emailed to, and why the last try failed, when it did. */
  readonly delivered: readonly string[];
  readonly delivery_error?: string;
  /** Their latest reply that named no answer, while the ask is still open (2026-12-05): it had been only logged. */
  readonly unread_reply?: OwnerCheckPersonUnreadReply;
  /** D-410 ruling 22, slice 1c — when the owner last reminded them, by email. */
  readonly reminded_at?: number;
  /** D-410 ruling 22 — a call of one of the owner's own conversations, not a run's step: its conversation, by the chat
   *  session the app opens (`session_id`), when it has one. Absent for a run's step, which its run's page shows. */
  readonly conversation?: { readonly session_id?: string };
}

/** D-410 ruling 22, slice 1c — the least time between two emails of one ask to its colleagues: its first, or the owner's
 *  last reminder. Sooner, a reminder would only bury the first, unless they wrote back since (2026-12-25): then it goes on
 *  with them, at once. */
export const OWNER_CHECK_PERSON_REMIND_AFTER_MS = 3_600_000;

/** D-410 ruling 22, slice 1c — what reminding a colleague did. It never answers for them. */
export type OwnerCheckPersonRemindOutcome =
  /** Emailed again to each colleague the ask had reached (`sent`); `failed` when one could not be. */
  | { readonly reminded: true; readonly sent: number; readonly failed?: string }
  /** Too soon after its last email: it may be sent again from `next_at`. */
  | { readonly reminded: false; readonly why: 'too_soon'; readonly next_at: number }
  /** It reached nobody yet: the sweep tries again each minute. */
  | { readonly reminded: false; readonly why: 'not_emailed' }
  /** It no longer waits: answered, lapsed, or stopped. */
  | { readonly reminded: false; readonly why: 'not_open' }
  /** It could not be emailed now (the owner's mailbox): the reminder can be tried again at once. */
  | { readonly reminded: false; readonly why: 'not_sent'; readonly failed: string };

/** A colleague's reply that Recued could not read as Approve or Do not approve: who (proven, as an answer would be),
 *  when, and what it read as theirs (bounded). Kept on the ask while it is open, the latest one only. */
export interface OwnerCheckPersonUnreadReply {
  readonly by: string;
  readonly at: number;
  readonly text: string;
}

/** D-410 ruling 16, part 5c — the host's record of colleagues' answers, read by the gate at each call. Absent: a check
 *  that asks a colleague refuses, since nobody can be asked. */
export interface OwnerCheckPersonHooks {
  answer(input: {
    readonly ingredient_id: string; readonly operation_id: string; readonly connection_name: string;
    readonly check_id: string; readonly action: string;
  }): OwnerCheckPersonAnswer;
}

/** Does this address name one of these people? Each address whole, compared without case or surrounding space. */
export const isOneOfAddresses = (address: string, addresses: readonly string[]): boolean => {
  const wanted = address.trim().toLowerCase();
  return wanted.length > 0 && addresses.some((candidate) => candidate.trim().toLowerCase() === wanted);
};
