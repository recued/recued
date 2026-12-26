/**
 * D-428 §5.3.6 — index possible ledger matches before running the content expressions.
 * D-167 — Reversible PII Alias Comfort Layer (P0 substrate).
 *
 * Pure, fixture-only redaction. No Gateway wiring, no I/O. The chat-mode
 * middleware (P1) and the `pii-protect` / `pii-restore` transforms (P4) both
 * compose this substrate; nothing else here yet.
 *
 * Hard invariant — restoration must not fail. Aliasing is allowed to miss
 * (free-text mentions of unknown PII, non-Latin addresses, ambiguous
 * nicknames — all pass through raw in comfort mode); any alias the substrate
 * EMITS must restore deterministically when the same shape returns through
 * display / approval-preview / outbound-write surfaces.
 *
 * Slice 2 (collision-proofing) — the readable Word<N> alias family carries the
 * `pii.` prefix (`pii.Person1`, `pii.Phone1.gb`, `cap_pii.Org2`). A bare
 * `Person1`/`Account5`/`Id9` a user TYPES (anonymization labels, account refs)
 * is then NOT an alias surface, so restore leaves it untouched instead of
 * mapping every `Person1` to whichever real name turn-1 aliased — killing the
 * common restore-collision. The `.invalid`-bearing email composite
 * (`m<N>@d<M>.invalid`) + bare domain (`d<N>.invalid`) keep their unprefixed
 * form. See `PII_ALIAS_PREFIX`. A user can still paste any emitted surface,
 * however, so Slice 3's pre-scan reserves or escapes BOTH the readable family
 * and the `.invalid` family before a provider request.
 *
 * Spec: D-167 §Alias vocabulary, §Alias ledger, §Runtime flow.
 */

import type {
  EntityFieldPrivacy,
  LedgerKind,
  PiiAliasableData,
  PiiFieldTag,
  PiiLedgerStoreSnapshot,
  RedactionAliasEntry,
  RedactionSummary,
} from '@recued/contracts';
import { deriveCompanyNorm, isCommonSingleTokenWord, PII_LIST_SEGMENT, shouldSeedEntityValue, startsUnspacedWord } from '@recued/contracts';

import {
  checkScan, exhaustive, LedgerValues, phoneSeparator, replaceMatches, scanIndex, type Candidate, type PhoneVariant,
} from './pii-scan.js';
import {
  buildAhoCorasick,
  findAhoCorasickMatches,
  normalizeForMatch,
  type AhoCorasick,
} from './aho-corasick.js';

/**
 * D-167 Slice 2 — prefix on the readable Word<N> alias family (`name` /
 * `org` / `phone` / `address` / `url` / `external_id` / `account_id` and the
 * malformed-email `email` fallback). The base alias becomes `pii.Person1`,
 * `pii.Phone1`, `pii.Account3`, … so a bare `Person1`/`Account3` a user types is
 * no longer a restorable alias surface — collision-proofing (module doc).
 *
 * The unprefixed email composite (`m<N>@d<M>.invalid`) and bare domain
 * (`d<N>.invalid`) stay as-is. Their reserved `.invalid` TLD prevents collision
 * with a deliverable address, while the packet pre-scan handles a literal copy
 * of the alias surface itself. Generation references this constant; the restore /
 * `stripAliasSuffix` / `kindFromBase` / `isAlreadyAliased` regexes encode the
 * SAME prefix literally as `pii\.` (kept in sync by hand — the value is a fixed
 * design decision, not a tunable).
 */
const PII_ALIAS_PREFIX = 'pii.';

/* ──────────────── Ledger ──────────────── */

/**
 * One alias ledger. Mutable; the substrate's allocators populate it as
 * fields and content text get aliased. The ledger never leaves the local
 * process — the LLM only sees alias surfaces.
 */
export interface Ledger {
  scope_id: string;
  /** Forward index: `${kind}::${real_value}` → entry. Lookup-or-allocate. */
  byKindRealValue: Map<string, RedactionAliasEntry>;
  /** Reverse index: `${kind}::${base_alias}` → entry. Restore lookups.
   *  `base_alias` is the alias with any trailing `.suffix` stripped — e.g.
   *  `pii.Phone1.gb` stores under `pii.Phone1` so the LLM can mutate the suffix
   *  without breaking restore. The `pii.` prefix IS part of the base key (it is
   *  the readable family's collision-proofing, not a strippable suffix). */
  byKindBaseAlias: Map<string, RedactionAliasEntry>;
  /** Monotonic counter per kind. First email → `m1`, second → `m2`. */
  counters: Map<LedgerKind, number>;
  /** Sibling counter per canonical alias (for casing variants). Stored
   *  separately from the kind counter so canonical IDs stay clean. */
  siblingCounters: Map<string, number>;
  /** D-167 Slice 3 — user-typed `pii.*` literal → its reserve/escape entry,
   *  keyed `${kind}::${literal_token}`. The pre-scan (`preScanReservePii`)
   *  populates it so the SAME literal a user types more than once (or across
   *  turns, in chat history) REUSES one decision. Entries also live in
   *  `byKindBaseAlias` (so restore returns the literal) but NOT in
   *  `byKindRealValue` — the content pass iterates that map, and a `pii.*`-shaped
   *  `real_value` there would let `scanContent` re-process an emitted alias. */
  preScanLiterals: Map<string, RedactionAliasEntry>;
  /** D-167 — deterministic slot ordering: `${kind}::${real_value}` → the
   *  per-kind identity NUMBER that value MUST receive when it allocates.
   *
   *  A reservation is NOT an allocation: no forward/reverse row, no restore
   *  power, nothing the model can see. It only fixes WHICH number a value gets
   *  IF the packet contains it, so P1 ("allocate only for a value present in the
   *  outbound packet") is untouched. Entries are kept after consumption — the
   *  map doubles as the "this ledger was already seeded" marker, and a consumed
   *  reservation is inert because `getOrAllocate` returns the existing entry
   *  before ever consulting it. Installed by `reserveAliasSlotOrdering`. */
  slotReservations: Map<string, number>;
  /** `${kind}::${n}` for every reservation not yet consumed. `nextCounter` steps
   *  past these so an UNRESERVED value can never take a reserved slot. */
  reservedSlotKeys: Set<string>;
  /** D-326 — the name of the contact an address belongs to, asked when an address
   *  is first aliased: the moment its domain row is allocated, and the owner's name
   *  row is allocated with it. The caller's own data (this layer stays store-free).
   *
   *  ⚠ A LOOKUP, NOT STATE: set on a request's staged clone only. `cloneLedger` and
   *  `commitLedger` copy data maps, never this, so it never reaches the session
   *  ledger and cannot go stale across turns. */
  ownerOfEmail?: (email: string) => string | undefined;
  /** Whether a name is a person's among the contacts, and no company's (`isPersonIn`). Only then is the first name taken
   *  out of it for `pii.Person1.firstname`: what a shop calls a customer's name can be a company's, and nobody writes
   *  "Hi Weiss," to Weiss Dental. A lookup, not state, as `ownerOfEmail` is. */
  isPerson?: (name: string) => boolean;
  /** What `pii-protect` handed out under this handle, by the form a model writes when it drops the prefix
   *  (`Person3` → `pii.Person3`): `unprefixedForms` over that text. `pii-restore` reads it. A run's ledger only. */
  unprefixed?: ReadonlyMap<string, string>;
  /** A workflow's: an address and a phone number come back as they were written, since the steps after the AI go on with the
   *  rows they gave it, and an email's Message-ID, which has the shape of an address, is another one in lower case. Each
   *  spelling but the stored one is a casing sibling (`cap_m1@d1.invalid`), as a name's is. A chat's come back in the stored
   *  form, the one its tools look them up by. */
  keeps_spelling?: true;
  /** One AI call of a workflow (`hideInCall`): the words the workflow says itself, folded. With them, a name of ONE word
   *  ("Max", "Google") is hidden only where a text writes it as a name, with a capital, and nowhere if it is one of these:
   *  a contact made from `max@…` is called "max", and "max 2 sentences" must reach the model as it was written. */
  own_words?: ReadonlySet<string>;
}

/**
 * Request-scoped reverse authority. The ordinary ledger's forward index stays
 * session-wide for stable coreference; this filtered ledger contains only
 * aliases present in one final provider-bound packet.
 */
export interface PiiRestoreAuthority {
  readonly ledger: Ledger;
  /** A readable alias the packet exposed, keyed by the form a model writes when it
   *  drops the prefix (`Person3` → `pii.Person3`). Only an alias whose bare form
   *  appears nowhere else in the packet: a `Person3` the owner or a record wrote
   *  is real text and stays as written. */
  readonly unprefixed?: ReadonlyMap<string, string>;
  /** An email alias the packet exposed, by the bare local half a model writes when it drops `@d<N>.invalid`
   *  ("from m1 to m2" → `m1`). Only one the packet does not also hold as text of its own, in any case: a literal
   *  "M1" or "80 m2" stays as written. */
  readonly bare_email_locals?: ReadonlySet<string>;
  /** An alias the packet exposed only in another casing's form, by the plain form a model writes when it drops that
   *  mark (`pii.Person1` → `cap_pii.Person1`), each as its reverse-ledger key. Only while the packet did not expose
   *  the plain form itself. */
  readonly plain_forms?: ReadonlyMap<string, string>;
}

/**
 * The mutable alias-indexing state a ledger carries, minus its `scope_id`. A
 * run-local `PiiLedgerStore` shares ONE of these across every ledger it mints
 * (D-167 Slice 2) so alias numbers stay unique run-wide and the same real value
 * collapses to one alias across `pii-protect` steps — the property that lets the
 * engine restore a whole run's output (`PiiLedgerStore.restoreAll`) with no
 * alias-number collisions. The chat-mode session ledger and direct callers omit
 * it, each owning a private namespace (one `createLedger` = one fresh namespace).
 */
export type AliasNamespace = Omit<Ledger, 'scope_id'>;

const createAliasNamespace = (): AliasNamespace => ({
  byKindRealValue: new LedgerValues(),
  byKindBaseAlias: new Map(),
  counters: new Map(),
  siblingCounters: new Map(),
  preScanLiterals: new Map(),
  slotReservations: new Map(),
  reservedSlotKeys: new Set(),
});

const cloneAliasEntry = (
  entry: RedactionAliasEntry,
): RedactionAliasEntry => ({
  ...entry,
  first_observed_at: { ...entry.first_observed_at },
});

/**
 * Clone a ledger for one staged provider request. A failed validation,
 * serialization, or provider call can then be discarded without adding an
 * unseen mapping to the active session ledger.
 */
export const cloneLedger = (ledger: Ledger): Ledger => {
  const entryCopies = new Map<RedactionAliasEntry, RedactionAliasEntry>();
  const cloneEntry = (entry: RedactionAliasEntry): RedactionAliasEntry => {
    const existing = entryCopies.get(entry);
    if (existing !== undefined) return existing;
    const cloned = cloneAliasEntry(entry);
    entryCopies.set(entry, cloned);
    return cloned;
  };
  return {
    scope_id: ledger.scope_id,
    byKindRealValue: new LedgerValues(
      [...ledger.byKindRealValue].map(([key, entry]) => [key, cloneEntry(entry)]),
    ),
    byKindBaseAlias: new Map(
      [...ledger.byKindBaseAlias].map(([key, entry]) => [key, cloneEntry(entry)]),
    ),
    counters: new Map(ledger.counters),
    siblingCounters: new Map(ledger.siblingCounters),
    preScanLiterals: new Map(
      [...ledger.preScanLiterals].map(([key, entry]) => [key, cloneEntry(entry)]),
    ),
    // Copied, not shared: a staged request that consumes a reservation must not
    // mutate the live ledger's unconsumed set before it commits.
    slotReservations: new Map(ledger.slotReservations),
    reservedSlotKeys: new Set(ledger.reservedSlotKeys),
  };
};

/**
 * Commit a staged request ledger without replacing the live object held by the
 * session-ledger store and its other consumers.
 */
export const commitLedger = (target: Ledger, staged: Ledger): void => {
  if (target.scope_id !== staged.scope_id) {
    throw new Error('pii-alias: cannot commit a staged ledger to another scope');
  }
  const replaceMap = <K, V>(into: Map<K, V>, from: ReadonlyMap<K, V>): void => {
    into.clear();
    for (const [key, value] of from) into.set(key, value);
  };
  replaceMap(target.byKindRealValue, staged.byKindRealValue);
  replaceMap(target.byKindBaseAlias, staged.byKindBaseAlias);
  replaceMap(target.counters, staged.counters);
  replaceMap(target.siblingCounters, staged.siblingCounters);
  replaceMap(target.preScanLiterals, staged.preScanLiterals);
  replaceMap(target.slotReservations, staged.slotReservations);
  // ⚠ `commitLedger` is NOT compiler-checked against `Ledger`'s field list (it
  // names each map by hand), so a new field silently stops committing. Covered
  // by a clone→consume→commit test.
  target.reservedSlotKeys.clear();
  for (const key of staged.reservedSlotKeys) target.reservedSlotKeys.add(key);
};

const aliasEntryIdentity = (entry: RedactionAliasEntry): string =>
  `${entry.kind}\u0000${entry.real_value}\u0000${entry.alias_value}`;

/**
 * Remove request-local allocations whose alias never appeared in the exact
 * serialized provider packet. Existing session mappings always survive, as do
 * the canonical entries referenced by an exposed casing sibling.
 *
 * Counters deliberately remain monotonic. A removed mapping has no forward or
 * reverse lookup and therefore no restore power, while retaining the consumed
 * number guarantees that even an unexposed staged alias byte is never reused.
 */
export const restrictStagedLedgerToRestoreAuthority = (
  baseline: Ledger,
  staged: Ledger,
  authority: PiiRestoreAuthority,
): void => {
  if (
    baseline.scope_id !== staged.scope_id
    || baseline.scope_id !== authority.ledger.scope_id
  ) {
    throw new Error(
      'pii-alias: cannot restrict a staged ledger across scopes',
    );
  }

  const keep = new Set<string>();
  const addEntries = (
    entries: Iterable<RedactionAliasEntry>,
  ): void => {
    for (const entry of entries) keep.add(aliasEntryIdentity(entry));
  };
  addEntries(baseline.byKindRealValue.values());
  addEntries(baseline.byKindBaseAlias.values());
  addEntries(authority.ledger.byKindBaseAlias.values());

  // An exposed casing sibling deliberately shares its canonical identity
  // number. Preserve that relationship anchor even when only the variant
  // spelling appeared in this packet.
  let added = true;
  while (added) {
    added = false;
    const keptAliases = new Set<string>();
    for (const entry of staged.byKindBaseAlias.values()) {
      if (keep.has(aliasEntryIdentity(entry))) {
        for (const ref of entry.relationship_refs ?? []) keptAliases.add(ref);
      }
    }
    for (const entry of staged.byKindBaseAlias.values()) {
      if (
        keptAliases.has(entry.alias_value)
        && !keep.has(aliasEntryIdentity(entry))
      ) {
        keep.add(aliasEntryIdentity(entry));
        added = true;
      }
    }
  }

  const retainMapEntries = <K>(
    map: Map<K, RedactionAliasEntry>,
  ): void => {
    for (const [key, entry] of map) {
      if (!keep.has(aliasEntryIdentity(entry))) map.delete(key);
    }
  };
  retainMapEntries(staged.byKindRealValue);
  retainMapEntries(staged.byKindBaseAlias);
  retainMapEntries(staged.preScanLiterals);
};

/**
 * Build a ledger. With `shared` omitted the ledger owns a private alias
 * namespace (chat-mode session ledger, direct callers, single-step recipe use).
 * With `shared` supplied the ledger's four indices ARE the shared maps, so every
 * ledger built from that one namespace allocates from a single run-wide counter
 * set + forward/reverse index — see `AliasNamespace`. `scope_id` stays per-ledger
 * either way (it is stamped onto entries for provenance, never used as a lookup
 * key), so a shared-namespace ledger still records which step first saw a value.
 */
export const createLedger = (scope_id: string, shared?: AliasNamespace): Ledger => {
  const ns = shared ?? createAliasNamespace();
  return {
    scope_id,
    byKindRealValue: ns.byKindRealValue,
    byKindBaseAlias: ns.byKindBaseAlias,
    counters: ns.counters,
    siblingCounters: ns.siblingCounters,
    preScanLiterals: ns.preScanLiterals,
    slotReservations: ns.slotReservations,
    reservedSlotKeys: ns.reservedSlotKeys,
  };
};

const kindKey = (kind: LedgerKind, value: string) => `${kind}::${value}`;

/** Key for an unconsumed slot reservation (`reservedSlotKeys`). */
const slotKey = (kind: LedgerKind, n: number) => `${kind}::${n}`;

/** A value made only of digits. Such a value is ambiguous in prose — `94043` is a postcode
 *  or an invoice number or a year, and nothing in the string says which — so `scanContent`
 *  refuses to blind-replace it (see the guard there). Deliberately NOT a length rule:
 *  alphanumeric postcodes (UK `SW1A 1AA`, CA `K1A 0B1`) are distinctive and stay scannable. */
const ALL_DIGITS_RE = /^\d+$/;

/**
 * Whether a known value may be BLIND-REPLACED in prose — the one rule that
 * decides both halves of the content pass.
 *
 * ⛔ SEED AND REPLACE MUST AGREE. `seedKnownValuesFromContent` allocates, and
 * `scanContent` replaces; they consulted this rule at ONE site only, so an
 * all-digit value was allocated and then never replaced. That allocation is a
 * P1 violation — "allocate only for a value present in an outbound packet key
 * or value", stated as a security property, not budget hygiene — and it was
 * being neutralised one layer down by D-167 P3's per-request restore
 * authority, which drops a mapping whose alias never reached the packet. The
 * outcome was safe; the NAMED enforcement point was doing no work
 * (`feedback_two_layers_validating_one_rule`). Derive both from here.
 *
 * `phone` is EXEMPT because it owns its digit logic (the ≥ 7-digit floor plus
 * the national / trunk-zero variant rows, which are all-digit by construction).
 *
 * ⛔ A NAME OR ORG THAT IS ONE COMMON WORD, OR ONE CHARACTER, IS NEVER BLIND-
 * REPLACED EITHER (2026-10-24) — the B4 gate (`shouldSeedEntityValue`) applied at
 * the prose pass, not only where the prefetch seeds. A tagged field put one in the
 * ledger anyway — a calendar attendee shown as "Me" in a situation's `who`, a
 * contact named "Will" — and this pass then rewrote the word in the owner's own
 * words: "Help me interpret…" reached the model as "Help pii.Person2 interpret…",
 * "will you email Will Harper" as "cap_pii.Person1 you email pii.Person1 Harper",
 * which garbles the sentence and leaves the surname raw. The value stays aliased
 * in its field and restores as before; only the prose replacement is withheld.
 */
export const isBlindReplaceableKnownValue = (
  kind: LedgerKind,
  real_value: string,
): boolean =>
  real_value.length > 0
  && (kind === 'phone' || !ALL_DIGITS_RE.test(real_value))
  && ((kind !== 'name' && kind !== 'org') || shouldSeedEntityValue(real_value));

/** Whether a text's word stays readable though somebody is called that (`Ledger.own_words`). */
const staysAsAWord = (ledger: Ledger, { kind, real_value }: RedactionAliasEntry, written: string): boolean =>
  ledger.own_words !== undefined && (kind === 'name' || kind === 'org') && /^[\p{L}\p{N}]+$/u.test(real_value)
  && (/^\p{Ll}/u.test(written) || ledger.own_words.has(normalizeForMatch(written)) || !shouldSeedEntityValue(written));

/**
 * Next free per-kind counter — SKIP-aware (D-167 Slice 3). Increments past any
 * slot whose `defaultBaseAlias(kind, n)` is already registered in
 * `byKindBaseAlias` (a real alias OR a Slice-3 reservation/escape), so a fresh
 * allocation never collides with a slot the pre-scan claimed for a user-typed
 * `pii.*` literal. Pre-Slice-3 (and whenever no higher slot is pre-claimed) the
 * `while` never runs — `counter+1` is always unallocated — so this is behavior-
 * identical to the old `+1` for the existing alias path. */
const nextCounter = (ledger: Ledger, kind: LedgerKind): number => {
  let n = (ledger.counters.get(kind) ?? 0) + 1;
  while (
    ledger.byKindBaseAlias.has(kindKey(kind, defaultBaseAlias(kind, n)))
    // D-167 — a slot another value has RESERVED is not free. Without this an
    // unreserved value could take it and the reserved value would fall through
    // to a fresh number, which is the drift the ordering exists to remove.
    || ledger.reservedSlotKeys.has(slotKey(kind, n))
  ) {
    n += 1;
  }
  ledger.counters.set(kind, n);
  return n;
};

/* ──────────────── Counters (for redaction_summary audit) ──────────────── */

export interface RedactionCounters {
  email: number;
  name: number;
  org: number;
  phone: number;
  address: number;
  url: number;
  external_id: number;
  account_id: number;
  content_text_replacements: number;
}

export const createCounters = (): RedactionCounters => ({
  email: 0,
  name: 0,
  org: 0,
  phone: 0,
  address: 0,
  url: 0,
  external_id: 0,
  account_id: 0,
  content_text_replacements: 0,
});

export const summarizeRedactions = (
  counters: RedactionCounters,
): RedactionSummary['counts'] => {
  const out: RedactionSummary['counts'] = {};
  if (counters.email) out.email = counters.email;
  if (counters.name) out.name = counters.name;
  if (counters.org) out.org = counters.org;
  if (counters.phone) out.phone = counters.phone;
  if (counters.address) out.address = counters.address;
  if (counters.url) out.url = counters.url;
  if (counters.external_id) out.external_id = counters.external_id;
  if (counters.account_id) out.account_id = counters.account_id;
  if (counters.content_text_replacements) {
    out.content_text_replacements = counters.content_text_replacements;
  }
  return out;
};

/* ──────────────── Allocation primitives ──────────────── */

interface AllocOpts {
  source_ref?: string;
  via_side_effect_of?: 'email' | 'url';
  /** Custom naming hook called with the freshly-allocated kind counter `n`.
   *  Defaults to the per-kind base alias (`pii.Person<N>`, `pii.Phone<N>`, etc.) for
   *  both `alias_value` and `base_alias`. Override when the alias needs a
   *  composed surface (phone w/ ISO suffix, address w/ city.state.country). */
  aliasBuilder?: (n: number) => { alias_value: string; base_alias: string };
}

/** Consume this value's reserved slot, or `undefined` when it has none (or the
 *  slot was somehow taken — fall back to the counter rather than collide). The
 *  reservation ENTRY is deliberately left in place; see `Ledger.slotReservations`.
 *  The counter is NOT advanced: it tracks the unreserved frontier, and reserved
 *  numbers are skipped by `nextCounter` on their own. */
const takeReservedSlot = (
  ledger: Ledger,
  kind: LedgerKind,
  key: string,
): number | undefined => {
  const reserved = ledger.slotReservations.get(key);
  if (reserved === undefined) return undefined;
  if (ledger.byKindBaseAlias.has(kindKey(kind, defaultBaseAlias(kind, reserved)))) {
    return undefined;
  }
  ledger.reservedSlotKeys.delete(slotKey(kind, reserved));
  return reserved;
};

/**
 * Lookup-or-allocate keyed on (scope_id, kind, real_value). Repeat lookups
 * for the same triple reuse the existing alias unconditionally. Used both
 * by external callers (aliasIdentifierField) and by internal side-effects
 * (domain row from email, email_local row from email).
 */
export const getOrAllocate = (
  ledger: Ledger,
  kind: LedgerKind,
  real_value: string,
  opts: AllocOpts = {},
): RedactionAliasEntry => {
  const key = kindKey(kind, real_value);
  const existing = ledger.byKindRealValue.get(key);
  if (existing) return existing;

  const n = takeReservedSlot(ledger, kind, key) ?? nextCounter(ledger, kind);
  const built = opts.aliasBuilder
    ? opts.aliasBuilder(n)
    : { alias_value: defaultBaseAlias(kind, n), base_alias: defaultBaseAlias(kind, n) };
  const { alias_value, base_alias: base } = built;
  const now = Date.now();
  const entry: RedactionAliasEntry = {
    scope_id: ledger.scope_id,
    kind,
    real_value,
    alias_value,
    first_observed_at: {
      ...(opts.source_ref !== undefined ? { source_ref: opts.source_ref } : {}),
      ...(opts.via_side_effect_of !== undefined
        ? { via_side_effect_of: opts.via_side_effect_of }
        : {}),
    },
    created_at: now,
  };
  ledger.byKindRealValue.set(key, entry);
  ledger.byKindBaseAlias.set(kindKey(kind, base), entry);
  return entry;
};

const defaultBaseAlias = (kind: LedgerKind, n: number): string => {
  // Readable Word<N> family carries the `pii.` prefix (collision-proofing,
  // Slice 2). The email_local (`m<N>`) + domain (`d<N>.invalid`) halves of the
  // collision-proof email composite stay unprefixed.
  switch (kind) {
    case 'email':        return `${PII_ALIAS_PREFIX}Email${n}`;   // malformed-email fallback (D-167 restore-completeness); well-formed emails use the email_local + domain composite
    case 'name':         return `${PII_ALIAS_PREFIX}Person${n}`;
    case 'org':          return `${PII_ALIAS_PREFIX}Org${n}`;
    case 'phone':        return `${PII_ALIAS_PREFIX}Phone${n}`;
    case 'address':      return `${PII_ALIAS_PREFIX}Address${n}`;
    case 'url':          return `${PII_ALIAS_PREFIX}Url${n}`;
    case 'external_id':  return `${PII_ALIAS_PREFIX}Id${n}`;
    case 'account_id':   return `${PII_ALIAS_PREFIX}Account${n}`;
    case 'email_local':  return `m${n}`;
    case 'domain':       return `d${n}.invalid`;
  }
};

/* ──────────────── Parsers (naive, comfort-layer scope) ──────────────── */

/** Split "alice@acme.com" → { local: "alice", domain: "acme.com" } (lowercased
 *  email per spec). Returns undefined on malformed input. */
export const splitEmail = (raw: string): { local: string; domain: string } | undefined => {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim().toLowerCase();
  const at = normalized.indexOf('@');
  if (at <= 0 || at === normalized.length - 1) return undefined;
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  if (!local || !domain || domain.includes('@')) return undefined;
  if (!domain.includes('.')) return undefined;
  return { local, domain };
};

/** Split "https://acme.com/portal?id=42" → { scheme, host, rest }. The rest
 *  preserves path + query exactly. Returns undefined when parsing fails. */
export const splitUrl = (raw: string): { scheme: string; host: string; rest: string } | undefined => {
  if (typeof raw !== 'string') return undefined;
  try {
    const u = new URL(raw);
    if (!u.protocol.endsWith(':')) return undefined;
    const scheme = u.protocol.slice(0, -1);
    const host = u.host.toLowerCase();
    if (!host) return undefined;
    const rest = `${u.pathname}${u.search}${u.hash}`;
    return { scheme, host, rest };
  } catch { return undefined; }
};

/**
 * Country-code → ISO-3166 alpha-2 map. v1 covers a pragmatic subset; the
 * comfort layer's fallback when a code isn't in the table is bare
 * `pii.Phone<N>` (no suffix). Spec §"Alias vocabulary" calls out country-only
 * suffix — area codes are deliberately not in scope.
 */
const COUNTRY_CODE_TO_ISO: Record<string, string> = {
  '1':  'us',   // North American Numbering Plan — defaults to 'us' per spec example
  '7':  'ru',
  '20': 'eg',
  '27': 'za',
  '30': 'gr',
  '31': 'nl',
  '32': 'be',
  '33': 'fr',
  '34': 'es',
  '36': 'hu',
  '39': 'it',
  '40': 'ro',
  '41': 'ch',
  '43': 'at',
  '44': 'gb',
  '45': 'dk',
  '46': 'se',
  '47': 'no',
  '48': 'pl',
  '49': 'de',
  '51': 'pe',
  '52': 'mx',
  '53': 'cu',
  '54': 'ar',
  '55': 'br',
  '56': 'cl',
  '57': 'co',
  '58': 've',
  '60': 'my',
  '61': 'au',
  '62': 'id',
  '63': 'ph',
  '64': 'nz',
  '65': 'sg',
  '66': 'th',
  '81': 'jp',
  '82': 'kr',
  '84': 'vn',
  '86': 'cn',
  '90': 'tr',
  '91': 'in',
  '92': 'pk',
  '93': 'af',
  '94': 'lk',
  '95': 'mm',
  '98': 'ir',
  '212': 'ma',
  '213': 'dz',
  '216': 'tn',
  '218': 'ly',
  '220': 'gm',
  '233': 'gh',
  '234': 'ng',
  '254': 'ke',
  '256': 'ug',
  '351': 'pt',
  '352': 'lu',
  '353': 'ie',
  '354': 'is',
  '358': 'fi',
  '370': 'lt',
  '371': 'lv',
  '372': 'ee',
  '380': 'ua',
  '385': 'hr',
  '420': 'cz',
  '421': 'sk',
  '852': 'hk',
  '853': 'mo',
  '855': 'kh',
  '856': 'la',
  '880': 'bd',
  '886': 'tw',
  '961': 'lb',
  '962': 'jo',
  '964': 'iq',
  '965': 'kw',
  '966': 'sa',
  '967': 'ye',
  '968': 'om',
  '971': 'ae',
  '972': 'il',
  '974': 'qa',
  '977': 'np',
  '992': 'tj',
  '994': 'az',
  '995': 'ge',
};

