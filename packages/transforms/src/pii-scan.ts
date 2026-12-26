/** D-428 §5.3.6 — skip impossible expressions in a ledger scan.
 *
 * A match only nominates a row. The caller's expressions still decide boundaries,
 * spelling and allocation. Visit hits in pass order, including ties and
 * duplicates. A replacement can create another match, even across its edges.
 */
import type { RedactionAliasEntry as Entry } from '@recued/contracts';
import { buildAhoCorasick, findBoundedMatches, type AhoCorasick } from './aho-corasick.js';

type Forward = ReadonlyMap<string, Entry>;
export interface PhoneVariant {
  digits: string;
  entry: Entry;
  national: boolean;
  trunkZero: boolean;
}

// Offsets refer to the input of one expression, before any of its matches
// are replaced. Record the actual consumed length (a name can own a suffix).
interface Edit { start: number; end: number; size: number }
export interface Candidate<T> { row: T; starts?: number[]; edits?: Edit[] }

export function* exhaustive<T>(rows: T[]): Iterable<Candidate<T>> {
  for (const row of rows) yield { row };
}

// The hit for an email starts at '@', a phone's at its first indexed digit.
// Try every possible start in the optional prefix, leftmost first. Even a
// match rejected by the callback consumes its span for the global expression.
function* matches(text: string, pattern: RegExp, starts?: number[], prefix?: RegExp) {
  if (!starts) {
    yield* text.matchAll(pattern);
    return;
  }
  let next = 0;
  for (const anchor of starts.sort((a, b) => a - b)) {
    let start = anchor;
    while (prefix && start > next && prefix.test(text[start - 1]!)) start--;
    for (let i = Math.max(start, next); i <= anchor; i++) {
      pattern.lastIndex = i;
      const match = pattern.exec(text);
      if (match) {
        next = pattern.lastIndex;
        yield match;
        break;
      }
    }
  }
}

export const replaceMatches = (
  { starts, edits }: Candidate<unknown>, text: string, source: string,
  replacement: (match: RegExpExecArray) => string | { value: string; length: number } | undefined,
  prefix?: RegExp, flags = 'i',
): string => {
  const pattern = new RegExp(source, (starts ? 'y' : 'g') + flags);
  let out = '', at = 0;
  for (const match of matches(text, pattern, starts, prefix)) {
    const start = match.index;
    if (start < at) continue;
    const result = replacement(match);
    if (result === undefined) continue;
    const value = typeof result === 'string' ? result : result.value;
    out += text.slice(at, start) + value;
    at = start + (typeof result === 'string' ? match[0].length : result.length);
    edits?.push({ start, end: at, size: value.length });
  }
  return at ? out + text.slice(at) : text;
};

// Left and right context count only units consumed by the matcher. Phone
// separators can be arbitrarily wide, even inside a single number.
export const phoneSeparator = /[ .()+-]/;
const advance = (text: string, at: number, count: number, step: 1 | -1, skip?: RegExp) => {
  if (!skip) return Math.max(0, Math.min(text.length, at + step * count));
  while (count > 0 && (step === 1 ? at < text.length : at > 0)) {
    if (!skip.test(text[step === 1 ? at : at - 1]!)) count--;
    at += step;
  }
  return at;
};

// Move known hits with the text. A stale hit spanning a change is harmless:
// the sticky expression still has to match the new text at that position.
const shiftHits = (positions: Map<number, number[]>, edits: Edit[]) => {
  for (const starts of positions.values()) {
    let keep = 0;
    for (const original of starts) {
      let at = original;
      for (const { start, end, size } of edits) {
        if (original < start) break;
        if (original < end) {
          at = -1; // The start itself was consumed.
          break;
        }
        at += start + size - end;
      }
      if (at >= 0) starts[keep++] = at;
    }
    starts.length = keep;
  }
};

// A new hit has to touch a replacement. Include at most one pattern's
// context on either edge and combine overlapping windows.
function* changedWindows(text: string, edits: Edit[], margin: number, skip?: RegExp) {
  let from = -1, to = -1, shift = 0;
  for (const { start, end, size } of edits) {
    const left = advance(text, start + shift, margin, -1, skip);
    const right = advance(text, start + shift + size, margin, 1, skip);
    if (left > to) {
      if (from >= 0) yield [from, to] as const;
      from = left;
    }
    to = right;
    shift += start + size - end;
  }
  if (from >= 0) yield [from, to] as const;
}

// Group positions by row. Only a newly discovered row can change the
// order still to run. Bound storage even on heavily overlapping matches.
const hitQueue = (matcher: AhoCorasick, extra: number[], order: (a: number, b: number) => number, skip?: RegExp) => {
  const positions = new Map<number, number[]>();
  const pending = [...extra];
  let budget = 8192, sorted = false;
  const discover = (text: string, offset: number, last?: number) => {
    const hits = findBoundedMatches(matcher, text, budget, skip);
    if (!hits) return false;
    budget -= hits.length;
    for (const { patternIndex: i, end } of hits) {
      if (last !== undefined && order(i, last) <= 0) continue;
      if (!positions.has(i)) {
        positions.set(i, []);
        pending.push(i);
        sorted = false;
      }
      positions.get(i)!.push(offset + advance(text, end, matcher.patternLengths[i]!, -1, skip));
    }
    return true;
  };
  const take = () => {
    if (!sorted) pending.sort((a, b) => order(b, a));
    sorted = true;
    const i = pending.pop()!;
    const starts = positions.get(i);
    positions.delete(i);
    return { i, starts };
  };
  return { discover, positions, pending, take };
};

