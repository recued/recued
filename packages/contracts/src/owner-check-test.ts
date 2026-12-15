/** D-410 ruling 16, part 3 — THE TEST THAT LETS A CHECK OF THE OWNER'S OWN VOUCH (spec §3.8; §3.4, 10).
 *
 *  A check counts as evidence only once its test has refused the calls it must refuse. The owner names one real
 *  example: a call the check must vouch for (the approved payout), and, for each amount it compares at most, what the
 *  evidence approves as the owner reads it ("125.00"). Recued reads the evidence for that call itself, as the gate
 *  does, and tries the check on it:
 *  - the example itself, which it must vouch for;
 *  - for each "same" match, the call with another value there;
 *  - for each "at most" match, one smallest unit over what the owner says the evidence approves (a path pointed at a
 *    larger figure would agree with itself, as a declaration's own reading of its record would, part 2 of slice 9);
 *  - for each "one of" match, the evidence in a state outside the list; for each "within" match, evidence a day too old.
 *  Each wrong call must be refused. A check that has never refused anything proves nothing.
 *
 *  The test is kept for the check's definition (`ownerCheckDefinitionHash`): a check written again differently needs
 *  a new one. The guards no check can drop (who said it, never the AI, nothing Recued made, each piece once) are the
 *  gate's and the reader's on every call, not the test's. */
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import { sha256Hex } from '@recued/crypto/hash';
import { argAtPath, asCurrencyCode, currencyExponent, toMinorUnits, valueAtPath } from './op-term-checks.js';
import { ownerCheckVerdict, type OwnerCheck, type OwnerCheckMatch } from './owner-checks.js';

/** What a check's test is kept for: what it reads and how it compares, never its name or what it replaces. */
export const ownerCheckDefinitionHash = (
  check: Pick<OwnerCheck, 'source' | 'matches' | 'evidence_id' | 'each_read'>,
): string => sha256Hex(canonicalJSONStringify({
  source: check.source ?? null, matches: check.matches ?? [], evidence_id: check.evidence_id ?? null,
  each_read: check.each_read === true,
}));

/** The owner's example: a call the check must vouch for, and what the evidence approves for each amount it compares at
 *  most, by the match's source path, in whole units ("125.00"). */
export interface OwnerCheckExample {
  readonly args: Readonly<Record<string, unknown>>;
  readonly approved?: Readonly<Record<string, string>>;
}

/** One wrong call tried, by the match it changed (its index), and whether the check refused it. */
export interface OwnerCheckTrial {
  readonly match: number;
  readonly kind: 'other_value' | 'over_approved' | 'other_state' | 'too_old';
  readonly refused: boolean;
}

export interface OwnerCheckTestResult {
  /** True once the example was vouched for and every wrong call refused. */
  readonly proven: boolean;
  /** Why the check refused the very call it is for, in its own words. */
  readonly example_refused?: string;
  readonly tried: readonly OwnerCheckTrial[];
  /** What could not be tried, in the owner's words: it keeps the check from vouching. */
  readonly cannot: readonly string[];
  /** D-410 ruling 16, part 5c-3 — a colleague's yes is tested by a test ask to each of them, not by an example: who was
   *  asked, what each answered (only a reply proven theirs, as a real one is), and until when the test waits. It is
   *  proven once each of them answered yes; a no, or no answer in time, fails it. */
  readonly colleagues?: readonly OwnerCheckColleagueTrial[];
  readonly waits_until?: number;
  /** The test ask's round: its answers change this test only while it is still the check's test, so a round the owner
   *  sent again, removed with its check, or that was withdrawn proves nothing when its answers come late. */
  readonly round?: string;
}

/** D-410 ruling 16, part 5c-3 — one colleague's part in a test ask: their answer once proven, or why there is none. */
export interface OwnerCheckColleagueTrial {
  readonly address: string;
  readonly answer?: 'yes' | 'no';
  /** The test ask lapsed with no answer from them. */
  readonly lapsed?: true;
  /** Why it could not be emailed to them, when it could not. */
  readonly undelivered?: string;
  /** Their latest reply named no answer, while the round waited on them: when, and what was read as theirs. */
  readonly unread?: { readonly at: number; readonly text: string };
}

const DAY_MS = 86_400_000;

/** A copy of `root` with `value` at a dot path. */
const withValueAt = (root: unknown, path: string, value: unknown): Record<string, unknown> => {
  const copy = JSON.parse(JSON.stringify(root ?? {})) as Record<string, unknown>;
  const segments = path.split('.');
  let node: Record<string, unknown> = copy;
  for (const segment of segments.slice(0, -1)) {
    if (node[segment] === null || typeof node[segment] !== 'object') node[segment] = {};
    node = node[segment] as Record<string, unknown>;
  }
  node[segments.at(-1)!] = value;
  return copy;
};

/** A copy of a call's arguments with `value` where `argAtPath` reads `path`: under the flat key a pack declares when
 *  the call carries it so, else nested. */
const withArgAt = (args: Readonly<Record<string, unknown>>, path: string, value: unknown): Record<string, unknown> => {
  const copy = JSON.parse(JSON.stringify(args ?? {})) as Record<string, unknown>;
  const segments = path.split('.');
  for (let cut = segments.length; cut > 0; cut -= 1) {
    const key = segments.slice(0, cut).join('.');
    if (!Object.prototype.hasOwnProperty.call(copy, key)) continue;
    if (cut === segments.length) copy[key] = value;
    else copy[key] = withValueAt(copy[key], segments.slice(cut).join('.'), value);
    return copy;
  }
  return withValueAt(copy, path, value);
};