/** Strip formatting + split a `+CC…` E.164 string into its known country ISO
 *  and the national-significant remainder (`+1 415 555 0199` → `{ iso: 'us',
 *  national: '4155550199' }`). Country code is greedy longest-first (3-digit
 *  codes beat their 2/1-digit prefixes). Returns undefined on a non-E.164
 *  string or an unknown country code — the shared core behind
 *  `parsePhoneCountryIso` (ISO view) and `nationalPhoneDigits` (national-run
 *  view). */
const splitE164 = (raw: string): { iso: string; national: string } | undefined => {
  if (typeof raw !== 'string') return undefined;
  const digits = raw.replace(/[\s\-().]/g, '');
  if (!digits.startsWith('+')) return undefined;
  const rest = digits.slice(1);
  if (!/^\d+$/.test(rest)) return undefined;
  for (const len of [3, 2, 1]) {
    if (rest.length <= len) continue;
    const code = rest.slice(0, len);
    const iso = COUNTRY_CODE_TO_ISO[code];
    if (iso) return { iso, national: rest.slice(len) };
  }
  return undefined;
};

/** Parse "+44-20-7946-0958" → "gb". Returns undefined on non-E.164 or
 *  unknown country code. Country code is greedy-match longest-first
 *  (3-digit codes win over their 2/1-digit prefixes). */
export const parsePhoneCountryIso = (raw: string): string | undefined =>
  splitE164(raw)?.iso;

/** The national-significant digits of a known-country E.164 phone — the stored
 *  `+14155550199` minus its `1` country code → `4155550199`. Lets the egress
 *  phone-variant pass alias the NATIONAL layout a user typically types
 *  (`(415) 555-0199`) against the same ledger entry, not only the full E.164
 *  digit run. Undefined when the stored value isn't E.164 or carries a country
 *  code absent from the ISO table (that even-narrower case still passes
 *  through). */
export const nationalPhoneDigits = (raw: string): string | undefined =>
  splitE164(raw)?.national;

/** Countries that drop a leading `0` TRUNK prefix in E.164, so the national
 *  layout a user writes carries a `0` the stored number doesn't (UK `020 7946
 *  0958` ↔ `+44 20 7946 0958`). Only these get the optional-`0` national match.
 *  SAFE BY DEFAULT — a country absent here (NANP `us`, which has no trunk
 *  prefix; the abolished-trunk Nordics; trunk-`8` Russia; Italy, which keeps the
 *  `0` IN the number) gets the plain no-trunk national run only, so a stray
 *  `0<national>` can't false-alias to it. A pragmatic high-confidence subset
 *  (same posture as `COUNTRY_CODE_TO_ISO`); unlisted trunk-`0` countries are a
 *  residual, never a false positive. */
const TRUNK_ZERO_ISO: ReadonlySet<string> = new Set([
  'gb', 'fr', 'de', 'au', 'nl', 'be', 'ch', 'at', 'ie', 'nz', 'se',
]);

/** The digit-string forms a user might TYPE for a stored E.164 phone, for
 *  identifier matching (the prefetch's resolve-a-contact-by-number path), split
 *  by confidence:
 *    - `full` — the FULL E.164 digits (country code included). Unambiguous
 *      enough to match even a BARE contiguous number a user types without
 *      separators (`14155550199`).
 *    - `national` — the NATIONAL-significant digits (known country code
 *      stripped) and, for a trunk-`0` country, the national digits with the
 *      leading `0` a user writes (`+442079460958` → `2079460958`, `02079460958`).
 *      Country-code-LESS and so AMBIGUOUS with a bare invoice/account number —
 *      the caller matches these ONLY against phone-FORMATTED runs (≥ 2 separated
 *      digit groups), never a bare number.
 *  Mirrors the egress phone-variant pass's run set + its `TRUNK_ZERO_ISO` gate,
 *  so a phone the prefetch resolves by number seeds the SAME ledger surface the
 *  egress later aliases. `full` is undefined below 7 digits; `national` empty
 *  for a non-E.164 / unknown-country value. */
export const phoneMatchDigits = (
  raw: string,
): { readonly full?: string; readonly national: readonly string[] } => {
  const digits = typeof raw === 'string' ? raw.replace(/\D+/gu, '') : '';
  const full = digits.length >= 7 ? digits : undefined;
  const national: string[] = [];
  const parsed = splitE164(raw);
  if (parsed !== undefined && parsed.national.length >= 7) {
    national.push(parsed.national);
    if (TRUNK_ZERO_ISO.has(parsed.iso)) national.push(`0${parsed.national}`);
  }
  return { full, national };
};

const KNOWN_COUNTRY_TOKENS: Record<string, string> = {
  'usa': 'usa',
  'us': 'usa',
  'united states': 'usa',
  'united states of america': 'usa',
  'uk': 'gb',
  'gb': 'gb',
  'united kingdom': 'gb',
  'canada': 'ca',
  'ca': 'ca',
  'germany': 'de',
  'de': 'de',
  'france': 'fr',
  'fr': 'fr',
  'australia': 'au',
  'japan': 'jp',
  'ireland': 'ie',
  'india': 'in',
};

/**
 * Naive comma-split address parser. Handles the spec examples:
 *
 *   "1 Main St, San Francisco, CA 94102, USA"
 *     → { city: 'san-francisco', state: 'ca', country_iso: 'usa' }
 *   "Some Office, London, UK"
 *     → { city: 'london', country_iso: 'gb' }
 *
 * Returns undefined when the input can't be split into ≥ 2 commas-separated
 * parts (e.g. non-Latin scripts, freeform single-string blobs). The bare
 * `pii.Address<N>` fallback is the honest comfort-layer stance here.
 */
export const parseAddressComponents = (
  raw: string,
): { city?: string; state?: string; country_iso?: string } | undefined => {
  if (typeof raw !== 'string') return undefined;
  const parts = raw.split(',').map(p => p.trim()).filter(p => p.length > 0);
  if (parts.length < 2) return undefined;

  const last = parts[parts.length - 1].toLowerCase();
  const country_iso = KNOWN_COUNTRY_TOKENS[last];
  if (!country_iso) return undefined;

  const remaining = parts.slice(0, -1);
  let state: string | undefined;
  let city: string | undefined;
  if (remaining.length >= 2) {
    const candidate = remaining[remaining.length - 1].toLowerCase();
    const stripped = candidate.replace(/\s+\d.*$/, '').trim();   // drop trailing zip
    if (/^[a-z]{2,3}$/.test(stripped)) {
      state = stripped;
      city = remaining[remaining.length - 2].toLowerCase().replace(/\s+/g, '-');
    } else {
      city = stripped.replace(/\s+/g, '-');
    }
  } else if (remaining.length === 1) {
    city = remaining[0].toLowerCase().replace(/\s+/g, '-');
  }

  const out: { city?: string; state?: string; country_iso?: string } = { country_iso };
  if (city) out.city = city;
  if (state) out.state = state;
  return out;
};

/* ──────────────── Identifier-pass aliasing ──────────────── */

/**
 * Already-alias guard — P0 of the D-167 entity-marker design
 * (D-160 §N.10.2 / P0).
 *
 * `aliasIdentifierField` keys allocation on the REAL value via `getOrAllocate`,
 * with no check that the value is itself ALREADY an alias surface. The
 * entity-marker design runs an identifier pass at the per-turn gather AND keeps
 * the per-call wire seam over reinvokes; a field touched by both (or any future
 * double-pass) would otherwise have `m1@d1.invalid` / `pii.Person1` re-allocated
 * as fresh PII — an alias-of-an-alias the restore pass can never unwind. These
 * anchored full-string shapes mirror `ALIAS_TOKEN_PATTERN` so the identifier pass
 * is idempotent: aliasing an alias is a no-op.
 *
 * Only ZERO/negligible-collision surfaces are recognized. The `.invalid` shapes
 * (`m<N>@d<M>.invalid`, `d<N>.invalid`, aliased URL hosts) never collide —
 * `.invalid` is a reserved non-resolving TLD (RFC 2606) — and the readable
 * family now carries the `pii.` prefix (Slice 2), so a real
 * `pii.Person1`/`pii.Org1`/`pii.Phone1`/`pii.Address1`-shaped value is no longer
 * even a vanishingly-rare comfort miss (a user types `Person1`, never the
 * prefixed form). The `Id<N>` / `Account<N>` / `Email<N>` / `Url<N>` surfaces
 * stay DELIBERATELY excluded: they are never double-passed by the entity-marker
 * design (contact/deal alias only `email` + `name`), so excluding them is a
 * no-op for the use case. (Pre-Slice-2 they were also a false-positive-leak risk
 * — a real `external_id` `Id123` looked like its own alias; the `pii.` prefix
 * now moots that, but they remain excluded as the no-op they always were.)
 */
const FULL_ALIAS_SHAPES: readonly RegExp[] = [
  // ⚠ D-167 overlap-reveal: the local part may carry a disclosed-overlap tail
  // (`m1.northwind@d1.invalid`), and since D-326 a person's later address carries
  // its slot inside the base (`pii.Person1.m2[.tail]@d1.invalid`). FIVE regexes
  // encode this shape and MUST move together — `FULL_ALIAS_SHAPES`, `ALIAS_SURFACE_CI`, `ALIAS_TOKEN_PATTERN`,
  // the exposure-scan variant, and `POTENTIAL_PII_ALIAS_LITERAL`. A missed one
  // fails SILENTLY: the decorated alias stops being recognised and survives
  // restore unchanged, which is the hard round-trip invariant.
  // ⛔⛔ CASE-INSENSITIVE, unlike the shapes below: an email reaches this guard
  // CANONICALIZED (text-driven extraction lowercases it), so the D-227 composite
  // arrives as `pii.person1@d1.invalid`. Read case-sensitively, the recall pass took
  // it for a real address and aliased it again (`m2@d2.invalid`) — an alias of an
  // alias, which no restore can unwind, minted afresh every round, so a follow-up
  // by that address was refused until the tool budget ran out. The other four
  // regexes of this family already carry `i`; the reserved `.invalid` TLD keeps it
  // collision-free.
  /^(?:cap\d*_)?(?:m\d+|pii\.Person\d+(?:\.m\d+)?)(?:\.[a-z0-9-]+){0,3}@d\d+\.invalid$/i, // email composite
  /^(?:cap\d*_)?d\d+\.invalid$/,                                       // bare / sibling domain
  /^cap\d*_pii\.(?:Person|Org|Phone|Address)\d+(?:\.[a-z0-9-]+){0,3}$/, // casing sibling
  /^pii\.(?:Person|Org|Phone|Address)\d+(?:\.[a-z0-9-]+){0,3}$/,        // base alias (+ geo/iso suffix)
];

/** True when `value` is wholly an alias surface the substrate already emitted —
 *  the bare/base shapes above, or a URL whose host is an aliased domain
 *  (`scheme://d<N>.invalid/…`, which the base shapes don't cover). */
export const isAlreadyAliased = (value: string): boolean => {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (FULL_ALIAS_SHAPES.some((re) => re.test(value))) return true;
  const url = splitUrl(value);
  return url !== undefined && /^(?:cap\d*_)?d\d+\.invalid$/.test(url.host);
};

/**
 * Field-level aliasing. Pick the right per-kind allocator and return the
 * LLM-facing alias surface. Updates `counters` (field-level counts feed
 * the audit redaction_summary).
 */
/** 2026-11-30 (the season drive) — the words an event's place takes when it is no place: a meeting held
 *  online. Aliased as an address ("Online" → `pii.Address1`), it hid that the meeting was virtual, and the
 *  AI suggestions planned travel "from Online to Office" on 7 of 28 mornings. Only these words, WHOLE and
 *  ALONE (trimmed, spaces collapsed, any case), pass unaliased: a street, a room, a link or a place named
 *  beside them ("Online / 12 High St") is aliased as before. */
const VIRTUAL_PLACES: ReadonlySet<string> = new Set(['online', 'remote', 'virtual', 'video call', 'phone', 'phone call',
  'zoom', 'zoom meeting', 'google meet', 'microsoft teams', 'microsoft teams meeting', 'teams meeting', 'webex', 'skype', 'facetime']);
export const isVirtualPlace = (value: string): boolean =>
  VIRTUAL_PLACES.has(value.trim().replace(/\s+/gu, ' ').toLowerCase());

export const aliasIdentifierField = (
  ledger: Ledger,
  kind: Exclude<EntityFieldPrivacy, 'content'>,
  value: string,
  counters?: RedactionCounters,
  source_ref?: string,
): string => {
  if (typeof value !== 'string' || value.length === 0) return value;
  // A meeting held online is no place to alias (`VIRTUAL_PLACES`); nor does its word enter the ledger,
  // where it would be replaced in every other text that says "online".
  if (kind === 'address' && isVirtualPlace(value)) return value;
  // P0 idempotence — a value already in alias form must not be re-allocated
  // (would yield an alias-of-an-alias when the entity-marker gather pass and the
  // wire seam both touch the same field). No counter bump: no NEW redaction.
  if (isAlreadyAliased(value)) return value;
  switch (kind) {
    case 'email':       counters && (counters.email += 1);
                        return aliasEmail(ledger, value, source_ref);
    case 'name':        counters && (counters.name += 1);
                        return aliasSimple(ledger, 'name', value, source_ref);
    case 'org':         counters && (counters.org += 1);
                        return aliasSimple(ledger, 'org', value, source_ref);
    case 'phone':       counters && (counters.phone += 1);
                        return aliasPhone(ledger, value, source_ref);
    case 'address':     counters && (counters.address += 1);
                        return aliasAddress(ledger, value, source_ref);
    case 'url':         counters && (counters.url += 1);
                        return aliasUrl(ledger, value, source_ref);
    case 'external_id': counters && (counters.external_id += 1);
                        return aliasSimple(ledger, 'external_id', value, source_ref);
    case 'account_id':  counters && (counters.account_id += 1);
                        return aliasSimple(ledger, 'account_id', value, source_ref);
  }
};

const aliasSimple = (
  ledger: Ledger,
  kind: LedgerKind,
  value: string,
  source_ref?: string,
): string => {
  const entry = getOrAllocate(ledger, kind, value, source_ref ? { source_ref } : {});
  return entry.alias_value;
};

/**
 * Email field aliasing — spec §"Alias vocabulary" line 167. Creates an
 * 'email_local' row keyed on the full email + a 'domain' side-effect row
 * keyed on the host. Returns the composed `m<N>@d<M>.invalid` surface.
 *
 * Reuse: same email → same composed alias. Second email at the same host
 * gets a fresh `m<N+1>` but reuses the host's `d<M>.invalid`.
 */
/** D-227 — the four renderings of a person's name that an email local part
 *  actually uses: `sarah.chen`, `sarah_chen`, `sarah-chen`, `sarahchen`. Strip
 *  the separators and compare.
 *
 *  ⛔ DELIBERATELY NOT `chen.sarah`, `s.chen`, or `sarah.chen2`. Those are
 *  PROBABLY her too, and "probably" is how an invented fact ends up asserted
 *  inside an alias — the failure mode being a model confidently addressing the
 *  wrong person. An unmatched address stays opaque and costs nothing; a wrong
 *  match is a real error. */
const nameFold = (s: string): string => s.toLowerCase().replace(/[._\-\s]/g, '');

/** The `pii.Person<N>` alias of a ledger contact whose NAME the local part
 *  renders — or undefined when the local part earns no link.
 *
 *  ⚠ THE FALLBACK, asked only when no owner is known (D-326): where the request
 *  can look an address's owner up (`Ledger.ownerOfEmail`), the owner's data
 *  decides the person and this is not asked. Without it the spelling is all there
 *  is, so `sc@` and `sarah.s@` stay `m<N>` here: nothing else says whose they are,
 *  and a guessed link would invent the very relationship the alias reports. */
const personAliasForEmailLocal = (
  ledger: Ledger,
  local: string,
): string | undefined => {
  const folded = nameFold(local);
  if (folded.length === 0) return undefined;
  for (const [key, entry] of ledger.byKindRealValue) {
    if (!key.startsWith('name::')) continue;
    // ⛔ MULTI-TOKEN NAMES ONLY. `alice` matching a contact called "Alice" is a
    // common first name that could be anyone, and the existing Slice-2 prefix
    // test caught exactly that shape. `sarah.chen` matching "Sarah Chen" is a
    // near-unambiguous rendering of a full name. The asymmetry decides it: an
    // unlinked address costs nothing, a wrong link asserts a relationship that
    // is not there and ends with a model addressing the wrong person.
    if (entry.real_value.trim().split(/\s+/).length < 2) continue;
    if (nameFold(entry.real_value) === folded) return entry.alias_value;
  }
  return undefined;
};

/** The row for a value as it was written: its own where the ledger keeps the spelling. */
const asWritten = (ledger: Ledger, entry: RedactionAliasEntry, written: string): RedactionAliasEntry =>
  (ledger.keeps_spelling === true && written !== entry.real_value ? allocSibling(ledger, entry, written) : entry);

/** `written`: as the text has it, where `value` is already in lower case. */
const aliasEmail = (
  ledger: Ledger,
  value: string,
  source_ref?: string,
  written = value,
): string => {
  const parts = splitEmail(value);
  if (!parts) {
    // A non-parseable email (no `@`, no host dot, …) can't decompose into the
    // `m<N>@d<M>.invalid` composite, so it aliases to the dedicated `email`
    // kind's `Email<N>` surface (D-167 restore-completeness hardening). This
    // used to borrow the bare `email_local` surface (`m<N>`), which is ambiguous
    // with a literal "m1"/"M1" token and so could never round-trip through
    // free-text restore. `Email<N>` is unambiguous and restores deterministically
    // via the bare-name restore family — honoring the hard round-trip invariant
    // for an alias the substrate emits.
    return aliasSimple(ledger, 'email', value, source_ref);
  }
  const domainEntry = getOrAllocate(ledger, 'domain', parts.domain, {
    via_side_effect_of: 'email',
  });
  const composite = `${parts.local}@${parts.domain}`;
  // ⛔ An address the ledger holds keeps its alias, even once its owner is known:
  // a token that changes mid-conversation is worse than one that never linked.
  // Checked before the owner lookup, so a held address mints no name row.
  const held = ledger.byKindRealValue.get(kindKey('email_local', composite));
  if (held !== undefined) return `${asWritten(ledger, held, written).alias_value}@${domainEntry.alias_value}`;
  // D-227 — when the local part RENDERS a known contact's name, the composite
  // carries that person's alias instead of an opaque `m<N>`, so the model can
  // see WHOSE address this is: `pii.Person1@d1.invalid`. The domain half is
  // untouched, so two people at one company still share `d1` and "they work
  // together" survives.
  //
  // ⛔ ONE TOKEN PER ADDRESS. Sarah with both `sarah.chen@acme.com` and
  // `sarahchen@acme.com` must not share `pii.Person1`, or restore could not tell
  // them apart — the hard round-trip invariant. D-227 let the first address earn
  // the person and dropped the rest to `m<N>`; D-326 keeps the person on every
  // one and makes the later ones unique by their own slot: `pii.Person1.m2`.
  //
  // D-326 — WHOSE address is decided by the owner's data when the request knows it
  // (`Ledger.ownerOfEmail`, the contact the address belongs to), and the owner's
  // NAME row is allocated here as a side effect, exactly as the domain row is: the
  // two halves of the composite are aliased together, whichever reached the ledger
  // first, however the address is spelled. Without it, D-227's spelling rule
  // (`personAliasForEmailLocal`) still links an address that renders a known name.
  const owner = ledger.ownerOfEmail?.(composite);
  const personAlias = owner !== undefined && owner.trim().length > 0
    ? getOrAllocate(ledger, 'name', owner).alias_value
    : personAliasForEmailLocal(ledger, parts.local);
  // ⛔⛔ GLOBAL, NOT PER-DOMAIN. `byKindBaseAlias` keys on the BASE alone
  // (`email_local::pii.Person1`), so `pii.Person1@d1.invalid` and
  // `pii.Person1@d2.invalid` collapse to ONE ledger row and restore returns
  // whichever was written last. Caught by a round-trip probe: Sarah's
  // `sarah.chen@acme.com` restored to `sarah-chen@other.com`. The existing
  // `m<N>` counter is global for exactly this reason — every composite's base is
  // unique. So the bare person alias is minted ONCE, for the first address; every
  // later one, at any domain, appends its own slot (`pii.Person1.m<N>`), which is
  // as unique as `m<N>` and still says whose it is. `stripAliasSuffix` keeps that
  // segment in the base, and `overlapSuffix` never emits an `m<N>`-shaped word.
  const taken = personAlias !== undefined && [...ledger.byKindRealValue].some(
    ([key, e]) => key.startsWith('email_local::')
      && e.alias_value === personAlias
      && e.real_value !== composite,
  );
  const emailEntry = getOrAllocate(ledger, 'email_local', composite, {
    via_side_effect_of: 'email',
    ...(source_ref ? { source_ref } : {}),
    ...(personAlias === undefined
      ? {}
      : { aliasBuilder: (n: number) => {
          const alias = taken ? `${personAlias}.m${n}` : personAlias;
          return { alias_value: alias, base_alias: alias };
        } }),
  });
  return `${asWritten(ledger, emailEntry, written).alias_value}@${domainEntry.alias_value}`;
};

/**
 * URL field aliasing — spec §"Alias vocabulary" lines 173-178. On parse
 * success: 'domain' side-effect + compose `<scheme>://d<N>.invalid<path>`.
 * On parse failure: bare `Url<N>` fallback row keyed on the full URL.
 */
const aliasUrl = (
  ledger: Ledger,
  value: string,
  source_ref?: string,
): string => {
  const parts = splitUrl(value);
  if (!parts) {
    return aliasSimple(ledger, 'url', value, source_ref);
  }
  const domainEntry = getOrAllocate(ledger, 'domain', parts.host, {
    via_side_effect_of: 'url',
  });
  return `${parts.scheme}://${domainEntry.alias_value}${parts.rest}`;
};

/**
 * Phone field aliasing — spec §"Alias vocabulary" line 156. E.164 parses
 * to country ISO; the suffix-attached `pii.Phone<N>.<iso>` is what the LLM
 * sees. Parse failures fall back to bare `pii.Phone<N>`.
 *
 * Restore uses base-alias lookup (`pii.Phone<N>`) so the LLM can drop or
 * mutate the suffix without breaking round-trip.
 */
const aliasPhone = (
  ledger: Ledger,
  value: string,
  source_ref?: string,
): string => {
  const iso = parsePhoneCountryIso(value);
  return getOrAllocate(ledger, 'phone', value, {
    ...(source_ref ? { source_ref } : {}),
    aliasBuilder: (n) => {
      const base = `${PII_ALIAS_PREFIX}Phone${n}`;
      return { alias_value: iso ? `${base}.${iso}` : base, base_alias: base };
    },
  }).alias_value;
};

/**
 * Address field aliasing — spec §"Alias vocabulary" line 157. Structured
 * input composes `pii.Address<N>.<city>[.<state>].<country_iso>`; parse failures
 * fall back to bare `pii.Address<N>`.
 */
const aliasAddress = (
  ledger: Ledger,
  value: string,
  source_ref?: string,
): string => {
  const parts = parseAddressComponents(value);
  return getOrAllocate(ledger, 'address', value, {
    ...(source_ref ? { source_ref } : {}),
    aliasBuilder: (n) => {
      const base = `${PII_ALIAS_PREFIX}Address${n}`;
      if (!parts || !parts.country_iso) {
        return { alias_value: base, base_alias: base };
      }
      const segs: string[] = [base];
      if (parts.city) segs.push(parts.city);
      if (parts.state) segs.push(parts.state);
      segs.push(parts.country_iso);
      return { alias_value: segs.join('.'), base_alias: base };
    },
  }).alias_value;
};

/** D-167 — the canonical structured-address shape (internal design notes MailingAddress),
 *  plus the aliases vendors actually use. Read only to DERIVE composite match-forms; the
 *  record's own fields are aliased leaf-by-leaf as always, so the object never collapses. */
export interface AddressComponents {
  readonly street?: string;
  readonly city?: string;
  readonly state?: string;
  readonly postal?: string;
  readonly country?: string;
}

const ADDRESS_KEYS: Readonly<Record<keyof AddressComponents, readonly string[]>> = Object.freeze({
  street: ['address1', 'address_1', 'street', 'street1', 'line1'],
  city: ['city', 'locality', 'town'],
  state: ['state', 'region', 'province'],
  postal: ['zip', 'postal_code', 'postcode', 'zip_code'],
  country: ['country'],
});

/** The COARSE leaves that stay VISIBLE in a structured address.
 *
 *  This is a DESIGN PREFERENCE, not a comfort compromise (owner, 2026-07-12): **we want the
 *  LLM to be location-aware.** A model that cannot see `Mountain View, CA` cannot reason
 *  about the timezone, the working hours, the currency, the jurisdiction, or whether two
 *  people are in the same place — and those are things Recued exists to do. The precise
 *  identifiers (street line, postcode) are what pinpoint a household, and those ARE aliased;
 *  the region is what makes the model useful, and it stays. The geo-suffixed alias
 *  (`pii.Address1.mountain-view.ca`) carries the same grain even where the run is replaced.
 *
 *  So: do NOT "tighten" this by aliasing city / state / country. It would not be a stricter
 *  version of the same design — it would be a different, worse product. (Open-question #9.)
 *
 *  ⛔ **The POSTCODE is deliberately absent from this set** — it is a precise identifier and
 *  IS aliased at its leaf. Anything deriving a coarse-address rule must import THIS const
 *  rather than restate it: D-213's flat projector once carried its own copy, and three
 *  documents drifted into calling the postcode coarse (D-213
 *  § "T2′ — the POSTCODE is not coarse"). Exported for that reason. */
export const ADDRESS_COARSE_KEYS: ReadonlySet<string> = new Set([
  ...ADDRESS_KEYS.city,
  ...ADDRESS_KEYS.state,
  ...ADDRESS_KEYS.country,
]);

/** Read the canonical address components out of a structured record. Returns undefined when
 *  the object carries none of them (not an address → the caller fails closed instead). */
export const readAddressComponents = (
  value: Record<string, unknown>,
): AddressComponents | undefined => {
  const out: Record<string, string> = {};
  for (const [slot, keys] of Object.entries(ADDRESS_KEYS)) {
    for (const key of keys) {
      const v = value[key];
      if (typeof v === 'string' && v.trim().length > 0) {
        out[slot] = v.trim();
        break;
      }
    }
  }
  return Object.keys(out).length === 0 ? undefined : (out as AddressComponents);
};