// Rows appended after a build are always tried. Keep their original position
// among the hits (longest first except for domains, then insertion order).
const candidates = <T>(rows: T[], pattern: (row: T) => string, longestFirst = true, skip?: RegExp) => {
  const matcher = buildAhoCorasick(rows.map(pattern));
  const margin = matcher.patternLengths.reduce((n, length) => Math.max(n, length - 1), 0);
  return (added: T[]) => {
    const row = (i: number): T => rows[i] ?? added[i - rows.length]!;
    const order = (a: number, b: number): number =>
      (longestFirst ? pattern(row(b)).length - pattern(row(a)).length : 0) || a - b;
    const extra = added.map((_, i) => rows.length + i);
    return function* (read: () => string): Iterable<Candidate<T>> {
      if (!rows.length && !added.length) return;
      const hits = hitQueue(matcher, extra, order, skip);
      let bounded = hits.discover(read(), 0);
      let last: number | undefined;
      while (bounded && hits.pending.length) {
        const { i, starts } = hits.take();
        const edits: Edit[] = [];
        yield { row: row(i), starts, edits };
        if (!edits.length) continue;
        last = i;
        shiftHits(hits.positions, edits);
        const text = read();
        for (const [from, to] of changedWindows(text, edits, margin, skip)) {
          bounded = hits.discover(text.slice(from, to), from, last);
          if (!bounded) break;
        }
      }
      // No partial answer at the memory limit. Try every remaining row.
      if (!bounded) {
        const all = rows.map((_, i) => i).concat(extra).sort(order);
        for (const i of all) if (last === undefined || order(i, last) > 0) yield { row: row(i) };
      }
    };
  };
};

const real = (e: Entry) => e.real_value;
const literal = (e: Entry) => e.kind !== 'email_local' && e.real_value.length > 0;
const stamp = ({ kind, real_value, alias_value }: Entry) => ({ kind, real_value, alias_value });

const buildScan = (forward: Forward, variants: (entries: Entry[]) => PhoneVariant[]) => {
  const entries = [...forward.values()];
  const saved = entries.map(stamp);
  const pass = (keep: (e: Entry) => boolean, pattern = real, longestFirst = true) => {
    const select = candidates(entries.filter(keep), pattern, longestFirst);
    return (added: Entry[]) => select(added.filter(keep));
  };
  const before = pass(e => literal(e) && e.real_value.includes('@'));
  const after = pass(e => literal(e) && !e.real_value.includes('@'));
  const domains = pass(e => e.kind === 'domain', e => `@${e.real_value}`, false);
  const keys = pass(e => literal(e) && e.kind !== 'domain');
  const phones = candidates(variants(entries), v => v.digits, true, phoneSeparator)([]);
  // Bound the work for newly discovered spellings without rebuilding the
  // entire trie per field. At the limit the next scan indexes all rows.
  const added: Entry[] = [];
  // Each pass keeps the view it started with, even when it allocates a sibling.
  const view = () => ({
    beforeEmail: before(added), afterEmail: after(added), domains: domains(added), keys: keys(added), phones,
  });
  return {
    view: view(),
    append(e: Entry) {
      // A new phone can disqualify an existing national number. Recompute
      // the complete tally before the next phone pass.
      if (added.length >= 32 || (e.kind === 'phone' && !e.alias_value.startsWith('cap'))) return false;
      entries.push(e);
      saved.push(stamp(e));
      if (e.kind === 'email_local') return true;
      added.push(e);
      this.view = view();
      return true;
    },
    current() {
      if (entries.length !== forward.size) return false;
      let i = 0;
      for (const e of forward.values()) {
        const row = saved[i]!;
        if (entries[i++] !== e || row.kind !== e.kind || row.real_value !== e.real_value || row.alias_value !== e.alias_value) return false;
      }
      return true;
    },
  };
};

type Scan = ReturnType<typeof buildScan>;
const scans = new WeakMap<Forward, Scan>();

// A staged commit can refill the same map to exactly the same size. A
// snapshot already taken by a pass stays valid for that pass alone.
export class LedgerValues extends Map<string, Entry> {
  override set(key: string, value: Entry): this {
    const scan = scans.get(this);
    if (scan && (this.has(key) || !scan.append(value))) scans.delete(this);
    return super.set(key, value);
  }

  override delete(key: string): boolean {
    scans.delete(this);
    return super.delete(key);
  }

  override clear(): void {
    scans.delete(this);
    super.clear();
  }
}

/** Ledger rows are written once by the allocators. Check for direct edits
 * by a caller at the boundary, once for a whole synchronous packet walk. */
export const checkScan = (forward: Forward): void => {
  const scan = scans.get(forward);
  if (scan && !scan.current()) scans.delete(forward);
};

/** Plain caller-supplied maps cannot signal writes. Run all expressions there. */
export const scanIndex = (forward: Forward, variants: (entries: Entry[]) => PhoneVariant[]): Scan['view'] | undefined => {
  if (!(forward instanceof LedgerValues) || forward.size === 0) return undefined;
  const held = scans.get(forward);
  if (held) return held.view;
  const scan = buildScan(forward, variants);
  scans.set(forward, scan);
  return scan.view;
};