/** An amount in the call's own unit, one smallest unit over `stated`. */
const overStated = (stated: string, unit: 'minor' | 'major', currency: string): number | string | undefined => {
  const minor = toMinorUnits(stated, 'major', currency);
  if (minor === undefined) return undefined;
  const over = minor + 1n;
  if (unit === 'minor') return Number(over);
  const exponent = currencyExponent(currency);
  const scale = 10n ** BigInt(exponent);
  return `${over / scale}${exponent > 0 ? `.${(over % scale).toString().padStart(exponent, '0')}` : ''}`;
};

const currencyOf = (
  match: Extract<OwnerCheckMatch, { kind: 'at_most' }>, args: Readonly<Record<string, unknown>>, record: unknown,
): string | undefined => 'code' in match.currency ? asCurrencyCode(match.currency.code)
  : 'call' in match.currency ? asCurrencyCode(argAtPath(args, match.currency.call))
    : asCurrencyCode(valueAtPath(record, match.currency.source));

/** Try a check on the owner's example and on every wrong call it owes (see above). `record` is the evidence the
 *  check's source returned for the example, as the gate reads it; `evidence_id`, a piece's own id when its source
 *  gives one (a mail fact's). */
export const testOwnerCheck = (input: {
  readonly check: OwnerCheck;
  readonly example: OwnerCheckExample;
  readonly record: unknown;
  readonly evidence_id?: string;
  readonly now: number;
}): OwnerCheckTestResult => {
  const { check, example, record, now } = input;
  const recordAt = check.source?.kind === 'op' || check.source?.kind === 'recipe' ? check.source.record_at : undefined;
  const inner = recordAt === undefined ? record : valueAtPath(record, recordAt);
  const vouches = (args: Readonly<Record<string, unknown>>, evidence: unknown): boolean => ownerCheckVerdict({
    check, args, read: { found: true, record: evidence }, now,
    ...(input.evidence_id !== undefined ? { evidence_id: input.evidence_id } : {}),
  }).passed;
  const own = ownerCheckVerdict({ check, args: example.args, read: { found: true, record }, now,
    ...(input.evidence_id !== undefined ? { evidence_id: input.evidence_id } : {}) });
  if (!own.passed) return { proven: false, example_refused: own.says, tried: [], cannot: [] };
  // The evidence a wrong call is tried against, as its source returns it (inside its record path).
  const asRead = (changed: unknown): unknown => (recordAt === undefined ? changed : withValueAt(record, recordAt, changed));
  const tried: OwnerCheckTrial[] = [];
  const cannot: string[] = [];
  (check.matches ?? []).forEach((match, index) => {
    switch (match.kind) {
      case 'same': {
        const value = argAtPath(example.args, match.call);
        if (value === undefined) { cannot.push(`the example has no "${match.call}"`); return; }
        tried.push({ match: index, kind: 'other_value', refused: !vouches(withArgAt(example.args, match.call, `not-${String(value)}`), record) });
        return;
      }
      case 'at_most': {
        const stated = example.approved?.[match.source];
        if (stated === undefined) { cannot.push(`what "${match.source}" approves is not stated`); return; }
        const currency = currencyOf(match, example.args, inner);
        const over = currency === undefined ? undefined : overStated(stated, match.call_unit, currency);
        if (over === undefined) { cannot.push(`${stated} is not an amount Recued can read`); return; }
        tried.push({ match: index, kind: 'over_approved', refused: !vouches(withArgAt(example.args, match.call, over), record) });
        return;
      }
      case 'one_of': {
        const outside = `not-${match.values.map(String).join('-')}`;
        tried.push({ match: index, kind: 'other_state', refused: !vouches(example.args, asRead(withValueAt(inner, match.source, outside))) });
        return;
      }
      case 'within_days': {
        const old = new Date(now - (match.days + 1) * DAY_MS).toISOString();
        tried.push({ match: index, kind: 'too_old', refused: !vouches(example.args, asRead(withValueAt(inner, match.source, old))) });
        return;
      }
    }
  });
  return { proven: cannot.length === 0 && tried.length > 0 && tried.every((trial) => trial.refused), tried, cannot };
};

/** A check's test as it is kept: the latest, proven or not, for the definition it tried, and whether a payout that
 *  read back different withdrew it since. It keeps what each wrong call did, never the example's values. */
export interface StoredOwnerCheckTest {
  readonly ingredient_id: string;
  readonly operation_id: string;
  readonly check_id: string;
  readonly definition_hash: string;
  readonly proven: boolean;
  readonly at: number;
  /** The piece of evidence it read for the example, by its own id, when it has one. */
  readonly evidence_id?: string;
  readonly result: OwnerCheckTestResult;
  readonly withdrawn_at?: number;
  readonly withdrawn_because?: string;
}

/** Does the check's test stand: proven, for the definition the check has now, and not withdrawn? Only then does the
 *  check vouch, so an action it lets through runs on evidence rather than the owner's word (§3.8). */
export const ownerCheckTestStands = (test: StoredOwnerCheckTest | undefined, definition_hash: string): boolean =>
  test !== undefined && test.proven && test.definition_hash === definition_hash && test.withdrawn_at === undefined;