/**
 * D-167 — the ADDRESS analogue of `phoneMatchDigits` / the email→domain decomposition: the
 * layouts a known address plausibly appears in, in RAW TEXT.
 *
 * WHY THIS EXISTS (owner's design). A postal code cannot be matched on its own: `94043` is
 * indistinguishable from an invoice number, so `scanContent` withholds any all-digit value
 * (see the guard there) and the postcode leaks in prose. But we are not limited to the bare
 * token — **the record hands us the whole address**, so we know the postcode's NEIGHBOURS.
 * A postcode is virtually always written adjacent to its city and/or state, with optional
 * commas — so we look for those COMBINATIONS instead. `Mountain View, CA 94043` matches;
 * `invoice 94043` cannot, because the bare postcode is deliberately never a form.
 *
 * Exactly the email/domain trick: aliasing `alice@acme.com` teaches the ledger the DOMAIN,
 * which then anchors a composite match (`<anything>@acme.com`). Here the city/state anchor
 * the postcode.
 *
 * The forms carry the city/state INSIDE the matched run, so replacing the run with the
 * geo-suffixed alias (`pii.Address1.mountain-view.ca`) keeps the region legible to the model
 * — which is the whole point of the geo suffix (open-question #9 keeps city-grain visible).
 * Longest-first matching in `scanContent` means the richest present layout wins.
 *
 * ─── KNOWN LIMITATION, NOT A GAP (owner, 2026-07-12) ───────────────────────────────────
 * The forms are matched LITERALLY, so an ABBREVIATION written out long-hand does not match:
 * a record holding `state: 'CA'` produces the form `Mountain View, CA 94043`, and prose that
 * says `Mountain View, California 94043` matches NOTHING — the postcode stays raw there. Same
 * class for street abbreviations (`Parkway` vs `Pkwy`, `Street` vs `St`).
 *
 * This is DELIBERATE and must not be "fixed" reflexively. Expanding abbreviations means
 * shipping and maintaining a synonym table per country, and every synonym is another chance
 * to over-match — and this file's whole history is that OVER-aliasing (corruption, false
 * identity) costs more than a miss. D-167's stance is explicit: *aliasing may MISS; the HARD
 * invariant is RESTORE*. A missed postcode is a miss. Treat it as such; do not file it as a
 * defect, and do not add a synonym table without an owner decision.
 */
export const addressMatchForms = (parts: AddressComponents): string[] => {
  const { city, state, postal } = parts;
  // Only POSTAL-bearing forms are generated. The street line needs no help — it is
  // multi-token and distinctive, so its own leaf row already matches it in prose. The
  // postcode is the one component that cannot stand alone, so these forms exist purely to
  // give it its neighbours. Nothing here is ever a lone token.
  if (!postal) return [];
  const forms = new Set<string>();
  const add = (...segments: readonly string[]): void => {
    if (segments.length < 2) return; // NEVER a bare postcode — that is the whole point
    forms.add(segments.join(', '));
    forms.add(segments.join(' '));
    // The everyday US layout: comma after the city, space before the postcode.
    if (segments.length >= 3) {
      forms.add(`${segments.slice(0, -1).join(', ')} ${segments[segments.length - 1]!}`);
    }
  };
  if (city && state) add(city, state, postal);
  if (city) add(city, postal);
  if (state) add(state, postal);
  return [...forms];
};

/** Register the composite address forms as CONTENT-SCAN targets.
 *
 *  STRUCTURE-SAFE BY CONSTRUCTION — and this is the crux of the owner's objection that
 *  collapsing `{street, city, state, zip, country}` into one `address1` would break the shape
 *  on the way back. The composite entry is **never written into a field**. The record's own
 *  leaves keep their own per-leaf aliases and restore independently, so the object stays an
 *  object. This entry exists ONLY so `scanContent` can recognise the address written out in
 *  PROSE, and it restores to the run it matched — no structure to lose, because prose has
 *  none.
 *
 *  All forms point at the SAME entry (the phone-variant mechanism: many `real_value` keys,
 *  one row), so every layout aliases identically and restore is unambiguous. */
const registerAddressComposite = (
  ledger: Ledger,
  parts: AddressComponents,
  source_ref?: string,
): void => {
  for (const form of addressMatchForms(parts)) {
    // Each layout is its OWN ledger row, keyed on the exact text it will match. It has to
    // be: `scanContent` builds its pattern from `entry.real_value`, so pointing several
    // keys at one row would match only that row's own text. Its own row also keeps RESTORE
    // EXACT — the alias returns the run that was actually replaced, never a richer address
    // than the prose contained. Unmatched rows cost nothing the model can see: they are
    // ledger-only, so it never learns an alias for a layout that did not appear.
    //
    // The alias keeps the GEO SUFFIX (`pii.Address4.mountain-view.ca`) even though the
    // matched run is being removed, so the model still gets region grain — the very thing
    // open-question #9 keeps city-grain visible for.
    getOrAllocate(ledger, 'address', form, {
      ...(source_ref ? { source_ref } : {}),
      aliasBuilder: (n) => {
        const base = `${PII_ALIAS_PREFIX}Address${n}`;
        const segs: string[] = [base];
        if (parts.city) segs.push(parts.city.toLowerCase().replace(/\s+/g, '-'));
        if (parts.state) segs.push(parts.state.toLowerCase().replace(/\s+/g, '-'));
        return { alias_value: segs.join('.'), base_alias: base };
      },
    });
  }
};

/* ──────────────── Content-pass scan ──────────────── */

const escapeRegExp = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface SiblingDecision {
  alias_value: string;
  base_alias: string;
}

/** Allocate a sibling row for a casing variant. The sibling is its own
 *  ledger row (so restore returns the variant's exact casing) but reuses
 *  the canonical's identity number with a `cap_` / `capN_` prefix so the
 *  LLM can see the relationship. */
const allocSibling = (
  ledger: Ledger,
  canonical: RedactionAliasEntry,
  variant_real_value: string,
): RedactionAliasEntry => {
  const existing = ledger.byKindRealValue.get(kindKey(canonical.kind, variant_real_value));
  if (existing) return existing;

  const siblingCount = (ledger.siblingCounters.get(canonical.alias_value) ?? 0) + 1;
  ledger.siblingCounters.set(canonical.alias_value, siblingCount);
  const prefix = siblingCount === 1 ? 'cap_' : `cap${siblingCount}_`;
  // `alias_value` is the full LLM-facing surface (`cap_pii.Address1.san-francisco.ca.usa`).
  // `base_alias` must use the SUFFIX-STRIPPED canonical (`cap_pii.Address1`), because
  // restore looks up byKindBaseAlias on `stripAliasSuffix(match)` — keying on the
  // full suffixed value here would miss for suffixed aliases (phone `.iso` /
  // address `.geo`), leaving an emitted sibling un-restorable. Canonical rows
  // key on the stripped base too (see each aliasBuilder's `base_alias`), so this
  // keeps siblings symmetric with them. `stripAliasSuffix`'s domain carve-out
  // leaves `d<N>.invalid` intact, so domain siblings stay `cap_d<N>.invalid`.
  const decision: SiblingDecision = {
    alias_value: `${prefix}${canonical.alias_value}`,
    base_alias:  `${prefix}${stripAliasSuffix(canonical.alias_value)}`,
  };

  // Bypass nextCounter — siblings share the canonical's identity number.
  const now = Date.now();
  const entry: RedactionAliasEntry = {
    scope_id: ledger.scope_id,
    kind: canonical.kind,
    real_value: variant_real_value,
    alias_value: decision.alias_value,
    first_observed_at: {},
    relationship_refs: [canonical.alias_value],
    created_at: now,
  };
  ledger.byKindRealValue.set(kindKey(canonical.kind, variant_real_value), entry);
  ledger.byKindBaseAlias.set(kindKey(canonical.kind, decision.base_alias), entry);
  return entry;
};

/** True when `rest` (the text immediately AFTER a matched value) begins another
 *  token/domain label — a label char, or a `.` then a label char — so the match
 *  is a PREFIX of a longer token and must NOT be aliased (`acme.community`,
 *  `acme.com.au`, `acme.com.рф`, `acme.comя`). A `.` before a NON-label char (a
 *  sentence-final period) is NOT a continuation, so the value still aliases.
 *  Unicode-aware (`\p{…}` + the `u` flag) and applied in CODE, NOT folded into the
 *  scanContent match regexes: those stay `/gi`, because adding `u` there would
 *  also make `i` Unicode-CASE-FOLD the value literal (e.g. `K` ↔ the Kelvin sign
 *  U+212A) — an unintended over-match across every kind.
 *  In a script written without spaces the next word stands right behind the value
 *  ("王芳说好", "ada@acme.com吧"): until 2026-12-25 it was read as part of it, and the
 *  name went out in clear. */
const startsLabelContinuation = (rest: string): boolean =>
  /^\.?[\p{L}\p{N}_-]/u.test(rest) && !startsUnspacedWord(rest);

/** A name, a company or a street line of two words or more. It is part of no other word, so a text may join more to it: an
 *  ending ("Ada Lindqvists Termin"), a file's ("CV_Ada Lindqvist.pdf", "12 Harbour Street.pdf"). ⛔ Not one word: "Stripe" is
 *  not in "stripes" or `stripe_id`. */
const isFullName = (kind: string, value: string): boolean =>
  (kind === 'name' || kind === 'org' || kind === 'address') && /\S\s+\S/u.test(value);
/** Whether a full name goes on in what follows it: by a letter that is not the "s" of a genitive, or by a digit, which would
 *  make another stand-in of `pii.Person1`. */
const fullNameGoesOn = (rest: string): boolean => /^(?!s(?![\p{L}\p{N}]))[\p{L}\p{N}]/iu.test(rest) && !startsUnspacedWord(rest);
/** Whether a hyphen joins another half to a person's name: "Anna-Lena Schmidt" is not Lena Schmidt, nor "Anna Schmidt-Weber"
 *  Anna Schmidt. "CV-" and "-PDF" are no halves of a name, and a company has none. `before`: the last 40 characters. */
const hasOtherHalf = (kind: string, name: string, before: string, rest: string): boolean => {
  if (kind !== 'name') return false;
  return /\p{Lu}\p{Ll}+-$/u.test(before) || /^-\p{Lu}\p{Ll}/u.test(rest)
    || (name === name.toUpperCase() && (/\p{Lu}{3}-$/u.test(before) || /^-\p{Lu}{3}/u.test(rest)));
};

/** Non-ASCII letters an email LOCAL PART may carry in the content pass — Latin
 *  (Latin-1, Extended-A/B, Extended Additional), Greek, Cyrillic — as code-unit
 *  ranges, so the pattern stays `/gi` (see `startsLabelContinuation`).
 *  ⚠ Deliberately NOT every letter: CJK / Thai are written without spaces, so an
 *  adjacent word (`发给maya@…`) would be swallowed into the address and a
 *  model-chosen recipient would restore to the wrong one. */
const EMAIL_LOCAL_LETTERS =
  '\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u0370-\\u037D\\u037F-\\u0386\\u0388-\\u03FF\\u0400-\\u052F\\u1E00-\\u1FFF';
/** Combining diacritics (a decomposed `é`) — inside a local part, never its start. */
const EMAIL_LOCAL_MARKS = '\\u0300-\\u036F';
const EMAIL_LOCAL_CHAR = new RegExp(`[\\w.+${EMAIL_LOCAL_LETTERS}${EMAIL_LOCAL_MARKS}-]`, 'i');
/** What makes one word with a full name behind it: a letter or a digit, and the mark of a stand-in in another spelling
 *  (`cap_`). */
const RUNS_INTO_FULL_NAME = '[A-Za-z0-9]|cap\\d*_';

/** Digits-only view of a phone string — strips `+`, spaces, and every
 *  separator so two layouts of the SAME number compare equal. */
const phoneDigits = (s: string): string => s.replace(/\D+/gu, '');

/** Separators allowed BETWEEN digits when matching a known phone in an
 *  arbitrary layout — space, `.`, `(`, `)`, `+`, `-`. Deliberately excludes
 *  `\s` (no newline) so a match can't span lines, and excludes digits so the
 *  per-phone pattern matches EXACTLY that phone's digit count (can't over-grab
 *  an adjacent number). */
const PHONE_INNER_SEP = phoneSeparator.source + '*';

/** Right after a line break or a tab as JSON writes one (`\n`). The letter belongs to the sign, so the word after it begins
 *  here: in the text a `json_stringify` step makes, and in every packet, which is JSON. ⛔ Read as a letter, it ran into the
 *  name after it. Until 2026-12-25 a name at the start of a line went to the AI in clear in such a text, an address there
 *  became the stand-in of another (`nada@…`), and a stand-in that a packet held only at the start of a line stayed in the
 *  answer the owner read. */
const AFTER_JSON_BREAK = '(?<=\\\\[nrt])';
const NOT_IN_JSON_BREAK = '(?<!\\\\(?=[nrt]))';
const HOLDS_JSON_BREAK = /\\[nrt]/;

/** An `http(s)` URL in prose, up to whitespace, a quote, an angle bracket or a
 *  backslash, or a sign with the next one right behind it (a list joined by commas:
 *  read as ONE link until 2026-12-25). Sentence punctuation and an unbalanced closing
 *  bracket at its end are not part of it (`unknownUrlEnd`). */
const URL_IN_TEXT = /(?:\b|(?<=\\[nrt]))https?:\/\/(?:(?![,;|]https?:\/\/)[^\s<>"'`\\])+/gi;

/** Where a URL matched by `URL_IN_TEXT` really ends: without trailing sentence
 *  punctuation (`…/pricing.`) or a closing bracket it does not open
 *  (`(see https://x.test/a)`), so the prose around it is never swallowed. */
const unknownUrlEnd = (match: string): number => {
  let end = match.length;
  for (;;) {
    const last = match[end - 1];
    if (last === undefined) return end;
    if ('.,;:!?'.includes(last)) { end -= 1; continue; }
    const open = last === ')' ? '(' : last === ']' ? '[' : last === '}' ? '{' : undefined;
    if (open !== undefined) {
      const head = match.slice(0, end);
      if (head.split(open).length - 1 < head.split(last).length - 1) { end -= 1; continue; }
    }
    return end;
  }
};

/** An issued alias host (`d3.invalid`): a URL or address already aliased. */
const ALIAS_DOMAIN = /^d\d+\.invalid$/i;

/** An email address the ledger does not know: `local@domain.tld`, the top-level
 *  label LETTERS only, so a package version (`react@18.3.1`) is not one. The
 *  local part takes the same letters as the domain-anchored pass. */
const UNKNOWN_EMAIL_IN_TEXT = new RegExp(
  `(?:${AFTER_JSON_BREAK}|(?<![\\w.+%${EMAIL_LOCAL_LETTERS}${EMAIL_LOCAL_MARKS}-])${NOT_IN_JSON_BREAK})`
    + `([\\w${EMAIL_LOCAL_LETTERS}][\\w.+%${EMAIL_LOCAL_LETTERS}${EMAIL_LOCAL_MARKS}-]*)`
    + '@((?:[a-z0-9-]+\\.)+[a-z]{2,})(?![\\w-])(?!\\.[\\w-])',
  // `gi`, never `u`, as the domain-anchored pattern: no Unicode case folding.
  'gi',
);

/** Whether `text` holds an email address or `http(s)` URL that `scanContent`
 *  aliases without a ledger anchor (2026-10-24) — by the SAME patterns, so a
 *  caller deciding whether to run the pass at all cannot disagree with the pass.
 *  An alias already issued (`m1@d1.invalid`, `https://d2.invalid/x`) does not
 *  count. */
export const hasShapeToAlias = (text: string): boolean => {
  if (typeof text !== 'string' || text.length === 0) return false;
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const parts = splitUrl(match[0].slice(0, unknownUrlEnd(match[0])));
    if (parts !== undefined && !ALIAS_DOMAIN.test(parts.host)) return true;
  }
  for (const match of text.matchAll(UNKNOWN_EMAIL_IN_TEXT)) {
    if (!ALIAS_DOMAIN.test(match[2] ?? '')) return true;
  }
  return false;
};

const knownPhoneVariants = (entries: RedactionAliasEntry[]): PhoneVariant[] => {
  // Not a number's other spellings (`asWritten`), which are the literal loop's: their digits would tally as a second contact's.
  const phoneEntries = entries.filter(
    (e) => e.kind === 'phone' && !e.alias_value.startsWith('cap'),
  );
  const runTally = new Map<string, number>();
  const tallyRun = (d: string): void => { runTally.set(d, (runTally.get(d) ?? 0) + 1); };
  for (const e of phoneEntries) {
    const full = phoneDigits(e.real_value);
    if (full.length >= 7) tallyRun(full);
    const national = nationalPhoneDigits(e.real_value);
    if (national !== undefined && national.length >= 7 && national !== full) tallyRun(national);
  }
  const phoneVariants: PhoneVariant[] = [];
  for (const e of phoneEntries) {
    const full = phoneDigits(e.real_value);
    if (full.length >= 7) {
      phoneVariants.push({ digits: full, entry: e, national: false, trunkZero: false });
    }
    const parsed = splitE164(e.real_value);
    if (
      parsed !== undefined && parsed.national.length >= 7 && parsed.national !== full
      && runTally.get(parsed.national) === 1
    ) {
      phoneVariants.push({
        digits: parsed.national,
        entry: e,
        national: true,
        trunkZero: TRUNK_ZERO_ISO.has(parsed.iso),
      });
    }
  }
  return phoneVariants.sort((a, b) => b.digits.length - a.digits.length);
};

const literalRows = (ledger: Ledger): RedactionAliasEntry[] =>
  [...ledger.byKindRealValue.values()].filter(e => e.kind !== 'email_local' && e.real_value.length > 0)
    .sort((a, b) => b.real_value.length - a.real_value.length);

/**
 * Content-pass — substring-replace ledger-known real values, plus three
 * allocations anchored by an unmistakable SHAPE rather than by the ledger.
 *
 * Spec §"Runtime flow" step 3:
 *   - protect complete domain-anchored emails before scanning their components
 *   - iterate ledger entries longest-real-value-first
 *   - case-insensitive word-boundary substring match
 *   - exact equality reuses canonical alias; casing differences allocate
 *     a sibling row keyed on the variant casing
 *   - domain-anchored email completion: `[^@\s]+@<known_domain>` →
 *     allocate fresh email_local and emit `m<N>@d<N>.invalid`
 *   - NO NER, and no fresh allocation for an unanchored name, org, phone or
 *     street; unknown spans of those pass through unchanged
 *
 * 2026-10-24 (owner decision, D-167 amendment) — an email or `http(s)` URL is PII
 * whether or not the ledger knows it, and its shape is unambiguous, so step 3d's
 * "no regex extraction without a ledger anchor" no longer covers those two:
 *   - an `http(s)` URL whose host the ledger does not hold becomes ONE whole-URL
 *     alias (`pii.Url<N>`): its path and query are where a token or a document id
 *     sits, so hiding the host alone would hide the least of it. Runs FIRST, on
 *     the text as written, so the alias's real value is the raw URL (an address
 *     or a name inside it is part of the URL, never aliased into it). A URL on a
 *     KNOWN host is left to the domain pass and keeps `https://d<N>.invalid/path`,
 *     the form its field gets, so one URL never changes alias mid-session.
 *   - an address at a domain the ledger does not hold is aliased like any other
 *     (`aliasEmail`), after the domain-anchored pass and before names are
 *     replaced, so a name inside it cannot be aliased into its local part.
 *   The recall path already seeded every email in recalled text this way.
 */
export const scanContent = (
  ledger: Ledger,
  text: string,
  counters?: RedactionCounters,
): { text: string; replacements: number } => {
  checkScan(ledger.byKindRealValue);
  return scanText(ledger, text, counters);
};

const scanText = (
  ledger: Ledger,
  text: string,
  counters?: RedactionCounters,
): { text: string; replacements: number } => {
  if (typeof text !== 'string' || text.length === 0) {
    return { text, replacements: 0 };
  }

  // Snapshot ledger entries so we don't iterate over our own newly-allocated
  // siblings inside the same pass.
  const index = scanIndex(ledger.byKindRealValue, knownPhoneVariants);
  const literals = index === undefined ? literalRows(ledger) : undefined;

  let working = text;
  let replacements = 0;
  const holdsJsonBreak = HOLDS_JSON_BREAK.test(text);
  const startsHere = (boundary: string): string => (holdsJsonBreak ? `(?:${boundary}|${AFTER_JSON_BREAK})` : boundary);

  // A URL on a host the ledger does not hold → one whole-URL alias (see above).
  working = working.replace(URL_IN_TEXT, (match: string) => {
    const end = unknownUrlEnd(match);
    const url = match.slice(0, end);
    const parts = splitUrl(url);
    if (parts === undefined || ALIAS_DOMAIN.test(parts.host)) return match;
    if (ledger.byKindRealValue.has(kindKey('domain', parts.host))) return match;
    replacements += 1;
    return aliasSimple(ledger, 'url', url) + match.slice(end);
  });

  const replaceKnownValue = (candidate: Candidate<RedactionAliasEntry>): void => {
    const entry = candidate.row;
    const real = entry.real_value;
    if (!real || real.length === 0) return;
    // A bare ALL-DIGIT value is too ambiguous to blind-replace in prose. A US postal code
    // `94043` is indistinguishable from `invoice 94043` — and replacing both with the SAME
    // alias does not merely mangle a number, it asserts a FALSE EQUALITY: the model reads
    // `invoice pii.Address1` and `zip pii.Address1` and concludes the invoice number IS the
    // contact's postcode. A false identity is worse than a redaction. (Measured before this
    // guard: `invoice 94043 paid` → `invoice pii.Address1 paid`.)
    //
    // This is NOT "postcodes are unsafe to scan". UK (`SW1A 1AA`) and Canadian (`K1A 0B1`)
    // postcodes are ALPHANUMERIC, hence distinctive, and keep scanning correctly — any bare
    // occurrence of them really IS the postcode. The hazard is precisely the all-digit
    // formats (US / DE / FR / …), which is exactly what this predicate selects.
    //
    // `phone` is EXEMPT: it owns its digit logic (the ≥ 7-digit floor in `phoneMatchDigits`
    // plus the deliberate national / trunk-zero variant rows, which are all-digit by
    // construction). Guarding it here would silently break known-phone matching in prose —
    // the very class of regression this file exists to prevent.
    //
    // The value is still ALIASED AT ITS FIELD, so the record's postcode never egresses; only
    // the blind prose replacement is withheld, and RESTORE is unaffected (it reads
    // `byKindBaseAlias`). A postcode written out in free prose is an accepted miss — D-167:
    // "aliasing may MISS; the HARD invariant is RESTORE".
    if (!isBlindReplaceableKnownValue(entry.kind, real)) return;
    // Leading boundary: the `@` in the lookbehind shields a bare 'domain' row
    // from matching inside an already-aliased email shape (`m1@acme.com`) — that
    // span is protected by the email pass; we replace bare mentions only.
    // Trailing boundary: the ASCII lookaheads reject a word char or `-` directly
    // after the value plus a `.`+ASCII-label continuation; the Unicode tail (a
    // sentence-final period `Bob.` / `acme.com.` — MATCH — vs a longer Unicode
    // label `acme.com.рф` — REJECT) is settled by `startsLabelContinuation` in
    // the callback, so this regex stays `/gi` and never case-folds the value.
    // ⛔ A value right before `@` STILL MATCHES — only an ISSUED alias domain
    // (`@d<N>.invalid`) is excluded, so a contact named `m2` cannot rewrite the
    // `m2@d1.invalid` the email pass just emitted. Excluding every `@` (as briefly
    // shipped) sent `maya@newco.io` RAW whenever the domain was unknown.
    // A full name has more room on both sides (`isFullName`).
    const full = isFullName(entry.kind, real);
    const pattern = full
      ? `${startsHere(`(?<!${RUNS_INTO_FULL_NAME})`)}${escapeRegExp(real)}(?!@d\\d+\\.invalid)`
      : `${startsHere('(?<![\\w.@-])')}${escapeRegExp(real)}(?![\\w-])(?!@d\\d+\\.invalid)(?!\\.[\\w-])`;
    working = replaceMatches(candidate, working, pattern, ({ 0: match, index }) => {
      const behind = working.slice(index + match.length);
      // A Unicode label continuation the ASCII lookaheads can't see → leave raw.
      if ((full ? fullNameGoesOn(behind) || hasOtherHalf(entry.kind, match, working.slice(Math.max(0, index - 40), index), behind) : startsLabelContinuation(behind))
        || staysAsAWord(ledger, entry, match)) return;
      // What would be read as the stand-in's own ending ("Acme & Sons.acme.com") is part of what it stands for here.
      const written = full ? match + behind.slice(0, ownEndingOf(entry, behind).length) : match;
      replacements += 1;
      if (written !== real) return { value: allocSibling(ledger, entry, written).alias_value, length: written.length };
      return entry.kind === 'email_local' ? composeEmailAlias(ledger, entry) : entry.alias_value;
    });
  };

  // email_local rows never scan as literals: complete addresses are the email
  // pass's. A value CONTAINING `@` (an id like `crm:maya@client.test:42`) goes
  // BEFORE that pass, or the pass would alias the address inside it and the
  // whole value could no longer match — `crm:m1@d1.invalid:42` instead of one
  // `pii.Id1`. Both loops keep the longest-first order.
  const beforeEmail = index?.beforeEmail(() => working) ?? exhaustive(literals!.filter(e => e.real_value.includes('@')));
  for (const candidate of beforeEmail) replaceKnownValue(candidate);

  // Protect complete addresses before name/org replacement can change a
  // local part. Otherwise Maya -> pii.Person1 inside maya@client.test
  // produces a second email alias whose stored real value is already aliased,
  // so even an exact model echo cannot restore to the original address.
  // Domain anchoring and the existing label boundaries still apply.
  const domainEntries = scanIndex(ledger.byKindRealValue, knownPhoneVariants)?.domains(() => working)
    ?? exhaustive([...ledger.byKindRealValue.values()].filter(e => e.kind === 'domain'));
  for (const candidate of domainEntries) {
    const real_domain = candidate.row.real_value;
    if (!real_domain) continue;
    // Trailing boundary: ASCII lookaheads reject a word char or `-` and a
    // `.`+ASCII-label continuation directly after the domain; the Unicode tail (a
    // sentence-final period `acme.com.` — COMPLETE — vs a longer Unicode label
    // `acme.com.рф`, a DIFFERENT domain — REJECT) is settled by
    // `startsLabelContinuation` in the callback. Kept `/gi` (not `/giu`) so the
    // domain literal is never Unicode-case-folded. The original single `(?![\w.-])`
    // dropped the common sentence-final-period case (raw email — a coverage miss);
    // this boundary completes it while still blocking longer / IDN domains.
    // The local part also takes `EMAIL_LOCAL_LETTERS`: an ASCII-only local part
    // left `josé@client.test` wholly raw (neither half matched), and a partial
    // one (`ller@` inside `müller@`) mints an alias for a DIFFERENT address.
    const emailLikePattern = `${startsHere(`(?<![\\w.${EMAIL_LOCAL_LETTERS}${EMAIL_LOCAL_MARKS}-])${NOT_IN_JSON_BREAK}`)}`
      + `([\\w${EMAIL_LOCAL_LETTERS}]${EMAIL_LOCAL_CHAR.source}*)`
      + `@${escapeRegExp(real_domain)}(?![\\w-])(?!\\.[\\w-])`;
    working = replaceMatches(candidate, working, emailLikePattern, ({ 0: _full, 1: local, index: offset }) => {
      // A Unicode label continuation the ASCII lookaheads can't see → leave raw.
      if (startsLabelContinuation(working.slice(offset + _full.length))) return;
      const full_email = `${String(local).toLowerCase()}@${real_domain}`;
      replacements += 1;
      // D-326 — the same rule as every other address: its person when the ledger
      // knows its owner or its spelling earns one (the domain row is already held).
      return aliasEmail(ledger, full_email, undefined, _full);
    }, EMAIL_LOCAL_CHAR);
  }

  // An address at a domain the ledger does not hold (2026-10-24, see above):
  // aliased whole, and its domain row allocated with it, before names are
  // replaced so a name cannot be aliased into its local part. An issued alias
  // (`m1@d1.invalid`) is not an address.
  working = working.replace(UNKNOWN_EMAIL_IN_TEXT, (full: string, local: string, domain: string, offset: number, str: string) => {
    if (ALIAS_DOMAIN.test(domain)) return full;
    if (startsLabelContinuation(str.slice(offset + full.length))) return full;
    replacements += 1;
    return aliasEmail(ledger, `${String(local).toLowerCase()}@${String(domain).toLowerCase()}`, undefined, full);
  });

  const afterEmail = index?.afterEmail(() => working) ?? exhaustive(literals!.filter(e => !e.real_value.includes('@')));
  for (const candidate of afterEmail) replaceKnownValue(candidate);

  // Phone-variant pass — alias a KNOWN ledger phone typed in any separator
  // layout (the literal loop above only catches the stored form,
  // `+14155550199`). Each phone contributes up to two digit runs, each matched
  // EXACTLY (its digit sequence with arbitrary separators BETWEEN digits,
  // bounded by non-word on both sides — so it can't be sandwiched in an id
  // `ABC14155550199XYZ`, merge with an adjacent number `…0199 650…`, or swallow
  // a trailing one `…0199 2pm`):
  //   - the FULL E.164 run (with country code) — globally unambiguous; and
  //   - when a known country code parses off, the NATIONAL run (`+14155550199`
  //     → `4155550199`, the layout a user typically types as `(415) 555-0199`).
  //     For a country that DROPS a leading `0` trunk in E.164 (`TRUNK_ZERO_ISO`
  //     — UK `020 7946 0958`), the national pattern also tolerates that optional
  //     `0`; NANP and other no-trunk countries do NOT, so a stray `0<national>`
  //     can't false-alias to a US contact.
  // The national run is anchored but ambiguous in two ways the full run isn't,
  // so it carries extra guards:
  //   - DEDUP: a national run shared by ≥2 ledger phones — or equal to another
  //     phone's full run — is dropped (`runTally`), since aliasing it would
  //     coin-flip which contact it restores to.
  //   - NOT A LONGER NUMBER'S TAIL: the `(?<![+\d]…)` lookbehind rejects a
  //     national run preceded (through phone separators) by a `+` OR a bare
  //     digit — i.e. the tail of a DIFFERENT country/trunk-prefixed number in
  //     the text, written `+1 207 946 0958` OR plain `1-207-946-0958`, must not
  //     match a UK contact's `2079460958`. The national prefix is `[(]*` (no
  //     `+`) so `+<national>` never matches either. (Accepted over-rejection: a
  //     contact's own national run preceded by an UNRELATED bare number through
  //     only separators — `order 12 415 555 0199` — is left raw rather than risk
  //     mis-restoring a longer number; the full E.164 form still aliases.)
  // Apply LONGER runs first (sort desc) so a full-form mention is consumed whole
  // before a shorter national run could strip only its tail. An unknown country
  // code (absent from the ISO table) yields only the full run. Ledger-anchored,
  // NO NER, NO fresh allocation — an unknown phone has no entry, so it never
  // reaches this pass.
  // A hit spans the digits and any inner separators. The expression also
  // gets to try a leading plus, opening brackets and the optional trunk zero.
  const phoneVariants = scanIndex(ledger.byKindRealValue, knownPhoneVariants)?.phones(() => working)
    ?? exhaustive(knownPhoneVariants([...ledger.byKindRealValue.values()]));
  for (const candidate of phoneVariants) {
    const { digits, entry, national, trunkZero } = candidate.row;
    const body = digits.split('').join(PHONE_INNER_SEP);
    const pattern = national
      ? `(?<![+\\d][\\d ().+-]{0,18})${startsHere('(?<![\\w])')}[(]*${trunkZero ? '0?' : ''}${body}(?![\\w])`
      : `${startsHere('(?<![\\w])')}[+(]*${body}(?![\\w])`;
    working = replaceMatches(candidate, working, pattern, ({ 0: match, index: offset }) => {
      replacements += 1;
      // "(415) 555 0199" has a bracket of its own, "call me (415 555 0199)" the sentence's: it was lost until 2026-12-25.
      const bracket = /^\(*/.exec(match)![0].slice(0, Math.max(0, match.split('(').length - match.split(')').length)), written = match.slice(bracket.length);
      // Behind a letter its "+" stays in the text ("Tel+1415…"), so the number comes back without one: "++1415…" until then.
      return bracket + (working[offset - 1] === '+' ? allocSibling(ledger, entry, written) : asWritten(ledger, entry, written)).alias_value;
    }, trunkZero ? /[(0]/ : /[+(]/, '');
  }

  if (counters) counters.content_text_replacements += replacements;
  return { text: working, replacements };
};

/* ──────────── Aho-Corasick known-value content aliasing (D-167 P4) ──────────── */

/** A name/org value the PII-Value Registry knows about, with its ledger kind.
 *  The B4 single-token commonness filter (`shouldSeedEntityValue`) is the
 *  REGISTRY's gate — it owns the prompt-cache dependency — so the seeds reaching
 *  `buildKnownValueIndex` are already B4-filtered; this layer adds no commonness
 *  logic of its own (design §4 I4). */
export interface KnownValueSeed {
  readonly value: string;
  /** `address` (2026-07-12) carries STREET LINES only — multi-token, distinctive strings the
   *  A-C can match safely. NEVER a postcode (all digits → collides with invoice numbers) and
   *  NEVER a city/state/country: those are single common tokens that would over-alias, and the
   *  owner's ruling is that they stay VISIBLE so the model is location-aware. */
  readonly kind: 'name' | 'org' | 'address';
}

/** An identifier (email/phone) the registry RESOLVED from the text against its
 *  own indexes (the design §2 IDENTIFIERS path — extract-by-regex → exact
 *  lookup, done registry-side because the indexes are backend data). Passed to
 *  `aliasKnownValuesInContent` to seed alongside the A-C name/org discovery so
 *  ONE `scanContent` pass aliases all of them. `value` is the contact's canonical
 *  STORED form (full E.164 phone / canonical email), so the phone-variant /
 *  domain-anchored passes reconstruct every typed layout. */
export interface KnownValueIdentifierSeed {
  readonly kind: 'phone' | 'email' | 'url';
  /** ⚠ For `url`, the value MUST carry a scheme (`https://acme.com`). That is what makes
   *  `aliasUrl` emit the `domain` side-effect row (`acme.com` → `d1.invalid`), which is the
   *  whole point: the domain row is what lets the content pass alias EVERY layout of that host
   *  — `https://acme.com/login` → `https://d1.invalid/login`, bare `acme.com/x` → `d1.invalid/x`
   *  — while leaving a public host (`docs.python.org`) alone. A BARE domain seeded here parses
   *  as a non-URL and falls back to a whole-value `pii.UrlN`, which destroys the scheme/path
   *  AND never reaches the shared domain ledger. Measured; do not "simplify" it. */
  readonly value: string;
}

/** A built name/org matcher: the automaton + the per-pattern-index canonical
 *  value & kind to seed when present. Deduped by case-fold (one canonical per
 *  fold — `Acme`/`ACME` collapse, the casing variant being `scanContent`'s
 *  sibling job at replace time). Build ONCE per registry rebuild; reuse across
 *  `aliasKnownValuesInContent` calls (design §3 — A-C is build-once). */
export interface KnownValueIndex {
  readonly ac: AhoCorasick;
  /** Parallel to the automaton's pattern indices. */
  readonly meta: readonly KnownValueSeed[];
}

/** Build the name/org A-C index. Dedups per `(kind, match-fold)` so `Acme`/`ACME`
 *  of the same kind collapse to one canonical pattern (first seen wins;
 *  `scanContent` restores the exact casing variant via a sibling at replace time),
 *  while a value that is BOTH a name AND an org (across two contacts) keeps BOTH —
 *  each seeds its own kind, and `scanContent`'s longest-first replace deterministically
 *  picks one, so the alias kind is never decided by walk order. The fold is the
 *  automaton's own (`normalizeForMatch`), so dedup and matching can't disagree.
 *  Empty / whitespace-only values are dropped + edge whitespace trimmed (contact
 *  values are already clean, so this only hardens). The caller has applied B4
 *  (`shouldSeedEntityValue`); this normalises + dedups only. */
export const buildKnownValueIndex = (
  seeds: readonly KnownValueSeed[],
): KnownValueIndex => {
  const byKindFold = new Map<string, KnownValueSeed>();
  for (const seed of seeds) {
    if (typeof seed.value !== 'string') continue;
    const value = seed.value.trim();
    if (value.length === 0) continue;
    const key = `${seed.kind}\u0000${normalizeForMatch(value)}`;
    if (!byKindFold.has(key)) byKindFold.set(key, { value, kind: seed.kind });
  }
  const meta = [...byKindFold.values()];
  return { ac: buildAhoCorasick(meta.map((m) => m.value)), meta };
};

/**
 * D-167 P4 — SEED the session ledger with every known name/org/email/phone the
 * registry recognises in `text`, WITHOUT replacing anything. This is the discovery
 * half of `scanContent` SCALED, split out so a caller that already runs the
 * ledger-anchored alias passes (the chat egress) can seed the FULL cross-session
 * registry into its ledger and let those passes do the replacement — closing the
 * memory-recall leak ([[pii-memory-recall-leak-confirmed]]) without a second
 * deep-walk.
 *
 *   · NAME/ORG — one O(text) A-C pass finds the values present (boundary-verified
 *     to PARITY with `scanContent`, so a substring-only hit like `son` inside
 *     `comparison` never seeds); each is `getOrAllocate`d into the SESSION ledger.
 *   · IDENTIFIERS — each registry-resolved phone/email is `aliasIdentifierField`d
 *     (builds the phone ISO-suffix / email local+domain composite rows that
 *     `scanContent`'s phone-variant + domain-anchored passes alias).
 *
 * Idempotent (a value the prefetch already seeded reuses its alias). NO `counters`
 * bump — seeding is ledger prep, not a redaction event. Seeding into the SESSION
 * ledger keeps the hard zero-failure-restore invariant: the alias the model sees
 * is the one the ledger restore reads from.
 *
 * Boundary parity (the design §7 risk): the leading `(?<![\w.@-])` (ASCII) and the
 * trailing `startsLabelContinuation` (the SAME Unicode-aware label tail
 * `scanContent`'s callback uses), and for a full name its own two (`isFullName`),
 * are re-checked here, so a value only ever SEEDS on a genuinely word-bounded
 * occurrence; `scanContent` then re-applies the identical boundaries at replace time.
 */
export const seedKnownValuesFromContent = (
  ledger: Ledger,
  text: string,
  index: KnownValueIndex,
  identifierSeeds: readonly KnownValueIdentifierSeed[] = [],
): void => {
  if (typeof text !== 'string' || text.length === 0) return;

  // NAME/ORG — seed each canonical value with ≥ 1 boundary-valid span.
  const seededPatterns = new Set<number>();
  const runsIntoFullName = new RegExp(`(?:${RUNS_INTO_FULL_NAME})$`);
  for (const { end, patternIndex } of findAhoCorasickMatches(index.ac, text)) {
    if (seededPatterns.has(patternIndex)) continue; // already seeded (getOrAllocate is idempotent anyway)
    const seed = index.meta[patternIndex];
    if (seed === undefined) continue;
    const start = end - (index.ac.patternLengths[patternIndex] ?? 0);
    const full = isFullName(seed.kind, seed.value);
    const before = text.slice(Math.max(0, start - 40), start), rest = text.slice(end);
    // Leading boundary: ASCII `(?<![\w.@-])` — a word char / `.` / `@` / `-`
    // immediately before makes this a longer token's interior, not a mention,
    // unless it is the letter of a line break as JSON writes it (`\n`).
    if ((full ? runsIntoFullName : /[\w.@-]$/).test(before) && !HOLDS_JSON_BREAK.test(before.slice(-2))) continue;
    // Trailing boundary: the SAME Unicode-aware tail `scanContent` applies — a
    // letter/number/`_`/`-`, or `.`+such, right after is a label continuation —
    // plus its one `@` exclusion, an issued alias domain (`m2@d1.invalid`).
    if (full ? fullNameGoesOn(rest) || hasOtherHalf(seed.kind, text.slice(start, end), before, rest) : startsLabelContinuation(rest)) continue;
    if (/^@d\d+\.invalid/i.test(rest)) continue;
    seededPatterns.add(patternIndex);
    // ⛔ P1 — do not allocate what `scanContent` will refuse to replace. An
    // all-digit value (a US postcode, an id) is withheld from blind prose
    // replacement, so seeding it minted an alias the packet never carries.
    // Same predicate as the replace site, by construction.
    if (!isBlindReplaceableKnownValue(seed.kind, seed.value)) continue;
    // ⛔⛔ AN ADDRESS SEED MUST GO THROUGH `aliasAddress`, NOT THE DEFAULT NAMER.
    // `getOrAllocate` without an `aliasBuilder` mints a bare `pii.AddressN`, so a
    // recall-discovered address lost the GEO SUFFIX the structured path has always
    // produced (`pii.Address4.mountain-view.ca.usa`). That suffix is the entire
    // reason city/state may be swallowed by a composite match at all: the run is
    // removed, and the region grain comes back in the alias. Without it the model
    // is handed an address it cannot place — protection bought by destroying the
    // locale signal the exclusion exists to keep.
    // ⚠ Same function the structured leaf path uses, so a value discovered either
    // way lands on ONE ledger row and restores identically.
    if (seed.kind === 'address') {
      aliasAddress(ledger, seed.value);
      continue;
    }
    getOrAllocate(ledger, seed.kind, seed.value);
  }

  // IDENTIFIERS — registry-resolved phone/email rows.
  for (const seed of identifierSeeds) {
    aliasIdentifierField(ledger, seed.kind, seed.value);
  }
};

/** One durable-source value in the order the session recorded it. */
export interface AliasSlotSeed {
  readonly kind: Exclude<EntityFieldPrivacy, 'content'>;
  readonly value: string;
}

/**
 * D-167 — install a DETERMINISTIC slot ordering on a session ledger, so the same
 * person keeps the same alias number across process restarts.
 *
 * ⛔ The problem this fixes predates D-213. `nextCounter` numbers by ALLOCATION
 * ORDER, and the session ledger is RAM (it dies with the process, C3′). After a
 * restart the ledger is rebuilt from whichever packet happens to run next — so
 * `pii.Person1` could mean Alice before the restart and Danny after it. Live
 * turns stay internally consistent (durable rows are pre-alias and the tail is
 * real-valued), but `chat_egress` then holds two epochs of one session that use
 * the SAME token for different people, with nothing marking the boundary — which
 * silently falsifies the "align the two texts to recover the mapping" property
 * (D-213 §3.6).
 *
 * ⛔ Ordering alone is NOT sufficient, which is why this takes the SESSION's
 * durable values rather than the current packet's. The ledger accrues across
 * turns from whatever each packet contained; a rebuild triggered by turn 9 sees
 * only turn 9's packet, so traversing it deterministically still yields a
 * different assignment. The invariant is therefore: **the numbering is a pure
 * function of the session's durable rows.** `ordered` must be produced by a walk
 * that is stable as the session grows — OLDEST-first, so a budget-truncated
 * prefix stays the same prefix when rows are appended. (Newest-first would drift
 * every turn, restart or not.)
 *
 * 🔑 The numbering is derived by replaying `ordered` through the REAL
 * `aliasIdentifierField` against a throwaway ledger, then reading the insertion
 * order of its forward index. That is deliberate: email composites
 * (`m<N>@d<M>.invalid`), the domain namespace shared with `url`, phone/address
 * surfaces and any future kind get their slots from the same code that allocates
 * them, so this cannot drift from the live path the way a hand-mirrored kind
 * table would. Casing siblings are skipped — they share their canonical's number
 * and consume no slot (P7).
 *
 * Idempotent per ledger: a non-empty reservation map means an earlier epoch
 * already fixed the ordering and it wins. Values already allocated live, and
 * slots already taken, are skipped rather than reassigned.
 */
export const reserveAliasSlotOrdering = (
  ledger: Ledger,
  ordered: readonly AliasSlotSeed[],
): void => {
  if (ledger.slotReservations.size > 0 || ordered.length === 0) return;
  const probe = createLedger(ledger.scope_id);
  for (const seed of ordered) {
    if (typeof seed?.value !== 'string' || seed.value.length === 0) continue;
    aliasIdentifierField(probe, seed.kind, seed.value);
  }
  const perKind = new Map<LedgerKind, number>();
  for (const [key, entry] of probe.byKindRealValue) {
    // A casing sibling shares the canonical identity number (`cap_` / `capN_`)
    // and never advanced the probe's counter, so it must not advance ours.
    if (entry.relationship_refs !== undefined) continue;
    const n = (perKind.get(entry.kind) ?? 0) + 1;
    perKind.set(entry.kind, n);
    if (ledger.byKindRealValue.has(key)) continue;
    if (
      ledger.byKindBaseAlias.has(
        kindKey(entry.kind, defaultBaseAlias(entry.kind, n)),
      )
    ) {
      continue;
    }
    ledger.slotReservations.set(key, n);
    ledger.reservedSlotKeys.add(slotKey(entry.kind, n));
  }
};

/**
 * D-167 P4 — `scanContent` SCALED to the FULL contact registry: alias EVERY known
 * name/org/email/phone present in `text`. `seedKnownValuesFromContent` discovers +
 * seeds the registry values into the SESSION ledger, then `scanContent` aliases the
 * union (session ledger + the new seeds) in ONE pass — so all of `scanContent`'s
 * battle-tested logic (longest-first overlap, casing siblings, the phone-variant +
 * domain-anchored passes) applies uniformly to both. `counters` (when supplied) is
 * bumped ONLY by the `scanContent` replacement (`content_text_replacements`), never
 * double-counting a seed.
 */
export const aliasKnownValuesInContent = (
  ledger: Ledger,
  text: string,
  index: KnownValueIndex,
  identifierSeeds: readonly KnownValueIdentifierSeed[] = [],
  counters?: RedactionCounters,
): { text: string; replacements: number } => {
  if (typeof text !== 'string' || text.length === 0) return { text, replacements: 0 };
  seedKnownValuesFromContent(ledger, text, index, identifierSeeds);
  return scanContent(ledger, text, counters);
};

/** Internal — compose `m<N>@d<M>.invalid` from an email_local row by
 *  finding the matching domain row via the email_local's real_value. */
const composeEmailAlias = (ledger: Ledger, emailLocal: RedactionAliasEntry): string => {
  const parts = splitEmail(emailLocal.real_value);
  if (!parts) return emailLocal.alias_value;
  const dom = ledger.byKindRealValue.get(kindKey('domain', parts.domain));
  if (!dom) return emailLocal.alias_value;
  return `${emailLocal.alias_value}@${dom.alias_value}`;
};

/* ──────────────── Restore ──────────────── */

const stripAliasSuffix = (alias: string): string => {
  // Strip the geo/iso suffix from a readable-family alias, keeping its `pii.`
  // prefix (the prefix's own `.` is NOT a suffix separator). For `pii.Phone1.gb`
  // → `pii.Phone1`; `pii.Address1.san-francisco.ca.usa` → `pii.Address1`;
  // `cap_pii.Org1` (no geo suffix) → returns as-is.
  //
  // EXCEPT the domain alias `d<N>.invalid` (and its casing-sibling
  // `cap<N>_d<N>.invalid`): the `.invalid` is part of the base_alias itself
  // (the byKindBaseAlias key is `d<N>.invalid` / `cap_d<N>.invalid` — see
  // `defaultBaseAlias` + `allocSibling`), NOT a strippable geo/iso suffix.
  // Stripping it to `d<N>` / `cap_d<N>` makes `kindFromBase` miss, so a
  // content-scanned bare domain, its casing sibling, or a URL's aliased host
  // (`https://d<N>.invalid/...`) survives restore unchanged — a violation of the
  // hard round-trip invariant, since the substrate DID emit that alias.
  if (/^(?:cap\d*_)?d\d+\.invalid$/.test(alias)) return alias;
  // Skip past a leading `[cap<K>_]pii.` so the search for the geo/iso suffix
  // starts AFTER the prefix dot. An unprefixed alias (`m<N>`, reached via
  // split('@')[0]) has no match → from = 0, and with no further `.` it returns
  // as-is.
  const pref = alias.match(/^(?:cap\d*_)?pii\./);
  const from = pref ? pref[0].length : 0;
  // D-326 — a person's LATER address keeps its slot in the base:
  // `pii.Person1.m2.leo.marsh` → `pii.Person1.m2`, the row of THAT address. Cut at
  // the first dot it would restore to the person's first address instead — a send
  // to the wrong one. Safe for a bare name alias only because `overlapSuffix`
  // never emits an `m<N>`-shaped word.
  const later = pref ? /^Person\d+\.m\d+(?=\.|$)/.exec(alias.slice(from)) : null;
  if (later) return alias.slice(0, from + later[0].length);
  const dot = alias.indexOf('.', from);
  if (dot < 0) return alias;
  return alias.slice(0, dot);
};

const kindFromBase = (base: string): LedgerKind | undefined => {
  // Strip `cap[N]_` then the readable-family `pii.` prefix when present. The
  // unprefixed email_local (`m<N>`) / domain (`d<N>.invalid`) bases carry no
  // `pii.`, so the second strip is a no-op for them.
  const stripped = base.replace(/^cap\d*_/, '').replace(/^pii\./, '');
  if (/^Person\d+$/.test(stripped))   return 'name';
  if (/^Org\d+$/.test(stripped))      return 'org';
  if (/^Phone\d+$/.test(stripped))    return 'phone';
  if (/^Address\d+$/.test(stripped))  return 'address';
  if (/^Url\d+$/.test(stripped))      return 'url';
  if (/^Id\d+$/.test(stripped))       return 'external_id';
  if (/^Account\d+$/.test(stripped))  return 'account_id';
  if (/^Email\d+$/.test(stripped))    return 'email';   // malformed-email fallback surface
  if (/^m\d+$/.test(stripped))        return 'email_local';
  if (/^d\d+\.invalid$/.test(stripped)) return 'domain';
  return undefined;
};

/** The reverse-ledger key a single matched alias token names: suffix-strip (and
 *  drop the `@domain` half of an email composite) → kind. Undefined when the token
 *  isn't a known alias surface. */
const aliasTokenKey = (token: string): string | undefined => {
  const base = stripAliasSuffix(token.split('@')[0]);
  // ⛔ Same `@` rule as `ledgerKindForAlias` — see `isEmailCompositeToken`. The
  // BASE is still the local half (that is the ledger key); only the KIND must
  // not be inferred from its shape.
  const kind = isEmailCompositeToken(token) ? 'email_local' : kindFromBase(base);
  return kind === undefined ? undefined : kindKey(kind, base);
};

const TITLE = /^(?:dr|prof|mr|mrs|ms|miss|sir|herr|frau)\.?$/iu;
/** What a calendar or a signature sets behind a name: "Ada Lindqvist (Acme)", "Ada Lindqvist, PhD". */
const BEHIND_A_NAME = /(?:\s*\([^()]*\)|,?\s+(?:jr|sr|ii|iii|iv|ph\.?d|md|mba|esq|cpa)\.?)+$/iu;
const ONE_NAME = /^\p{L}[\p{L}\p{M}’'-]+$/u;
/** The names somebody is called by. The first is the one a letter greets by: "Ada" of "Ada Lindqvist", "Dr. Ada Lindqvist" and
 *  "Lindqvist, Ada", and of "ada.lindqvist", as a contact made from an address is called. None of "A. Lindqvist", nor of
 *  what reads as a company ("Nordwerk GmbH", "Harbor Services"). */
const calledBy = (name: string): { readonly firstname: string; readonly lastname?: string } | undefined => {
  const whole = name.replace(BEHIND_A_NAME, ''), comma = whole.indexOf(',');
  const words = (part: string): string[] => part.trim().split(/\s/u.test(part.trim()) ? /\s+/u : /[._]/u).filter((word) => !TITLE.test(word));
  const [first = '', ...rest] = words(whole.slice(comma + 1));
  const others = rest.join(' ').toLowerCase();
  if (!ONE_NAME.test(first) || rest.some(isCommonSingleTokenWord) || (deriveCompanyNorm(others) ?? '') !== others) return undefined;
  const last = (comma < 0 ? rest : words(whole.slice(0, comma))).at(-1) ?? '';
  const asName = (word: string): string => (word === word.toLowerCase() ? word.charAt(0).toUpperCase() + word.slice(1) : word);
  return { firstname: asName(first), ...(ONE_NAME.test(last) ? { lastname: asName(last) } : {}) };
};
const firstNameOf = (name: string): string | undefined => calledBy(name)?.firstname;
/** A word of a value as an ending of its stand-in: "ada" of `pii.Person1.ada` (`overlapSuffix`). */
const endingWord = (word: string): string => word.toLowerCase().replace(/[^a-z0-9-]+/g, '');
/** Endings that say what is meant of somebody: `.firstname`, which a workflow's AI is told it may write (`tellOfStandIns` in
 *  the llm package), and what an AI could make of that. */
const ASKING_WORD = /^(?:firstname|lastname|surname|fullname|name|email|phone|company)$/;
/**
 * How much of what stands right behind a stand-in is its own ending, and whether it asks for the first name or the surname.
 *
 * ⛔ Its own are only words of the value itself, those above, and of a phone number or a street where it is (`pii.Phone1.gb`,
 * `pii.Address1.mountain-view.ca`). The rest is the text's, ".pdf" of `pii.Person1.pdf`, "-Vertrag" of
 * `pii.Person1.ada-Vertrag`; it was lost until 2026-12-25. Of 841 endings in 417 answers none was a third kind (deepseek-flash).
 */
const ownEndingOf = ({ kind, real_value, alias_value }: Pick<RedactionAliasEntry, 'kind' | 'real_value' | 'alias_value'>, behind: string): { readonly length: number; readonly part?: string } => {
  if (kind === 'phone') return { length: /^\.(?:[a-z]{2}|[A-Z]{2})(?![A-Za-z0-9])/.exec(behind)?.[0].length ?? 0 };
  // `.m4` reads as the slot of a person's second address (`pii.Person1.m2@d1.invalid`).
  let length = kind === 'name' ? /^\.m\d+(?![A-Za-z0-9])/i.exec(behind)?.[0].length ?? 0 : 0, part: string | undefined;
  let own: ReadonlySet<string> | undefined;
  for (;;) {
    const [, mark, written = ''] = /^([.-])([a-z0-9]+)/i.exec(behind.slice(length)) ?? [];
    if (written === '') return { length, part };
    own ??= new Set((`${real_value} ${kind === 'address' ? alias_value.replace(/^.*?\d+/, '') : ''}`.match(/[\p{L}\p{N}]+/gu) ?? []).map(endingWord));
    const asks = mark === '.' && (written === written.toLowerCase() || written === written.toUpperCase());
    // "Ada Lindqvists Termin" with the first name said: `pii.Person1.adas Termin`.
    const word = [written.toLowerCase(), written.toLowerCase().replace(/s$/, '')].find((one) => own!.has(one) || (asks && ASKING_WORD.test(one)));
    if (word === undefined) return { length, part };
    if (word === 'firstname' || word === 'lastname') part = word;
    length += 1 + word.length;
    if (written.length > word.length) return { length, part };
  }
};
/** What a token is put back as: the value it stands for, or the one name of it that a text said (`hideNamesSaidAlone`) or the
 *  AI asks for, and what is not its own ending. */
const asAsked = (ledger: Ledger, token: string, row: RedactionAliasEntry): string => {
  // An address has its ending before the `@`.
  const [, behind = ''] = row.kind === 'domain' || token.includes('@') ? [] : /^(?:cap\d*_)?(?:pii[. ])?[a-z]+\d+(\..*)$/i.exec(token) ?? [];
  const { length, part } = ownEndingOf(row, behind);
  const base = stripAliasSuffix(token), said = (of: string): string | undefined => ledger.byKindBaseAlias.get(kindKey('name', `${of}.${part ?? ''}`))?.real_value;
  const asked = part === undefined || row.kind !== 'name' ? undefined
    : said(base) ?? said(base.replace(/^cap\d*_/, '')) ?? (part === 'firstname' && ledger.isPerson?.(row.real_value) === true ? firstNameOf(row.real_value) : undefined);
  return (asked ?? row.real_value) + behind.slice(length);
};

/** Look up a single matched alias token's real value. */
const lookupAliasReal = (ledger: Ledger, token: string): string | undefined => {
  const row = (one: string): RedactionAliasEntry | undefined => ledger.byKindBaseAlias.get(aliasTokenKey(one) ?? '');
  // The person out of an address in another spelling (`cap_pii.Person1` of `cap_pii.Person1@d1.invalid`), whose name has one.
  const shown = row(token) ?? row(token.replace(/^cap\d*_/, ''));
  return shown === undefined ? undefined : asAsked(ledger, token, shown);
};

/**
 * D-167 B3 — the `LedgerKind` an alias TOKEN denotes, derived PURELY from its
 * shape (no ledger lookup): `pii.Person1` → `'name'`, `pii.Org1` → `'org'`,
 * `pii.Phone1.gb` → `'phone'`, `m1@d1.invalid` → `'email_local'`. Used at the
 * chat dispatch boundary to FIELD-SCOPE a follow-up entity-ref search
 * (`contact.search`) BEFORE restore turns the alias into a bare value and loses
 * the field it came from (D6) — so an aliased query self-routes to the right
 * column regardless of which arg the model placed it in or whether it passed a
 * `kind`.
 *
 * Gated on a SHAPE-SPECIFIC, case-insensitive match of a genuine emitted-alias
 * surface (`ALIAS_SURFACE_CI`): the `pii.`-prefixed readable family with a real
 * kind word + digits (+ optional geo/iso suffix), or the `m<N>@d<M>.invalid` email
 * composite / `d<N>.invalid` bare domain. So a BARE `Org1`/`Person1` (no prefix),
 * a `pii.`-prefixed non-kind token (`pii.hello`), AND a raw string that merely
 * CONTAINS `.invalid` (`Org1.invalid`, `m1@foo.invalid`) are all rejected by the
 * gate — only the exact emitted shapes route. CASE-INSENSITIVE like
 * `restoreInString`: the exact-case base is tried first, then the canonical casing
 * (`pii.org1` / `PII.PERSON1` / `pii.phone1.GB` → `pii.Org1` / `pii.Person1` /
 * `pii.Phone1`), so a case-mutated alias echo — prefix OR geo/iso suffix —
 * self-routes EXACTLY when it would also restore (a mismatch would restore the
 * value yet search the wrong column). Mirrors `lookupAliasReal`'s suffix-strip +
 * email-composite handling but returns the KIND, not the real value (a pure shape
 * function — the routing decision needs no session ledger). Undefined when the
 * token is not a routable alias surface (a bare domain → `'domain'`, address /
 * url / id → their kinds — the caller's arg-map has no field for those, so they
 * are not re-routed either).
 */
const ALIAS_SURFACE_CI =
  /^(?:cap\d*_)?(?:pii\.(?:person|org|phone|address|url|id|account|email)\d+(?:\.[a-z0-9-]+){0,3}|(?:m\d+|pii\.person\d+(?:\.m\d+)?)(?:\.[a-z0-9-]+){0,3}@d\d+\.invalid|d\d+\.invalid)$/i;
/** ⛔⛔ AN `@` DECIDES THE KIND, BEFORE THE LOCAL PART IS READ. The composite's
 *  local half may now be a PERSON alias (`pii.Person1@d1.invalid`, D-227), and
 *  `kindFromBase('pii.Person1')` answers `'name'` — so typing by the local part
 *  alone would resolve an EMAIL token to the NAME ledger row and restore
 *  "Sarah Chen" into a `mail.send(to:)`. The `@` is unambiguous: nothing in the
 *  readable family contains one, and today's `m<N>@d<M>.invalid` types the same
 *  way it always did. */
const isEmailCompositeToken = (token: string): boolean =>
  token.includes('@') && /\.invalid$/i.test(token);

/** ⛔⛔ THE VOCABULARY RATCHET — every alias token in an egressed packet must be
 *  one the LEDGER issued.
 *
 *  🔑 WHY THIS IS ASSERTABLE AT ALL. `scanContent` is a substring replace of
 *  ledger-known real values: longest-first, boundary-matched, with ONE anchored
 *  allocation exception, and explicitly "NO fresh allocation for unanchored
 *  spans / unknown spans pass through unchanged". So the alias vocabulary of an
 *  egressed packet is EXACTLY the ledger's. Any alias-shaped token outside it
 *  was minted by something OTHER than the content pass.
 *
 *  🔑 MEASURED (bench 343, run z-343-r4). `prior_tool_calls` was passed whole to
 *  the recall pass, so `decorateOverlapReveal` rewrote every string leaf:
 *  `pii.Person1` (13 in `prefetch_context`, 11 in `user_message`) rendered as
 *  `pii.Person1.dana.reyes` (45) and `m1@d1.invalid` as
 *  `m1.dana.reyes@d1.invalid` (44) — a TOTAL partition by field, 0 plain forms
 *  in that field. One contact, two surface strings, and for an EMAIL one extra
 *  character is a different address. The ledger was perfectly consistent
 *  throughout (two slots: `m1`, `pii.person1`), which is why nothing caught it:
 *  SLOT consistency is not SURFACE consistency, and every check was written at
 *  the slot level.
 *
 *  ⇒ Classifies each token three ways rather than pass/fail, because the middle
 *  case is a DECLARED exception and not a defect:
 *    · `known`     — exactly a ledger alias (or its composite/sibling form)
 *    · `decorated` — a ledger base carrying an overlap-reveal tail. Legitimate
 *                    for RECALL CONTENT; a defect on a record the model echoes.
 *                    Measured: 77% of tails sit beside the same base elsewhere
 *                    in the packet, so the ledger already carried the
 *                    coreference and the tail bought nothing.
 *    · `unknown`   — a base the ledger never issued. Nothing legitimate produces
 *                    this; it is the assertion that matters. */
export interface AliasVocabularyReport {
  readonly known: readonly string[];
  readonly decorated: readonly string[];
  readonly unknown: readonly string[];
}

/** ⛔⛔⛔ THE COMPLEMENT OF THE VOCABULARY RATCHET — raw ledger values that
 *  survived aliasing and would egress to the provider.
 *
 *  🔑 WHY BOTH ARE NEEDED. `classifyAliasTokens` asks "is every alias token one
 *  the ledger issued" — it catches MINTING (a rewritten surface form). A LEAK
 *  produces no alias token at all, so that check is structurally silent on it.
 *  This asks the opposite question: "did any real value get through unaliased".
 *
 *  🔑 MEASURED 2026-09-09 — the leak this exists for was live. The rolling
 *  brief sends its own packet shape (`user_request`, `carried_forward`,
 *  `tool_results_since`, `pending_user_statements` — then named
 *  `earlier_user_statements`), none of which were in the
 *  egress enumeration, so none was ever aliased: 144 of 2,865 outbound packets
 *  (5.0%) carried the seed contact's REAL NAME. The ledger was correct
 *  throughout — the fields were simply never looked at.
 *
 *  ⛔ ALIASING IS BEST-EFFORT BY DESIGN ("aliasing may miss, restore may not"),
 *  so an unenumerated field does not throw, log, or fail — it silently ships.
 *  "No error" therefore carries NO information, and only an explicit scan for
 *  the raw value can tell a covered field from an uncovered one.
 *
 *  ⚠ GUARDS MIRROR `scanContent`, and for its reasons: a bare ALL-DIGIT value
 *  is indistinguishable from an unrelated number, and a very short value
 *  collides with ordinary prose. Over-reporting here would be as useless as
 *  under-reporting — a ratchet nobody trusts gets muted. */
export const rawLedgerValuesInText = (
  ledger: Ledger,
  text: string,
): string[] => {
  if (typeof text !== 'string' || text.length === 0) return [];
  const found = new Set<string>();
  for (const entry of ledger.byKindRealValue.values()) {
    const real = entry.real_value;
    // Too short to distinguish from prose; all-digit is the `scanContent`
    // false-identity hazard (an invoice number is not a postcode).
    if (typeof real !== 'string' || real.length < 4) continue;
    if (/^\d+$/.test(real)) continue;
    const boundary = new RegExp(
      `(?<![A-Za-z0-9])${real.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`,
      'iu',
    );
    if (boundary.test(text)) found.add(real);
  }
  return [...found];
};

export const classifyAliasTokens = (
  ledger: Ledger,
  text: string,
): AliasVocabularyReport => {
  const known: string[] = [];
  const decorated: string[] = [];
  const unknown: string[] = [];
  if (typeof text !== 'string' || text.length === 0) {
    return { known, decorated, unknown };
  }
  const vocab = new Set<string>();
  for (const entry of ledger.byKindBaseAlias.values()) {
    vocab.add(entry.alias_value.toLowerCase());
  }
  for (const entry of ledger.byKindRealValue.values()) {
    vocab.add(entry.alias_value.toLowerCase());
  }
  const inVocab = (base: string): boolean => {
    if (vocab.has(base.toLowerCase())) return true;
    // The email COMPOSITE is `m<N>@d<M>.invalid` — neither half is itself the
    // whole alias, so check the parts against the same vocabulary.
    const at = base.indexOf('@');
    if (at <= 0) return false;
    return vocab.has(base.slice(0, at).toLowerCase())
      && vocab.has(base.slice(at + 1).toLowerCase());
  };
  for (const raw of text.match(ALIAS_TOKEN_PATTERN) ?? []) {
    const at = raw.indexOf('@');
    const localOrWhole = at > 0 ? raw.slice(0, at) : raw;
    const strippedLocal = stripAliasSuffix(localOrWhole);
    const base = at > 0 ? `${strippedLocal}${raw.slice(at)}` : strippedLocal;
    const tailed = strippedLocal !== localOrWhole;
    if (!inVocab(base)) unknown.push(raw);
    else if (tailed) decorated.push(raw);
    else known.push(raw);
  }
  return { known, decorated, unknown };
};

export const ledgerKindForAlias = (token: string): LedgerKind | undefined => {
  if (typeof token !== 'string' || !ALIAS_SURFACE_CI.test(token)) return undefined;
  if (isEmailCompositeToken(token)) return 'email_local';
  // Direct (canonical-case echo, the common path), then the re-cased form for a
  // case-mutated echo (`pii.org1`, `PII.PERSON1`, `pii.phone1.GB`) — mirrors restore.
  return (
    kindFromBase(stripAliasSuffix(token.split('@')[0]))
    ?? kindFromBase(stripAliasSuffix(toCanonicalCasing(token).split('@')[0]))
  );
};

/** The combined alias-token pattern (`/gi`) — composite email FIRST (so it wins
 *  as a WHOLE token over the trailing bare-domain alt → no corrupt
 *  `M1@<real-domain>`), then the readable family with its optional `cap_` sibling
 *  prefix + `pii.` prefix (Slice 2) + geo/iso suffix, then the bare domain.
 *  Bare `m<N>` is DELIBERATELY absent — it is indistinguishable from a literal
 *  "M1"/"m2" (model codes, "M1 MacBook"); every emitted email alias is the
 *  composite or `pii.Email<N>`, never a standalone `m<N>`. */
const ALIAS_TOKEN_PATTERN =
  /\b(?:cap\d*_)?(?:m\d+|pii\.Person\d+(?:\.m\d+)?)(?:\.(?!(?:cap\d*_)?pii\.)(?:(?!-(?:cap\d*_)?pii\.)[a-z0-9-])+){0,3}@d\d+\.invalid\b|\b(?:cap\d*_)?pii\.(?:Person|Org|Phone|Address|Url|Id|Account|Email)\d+(?:\.(?!(?:cap\d*_)?pii\.)(?:(?!-(?:cap\d*_)?pii\.)[a-z0-9-])+){0,3}\b|\b(?:cap\d*_)?d\d+\.invalid\b/gi;

/** The exposure scan also admits an alias after JSON-key separators such as
 * `_`, `.`, or `-`. The key-aware egress pass deliberately emits
 * `owner_pii.Person1`; `\b` would miss it because `_` is a regex word
 * character, leaving a shown alias outside the request restore authority. The
 * packet it scans is JSON, so one at the start of a line stands right after `\n`
 * (`AFTER_JSON_BREAK`), and one right behind another begins there: a name called twice where no space is written ("王芳王芳！"), or a
 * sentence with no space behind the last one (`pii.Person1.pii.Person2 …`).
 * ⛔ Of a readable one, nothing is asked about what follows the number: German and
 * Swedish hang an ending on a name (`pii.Person1s Termin`), and until 2026-12-25
 * the owner read the code. */
const EXPOSED_ALIAS_TOKEN_PATTERN =
  /(?:(?<![A-Za-z0-9])|(?<=\\[nrt]|pii\.[a-z]+\d+))(?:(?:cap\d*_)?(?:m\d+|pii\.Person\d+(?:\.m\d+)?)(?:\.(?!(?:cap\d*_)?pii\.)(?:(?!-(?:cap\d*_)?pii\.)[a-z0-9-])+){0,3}@d\d+\.invalid(?![A-Za-z0-9])|(?:cap\d*_)?pii\.(?:Person|Org|Phone|Address|Url|Id|Account|Email)\d+(?:\.(?!(?:cap\d*_)?pii\.)(?:(?!-(?:cap\d*_)?pii\.)[a-z0-9-])+){0,3}|(?:cap\d*_)?d\d+\.invalid(?![A-Za-z0-9]))/gi;

/** Cheap conservative gate before a caller pays for a whole-value walk. False
 * positives are harmless; false negatives would skip literal collision
 * protection. */
const POTENTIAL_PII_ALIAS_LITERAL =
  /pii\.|(?:cap\d*_)?(?:(?:m\d+|pii\.person\d+(?:\.m\d+)?)(?:\.[a-z0-9-]+){0,3}@d\d+\.invalid|d\d+\.invalid)/i;
export const containsPotentialPiiAliasLiteral = (text: string): boolean =>
  typeof text === 'string' && POTENTIAL_PII_ALIAS_LITERAL.test(text);

/** Non-global copy for a yes/no answer: `.test()` on the shared `/g` pattern
 *  advances its `lastIndex`, so the next call would scan from mid-string.
 *  Built on first use: a top-level `new RegExp` is a statement esbuild must
 *  keep, and it reshuffled the Edge recipe-validator bundle that never calls it. */
let exposedAliasTokenTest: RegExp | undefined;

/** PRECISE — true only for a token in the alias grammar restore reads, so an
 *  unrestored alias (`m7@d9.invalid`, `pii.Person3`, `cap_pii.Org2`,
 *  `d4.invalid`) is caught while prose that says "PII." or names `pii.csv` is
 *  not. For a HARD check after restore; `containsPotentialPiiAliasLiteral`
 *  stays the cheap gate, where a false positive only costs a walk. */
export const containsPiiAliasToken = (text: string): boolean => {
  if (typeof text !== 'string') return false;
  exposedAliasTokenTest ??= new RegExp(EXPOSED_ALIAS_TOKEN_PATTERN.source, 'i');
  return exposedAliasTokenTest.test(text);
};

/** `containsPiiAliasToken` over every string and object KEY in a JSON-like
 *  value — restore leaves an aliased key as it is. */
export const holdsPiiAliasToken = (value: unknown): boolean => {
  const seen = new WeakSet<object>();
  const walk = (node: unknown): boolean => {
    if (typeof node === 'string') return containsPiiAliasToken(node);
    if (node === null || typeof node !== 'object' || seen.has(node)) return false;
    seen.add(node);
    if (Array.isArray(node)) return node.some(walk);
    return Object.entries(node).some(([key, item]) => containsPiiAliasToken(key) || walk(item));
  };
  return walk(value);
};

const reverseKeyForAliasToken = (
  ledger: Ledger,
  token: string,
): string | undefined => {
  // ⛔⛔ THE THIRD SITE THAT TYPES BY THE LOCAL PART, and the one that decides
  // whether an alias may be RESTORED AT ALL. `kindFromBase('pii.Person2')`
  // answers `'name'`, so a person-linked composite resolved to the NAME key,
  // authority was granted for the name instead of the email, and the email
  // token reached the OWNER un-restored: "loop in Sarah Chen
  // (pii.Person2@d1.invalid)". `restoreInString` round-tripped it perfectly in
  // isolation — the failure lived entirely in the authority derivation, and only
  // a bench task reading the user-visible output caught it.
  //
  // ⚠ `isEmailComposite` takes the WHOLE token, so it must be tested before the
  // `@`-split throws the domain away.
  const keyForSurface = (surface: string, whole: string): string | undefined => {
    const base = stripAliasSuffix(surface);
    const kind = isEmailCompositeToken(whole) ? 'email_local' : kindFromBase(base);
    return kind === undefined ? undefined : kindKey(kind, base);
  };
  const direct = keyForSurface(token.split('@')[0] ?? token, token);
  if (direct !== undefined && ledger.byKindBaseAlias.has(direct)) return direct;
  const canonical = toCanonicalCasing(token);
  if (canonical !== token) {
    const recased = keyForSurface(canonical.split('@')[0] ?? canonical, canonical);
    if (recased !== undefined && ledger.byKindBaseAlias.has(recased)) {
      return recased;
    }
  }
  return undefined;
};

/** A model sometimes drops an alias's prefix, and the owner read it so: "Person3's passport" in 5 of 11 answers of a live
 *  family-trip run (2026-10-25), "lunch at Address1" in 45 of 157 one-sentence answers of a workflow (2026-12-25), and
 *  companies, phones and links beside them. Within one request a bare `Person3` can only mean the `pii.Person3` it was
 *  shown, unless the packet also holds `Person3` as text of its own (any case, anywhere but after `pii.`) or two exposed
 *  aliases share that form. An alias shown with an ending (`pii.Phone1.de`) has a form with it and one without. */
const unprefixedForms = (
  exposed: ReadonlyMap<string, RedactionAliasEntry>,
  serializedProtectedPacket: string,
): Map<string, string> => {
  const literal = new Set<string>();
  for (const { 0: form, index } of serializedProtectedPacket.matchAll(/(?:person|org|phone|address|url|id|account|email)\d+/gi)) {
    if (!/pii\.$/i.test(serializedProtectedPacket.slice(Math.max(0, index - 4), index))) literal.add(form.toLowerCase());
  }
  const shown = new Map<string, Set<string>>();
  const add = (form: string, base: string): unknown => shown.get(form)?.add(base) ?? shown.set(form, new Set([base]));
  for (const [key, { kind }] of exposed) {
    const base = key.slice(key.indexOf('::') + 2), form = /^(?:cap\d*_)?pii\.([A-Z][a-z]+\d+)$/.exec(base)?.[1];
    // An address of a person (`pii.Person1@d1.invalid`) has the person's own base: the same person, not a second one.
    if (form !== undefined && kind !== 'email_local' && !literal.has(form.toLowerCase())) add(form, base);
  }
  for (const [, cap = '', form = '', ending] of serializedProtectedPacket.matchAll(/(cap\d*_)?pii\.([A-Z][a-z]+\d+)((?:\.[a-z0-9-]+){1,3})(?![a-z0-9@-])/g)) {
    if (shown.get(form)?.has(`${cap}pii.${form}`) === true) add(form + ending, `${cap}pii.${form}`);
  }
  return new Map([...shown].flatMap(([form, [base, other]]) => (base !== undefined && other === undefined ? [[form, base]] : [])));
};

/** The ledger rows whose stand-in a text shows, by their reverse key. */
const exposedReverseKeys = (ledger: Ledger, serializedProtectedPacket: string): Set<string> => {
  const reverseKeys = new Set<string>();
  if (serializedProtectedPacket.length > 0) {
    for (const match of serializedProtectedPacket.matchAll(
      EXPOSED_ALIAS_TOKEN_PATTERN,
    )) {
      const token = match[0];
      const primary = reverseKeyForAliasToken(ledger, token);
      if (primary !== undefined) reverseKeys.add(primary);
      const at = token.indexOf('@');
      if (at >= 0 && at < token.length - 1) {
        const domain = reverseKeyForAliasToken(ledger, token.slice(at + 1));
        if (domain !== undefined) reverseKeys.add(domain);
        // D-326 — and a person-linked composite its PERSON half, the same way:
        // the model saw `pii.Person1` inside `pii.Person1@d1.invalid` and may
        // write it alone ("it is from pii.Person1"). Without this it reached the
        // owner unrestored whenever the name itself was not in the packet.
        const person = /^(?:cap\d*_)?pii\.Person\d+/i.exec(token.slice(0, at))?.[0];
        if (person !== undefined) {
          const name = reverseKeyForAliasToken(ledger, person) ?? reverseKeyForAliasToken(ledger, person.replace(/^cap\d*_/i, ''));
          if (name !== undefined) reverseKeys.add(name);
        }
      }
    }
  }
  return reverseKeys;
};

/**
 * Build the request-local reverse ledger from the exact serialized protected
 * packet. A full email composite also admits its domain half: the model saw
 * that token inside the composite and may echo it independently.
 */
export const derivePiiRestoreAuthority = (
  ledger: Ledger,
  serializedProtectedPacket: string,
): PiiRestoreAuthority => {
  const reverseKeys = exposedReverseKeys(ledger, serializedProtectedPacket);

  const byKindBaseAlias = new Map<string, RedactionAliasEntry>();
  const allowedEntries = new Set<string>();
  for (const key of reverseKeys) {
    const entry = ledger.byKindBaseAlias.get(key);
    if (entry === undefined) continue;
    byKindBaseAlias.set(key, cloneAliasEntry(entry));
    allowedEntries.add(
      `${entry.kind}\u0000${entry.real_value}\u0000${entry.alias_value}`,
    );
  }
  const byKindRealValue = new Map<string, RedactionAliasEntry>();
  for (const [key, entry] of ledger.byKindRealValue) {
    const identity =
      `${entry.kind}\u0000${entry.real_value}\u0000${entry.alias_value}`;
    if (allowedEntries.has(identity)) {
      byKindRealValue.set(key, cloneAliasEntry(entry));
    }
  }

  const unprefixed = unprefixedForms(byKindBaseAlias, serializedProtectedPacket);

  // A model sometimes drops an address alias's domain half too ("from m1 to m2"): 5 of 154 answers in the D-406
  // thread check (2026-11-19), under every wording tried. The `m<N>` counter is global, so a bare `m1` names one
  // address; the only question is whether the text meant the alias at all. Within one request it can only mean the
  // address it was shown, unless the packet also holds `m1` as text of its own, in any case ("M1 MacBook", "80 m2").
  const literalLocals = new Set<string>();
  for (const match of serializedProtectedPacket.matchAll(BARE_EMAIL_LOCAL_LITERAL)) literalLocals.add(`m${match[1]}`);
  const bare_email_locals = new Set<string>();
  for (const [key, entry] of byKindBaseAlias) {
    const base = key.slice(key.indexOf('::') + 2);
    if (entry.kind === 'email_local' && /^m\d+$/.test(base) && !literalLocals.has(base)) bare_email_locals.add(base);
  }

  // A known value in another casing keeps its number under a `cap_` mark ("Nora" at the end of an email, from a contact
  // kept as "nora"), and a model drops the mark: shown only `cap_pii.Person1`, it wrote `pii.Person1` in a note and a
  // task, and the owner read "Answer pii.Person1" (2026-12-22, a goal's own turn, 2 of 2 runs). Within one request the
  // plain form can only mean the value it was shown. Of several casings shown, the first.
  const plain_forms = new Map<string, string>();
  for (const key of byKindBaseAlias.keys()) {
    const plain = key.replace(/::cap\d*_/, '::');
    if (plain !== key && !byKindBaseAlias.has(plain) && !plain_forms.has(plain)) plain_forms.set(plain, key);
  }

  return Object.freeze({
    ledger: {
      scope_id: ledger.scope_id,
      byKindRealValue,
      byKindBaseAlias,
      counters: new Map(),
      siblingCounters: new Map(),
      // A request-scoped restore authority is a READ view: it resolves aliases
      // the packet exposed and allocates nothing, so it carries no reservations.
      slotReservations: new Map<string, number>(),
      reservedSlotKeys: new Set<string>(),
      preScanLiterals: new Map(),
    },
    ...(unprefixed.size > 0 ? { unprefixed } : {}),
    ...(bare_email_locals.size > 0 ? { bare_email_locals } : {}),
    ...(plain_forms.size > 0 ? { plain_forms } : {}),
  });
};

/**
 * Restore aliases in arbitrary text. Spec §"Runtime flow" step 6.
 *
 * ONE pass over `EXPOSED_ALIAS_TOKEN_PATTERN`, trying an EXACT-case lookup first
 * (the LLM
 * almost always echoes the canonical `pii.Person1` shape) and falling back to a
 * canonicalized lookup for a case-mutated echo (`pii.person1` / `PII.PERSON1`).
 * The broad alphanumeric boundary also restores a provider-visible alias copied
 * from a JSON key after `_`, `.`, or `-`; the request pre-scan uses the same
 * boundary, so a user-authored literal in that shape remains collision-safe.
 * Unknown aliases — and a bare un-prefixed `Person1` a user typed — pass through
 * unchanged.
 *
 * A SINGLE `replace` never re-scans its own output. That is load-bearing for the
 * D-167 Slice 3 escape: an escape entry maps a fresh slot (`pii.Person2`) to the
 * user's TYPED LITERAL (`pii.Person1`), which is ITSELF a `pii.*`-shaped token. A
 * two-pass restore would emit the literal in pass 1, then pass 2 would re-match
 * it and restore it AGAIN into whatever real value the literal's base aliases —
 * corrupting the literal and leaking the real value. The single pass emits the
 * literal verbatim. For every NON-escape entry (real_value is a real-world name /
 * email / phone, never `pii.*`-shaped) the old second pass was a no-op over the
 * first pass's output, so this is behavior-identical to the prior two-pass.
 */
export const restoreInString = (ledger: Ledger, text: string): string => {
  if (typeof text !== 'string' || text.length === 0) return text;
  return text.replace(EXPOSED_ALIAS_TOKEN_PATTERN, (match) => restoreAliasToken(ledger, match));
};

const restoreAliasToken = (ledger: Ledger, match: string): string => {
  const exact = lookupAliasReal(ledger, match);
  if (exact !== undefined) return exact;
  const canonical = toCanonicalCasing(match);
  if (canonical !== match) {
    const ci = lookupAliasReal(ledger, canonical);
    if (ci !== undefined) return ci;
  }
  return match;
};

/** A readable alias written without its `pii.` prefix, or as "PII Person3", with an ending (`Phone1.de`) or none: a whole
 *  token, never part of a word, an address or a path. A genitive may follow ("Person3s Termin"). */
const UNPREFIXED_TOKEN = '(?<![A-Za-z0-9_.@/-])(?:pii )?(?:Person|Org|Phone|Address|Url|Id|Account|Email)\\d+(?:\\.[a-z0-9-]+){0,3}'
  + '(?!(?!s(?![A-Za-z0-9_@]))[A-Za-z0-9_@]|\\.[A-Za-z0-9])';
/** An address alias written without its `@d<N>.invalid` half: a whole token, never part of a word, an address, a
 *  path or a fragment, nor a measure after a number ("80 m2", "80m2"). The pattern runs case-insensitively; only
 *  the lowercase form an alias has is restored (`restoreInStringWithAuthority`). */
const BARE_EMAIL_LOCAL_TOKEN = '(?<![A-Za-z0-9_.@/-])(?<!\\d[\\s\\u00a0])m\\d+(?![A-Za-z0-9_@]|\\.[A-Za-z0-9])';
/** The same token as text of the packet's own, in any case: never part of an alias composite (`m1@d1.invalid`,
 *  `m1.ana@d1.invalid`, `pii.Person1.m2@…`). The packet is serialized JSON, so a token at a line's start follows an
 *  escape (`\nm1`), which counts as a boundary. */
const BARE_EMAIL_LOCAL_LITERAL = /(?<=^|[^A-Za-z0-9_.@/-]|\\[nrtbf])m(\d+)(?![A-Za-z0-9_@]|\.[A-Za-z0-9])/gi;
/** The exposed alias grammar plus both bare forms, so one pass restores all three. Built on first use, like
 *  `exposedAliasTokenTest`: a top-level `new RegExp` is a statement the Edge bundle must keep. */
let exposedOrBarePattern: RegExp | undefined;

/** The value an alias written plain (`pii.Person1`) was shown as in another casing (`cap_pii.Person1`). */
const plainFormReal = (authority: PiiRestoreAuthority, token: string): string | undefined => {
  const key = aliasTokenKey(token);
  const shown = (key === undefined ? undefined : authority.plain_forms?.get(key))
    ?? authority.plain_forms?.get(aliasTokenKey(toCanonicalCasing(token)) ?? '');
  const row = shown === undefined ? undefined : authority.ledger.byKindBaseAlias.get(shown);
  return row === undefined ? undefined : asAsked(authority.ledger, token, row);
};

/** As `restoreInString` over the request's own ledger, and a bare `Person3` the
 *  request can only have meant as `pii.Person3` (`unprefixed`), or a bare
 *  `m1` as the address `m1@d1.invalid` (`bare_email_locals`), restores with it, as
 *  does `pii.Person1` of a value it showed only as `cap_pii.Person1` (`plain_forms`).
 *  Still ONE pass: a restored value is never scanned again. */
export const restoreInStringWithAuthority = (
  authority: PiiRestoreAuthority,
  text: string,
): string => {
  const unprefixed = authority.unprefixed;
  const bareLocals = authority.bare_email_locals;
  if ((unprefixed === undefined || unprefixed.size === 0) && (bareLocals === undefined || bareLocals.size === 0) && authority.plain_forms === undefined) {
    return restoreInString(authority.ledger, text);
  }
  if (typeof text !== 'string' || text.length === 0) return text;
  exposedOrBarePattern ??= new RegExp(`${EXPOSED_ALIAS_TOKEN_PATTERN.source}|${UNPREFIXED_TOKEN}|${BARE_EMAIL_LOCAL_TOKEN}`, 'gi');
  return text.replace(exposedOrBarePattern, (match) => {
    // ⛔ A bare `m<N>` restores ONLY through its own set. `lookupAliasReal` reads `m1` as `email_local::m1`
    // directly, so handing it on would restore the literal "M1" or "m2" the set left out.
    if (/^m\d+$/i.test(match)) return bareLocals?.has(match) === true ? lookupAliasReal(authority.ledger, match) ?? match : match;
    const [, form = '', ending = ''] = /^(?:pii )?([a-z]+\d+)(.*)$/i.exec(match) ?? [];
    const alias = unprefixed?.get(form + ending.replace(/\.(?:first|last)name$/i, ''));
    if (alias !== undefined) return lookupAliasReal(authority.ledger, alias + ending) ?? match;
    const restored = restoreAliasToken(authority.ledger, match);
    // A literal the packet kept under its own form restores to itself; it is exposed then, so it has no plain form here.
    return restored === match ? plainFormReal(authority, match) ?? match : restored;
  });
};

const toCanonicalCasing = (alias: string): string => {
  // Try to re-case `pii.person1`/`PII.PERSON1` → `pii.Person1` etc. so the
  // kindFromBase regex matches. Conservative: lowercase the `pii.` prefix,
  // capitalize the word's first letter, lowercase the rest except `.invalid`.
  if (alias.startsWith('cap_') || /^cap\d+_/.test(alias)) {
    const us = alias.indexOf('_');
    return alias.slice(0, us + 1) + toCanonicalCasing(alias.slice(us + 1));
  }
  // Readable-family `pii.` prefix (any casing) → lowercase it, recurse on the
  // word. The email composite / bare domain reach here without a `pii.` prefix.
  const pm = alias.match(/^pii\./i);
  if (pm) {
    return PII_ALIAS_PREFIX + toCanonicalCasing(alias.slice(pm[0].length));
  }
  const m = alias.match(/^([A-Za-z]+)(\d.*)$/);
  if (!m) return alias;
  const wordRaw = m[1];
  // Lowercase a trailing `.invalid` literal so a case-mutated domain alias
  // (`D1.INVALID`) canonicalizes to `d1.invalid` and matches the lowercase
  // byKindBaseAlias key + `kindFromBase`'s domain test. Geo/iso suffixes on
  // other kinds (`pii.Phone1.GB`) are stripped before lookup, so they don't need it.
  let tail = m[2].replace(/\.invalid$/i, '.invalid');
  const word = wordRaw.length > 1
    ? wordRaw[0].toUpperCase() + wordRaw.slice(1).toLowerCase()
    : wordRaw.toLowerCase();   // single letter (m, d) stays lowercase
  // ⛔ D-326 — a person's LATER address keeps `.m<N>` in its base, and
  // `stripAliasSuffix` reads that slot lowercase only. Left as `.M2`, an all-caps
  // echo (`PII.PERSON1.M2@D2.INVALID`) was cut at the first dot and restored to the
  // person's FIRST address: a send to the wrong one (found 2026-10-24).
  if (word === 'Person') tail = tail.replace(/^(\d+)\.m(\d+)(?=[.@]|$)/i, '$1.m$2');
  return `${word}${tail}`;
};

/* ──────────────── Overlap-reveal (D-167 recall↔PII collision) ──────────────── */

/**
 * The user-disclosed token set for overlap-reveal — the `[\p{L}\p{N}]+` content
 * tokens of a USER-authored string, each `normalizeForMatch`-folded (the SAME
 * fold the known-value automaton + `buildKnownValueIndex` dedup use, so a
 * disclosed token and an entity token compare EXACTLY as the matcher treats them
 * equal). The fold is CASING-insensitive (per-unit `toUpperCase`) but NOT accent-
 * or script-normalised — an accent/script variant ("Jose" vs "José", "Strasse"
 * vs "Straße") folds differently and so does not overlap, falling to the bare
 * opaque alias. That is FAIL-CLOSED (less revealed, never more — no leak) and is
 * the comfort layer's documented ASCII bias, shared with `scanContent` /
 * `decomposeToTokens` (design §6 "Overlap tokenization"). Single-code-point
 * tokens are dropped as noise (mirrors `decomposeToTokens`' ≥2 floor) — a lone
 * "a"/"I" is not a coreference key. Counted in CODE POINTS (`[...t]`), not UTF-16
 * units, so a lone astral character isn't kept while a BMP one is dropped.
 *
 * The caller unions every USER-authored surface this turn (the current
 * `user_message` + user-role `chat_tail`) so a name the user typed an earlier
 * turn still counts as disclosed; assistant text is NOT disclosed (the model
 * generated it from aliases, never saw the raw value).
 */
export const tokenizeForOverlap = (text: string): Set<string> => {
  const out = new Set<string>();
  if (typeof text !== 'string' || text.length === 0) return out;
  for (const tok of text.match(/[\p{L}\p{N}]+/gu) ?? []) {
    if ([...tok].length < 2) continue;
    out.add(normalizeForMatch(tok));
  }
  return out;
};

/** Max overlap-suffix segments — bounded to the alias grammar's `{0,3}` geo/iso
 *  slot (`ALIAS_TOKEN_PATTERN` / `stripAliasSuffix`) so a decorated name alias
 *  still parses + restores. Two tokens ("sarah.smith") already pin a coreference;
 *  the cap just bounds a pathological many-token name. */
const MAX_OVERLAP_SEGMENTS = 3;

/** Compose the lowercase dotted overlap suffix for one entity real value against
 *  the user-disclosed token set: the entity's OWN tokens (in entity order) the
 *  user already disclosed, sanitised to the alias suffix charset `[a-z0-9-]`
 *  (lowercased; any other char dropped) and deduped. Empty when nothing overlaps
 *  (→ a bare, fully-opaque alias) or every overlapping token sanitises away
 *  (non-Latin scripts — the comfort-layer ASCII bias, design §6 "Overlap
 *  tokenization"). Revealing a disclosed token is ZERO marginal leak — the user
 *  typed it — so there is deliberately NO commonness filter here (unlike the B4
 *  seed-side `shouldSeedEntityValue` gate). */
const overlapSuffix = (realValue: string, disclosed: ReadonlySet<string>): string => {
  const segs: string[] = [];
  const seen = new Set<string>();
  for (const tok of realValue.match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (!disclosed.has(normalizeForMatch(tok))) continue;
    const seg = endingWord(tok);
    // ⛔ D-326 — never an `m<N>` word: after a person alias it is an ADDRESS slot
    // (`pii.Person1.m2`), and `stripAliasSuffix` keeps it in the base.
    if (seg.length === 0 || seen.has(seg) || /^m\d+$/.test(seg)) continue;
    seen.add(seg);
    segs.push(seg);
    if (segs.length >= MAX_OVERLAP_SEGMENTS) break;
  }
  return segs.join('.');
};

/**
 * D-167 (recall↔PII) — OVERLAP-REVEAL. Decorate each bare name/org alias in
 * ALREADY-ALIASED text with the fragment the user already disclosed, as a dotted
 * suffix: `pii.Person1` → `pii.Person1.sarah` when the user typed "Sarah" and the
 * aliased entity is "Sarah Smith".
 *
 * The collision (design §3): the user types a partial reference ("Sarah", already
 * sent raw); a `memory.recall` surfaces the full "Sarah Smith"; PII (correctly)
 * aliases it to `pii.Person1` — but the alias HIDES the coreference key, severing
 * the user's "Sarah" from the recalled entity, destroying the recall's whole
 * value. Revealing ONLY the disclosed overlap restores the link while leaking
 * nothing new: the fragment is already public (the user typed it) AND it is the
 * shared token that re-binds the reference. Protection scales with disclosure —
 * unreferenced stays opaque `pii.Person1`, partially-named becomes
 * `pii.Person1.sarah`, the unrevealed rest ("Smith") stays hidden.
 *
 * Scope — bare `pii.Person<N>` / `pii.Org<N>`, plus the `m<N>@d<M>.invalid` EMAIL
 * COMPOSITE (2026-07-30), whose tail rides the LOCAL part. Phone/address aliases
 * already spend the suffix slot on geo/iso; any alias ALREADY carrying a suffix
 * (geo/iso, or a prior overlap pass) is left untouched — so this is IDEMPOTENT.
 * ⚠ Email was previously excluded outright. It is included now because the
 * coreference it severs is the one that actually broke a live turn: the model
 * held the owner's own "Northwind Traders" and a bare `m1@d1.invalid`, could not
 * join them, and gave up — reporting that "the name and email were redacted". The `.suffix` rides the alias grammar's existing geo/iso
 * slot, so `restoreInString` strips it (`stripAliasSuffix`) and round-trips the
 * base: ZERO new restore machinery, the hard zero-failure-restore invariant
 * preserved.
 *
 * Pure; the ledger is read-only (real-value lookups), never mutated. Reuses the
 * canonical `ALIAS_TOKEN_PATTERN` scan + `ledgerKindForAlias` / `lookupAliasReal`
 * / `stripAliasSuffix`, so casing siblings (`cap_pii.Person1`) decorate + restore
 * by the same machinery a canonical alias does.
 */
export const decorateOverlapReveal = (
  ledger: Ledger,
  text: string,
  disclosed: ReadonlySet<string>,
): string => {
  if (typeof text !== 'string' || text.length === 0 || disclosed.size === 0) return text;
  return text.replace(ALIAS_TOKEN_PATTERN, (match) => {
    const kind = ledgerKindForAlias(match);
    // ⛔ EMAIL COMPOSITE — the tail rides the LOCAL part (`m1.northwind@d1.invalid`),
    // never the domain. Three reasons, in order of how badly the alternatives fail:
    //
    //  1. `.invalid` MUST stay terminal. It is a reserved non-resolving TLD (RFC
    //     2606) and it is the ONLY reason this family skips the `pii.` prefix.
    //     A trailing tail (`d1.invalid.northwind`) makes the effective TLD the
    //     tail — and brand gTLDs are real (`.bmw`, `.ford`), so an escaped alias
    //     could RESOLVE and a send could actually deliver.
    //  2. A tail BEFORE `.invalid` (`d1.northwind.invalid`) keeps that property
    //     but breaks restore: `d<N>.invalid` is the whole `byKindBaseAlias` KEY,
    //     not a base+suffix, so `stripAliasSuffix`'s exact-match exception misses
    //     and the generic path strips to `d<N>` — a key that does not exist.
    //  3. The local part needs NO new machinery: `lookupAliasReal` and
    //     `ledgerKindForAlias` already do `token.split('@')[0]`, and the generic
    //     strip turns `m1.northwind` into `m1`, which IS the email_local base.
    //
    // ⚠ And it is the placement that WORKS: a domain-derived hint is useless for
    // the small businesses most likely to be in a contact graph — they run on
    // gmail, so their identity is in the NAME, not the domain. A local-part tail
    // carries the disclosed coreference token wherever that identity lives.
    if (kind === 'email_local') {
      const at = match.indexOf('@');
      if (at <= 0) return match;
      const local = match.slice(0, at);
      if (stripAliasSuffix(local) !== local) return match;   // already tailed → idempotent
      const realEmail = lookupAliasReal(ledger, match);
      if (realEmail === undefined) return match;
      const emailSuffix = overlapSuffix(realEmail, disclosed);
      return emailSuffix.length > 0
        ? `${local}.${emailSuffix}${match.slice(at)}`
        : match;
    }
    if (kind !== 'name' && kind !== 'org') return match;     // Person/Org readable family only
    if (stripAliasSuffix(match) !== match) return match;     // already suffixed → leave (idempotent)
    const real = lookupAliasReal(ledger, match);
    if (real === undefined) return match;                    // not a known emitted alias
    const suffix = overlapSuffix(real, disclosed);
    return suffix.length > 0 ? `${match}.${suffix}` : match;
  });
};

/* ──────────────── Pre-scan reserve/escape (D-167 Slice 3) ──────────────── */

/**
 * Value strings use the same prose boundaries as `restoreInString`. Object keys
 * use the broader exposure boundaries as `restoreKeyString`, because `_`, `.`,
 * and `-` are common machine-key separators and an alias copied after one of
 * them is still provider-visible.
 *
 * CASE-INSENSITIVE (`/gi`) — DELIBERATELY symmetric with restore. Restore is
 * case-insensitive (an LLM case-mutates the alias it echoes), so a case-MUTATED
 * user literal (`pii.person1`, `PII.PERSON1`) would slip past a case-sensitive
 * pre-scan yet STILL un-alias on restore — a leak. `preScanString` canonicalizes
 * each match to find the slot, reserves/escapes it, and keys the restore entry on
 * the AS-TYPED token so the user's exact casing round-trips. A token whose `cap_`
 * / `pii.` PREFIX is case-mutated (`CAP_PII.Org1`) canonicalizes to nothing
 * `kindFromBase` recognizes, so it's skipped — but restore can't map it EITHER
 * (the same prefix-canonicalization is case-sensitive there), so it passes through
 * both unchanged: fail-safe, not a leak. */
const PRE_SCAN_VALUE_ALIAS_TOKEN = EXPOSED_ALIAS_TOKEN_PATTERN;
const PRE_SCAN_KEY_ALIAS_TOKEN = EXPOSED_ALIAS_TOKEN_PATTERN;

/** Register one reserve/escape entry: indexed by `baseAlias` for restore lookup
 *  (`byKindBaseAlias`) + by the literal for cross-occurrence / cross-turn REUSE
 *  (`preScanLiterals`), and DELIBERATELY NOT in `byKindRealValue` — the content
 *  pass iterates that map, and a `pii.*`-shaped `real_value` there would let
 *  `scanContent` re-process the emitted alias. `real_value` is the user's literal
 *  token: exactly what restore must return. */
const registerPreScanEntry = (
  ledger: Ledger,
  kind: LedgerKind,
  literal: string,
  baseAlias: string,
  aliasValue: string,
): RedactionAliasEntry => {
  const entry: RedactionAliasEntry = {
    scope_id: ledger.scope_id,
    kind,
    real_value: literal,
    alias_value: aliasValue,
    first_observed_at: {},
    created_at: Date.now(),
  };
  ledger.byKindBaseAlias.set(kindKey(kind, baseAlias), entry);
  ledger.preScanLiterals.set(kindKey(kind, literal), entry);
  return entry;
};

/**
 * Reserve or escape one standalone `d<N>.invalid` literal. A free slot is
 * self-mapped and therefore skipped by later real-domain allocation; an occupied
 * or casing-sibling slot moves to the next free domain alias and restores to the
 * exact typed token.
 */
const preScanDomainToken = (
  ledger: Ledger,
  token: string,
): { token: string; escaped: boolean } | undefined => {
  const base = stripAliasSuffix(toCanonicalCasing(token));
  if (kindFromBase(base) !== 'domain') return undefined;

  const prior = ledger.preScanLiterals.get(kindKey('domain', token));
  if (prior !== undefined) {
    return {
      token: prior.alias_value,
      escaped: prior.alias_value !== token,
    };
  }

  const isCapSibling = /^cap\d*_/.test(base);
  if (!isCapSibling && !ledger.byKindBaseAlias.has(kindKey('domain', base))) {
    registerPreScanEntry(ledger, 'domain', token, base, token);
    return { token, escaped: false };
  }

  const freshBase = defaultBaseAlias(
    'domain',
    nextCounter(ledger, 'domain'),
  );
  registerPreScanEntry(ledger, 'domain', token, freshBase, freshBase);
  return { token: freshBase, escaped: true };
};

/**
 * Reserve or escape one `m<N>@d<M>.invalid` literal as a composite. The local
 * half owns whole-token restore, while the domain half gets its own reservation
 * so a model that extracts just the host still round-trips the user's literal.
 */
const preScanEmailCompositeToken = (
  ledger: Ledger,
  token: string,
): { token: string; escaped: boolean } | undefined => {
  const at = token.indexOf('@');
  if (at <= 0 || at >= token.length - 1) return undefined;
  const localToken = token.slice(0, at);
  const domainToken = token.slice(at + 1);
  const localBase = stripAliasSuffix(toCanonicalCasing(localToken));
  if (kindFromBase(localBase) !== 'email_local') return undefined;

  const prior = ledger.preScanLiterals.get(kindKey('email_local', token));
  if (prior !== undefined) {
    return {
      token: prior.alias_value,
      escaped: prior.alias_value !== token,
    };
  }

  const domain = preScanDomainToken(ledger, domainToken);
  if (domain === undefined) return undefined;

  const isCapSibling = /^cap\d*_/.test(localBase);
  const safeLocal = !isCapSibling
    && !ledger.byKindBaseAlias.has(kindKey('email_local', localBase))
    ? localToken
    : defaultBaseAlias(
        'email_local',
        nextCounter(ledger, 'email_local'),
      );
  const safeLocalBase = stripAliasSuffix(toCanonicalCasing(safeLocal));
  const surface = `${safeLocal}@${domain.token}`;
  registerPreScanEntry(
    ledger,
    'email_local',
    token,
    safeLocalBase,
    surface,
  );
  return { token: surface, escaped: surface !== token };
};

/**
 * Pre-scan ONE string for user-typed alias literal tokens, reserving/escaping
 * each so it round-trips through restore instead of colliding with an allocated
 * alias (D-167 Slice 3). Per token:
 *   - REUSE — the same literal token seen before (this packet OR a prior turn,
 *     via the persistent `preScanLiterals` index) → emit its prior decision's
 *     surface, so one literal renders consistently everywhere.
 *   - RESERVE — the base slot is free → register a self-map (restore returns the
 *     literal verbatim) and leave the token unchanged. The slot is now claimed,
 *     so a later real value is aliased PAST it (skip-aware `nextCounter`).
 *   - ESCAPE — the base slot is already taken (a real value, or another turn's
 *     reservation), OR the literal is a `cap_` casing sibling (always escaped, to
 *     a BARE slot — see the inline note) → allocate a FRESH slot, map it back to
 *     the literal, and REPLACE the token with the fresh alias so the model can't
 *     conflate it with the real alias on that base. Restore unwinds it to the literal.
 * Case-insensitive (matches restore): each match is CANONICALIZED to find the
 * slot, but the entry keys on the AS-TYPED token so a case-mutated literal
 * (`pii.person1`) round-trips to the user's exact casing instead of leaking.
 *
 * Fail-safe: every branch round-trips the user's exact text; a collision can
 * only degrade to passthrough, never leak a real value or corrupt the literal.
 * Returns the (possibly rewritten) text + whether any token was ESCAPED (a
 * reserve / reuse-of-a-reserve leaves the text byte-identical). */
const preScanString = (
  ledger: Ledger,
  text: string,
  pattern: RegExp,
  isIssued?: (token: string) => boolean,
): { text: string; escaped: boolean } => {
  if (typeof text !== 'string' || text.length === 0) {
    return { text, escaped: false };
  }
  let escaped = false;
  const out = text.replace(pattern, (token) => {
    if (isIssued?.(token) === true) return token;
    if (token.includes('@')) {
      const composite = preScanEmailCompositeToken(ledger, token);
      if (composite === undefined) return token;
      if (composite.escaped) escaped = true;
      return composite.token;
    }

    const domain = preScanDomainToken(ledger, token);
    if (domain !== undefined) {
      if (domain.escaped) escaped = true;
      return domain.token;
    }

    // Canonicalize first — the token may be case-mutated (`pii.person1`,
    // `PII.PERSON1`). The CANONICAL base keys `byKindBaseAlias` (slot identity,
    // shared with real aliases + the skip-aware counter); the AS-TYPED `token`
    // keys `preScanLiterals` (per-casing reuse) and is the `real_value` restore
    // returns — the user's exact text.
    const base = stripAliasSuffix(toCanonicalCasing(token));
    const kind = kindFromBase(base);
    if (!kind) return token;                                   // not a real pii.* surface
    const prior = ledger.preScanLiterals.get(kindKey(kind, token));
    if (prior) {
      if (prior.alias_value !== token) escaped = true;
      return prior.alias_value;                                // REUSE
    }
    // A `cap_` casing-sibling literal ALWAYS escapes to a fresh BARE slot — never
    // reserve it under its `cap_` base: a later `scanContent` casing variant calls
    // `allocSibling`, which would re-`set` that same `cap_…` key and clobber the
    // reservation (→ leak). Escaping to a bare `pii.<Word><N>` slot lands outside
    // the sibling keyspace, so `allocSibling` can never collide — and `allocSibling`
    // needs no change. A bare literal reserves a free slot / escapes a taken one.
    const isCapSibling = /^cap\d*_/.test(base);
    if (!isCapSibling && !ledger.byKindBaseAlias.has(kindKey(kind, base))) {
      registerPreScanEntry(ledger, kind, token, base, token); // RESERVE (self-map)
      return token;
    }
    const freshBase = defaultBaseAlias(kind, nextCounter(ledger, kind));
    registerPreScanEntry(ledger, kind, token, freshBase, freshBase); // ESCAPE
    escaped = true;
    return freshBase;
  });
  return { text: out, escaped };
};

/**
 * Pre-scan a nested value (objects / arrays / strings) for user-typed alias
 * literal tokens and reserve/escape each against the ledger (D-167 Slice 3) —
 * the WHOLE-packet collision-proofing pass an egress orchestrator runs ONCE,
 * BEFORE the alias pass. Walks every string leaf AND object key: chat egress is
 * key-aware, and request-scoped restore authority is derived from the exact
 * serialized packet shown to the provider, so an alias-shaped literal key must
 * reserve/escape just like an alias-shaped string value. Returns a deep copy with
 * escapes applied + whether any token was escaped, so the caller keeps its
 * byte-identity fast path when nothing was rewritten.
 *
 * MUST run EXACTLY ONCE per packet: a second pass would re-see an escaped token
 * (`pii.Person2`) as a fresh literal and escape it AGAIN (a cascade). The
 * orchestration seams (`aliasChatAiInput`, `piiProtect`) call it at the top —
 * never the per-field aliasers (`aliasFields` / `aliasArgs`), which the chat
 * path invokes more than once. */
export const preScanReservePii = <T>(
  ledger: Ledger,
  value: T,
): { value: T; escaped: boolean } => {
  let escaped = false;
  const mapValue = (s: string): string => {
    const res = preScanString(ledger, s, PRE_SCAN_VALUE_ALIAS_TOKEN);
    if (res.escaped) escaped = true;
    return res.text;
  };
  const mapKey = (s: string): string => {
    const res = preScanString(ledger, s, PRE_SCAN_KEY_ALIAS_TOKEN);
    if (res.escaped) escaped = true;
    return res.text;
  };
  return { value: walk(value, mapValue, mapKey) as T, escaped };
};

/**
 * Restore aliases inside arbitrary nested args (objects / arrays / strings).
 * Unknown aliases pass through unchanged — comfort feature, no rejection.
 *
 * The approval-preview surface (D-157 preflight gate) renders this output
 * so the user sees the real call (`email alice@acme.com`) rather than the
 * alias (`email m1@d1.invalid`).
 */
export const restoreArgs = <T>(ledger: Ledger, args: T): T => {
  // VALUE-only (keys untouched). This is the SHARED restore behind
  // `restoreArgsForApproval` and `restoreAll` (recipe `pii-restore` takes
  // `restoreArgsWithAuthority`, key-blind too), so it must
  // NOT rewrite object keys: a legitimate map key that happens to LOOK like an
  // alias (`pii.Person1`, `m1@d1.invalid`) in an approval preview / recipe output must
  // pass through unchanged (codex adversarial-review). The narrow chat case where
  // the model could copy an aliased map KEY into `tool_calls[].args` is handled by
  // `restoreArgsAndKeys`, scoped at that one egress surface — see its doc.
  return walk(args, (s) => restoreInString(ledger, s)) as T;
};

export const restoreArgsWithAuthority = <T>(
  authority: PiiRestoreAuthority,
  args: T,
): T => walk(args, (s) => restoreInStringWithAuthority(authority, s)) as T;

/**
 * KEY-AWARE restore — un-aliases both object KEYS and string values. Symmetric
 * with the key-aware `aliasArgs`, and NARROWLY scoped to the one surface that
 * needs it: the model-emitted `tool_calls[].args`. The uniform chat egress aliases
 * a result map's keys (a contact-email-keyed result is shown to the model as
 * `{"m1@d1.invalid": …}`), so if the model copies that alias key into a later tool
 * call's args map, dispatch must receive the REAL key — else the tool gets
 * `m1@d1.invalid` as real data (codex adversarial-review).
 *
 * This is DELIBERATELY separate from `restoreArgs` so the shared approval-preview /
 * recipe restore stays key-blind and never rewrites a legitimate alias-shaped key.
 * A real key (not an alias) restores to itself; a restored key landing on a
 * prototype-unsafe name is dropped by `walk` (defence-in-depth); a key collision
 * (both an alias key and its real key present — unreachable for real model data)
 * collapses last-wins. Returns a deep copy.
 */
export const restoreArgsAndKeys = <T>(ledger: Ledger, args: T): T => {
  const mapValue = (s: string) => restoreInString(ledger, s);
  const mapKey = (s: string) => restoreKeyString(ledger, s);
  return walk(args, mapValue, mapKey) as T;
};

export const restoreArgsAndKeysWithAuthority = <T>(
  authority: PiiRestoreAuthority,
  args: T,
): T => walk(args, (s) => restoreInStringWithAuthority(authority, s), (key) => restoreKeyString(authority.ledger, key)) as T;

/** Inverse of `aliasKeyString` — un-alias a JSON object KEY in ONE regex pass.
 *  Uses the broader exposure boundary so an alias embedded after an identifier
 *  separator (`owner_pii.Id1` → `owner_CONTACT-77`) restores symmetrically with
 *  key-aware egress. One pass is load-bearing for pre-scan escape entries: an
 *  escaped `pii.Person2` may restore to the literal text `pii.Person1`, and that
 *  emitted literal must not be scanned again into Person1's real value. Emails
 *  remain whole-token-first. Unknown aliases pass through unchanged. */
const restoreKeyString = (ledger: Ledger, key: string): string => {
  if (typeof key !== 'string' || key.length === 0) return key;
  return key.replace(EXPOSED_ALIAS_TOKEN_PATTERN, (match) => {
    const exact = lookupAliasReal(ledger, match);
    if (exact !== undefined) return exact;
    const canonical = toCanonicalCasing(match);
    if (canonical !== match) {
      const ci = lookupAliasReal(ledger, canonical);
      if (ci !== undefined) return ci;
    }
    return match;
  });
};

/**
 * KEY-only restore for a payload whose string values have already passed
 * through `restoreArgs`. Keeping the value mapper as identity is load-bearing:
 * an escaped alias literal can restore from `pii.Person2` to `pii.Person1` in
 * the first value pass, and a second value pass would then leak Person1's real
 * mapping. Keys still need their one symmetric restore pass.
 */
export const restoreArgKeys = <T>(ledger: Ledger, args: T): T =>
  walk(args, (value) => value, (key) => restoreKeyString(ledger, key)) as T;

export const restoreArgKeysWithAuthority = <T>(
  authority: PiiRestoreAuthority,
  args: T,
): T => restoreArgKeys(authority.ledger, args);

/**
 * Forward mirror of `restoreArgs` — re-alias nested args (objects / arrays /
 * strings) by content-scanning every string leaf against the ledger, replacing
 * any ledger-known real value with its alias. The chat-mode egress seam uses it
 * to re-alias `prior_tool_calls[].args` before a reinvoke re-egresses them: the
 * tool loop restored the model's aliased args to real for dispatch, so without a
 * re-alias a contact the model referenced by alias in an earlier round would
 * re-egress RAW.
 *
 * VALUE-based (the ledger-anchored `scanContent`), NOT a dot-path field tag — so
 * an arbitrary arg key containing a literal dot (`{"filter.email": …}`), which a
 * dot-path resolver mis-resolves, can't let the value silently escape the scan.
 *
 * KEY-AWARE (unlike `restoreArgs`): a tool args / result payload is unknown-shaped,
 * so a ledger-known value can sit in a JSON KEY (a result map keyed by a contact
 * email, `{"alice@acme.com": …}`), not just a value. The walk scans both keys and
 * values, so PII in a key is aliased too (codex adversarial-review). KEYS use the
 * `aliasKeyString` mapper, which also catches a non-email value embedded after an
 * identifier separator (`owner_Alice Chen`, `x_CONTACT-77`) — a machine-key shape
 * the prose word-boundary scanner alone misses. This is safe for the model-egress
 * use (`prior_tool_calls` / `correction_context`): that feedback is never restored
 * or dispatched, so an aliased key needs no symmetric un-alias. A real value and
 * its own alias both present as keys (unreachable for real tool data — an alias is
 * never raw data) collapses last-wins.
 *
 * Allocates casing-sibling / domain-anchored email rows exactly like any content
 * pass. Unknown spans pass through unchanged (ledger-anchored — no NER, no fresh
 * allocation beyond domain-anchored email completion). Returns a deep copy.
 */
export const aliasArgs = <T>(ledger: Ledger, args: T, counters?: RedactionCounters): T => {
  checkScan(ledger.byKindRealValue);
  const mapValue = (s: string) => scanText(ledger, s, counters).text;
  const mapKey = (s: string) => aliasKeyString(ledger, s, counters);
  return walk(args, mapValue, mapKey) as T;
};

/**
 * D-167 (recall path) — re-alias nested RECALL content (objects / arrays / strings)
 * from a `memory.*` tool result for egress. The forward mirror of `aliasArgs`, but
 * each string leaf runs the CONTACT-INDEX content pass (`aliasKnownValuesInContent`,
 * seed ⊇ scan) instead of the ledger-anchored `scanContent`, then the
 * `decorateOverlapReveal` overlap pass. This is the cross-session recall fix
 * ([[pii-memory-recall-leak-confirmed]]): today's egress aliases only values
 * ALREADY in the session ledger, so a contact recalled from a PRIOR session (never
 * surfaced this session) egresses RAW. Seeding from the contact known-value index
 * aliases it regardless; the overlap pass then re-reveals only the user-disclosed
 * fragment (`pii.Person1.sarah`) so the recall's coreference survives the alias.
 *
 * KEY-AWARE like `aliasArgs` (a contact value embedded in a result-map KEY is
 * aliased ledger-anchored via `aliasKeyString`) — keys carry no user-facing
 * coreference, so they are NOT overlap-decorated. `counters` (when supplied) is
 * bumped only by the content replacement, never by the seed. Returns a deep copy;
 * the input is never mutated. Ledger-anchored beyond the index seeds — no NER, no
 * fresh allocation past the index's known values + domain-anchored email completion.
 */
export const aliasRecallArgs = <T>(
  ledger: Ledger,
  args: T,
  index: KnownValueIndex,
  identifierSeeds: readonly KnownValueIdentifierSeed[],
  disclosed: ReadonlySet<string>,
  counters?: RedactionCounters,
): T => {
  const mapValue = (s: string): string =>
    decorateOverlapReveal(
      ledger,
      aliasKnownValuesInContent(ledger, s, index, identifierSeeds, counters).text,
      disclosed,
    );
  checkScan(ledger.byKindRealValue);
  const mapKey = (s: string): string => aliasKeyString(ledger, s, counters);
  return walk(args, mapValue, mapKey) as T;
};

/** Alias a JSON object KEY (D-167 N.10). A key is a machine identifier, so beyond
 *  the prose/email `scanContent` pass it ALSO aliases a non-email ledger value
 *  embedded after an identifier separator — the prose pass's leading word-boundary
 *  `(?<![\w.@-])` treats `_` as part of the identifier, so `owner_Alice Chen` /
 *  `x_CONTACT-77` would keep the raw value. This second pass uses ALPHANUMERIC
 *  boundaries (so `_` / `.` / `-` / space are boundaries, but a mid-alphanumeric
 *  substring like `John` in `Johnam` is NOT — no over-alias). Longest-real-value-
 *  first; a casing variant allocates a sibling exactly like the content pass.
 *
 *  Emails are left to `scanContent` (its domain pass greedily consumes a local-part
 *  PREFIX, so `x_alice@acme.com` aliases), so this pass excludes them. Two bounded
 *  EMAIL residuals stay raw, both pre-existing `scanContent` behaviour (they affect
 *  free-text values too, not just keys) and accepted as out-of-scope:
 *    1. an email with a FRESH (never-aliased) domain — fundamental: ledger-anchored,
 *       no NER, so a never-seen email can't be aliased (same class as any brand-new
 *       value);
 *    2. a KNOWN-domain email with a boundary-breaking SUFFIX (`alice@acme.com_status`)
 *       — fixable only by relaxing the prose-tuned email boundary; an unusual
 *       composite-key shape, deliberately left raw (owner decision). */
const aliasKeyString = (
  ledger: Ledger,
  key: string,
  counters?: RedactionCounters,
): string => {
  let out = scanText(ledger, key, counters).text;
  const entries = scanIndex(ledger.byKindRealValue, knownPhoneVariants)?.keys(() => out)
    ?? exhaustive(literalRows(ledger).filter(e => e.kind !== 'domain'));
  for (const candidate of entries) {
    const entry = candidate.row;
    const pattern = `(?<![A-Za-z0-9])${escapeRegExp(entry.real_value)}(?![A-Za-z0-9])`;
    out = replaceMatches(candidate, out, pattern, ({ 0: match }) => {
      if (staysAsAWord(ledger, entry, match)) return;
      if (counters) counters.content_text_replacements += 1;
      return match === entry.real_value ? entry.alias_value : allocSibling(ledger, entry, match).alias_value;
    });
  }
  return out;
};

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** `mapKey` (optional) maps object KEYS too — egress pre-scan and `aliasArgs`
 *  pass it because model-visible keys participate in collision-proofing and
 *  aliasing; the broad restore direction omits it (keys are not un-aliased —
 *  see `aliasArgs`). */
const walk = (
  value: unknown,
  mapString: (s: string) => string,
  mapKey?: (s: string) => string,
): unknown => {
  if (value == null) return value;
  if (typeof value === 'string') return mapString(value);
  if (Array.isArray(value)) return value.map(v => walk(v, mapString, mapKey));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      const outKey = mapKey ? mapKey(k) : k;
      // Defence-in-depth: a mapped key (a restored real value, or an alias) that
      // lands on a prototype-unsafe name is dropped rather than assigned. Aliases
      // never collide with these; a restored key only could if a real value were
      // literally `__proto__` (a contact named that) — drop it.
      if (DANGEROUS_KEYS.has(outKey)) continue;
      out[outKey] = walk(v, mapString, mapKey);
    }
    return out;
  }
  return value;
};

/* ──────────────── Structured-packet field aliasing (D-167 P1 / P4 shared) ──────────────── */

/**
 * Deep structural copy — prototype-safe, mirrors `walk`'s recursion without
 * the string mapper. `aliasFields` clones before mutating so the caller's
 * packet is never touched: the chat-mode egress aliaser hands the copy to the
 * LLM while the orchestrator keeps the real packet for audit, and the
 * recipe-mode `pii-protect` transform leaves its input value intact.
 */
const deepClonePacket = (value: unknown): unknown => {
  if (value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(deepClonePacket);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (DANGEROUS_KEYS.has(k)) continue;
    out[k] = deepClonePacket(v);
  }
  return out;
};

/** Dot-path read. Numeric segments index arrays (`contacts.0.email`).
 *  Returns undefined for an absent path or a prototype-pollution segment. */
const getAtPath = (root: unknown, path: string): unknown => {
  if (!path) return undefined;
  let cur: unknown = root;
  for (const seg of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    if (DANGEROUS_KEYS.has(seg)) return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
};

/** The places a tag's path names in this value. `[]` in it is each entry of the list there (`mails.[].from`), or the value
 *  itself where the run gave no list: a path is written for what a step can give, and what it did give is hidden either way. */
const placesOf = (root: unknown, path: string): string[] => {
  const segs = path.split('.'), at = segs.indexOf(PII_LIST_SEGMENT);
  if (at < 0) return [path];
  const before = segs.slice(0, at), after = segs.slice(at + 1), list = at === 0 ? root : getAtPath(root, before.join('.'));
  return Array.isArray(list) ? list.flatMap((_, i) => placesOf(root, [...before, i, ...after].join('.')))
    : placesOf(root, [...before, ...after].join('.'));
};

/** Dot-path write — sets only when the full parent chain already exists and
 *  is an object/array. A missing parent or prototype-pollution segment is a
 *  no-op: the comfort-layer stance never fabricates structure to place an
 *  alias, and aliasing is best-effort (a field the resolver named but the
 *  packet doesn't carry simply passes through). */
const setAtPath = (root: unknown, path: string, value: unknown): void => {
  if (!path) return;
  const segs = path.split('.');
  let cur: unknown = root;
  for (let i = 0; i < segs.length - 1; i += 1) {
    const seg = segs[i];
    if (DANGEROUS_KEYS.has(seg)) return;
    if (cur == null || typeof cur !== 'object') return;
    cur = (cur as Record<string, unknown>)[seg];
  }
  const last = segs[segs.length - 1];
  if (DANGEROUS_KEYS.has(last)) return;
  if (cur == null || typeof cur !== 'object') return;
  (cur as Record<string, unknown>)[last] = value;
};

/**
 * Alias a structured value's tagged fields in two ordered passes
 * (spec §"Runtime flow" steps 2-3) — the shared core behind the chat-mode
 * egress aliaser (D-167 P1) and the recipe-mode `pii-protect` transform
 * (D-167 P4).
 *
 *   1. Identifier pass — every non-`'content'` field aliases first, so the
 *      ledger (and its email / URL `'domain'` side-effects) is fully
 *      populated before any content text is scanned.
 *   2. Content pass — every `'content'` field then scan-replaces against the
 *      now-populated ledger (ledger-anchored only; no NER, no fresh
 *      allocation beyond domain-anchored email completion — see `scanContent`).
 *
 * `fields` are dot-paths into `data`; a path that is ABSENT (or null) is skipped —
 * there is nothing to protect. A path that is PRESENT is always handled: see
 * `aliasIdentifierValue`. Returns a deep copy — the input is never mutated.
 * `counters`, when supplied, accumulates the per-kind counts that feed the audit
 * `redaction_summary`.
 */

/**
 * Replacement for a PRESENT tagged value whose SHAPE the identifier pass cannot safely
 * alias (today: a bare object at an identifier-tagged path).
 *
 * FAIL-CLOSED, and that is the whole point. A `privacy` tag is a PROMISE that the field
 * is protected. These passes used to `continue` on any shape they did not expect, which
 * is indistinguishable from "nothing to do" — nothing throws, nothing logs, no test goes
 * red, and the real value simply egresses. That is exactly how `MAIL_SCHEMA`'s `to` / `cc`
 * (address ARRAYS, tagged `privacy: 'email'`) sent every mail recipient's address to the
 * cloud LLM in the clear. Arrays are now handled; anything still unhandled is REDACTED
 * rather than leaked, and the marker is loud enough that whoever authored the tag sees it.
 *
 * The right fix for an object is to tag its dotted sub-paths (`mailing_address.address1`),
 * exactly as the shipped schemas do — not to tag the object. This marker is the tripwire
 * that says so.
 */
export const PII_UNALIASABLE = '[pii.unaliasable]';

/**
 * Alias ONE value at a tagged identifier path, whatever its shape. Total by construction:
 * every branch either aliases, recurses, or fail-closed redacts — none falls through.
 *
 *   · absent / null   → returned as-is. Nothing to protect; a schema legitimately declares
 *                       fields a given vendor does not project.
 *   · string          → aliased (the ordinary case).
 *   · number/boolean  → aliased via its string form. A numeric vendor id (Pipedrive) or a
 *                       phone stored as a number at a TAGGED path is still PII; skipping it
 *                       would egress the real value, and the alias is a string regardless.
 *   · array           → ELEMENT-WISE against the same ledger, recursively (so nested lists
 *                       work). A recipient who is also the sender gets the SAME alias.
 *   · object          → `PII_UNALIASABLE`. We cannot know WHICH leaf carries the identifier,
 *                       and blanket-aliasing every leaf would alias the coarse city / state
 *                       / country that D-167 open-question #9 deliberately leaves visible.
 *                       So it does not go out at all.
 */
const aliasIdentifierValue = (
  ledger: Ledger,
  kind: Exclude<PiiFieldTag['kind'], 'content'>,
  value: unknown,
  counters: RedactionCounters | undefined,
  path: string,
  place: string,
  done: Set<string>,
): unknown => {
  if (value === null || value === undefined) return value;
  // Two tags can name one place (`[]` and `[].[]`, over a list with a list in it). A stand-in is given once: one of a
  // stand-in, or of the marker below, would stay in the answer the owner reads, since only the outer one is put back.
  if (typeof value !== 'object') {
    if (done.has(place)) return value;
    done.add(place);
  }
  if (typeof value === 'string') {
    return value.length === 0
      ? value
      : aliasIdentifierField(ledger, kind, value, counters, path);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return aliasIdentifierField(ledger, kind, String(value), counters, path);
  }
  if (Array.isArray(value)) {
    return value.map((element, i) => aliasIdentifierValue(ledger, kind, element, counters, path, `${place}.${i}`, done));
  }
  // An OBJECT at an ADDRESS path is not an error — it is a STRUCTURED ADDRESS, and it is the
  // one shape where we can know exactly which leaf is which. Handling it here is what makes
  // the postcode recoverable in prose: the record hands us the whole address, so the ledger
  // learns the postcode's NEIGHBOURS (city / state) and can match the layouts it really
  // appears in. Without that, the postcode is unmatchable — a bare `94043` is
  // indistinguishable from an invoice number and is deliberately withheld.
  //
  // STRUCTURE IS PRESERVED, which is the whole reason we do not collapse the object into one
  // alias: each leaf keeps its OWN alias and restores to its OWN value, so
  // `{street, city, state, zip}` round-trips as `{street, city, state, zip}`. The composite
  // entry `registerAddressComposite` allocates is never written into a field — it exists only
  // so the content scan can recognise the address written out in prose.
  //
  // The COARSE leaves (city / state / country) stay VISIBLE, per open-question #9: the model
  // needs region grain for timezone reasoning, and the geo-suffixed alias
  // (`pii.Address1.mountain-view.ca`) carries it anyway.
  if (kind === 'address') {
    const record = value as Record<string, unknown>;
    const parts = readAddressComponents(record);
    if (parts !== undefined) {
      // Leaves FIRST, composites second — so the record's own fields take the low alias
      // numbers (`pii.Address1` / `pii.Address2`) and the prose-only layouts take the rest.
      // Purely cosmetic, but the model reads these numbers.
      const out: Record<string, unknown> = { ...record };
      for (const [key, leaf] of Object.entries(out)) {
        if (ADDRESS_COARSE_KEYS.has(key)) continue;
        if (typeof leaf !== 'string' || leaf.length === 0) continue;
        out[key] = aliasIdentifierValue(ledger, kind, leaf, counters, path, `${place}.${key}`, done);
      }
      registerAddressComposite(ledger, parts, path);
      return out;
    }
  }
  done.add(place);
  return PII_UNALIASABLE;
};

/**
 * Identifier pass over one already-cloned structured value — aliases every
 * non-`'content'` tagged field, populating the ledger (and its email / URL
 * `'domain'` side-effects) before any content scan runs. Mutates `clone` in
 * place. Narrowing: after the `'content'` skip, `field.kind` is
 * `Exclude<…, 'content'>`, exactly `aliasIdentifierField`'s kind parameter.
 */
const aliasIdentifierPass = (
  ledger: Ledger,
  clone: unknown,
  fields: readonly PiiFieldTag[],
  counters?: RedactionCounters,
): void => {
  // ⛔⛔ NAME FIELDS ALIAS FIRST, and D-227 does not work without it. An email
  // whose local part renders a known contact's name carries that person
  // (`pii.Person1@d1.invalid`), which requires the NAME to be in the ledger when
  // the EMAIL is aliased. Record field order is the producer's, and the prefetch
  // entity payload happens to put `email` before `name` — so the link never
  // fired on the real path while every unit test passed, because each seeded the
  // name by hand first. Caught by a deterministic BENCH task asserting the
  // packet, which is the only surface that walks a real record.
  //
  // ⚠ STABLE partition, never a sort: within-kind order is preserved, so each
  // kind's counter sequence is byte-identical to before and no alias is
  // renumbered. That matters — D-213 P9 pins alias NUMBERING as a pure function
  // of durable rows, and a reordering that renumbered would break a restart.
  const ordered = [
    ...fields.filter((f) => f.kind === 'name'),
    ...fields.filter((f) => f.kind !== 'name'),
  ];
  const done = new Set<string>();
  for (const field of ordered) {
    // Hoisted so the non-`content` narrowing survives into `aliasIdentifierValue`'s
    // callbacks (TypeScript discards property narrowing across a closure boundary).
    const kind = field.kind;
    if (kind === 'content') continue;
    for (const path of placesOf(clone, field.path)) {
      const value = getAtPath(clone, path);
      // Absent / null → the field is genuinely not on this record. Everything PRESENT is
      // handled by `aliasIdentifierValue` — string, number, array, or fail-closed redact.
      // There is deliberately NO `continue` on an unexpected shape: that is precisely the
      // silent skip that let every mail recipient egress raw.
      if (value === null || value === undefined) continue;
      setAtPath(clone, path, aliasIdentifierValue(ledger, kind, value, counters, field.path, path, done));
    }
  }
};

/**
 * Content pass over one already-cloned structured value — scan-replaces every
 * `'content'` tagged field against the (now-populated) ledger. Mutates in place.
 */
const aliasContentPass = (
  ledger: Ledger,
  clone: unknown,
  fields: readonly PiiFieldTag[],
  counters?: RedactionCounters,
): void => {
  for (const field of fields) {
    if (field.kind !== 'content') continue;
    for (const path of placesOf(clone, field.path)) {
      const value = getAtPath(clone, path);
      if (value === null || value === undefined) continue;
      if (typeof value === 'string') {
        if (value.length === 0) continue;
        setAtPath(clone, path, scanText(ledger, value, counters).text);
        continue;
      }
      // ANY other present shape — a list of free-text lines, a structured body — deep-walks
      // every STRING leaf and scans it. Unlike the identifier pass, recursing here is safe by
      // CONSTRUCTION and needs no fail-closed branch: `content` replaces values ALREADY in the
      // ledger, and the only values it seeds itself are email addresses and `http(s)` URLs,
      // matched by SHAPE (2026-10-24), so it cannot over-alias a coarse field the way a
      // blanket identifier alias would. `walk` is prototype-safe.
      setAtPath(clone, path, walk(value, (s) => scanText(ledger, s, counters).text));
    }
  }
};

/**
 * The whole-warehouse known-value matcher a HOST lends the recipe-mode PII functions
 * (`pii-protect`, single-step `llm.pii_fields`) — the chat's recall resolver, by shape
 * (`backend/server/src/chat-recall-index.ts` `RecallResolver`). Absent on a host with no
 * warehouse (unit tests, the Kitchen simulation): a `content` tag then aliases only what the
 * call's own identifier tags seeded.
 */
export interface PiiKnownValueSource {
  /** Every contact and CRM-mirror name, org and street line, as one automaton. */
  readonly nameOrgIndex: { readonly index: KnownValueIndex };
  /** The identifiers present in `text`: every email, and phones that match a contact exactly. */
  readonly resolveIdentifiers: (text: string) => readonly KnownValueIdentifierSeed[];
  /** A seed source threw, so the match is incomplete and what it missed is unknown. */
  readonly isDegraded: () => boolean;
  /** The contact an address belongs to, by name (`Ledger.ownerOfEmail`). */
  readonly ownerOfEmail?: (email: string) => string | undefined;
}

/** The known-value match could not be completed. Raised BEFORE anything is aliased or sent:
 *  `pii-protect` emits nothing and an `ai-*` step calls no model — the chat's rule for the same
 *  failure (`RecallResolver.isDegraded`), since an empty seed set read through a failed store
 *  is indistinguishable from "nothing to hide". Carries no data values. */
export class PiiKnownValuesUnavailableError extends Error {
  readonly code = 'pii_known_values_unavailable';
  readonly retryable = false;

  constructor() {
    super(
      'Recued could not read every known contact needed to protect this step\'s content, '
      + 'so it stopped before sending it anywhere',
    );
    this.name = 'PiiKnownValuesUnavailableError';
  }
}

/**
 * D-316 amendment (2026-10-05) — a recipe's `content` tag gets the chat's known-value match
 * for that call. Recipe PII stays authored (D-316 left recipe AI out of the chat's layer:
 * "recipe AI is manual alias"), but a tagged `content` field was lookup-only: it hid nothing
 * unless an identifier tag in the SAME call had seeded the value, so a Slack thread or an email
 * body tagged `content` went out whole. Here every `content`-tagged value seeds the call's
 * ledger exactly as the chat seeds a tool result (`aliasRecallArgs`): each string leaf through
 * `seedKnownValuesFromContent` — the known names / orgs / street lines it contains — plus the
 * identifiers resolved from the value's own text (every email; phones matching a contact).
 *
 * Seeding only: the content pass that follows replaces them, so a known value is hidden only
 * inside the tagged fields and restores through the same ledger. Runs BETWEEN the identifier
 * pass and the content pass, the chat's order — a tagged identifier keeps the alias number it
 * has always had. Inert unless the call tags a present `content` value AND the host lends a
 * source; the source is fetched only then, because building it reads the whole warehouse.
 */
const seedContentTagsFromKnownValues = (
  ledger: Ledger,
  units: readonly unknown[],
  fields: readonly PiiFieldTag[],
  getSource: (() => PiiKnownValueSource | undefined) | undefined,
): void => {
  if (getSource === undefined) return;
  const values: unknown[] = [];
  for (const field of fields) {
    if (field.kind !== 'content') continue;
    for (const unit of units) {
      for (const path of placesOf(unit, field.path)) {
        const value = getAtPath(unit, path);
        if (value !== null && value !== undefined) values.push(value);
      }
    }
  }
  if (values.length === 0) return;
  const source = getSource();
  // ABSENCE IS NOT FAILURE: no warehouse wired is a complete match over an empty set.
  if (source === undefined) return;
  for (const value of values) {
    const identifierSeeds = source.resolveIdentifiers(JSON.stringify(value) ?? '');
    let seededIdentifiers = false;
    walk(value, (s) => {
      // An empty leaf seeds nothing (`seedKnownValuesFromContent` returns early), so it must
      // not count as the leaf that carried the identifier seeds.
      if (s.length === 0) return s;
      seedKnownValuesFromContent(
        ledger,
        s,
        source.nameOrgIndex.index,
        seededIdentifiers ? [] : identifierSeeds,
      );
      seededIdentifiers = true;
      return s;
    });
  }
  // AFTER `resolveIdentifiers` (its phone lookup reads the store per value) and BEFORE the
  // content pass writes anything — the chat's order (`aliasRecallFieldInPlace`).
  if (source.isDegraded()) throw new PiiKnownValuesUnavailableError();
};

/** Whether a name is a person's among the contacts, and no company's. A contact made from an address counts by it:
 *  "ada.lindqvist" is Ada Lindqvist. */
const isPersonIn = ({ meta }: KnownValueIndex, name: string): boolean => {
  const known = (kind: LedgerKind): boolean => meta.some((one) => one.kind === kind && nameFold(one.value) === nameFold(name));
  return known('name') && !known('org');
};

/** Let the ledger ask the contacts: whose an address is, as Chat's does (`a.lindqvist@…` is then shown as the contact it
 *  belongs to, the stand-in the same person has in the workflow's own words), and whether a name is a person's. They are
 *  read only once something is asked, and once: what is handed back is that reading, for the rest of the call. */
const lendContacts = (
  ledger: Ledger,
  getSource: (() => PiiKnownValueSource | undefined) | undefined,
): (() => PiiKnownValueSource | undefined) | undefined => {
  if (getSource === undefined) return undefined;
  // A host may read its contacts anew for each asking, and a list of mails asks once for each address.
  let read: { source: PiiKnownValueSource | undefined } | undefined;
  const contacts = (): PiiKnownValueSource | undefined => (read ??= { source: getSource() }).source;
  ledger.ownerOfEmail ??= (email) => contacts()?.ownerOfEmail?.(email);
  ledger.isPerson ??= (name) => { const source = contacts(); return source !== undefined && isPersonIn(source.nameOrgIndex.index, name); };
  return contacts;
};

/**
 * `knownValues` — the host's whole-warehouse matcher for `content`-tagged values
 * (`seedContentTagsFromKnownValues`); the recipe-mode callers pass it, the chat egress does not
 * (it seeds the session ledger its own way).
 */
export const aliasFields = (
  ledger: Ledger,
  data: PiiAliasableData,
  fields: readonly PiiFieldTag[],
  counters?: RedactionCounters,
  knownValues?: () => PiiKnownValueSource | undefined,
): PiiAliasableData => {
  const clone = deepClonePacket(data) as PiiAliasableData;
  const contacts = lendContacts(ledger, knownValues);
  aliasIdentifierPass(ledger, clone, fields, counters);
  seedContentTagsFromKnownValues(ledger, [clone], fields, contacts);
  checkScan(ledger.byKindRealValue);
  aliasContentPass(ledger, clone, fields, counters);
  return clone;
};

/**
 * Batch variant for a top-level D-162 list — the recipe-mode `pii-protect`
 * transform's array path. Runs the two passes ACROSS THE WHOLE LIST: every
 * object element's identifier fields alias first (fully populating the shared
 * ledger + its `'domain'` side-effects), THEN every element's content fields
 * and every bare-string element scan against that populated ledger.
 *
 * Doing the identifier pass list-wide before any content scan is load-bearing
 * for the privacy invariant: a per-element `aliasFields` map would scan item 0's
 * content against an empty ledger when the value it should alias is anchored by
 * a structured field on item 1 — leaving real PII raw based purely on element
 * order. Here element order can't leak: the single shared ledger is fully
 * populated before the first content scan. `fields` dot-paths are relative to
 * EACH element. Returns a new array; inputs are never mutated (deep-cloned).
 * `knownValues` as for `aliasFields`, seeded list-wide between the two passes.
 */
export const aliasFieldsBatch = (
  ledger: Ledger,
  items: readonly unknown[],
  fields: readonly PiiFieldTag[],
  counters?: RedactionCounters,
  knownValues?: () => PiiKnownValueSource | undefined,
): unknown[] => {
  const clones = items.map((item) => deepClonePacket(item));
  const contacts = lendContacts(ledger, knownValues);
  // Pass 1 — identifier fields on every object element (skip strings / other).
  const objects = clones.filter(
    (clone) => clone !== null && typeof clone === 'object' && !Array.isArray(clone),
  );
  for (const clone of objects) aliasIdentifierPass(ledger, clone, fields, counters);
  // The host's known values in every element's `content` fields, list-wide like pass 1, so no
  // element's content is scanned before the whole list has seeded.
  seedContentTagsFromKnownValues(ledger, objects, fields, contacts);
  checkScan(ledger.byKindRealValue);
  // Pass 2 — content fields on object elements + bare-string elements, all
  // scanned against the now-fully-populated shared ledger.
  return clones.map((clone) => {
    if (typeof clone === 'string') return scanText(ledger, clone, counters).text;
    if (clone !== null && typeof clone === 'object' && !Array.isArray(clone)) {
      aliasContentPass(ledger, clone, fields, counters);
    }
    return clone;
  });
};

/* ──────────────── A person called by one name (`pii-protect`) ──────────────── */

/** The word behind a first name, past what can stand between the two ("Marcus van Dyke"), and the word before a surname. */
const WORD_BEHIND = /^[ \t\u00a0]+(?:(?:van|von|de|del|della|di|da|dos|der|den|la|le|al|el|bin|ten|ter|zu)[ \t\u00a0]+)*(\p{Lu}[\p{L}’'-]*)/u;
const WORD_BEFORE = /(\p{Lu}[\p{L}’'-]*)[ \t\u00a0]+$/u;
/** First names that are a month beside a number: "Jan 5", "3. Mai". The rest of the months are everyday words. */
const MONTH_NAMES = /^(?:jan|mar|mai|juni|juli|avril|abril|marzo|mayo)$/iu;

/** Whether a word beside a name makes it the name of somebody else: "Marcus Bell", where Marcus Reyes is the one hidden. */
const isAnothersName = (word: string | undefined, beside: string, own: string | undefined): boolean =>
  word !== undefined && word.toLowerCase() !== own?.toLowerCase()
  && (beside === beside.toUpperCase() ? /^\p{Lu}{2}/u : /^\p{Lu}[’']?\p{Lu}?\p{Ll}/u).test(word)
  && !TITLE.test(word) && !isCommonSingleTokenWord(word.replace(/[’'].*$/u, ''));

/** The stand-in of one name as it is written. `MARCUS` beside `Marcus` is another spelling, marked as a casing sibling is. */
const nameSaid = (ledger: Ledger, stand_in: string, own: string, written: string): string => {
  for (let n = 0; ; n += 1) {
    const alias_value = `${n === 0 ? '' : n === 1 ? 'cap_' : `cap${n}_`}${stand_in}`, key = kindKey('name', alias_value);
    let row = ledger.byKindBaseAlias.get(key);
    if (row === undefined) {
      row = { scope_id: ledger.scope_id, kind: 'name', real_value: n === 0 ? own : written, alias_value, first_observed_at: {}, created_at: Date.now() };
      ledger.byKindBaseAlias.set(key, row);
    }
    if (row.real_value === written) return alias_value;
  }
};

/**
 * Hide a person by one name too, where a text of a `pii-protect` step says it alone: "Marcus: I'll send it", "Herr Weber
 * übernimmt das" (2026-12-25). Everybody calls each other so in a meeting, and until then the minutes went to the AI with
 * every first name in them. The stand-in is the person's own and says which name it is (`pii.Person1.firstname`), so the AI
 * reads who is meant, and it comes back as it was written.
 *
 * The people are those the step itself shows or was told of (`known`), never all the contacts: a list of thousands holds a
 * Paris and a Jordan. Of these, left as written are an everyday word ("Will", "Mark"), what has no capital, somebody else
 * who is called so too ("Marcus Bell"), and a month ("Jan 5"). Where two of the people share the name, it gets a stand-in of
 * its own: which of them is meant, the AI cannot tell from the name either.
 */
export const hideNamesSaidAlone = (ledger: Ledger, data: unknown, fields: readonly PiiFieldTag[], known?: unknown): unknown => {
  const people = new Map<string, { readonly base: string; readonly names: NonNullable<ReturnType<typeof calledBy>> }>();
  for (const key of exposedReverseKeys(ledger, JSON.stringify([data, known]))) {
    const row = ledger.byKindBaseAlias.get(key), names = row?.kind === 'name' ? calledBy(row.real_value) : undefined;
    // A name of one word is hidden whole already (`scanContent`).
    if (row === undefined || names === undefined || row.real_value.toLowerCase() === names.firstname.toLowerCase()) continue;
    const who = normalizeForMatch(`${names.firstname} ${names.lastname ?? ''}`);
    if (!people.has(who)) people.set(who, { base: key.replace(/^name::(?:cap\d*_)?/, ''), names });
  }
  const words = new Map<string, Array<{ readonly own: string; readonly stand_in: string; readonly part: string; readonly other?: string }>>();
  for (const { base, names: { firstname, lastname } } of people.values()) {
    for (const [part, own, other] of [['firstname', firstname, lastname], ['lastname', lastname, firstname]] as const) {
      if (own === undefined || !shouldSeedEntityValue(own)) continue;
      words.set(own.toLowerCase(), [...(words.get(own.toLowerCase()) ?? []), { own, stand_in: `${base}.${part}`, part, ...(other === undefined ? {} : { other }) }]);
    }
  }
  if (words.size === 0) return data;
  const any = [...words.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|');
  const pattern = new RegExp(`(?:(?<![\\p{L}\\p{M}\\p{N}_.-]|[\\p{L}\\p{N}]@)|${AFTER_JSON_BREAK})(?:${any})`, 'giu');
  const hide = (text: string): string => text.replace(pattern, (written: string, at: number) => {
    const [who, second] = words.get(written.toLowerCase()) ?? [];
    const before = text.slice(Math.max(0, at - 40), at), behind = text.slice(at + written.length);
    if (who === undefined || !/^\p{Lu}/u.test(written)) return written;
    // "Annas Bericht": a genitive is no longer word.
    if (startsLabelContinuation(behind) && !(written.length > 2 && /^s(?![\p{L}\p{N}_-])/u.test(behind))) return written;
    if (MONTH_NAMES.test(written) && (/^[. \t\u00a0]*\d/u.test(behind) || /\d\.?[ \t\u00a0]+$/u.test(before))) return written;
    if (isAnothersName((who.part === 'firstname' ? WORD_BEHIND.exec(behind) : WORD_BEFORE.exec(before))?.[1], written, who.other)) return written;
    if (second === undefined) return nameSaid(ledger, who.stand_in, who.own, written);
    const shared = getOrAllocate(ledger, 'name', who.own);
    return (written === shared.real_value ? shared : allocSibling(ledger, shared, written)).alias_value;
  });
  const inUnit = (unit: unknown): unknown => {
    if (typeof unit === 'string') return hide(unit);
    if (unit === null || typeof unit !== 'object') return unit;
    for (const field of fields) {
      if (field.kind === 'content') for (const path of placesOf(unit, field.path)) setAtPath(unit, path, walk(getAtPath(unit, path), hide));
    }
    return unit;
  };
  return Array.isArray(data) ? data.map(inUnit) : inUnit(data);
};

/* ──────────────── Every text of one AI call (a workflow's AI step) ──────────────── */

/** What `hideInCall` made of the texts of one AI call. */
export interface PiiHiddenCall {
  /** The texts, as the AI is to read them. */
  readonly texts: Record<string, unknown>;
  /** What may be put back in its answer: what THIS call hid. */
  readonly authority: PiiRestoreAuthority;
  /** Whether the AI reads any stand-in at all, one an earlier step gave included. */
  readonly shows: boolean;
}

/** A word as a program writes one: `github`, `Google_Ads`, `google_ads.spend`. */
const MACHINE_WORD = /^[\w.$[\]-]+$/;

/** `walk` for a value that is to stay as it is but for the texts changed: every key is kept, and what is no plain list or
 *  object is handed on. */
const mapTexts = (value: unknown, mapString: (s: string) => string, mapKey: (s: string) => string): unknown => {
  if (typeof value === 'string') return mapString(value);
  if (Array.isArray(value)) return value.map((one) => mapTexts(one, mapString, mapKey));
  if (value === null || typeof value !== 'object') return value;
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) return value;
  // A schema's `required` lists the names of its `properties`, and must go on doing so.
  const lists = 'properties' in value ? 'required' : undefined;
  // `fromEntries` defines each key, so one called `__proto__` is a key like any other here.
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [mapKey(key), mapTexts(one, key === lists ? mapKey : mapString, mapKey)]));
};

/** Hide a person in a key, or in an answer to choose from: anywhere in one written as words (`from Ada Lindqvist`), and a
 *  machine's word only when it IS the value (`Ada`, a record's id). ⛔ `aliasKeyString` alone makes `Google_Ads` into
 *  `pii.Person3_Ads` once a sender is called Google. */
const hideInKey = (ledger: Ledger, key: string): string => {
  if (!MACHINE_WORD.test(key)) return aliasKeyString(ledger, key);
  for (const kind of ['name', 'org', 'domain', 'external_id', 'account_id'] as const) {
    const held = ledger.byKindRealValue.get(kindKey(kind, key));
    if (held !== undefined && isBlindReplaceableKnownValue(kind, key) && !staysAsAWord(ledger, held, key)) return held.alias_value;
  }
  return key;
};

/** What a workflow says itself, apart from what its steps read. */
export interface PiiOwnWords {
  /** The AI step's own texts, its settings filled in. */
  readonly step: unknown;
  /** Every setting of the run: one can reach the step by way of another, which trimmed or joined it. */
  readonly settings?: unknown;
}

/** The words in some texts that may mean somebody by a part of the name ("What does Ada want?"), as written: every one but
 *  the everyday words, and of those what is written as a name inside a sentence ("Did Grace answer?"). What is hidden in
 *  them (`hide`) names nobody. */
const namingWords = (texts: unknown, hide: (s: string) => string): string[] => {
  const found: string[] = [];
  mapTexts(texts, (s) => {
    const text = hide(s).replace(EXPOSED_ALIAS_TOKEN_PATTERN, '\n');
    for (const [word] of text.matchAll(/[\p{L}\p{N}]{2,}/gu)) if (!isCommonSingleTokenWord(word)) found.push(word);
    for (const [name] of text.matchAll(/(?<=[\p{Ll}\p{N},;:] )\p{Lu}\p{Ll}[\p{L}\p{N}]*/gu)) found.push(name);
    return s;
  }, (key) => key);
  return found;
};

/** The first names of the people hidden that the texts go on saying by themselves ("Best, Marcus"). */
const firstNamesLeft = (ledger: Ledger, texts: unknown): string[] => {
  const first = new Set([...ledger.byKindRealValue.values()].map(({ kind, real_value }) => (kind === 'name' ? firstNameOf(real_value) : undefined)));
  return namingWords(texts, (s) => s).filter((word) => first.has(word));
};

/** Every word of some texts, folded. */
const wordsIn = (texts: unknown): Set<string> => {
  const found = new Set<string>();
  mapTexts(texts, (s) => { for (const word of tokenizeForOverlap(s)) found.add(word); return s; }, (key) => key);
  return found;
};

/**
 * Hide the people the host knows, and every address and link, in EVERY text one AI step of a workflow is given: its data,
 * its question, its instructions, what to look for, the answers to choose from (2026-12-25, the owner's word; D-316).
 *
 * Why at the call. A tag names a field of a step the check knows, and three things came through: what a pack or a
 * connected program answers, a web page, and the workflow's own words. The last one did harm once the data was hidden:
 * asked "What does Ada Lindqvist want from me?" over emails whose sender read `pii.Person1`, the AI said "nothing". Eight of
 * nine workflows that name somebody in their own words answered wrong. So all the texts of a call go by ONE ledger.
 *
 * `ledger` is the call's own: a copy of the run's (`PiiLedgerStore.fork`), so a person a step before it hid is given the
 * stand-in the data already has.
 *
 * ⛔ ONLY WHAT THIS CALL HID IS PUT BACK. A stand-in that stood in a text before belongs to the step that gave it, whose
 * `pii-restore` puts it back; a workflow that has none, to publish a text without names, would else publish the names.
 *
 * `tagged` are the fields the step itself declares (`llm.pii_fields`), hidden first, so that a person nobody knows but the
 * record is found in the other texts too. Without `everywhere` they are all that is hidden.
 *
 * `own` are the workflow's own words. A first name in them ("What does Ada want?") names no contact whole, so the stand-in
 * of whoever has that name says so (`pii.Person1.ada`), as in Chat; a setting's word only once a text of the call has it.
 * So does the stand-in of somebody whose first name the data says by itself: it can be read there anyway, and an AI that
 * could not tell the two are one person called "Hi Marcus" a mistake, over a request that named `pii.Person2`.
 */
export const hideInCall = (
  ledger: Ledger,
  given: Readonly<Record<string, unknown>>,
  options: {
    readonly everywhere: boolean;
    readonly tagged?: { readonly key: string; readonly fields: readonly PiiFieldTag[]; readonly batch: boolean };
    /** The field a list's rows are told apart by: its name stays. */
    readonly idField?: string;
    readonly own?: PiiOwnWords | undefined;
    readonly knownValues?: (() => PiiKnownValueSource | undefined) | undefined;
  },
): PiiHiddenCall => {
  const { everywhere, tagged, idField, own, knownValues } = options;
  let texts: Record<string, unknown> = { ...given };
  const over = (mapString: (s: string) => string, mapKey: (s: string) => string): void => {
    const key = (name: string): string => (name === idField ? name : mapKey(name));
    texts = Object.fromEntries(Object.entries(texts).map(([name, value]) => [name, mapTexts(value, mapString, key)]));
  };

  if (everywhere) ledger.own_words = wordsIn(own?.step);
  const source = everywhere ? knownValues?.() : undefined;
  if (source !== undefined) lendContacts(ledger, () => source);
  // What an earlier step of the run gave, before anything of this call joins the ledger.
  const standing = exposedReverseKeys(ledger, JSON.stringify(texts));
  if (everywhere) {
    // Anything else that looks like a stand-in is text of its own ("m1@d1.invalid" in a manual) and comes back as it was.
    const isIssued = (token: string): boolean => reverseKeyForAliasToken(ledger, token) !== undefined;
    const issued = new Set([...JSON.stringify(texts).matchAll(EXPOSED_ALIAS_TOKEN_PATTERN)].map(([token]) => token).filter(isIssued));
    const reserve = (s: string): string => preScanString(ledger, s, PRE_SCAN_VALUE_ALIAS_TOKEN, (token) => issued.has(token)).text;
    over(reserve, reserve);
  }
  if (tagged !== undefined && tagged.fields.length > 0) {
    const data = texts[tagged.key];
    texts[tagged.key] = tagged.batch
      ? aliasFieldsBatch(ledger, data as readonly unknown[], tagged.fields, undefined, knownValues)
      : aliasFields(ledger, data as PiiAliasableData, tagged.fields, undefined, knownValues);
  }
  if (everywhere) {
    if (source !== undefined) {
      // Names first, in all the texts, then addresses: an address that spells a known name is shown as that person's.
      const { index } = source.nameOrgIndex;
      const seed = (s: string): string => { seedKnownValuesFromContent(ledger, s, index); return s; };
      over(seed, seed);
      for (const value of Object.values(texts)) {
        for (const { kind, value: real } of source.resolveIdentifiers(typeof value === 'string' ? value : JSON.stringify(value) ?? '')) {
          aliasIdentifierField(ledger, kind, real);
        }
      }
      if (source.isDegraded()) throw new PiiKnownValuesUnavailableError();
    }
    checkScan(ledger.byKindRealValue);
    over((s) => scanText(ledger, s).text, (key) => hideInKey(ledger, key));
    const hide = (s: string): string => scanText(ledger, s).text;
    const open = new Set([...namingWords(own?.step, hide), ...firstNamesLeft(ledger, texts)].map(normalizeForMatch));
    const inSettings = new Set(namingWords(own?.settings, hide).map(normalizeForMatch));
    if (inSettings.size > 0) for (const word of wordsIn(texts)) if (inSettings.has(word)) open.add(word);
    if (open.size > 0) over((s) => decorateOverlapReveal(ledger, s, open), (key) => key);
  }

  const shown = JSON.stringify(texts);
  // ⛔ Not a bare `m2` (`bare_email_locals`), as in `pii-restore`: "the price per m2" is a workflow's to write.
  const { ledger: reverse, bare_email_locals: _bare, ...forms } = derivePiiRestoreAuthority(ledger, shown);
  const shows = reverse.byKindBaseAlias.size > 0;
  for (const key of standing) reverse.byKindBaseAlias.delete(key);
  reverse.isPerson = ledger.isPerson;
  return { texts, authority: { ledger: reverse, ...forms }, shows };
};

/** What a stand-in nobody has is of, as a template says it. */
const GAP: Partial<Record<LedgerKind, string>> = {
  name: 'name', org: 'company', phone: 'phone number', address: 'address', url: 'link', email: 'email address', email_local: 'email address',
  domain: 'web address', external_id: 'number', account_id: 'number',
};

/**
 * An answer without the stand-ins its AI made up. Told that people and companies are written as codes, it gave one to a company
 * nobody had named, in 9 of 2,600 answers (deepseek-flash, 2026-12-25), and the owner read "Kind regards, The pii.Org1 Team".
 * That says `[company]`, as a template does, for whoever sends it to fill in.
 *
 * `read` is what the AI was given. A stand-in in there is somebody's, of this call or of an earlier step, and stays.
 */
export const withoutMadeUpStandIns = <T>(answer: T, read: unknown): T => {
  // `cap_pii.Person1` and `PII.PERSON1` are Person1 in another spelling.
  const keyOf = (token: string): string | undefined => aliasTokenKey(toCanonicalCasing(token.replace(/^cap\d*_/i, '')));
  let given: ReadonlySet<string | undefined> | undefined;
  return mapTexts(answer, (text) => text.replace(EXPOSED_ALIAS_TOKEN_PATTERN, (token: string, at: number) => {
    const kind = ledgerKindForAlias(token);
    const gap = kind === undefined ? undefined : GAP[kind];
    if (kind === undefined || gap === undefined) return token;
    given ??= new Set([...JSON.stringify(read).matchAll(EXPOSED_ALIAS_TOKEN_PATTERN)].map(([one]) => keyOf(one)));
    if (given.has(keyOf(token))) return token;
    const [, behind = ''] = token.includes('@') ? [] : /^(?:cap\d*_)?pii\.[a-z]+\d+(.*)$/i.exec(token) ?? [];
    const rest = behind.slice(ownEndingOf({ kind, real_value: '', alias_value: '' }, behind).length);
    // Some put it in brackets themselves.
    return (text[at - 1] === '[' || text[at + token.length] === ']' ? gap : `[${gap}]`) + rest;
  }), (key) => key) as T;
};

/* ──────────────── Run-local ledger store (D-167 P4 recipe transforms) ──────────────── */

/**
 * A run-local ledger store — the pure-RAM substrate behind the recipe-mode
 * `pii-protect` / `pii-restore` transforms (D-167 P4).
 *
 * Why a handle + store instead of returning the ledger inline: a recipe
 * aliases data in a `pii-protect` step, hands the aliases to an AI step, then
 * un-aliases the result in a later `pii-restore` step. The ledger that bridges
 * those steps holds the REAL PII values — so it must never travel through
 * `step.*` state (which can be audited / persisted / broadcast). Instead
 * `pii-protect` returns an opaque `ledger_handle`; the real values stay in
 * this store, in process RAM only. No ledger row ever lands on disk
 * (spec §Transform exports).
 *
 * Lifecycle: the recued-server engine mints one store per recipe run and hands
 * it to every transform via `TransformContext.piiLedgerStore`; the store (and
 * its real-PII ledgers) is dropped — garbage-collected — when the run returns.
 * There is no cross-run / cross-recipe / cross-session sharing; a recipe that
 * needs session-aligned aliasing belongs in chat mode (D-167 P1), which owns
 * the session-scoped ledger.
 *
 * Run-global numbering (D-167 Slice 2): every ledger a store mints shares ONE
 * alias namespace (counters + forward/reverse indices). So two `pii-protect`
 * steps in the same run never both mint `pii.Person1` / `m1@d1.invalid` for
 * DIFFERENT people — the second step continues the run's counters — and the
 * same real value seen by both steps collapses to one alias (better LLM
 * cross-step consistency). That run-wide uniqueness is what makes `restoreAll`
 * over a run's combined output collision-free.
 */
export interface PiiLedgerStore {
  /** Mint a fresh ledger + its opaque handle. The handle is unique across
   *  every store in the process (per-store sequence × a process-global store
   *  sequence), so a handle accidentally carried into another run never
   *  resolves against the wrong ledger — it just misses. */
  create(): { handle: string; ledger: Ledger };
  /** Resolve a ledger by handle. Undefined for an unknown / dropped handle:
   *  the hard restore invariant is "never throw / never corrupt", not "always
   *  find a ledger", so the caller passes its data through unchanged. */
  get(handle: string): Ledger | undefined;
  /** A copy of every stand-in of the run, for the texts of ONE AI call (`hideInCall`): whoever a step hid before keeps the
   *  stand-in the data has. What the call adds stays in the copy, so nothing of it is kept with a paused run. */
  fork(): Ledger;
  /** Restore every alias minted by ANY ledger this store owns, run-wide, inside
   *  a JSON-like nested value. Walks strings / arrays / plain objects exactly as
   *  `restoreArgs` does (the existing `pii-restore` path): prototype-unsafe keys
   *  (`__proto__` / `constructor` / `prototype`) are dropped and non-plain
   *  objects (Date / Map / class instances) are not preserved verbatim — so feed
   *  it the JSON-like recipe output, not arbitrary class instances. The engine
   *  calls this on a run's output before `dispose` so a run-local alias can never
   *  reach the user even when the recipe's `pii-restore` step is missing,
   *  skipped, or halted (D-167 Slice 3). Collision-free because the store's
   *  ledgers share one alias namespace (see `createPiiLedgerStore`), so no two
   *  ledgers ever mint the same alias for different values. After `dispose` every
   *  alias misses and the value passes through unchanged — the same hard restore
   *  invariant as `get` (never throw). */
  restoreAll<T>(data: T): T;
  /** Drop every ledger (and the real PII it holds) this store owns. The engine
   *  calls this the moment a recipe run resolves — INCLUDING when a budget
   *  timeout makes the caller abandon a still-running inner run — so real
   *  values don't linger in RAM past the run from the caller's perspective,
   *  rather than waiting for GC to reclaim the store. After dispose, `get`
   *  returns undefined for every prior handle (a late restore on an abandoned
   *  run then passes through unchanged — harmless, its result is discarded). */
  dispose(): void;
  /** § 7 follow-on (pii-ledger-in-checkpoint) — the store's durable snapshot
   *  for a D-157 preflight pause, or undefined when the run never minted a
   *  ledger nor an alias (the common case — no checkpoint field at all).
   *  Pure JSON (deep-copied; shares nothing with the live maps), suitable for
   *  `Checkpoint.pii_ledgers` verbatim. `createPiiLedgerStore(snapshot)`
   *  round-trips it: old handles resolve, counters/forward maps continue, new
   *  mints can't collide — so a resumed run restores pre-pause aliases AND a
   *  second pause re-serializes the combined state (multi-pause chains).
   *  Entry-object identity across the forward/reverse/pre-scan indices is NOT
   *  preserved by the round-trip — functionally irrelevant, entries are
   *  written once at allocation and only ever read. */
  serialize(): PiiLedgerStoreSnapshot | undefined;
}

// Process-global monotonic sequence so handles are unique across ALL stores in
// the process (each store also counts its own ledgers). Deterministic — no
// Date.now / Math.random — so transform tests are reproducible;
// `_resetPiiLedgerState` zeroes it. Mirrors privacy.ts's `hash_replace`
// counter precedent.
let storeSeq = 0;

export const createPiiLedgerStore = (
  snapshot?: PiiLedgerStoreSnapshot,
): PiiLedgerStore => {
  // § 7 follow-on (pii-ledger-in-checkpoint) — hydrating from a checkpoint
  // snapshot re-uses the PAUSED store's `sid` and continues its `ledger_seq`,
  // so a resumed run's NEW mints (`pii-ledger:<sid>.<seq+1>…`) can never
  // collide with a pre-pause handle carried in `step_state`. Bumping the
  // process-global sequence past the snapshot's sid keeps handle uniqueness
  // ACROSS stores intact in the new process too (a later fresh store can't
  // re-issue this sid). Fresh stores (no snapshot) behave exactly as before.
  const snapSid = snapshot && Number.isFinite(snapshot.sid) ? snapshot.sid : undefined;
  if (snapSid !== undefined) storeSeq = Math.max(storeSeq, snapSid);
  const sid = snapSid ?? (storeSeq += 1);
  let ledgerSeq =
    snapshot && Number.isFinite(snapshot.ledger_seq) ? snapshot.ledger_seq : 0;
  // One alias namespace shared across every ledger this store mints (D-167
  // Slice 2): alias numbers stay unique run-wide and the same real value
  // collapses to one alias across protect steps, which is what makes
  // `restoreAll` over a run's combined output collision-free.
  const shared = createAliasNamespace();
  const ledgers = new Map<string, Ledger>();
  if (snapshot) {
    // Restore the shared namespace from the snapshot's entry arrays. Deep-
    // copied on serialize, so mutating the live maps never touches the
    // checkpoint row. Member shapes are tolerated loosely (`?? []`) — the
    // snapshot is engine-written and `isCheckpoint`-narrowed upstream, but a
    // missing member must degrade to "fewer restored entries", never a throw.
    for (const [k, e] of snapshot.by_kind_real_value ?? []) {
      shared.byKindRealValue.set(k, e);
    }
    for (const [k, e] of snapshot.by_kind_base_alias ?? []) {
      shared.byKindBaseAlias.set(k, e);
    }
    for (const [k, n] of snapshot.counters ?? []) {
      shared.counters.set(k as LedgerKind, n);
    }
    for (const [k, n] of snapshot.sibling_counters ?? []) {
      shared.siblingCounters.set(k, n);
    }
    for (const [k, e] of snapshot.pre_scan_literals ?? []) {
      shared.preScanLiterals.set(k, e);
    }
    // Re-register the paused run's handles so `step.<protect>.ledger_handle`
    // strings carried in the checkpoint's `step_state` resolve to a live
    // ledger view over the restored namespace.
    for (const handle of snapshot.handles ?? []) {
      if (typeof handle === 'string' && handle.length > 0) {
        ledgers.set(handle, createLedger(handle, shared));
      }
    }
    for (const [handle, forms] of snapshot.unprefixed ?? []) {
      const ledger = ledgers.get(handle);
      if (ledger !== undefined) ledger.unprefixed = new Map(forms);
    }
  }
  // A stable ledger view over the shared namespace for `restoreAll`. Restore
  // reads only `byKindBaseAlias`, so any view over the shared maps resolves every
  // alias minted by any per-handle ledger. Not registered in `ledgers` (its
  // `.restore` scope_id can't collide with a numeric handle), so `get` never
  // returns it.
  const restoreView = createLedger(`pii-ledger:${sid}.restore`, shared);
  return {
    create() {
      const handle = `pii-ledger:${sid}.${(ledgerSeq += 1)}`;
      const ledger: Ledger = { ...createLedger(handle, shared), keeps_spelling: true };
      ledgers.set(handle, ledger);
      return { handle, ledger };
    },
    get(handle) {
      return typeof handle === 'string' ? ledgers.get(handle) : undefined;
    },
    fork: () => ({ ...cloneLedger(restoreView), keeps_spelling: true }),
    restoreAll<T>(data: T): T {
      // Fast path: this store has never minted an alias, so there is nothing to
      // restore — return the value untouched (same reference). Restore reads
      // only `byKindBaseAlias`, so an empty map means a guaranteed pass-through.
      // This matters because the engine calls `restoreAll` on EVERY run's
      // output before dispose (D-167 Slice 3); without this guard `restoreArgs`
      // would deep-rebuild every object/array and run the restore regexes over
      // every string of the ~all recipes that never call `pii-protect`. It is
      // also the post-`dispose` pass-through path, since dispose clears the map.
      if (shared.byKindBaseAlias.size === 0) return data;
      return restoreArgs(restoreView, data);
    },
    dispose() {
      ledgers.clear();
      // Drop the shared namespace too — the per-handle ledger wrappers only
      // reference these maps, so clearing `ledgers` alone would leave the real
      // PII reachable through `restoreView` until GC. After this, `restoreAll`
      // passes through unchanged.
      shared.byKindRealValue.clear();
      shared.byKindBaseAlias.clear();
      shared.counters.clear();
      shared.siblingCounters.clear();
      shared.preScanLiterals.clear();
    },
    serialize() {
      // Nothing minted AND nothing aliased ⇒ nothing to carry (the common
      // case — the checkpoint stays snapshot-free and resume mints a plain
      // fresh store). A handle with still-empty maps IS carried: its restore
      // resolves to an empty ledger, which passes through identically, but
      // counter/seq continuity must survive for later mints.
      if (ledgers.size === 0 && shared.byKindBaseAlias.size === 0) {
        return undefined;
      }
      const unprefixed = [...ledgers].flatMap(([handle, { unprefixed: forms }]) =>
        (forms === undefined ? [] : [[handle, [...forms]] as [string, Array<[string, string]>]]));
      // `structuredClone` deep-copies the entry objects so the snapshot
      // shares nothing with the live maps — a post-pause mutation (or the
      // engine's dispose) can never reach into a written checkpoint row.
      return structuredClone({
        sid,
        ledger_seq: ledgerSeq,
        handles: [...ledgers.keys()],
        by_kind_real_value: [...shared.byKindRealValue.entries()],
        by_kind_base_alias: [...shared.byKindBaseAlias.entries()],
        counters: [...shared.counters.entries()] as Array<[string, number]>,
        sibling_counters: [...shared.siblingCounters.entries()],
        pre_scan_literals: [...shared.preScanLiterals.entries()],
        ...(unprefixed.length > 0 ? { unprefixed } : {}),
      });
    },
  };
};

// Lazily-created process singleton for callers that invoke the transforms with
// a TransformContext that doesn't thread a per-run store (direct unit tests, or
// any non-engine host). The recued-server engine ALWAYS mints a per-run store,
// so this singleton is never reached on the production recipe path — it exists
// purely so `pii-protect` / `pii-restore` round-trip correctly when called
// standalone. It is NOT per-run-scoped (its ledgers persist for the process
// lifetime), which is acceptable only because production never uses it.
let fallbackStore: PiiLedgerStore | undefined;

export const getFallbackPiiLedgerStore = (): PiiLedgerStore => {
  if (!fallbackStore) fallbackStore = createPiiLedgerStore();
  return fallbackStore;
};

/** Test hook — reset the process-global store sequence + drop the fallback
 *  singleton so each test starts from clean, deterministic state. */
export const _resetPiiLedgerState = (): void => {
  storeSeq = 0;
  fallbackStore = undefined;
};
