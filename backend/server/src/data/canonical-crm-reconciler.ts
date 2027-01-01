/** D-190 / D-437 — the reader of every CRM that a pack brings (HubSpot and Salesforce have readers of their own). It fills the
 *  same copy, `crm_record_mirror`, through the same harness, with no code per vendor: each list is the gated and audited
 *  `<entity>.search`, projected as a recipe would see it (`runCanonicalWatchPoll`), and that record is what is kept.
 *
 *  A list can hold more than one cycle has time for, and each request counts against the account's allowance. So:
 *
 *    - The whole list is read in parts, each from where the last one stopped, over as many cycles as it takes. Then it
 *      rests, the longer the more requests it took. A list of a single request is read whole in each cycle.
 *    - In between, each cycle asks only for what changed since the last one. More than a few pages of that, and the whole
 *      list is read again.
 *    - A record that Recued had and the whole list no longer names is gone. That, and a change that leaves the record's
 *      own date alone (a stage renamed), is seen only then.
 *
 *  Ids carry the connection (`<vendor>_<entity>_<connection>_<native>`): two accounts of one vendor use the same numbers. */

import {
  composeConnectionTargetIdPrefix,
  composeVendorEntityScope,
  type ConnectionRecord,
  type EnrichmentMeta,
  type EnrichmentScope,
  type ListPart,
  type ListReadThrough,
} from '@recued/contracts';

import {
  inFirstReading,
  listPosition,
  VENDOR_LAG_MS,
  type ListFinding,
  type ReconciliationCadence,
  type SlimRecord,
  type VendorReconciler,
} from '../housekeeping/reconciliation/vendor-reconciler.js';
import {
  changedAt,
  runCanonicalWatchPoll,
  type CanonicalPollDeps,
  type CanonicalPollOutcome,
} from '../watch/canonical-poll.js';
import { canonicalFields, hashCanonical, stableStringify } from '../source-mirror/hash.js';

// ────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────

/** SlimRecord variant carrying the canonical projected record (from the poll).
 *  The harness reads only `id` + `modified_at`; `hashOf` + `toMeta` consume
 *  `_record` — the SAME canonical projection the read side (`projectPlatformDeal`)
 *  surfaces. */
export interface CanonicalCrmSlimRecord extends SlimRecord {
  _record: Record<string, unknown>;
}

/** Poll runner shape — `runCanonicalWatchPoll`. Injected as a test seam so the
 *  reconciler is unit-testable without standing up the gateway/executor. */
export type CanonicalPollRunner = (
  deps: CanonicalPollDeps,
  input: { vendor: string; entity: string; connection_name: string; part: ListPart; changed_since?: number },
) => Promise<CanonicalPollOutcome>;

export interface BuildCanonicalCrmReconcilerInput {
  /** Vendor segment of the platform-reference scope (`pipedrive`, …). */
  vendor: string;
  /** Entity segment (`deal`, `contact`, `account`, …). */
  entity: string;
  /** Canonical poll deps — `executorConfig` / `profiles` / `audit` /
   *  `contractScan` / the live vendor registry. Injected at construction (boot),
   *  where the watch-manager already assembles them. */
  pollDeps: CanonicalPollDeps;
  /** What the copy holds of a scope, all connections, each record with its hash (`mirror.listSnapshotHashes`). Read when a
   *  whole reading begins: a record that is still as it was goes no further, and one the list does not name is gone. */
  getPriorHashes: (scope: EnrichmentScope) => Map<string, string>;
  /** Defaults to `Date.now`; tests pin it. */
  now?: () => number;
  /** Default polling cadence. Defaults to `'6h'` (the conservative CRM cadence). */
  cadence?: ReconciliationCadence;
  /** Test seam — substitute the poll runner. Production omits it (the real
   *  `runCanonicalWatchPoll`). */
  runPoll?: CanonicalPollRunner;
}

// ────────────────────────────────────────────────────────────────
// Hashing — the shared source-mirror convention (D-192 P1.5: lifted to
// `../source-mirror/hash.js`; re-exported here for existing importers).
// ────────────────────────────────────────────────────────────────

export { stableStringify };

// ────────────────────────────────────────────────────────────────
// Factory
// ────────────────────────────────────────────────────────────────

/** One part of a whole reading, and how many pages of changes one cycle looks at. */
const PART_PAGES = 5;
/** How long a whole reading rests for each request it took after the first, and at most. */
const REST_PER_REQUEST_MS = 15 * 60_000;
const LONGEST_REST_MS = 24 * 60 * 60_000;
/** After so many records everything else the server does gets a turn. */
const RECORDS_AT_A_TIME = 200;

/** Build a generic `VendorReconciler` for `(vendor, entity)` backed by the canonical poll. */
export const buildCanonicalCrmReconciler = (
  input: BuildCanonicalCrmReconcilerInput,
): VendorReconciler => {
  const { vendor, entity, pollDeps, getPriorHashes } = input;
  const now = input.now ?? ((): number => Date.now());
  const runPoll = input.runPoll ?? runCanonicalWatchPoll;
  const default_cadence: ReconciliationCadence = input.cadence ?? '6h';
  const scope: EnrichmentScope = composeVendorEntityScope(vendor, entity);

  /** Per connection, while its whole list is being read: what the copy held when that began and the list has not named yet.
   *  In memory only: a reading that a restart cut in two finds nothing gone, and leaves that to the next one. */
  const unnamed = new Map<string, Map<string, string>>();

  return {
    vendor,
    entity,
    default_cadence,
    async *readStep(connection, { cursor, completed_at, until }) {
      const { name } = connection;
      const began = now();
      const prefix = composeConnectionTargetIdPrefix(vendor, entity, name);
      const kept = cursor.kind === 'time' ? cursor : undefined;
      let first = inFirstReading(cursor);
      let whole: ListReadThrough = kept?.whole ?? { started_at: 0, requests: 0, from: '' };
      // What changed is asked for, and an unknown record judged, from an hour before this moment (`VENDOR_LAG_MS`). Where
      // the list was not read to its end, a record of that hour may as well be one it did not show, so the hour starts there.
      // Such a list is an older version's, which ended at its 1,000th record.
      let upTo = first || kept === undefined ? 0
        : kept.whole === undefined ? Math.max(kept.last_seen_at, completed_at ?? 0) + VENDOR_LAG_MS : kept.last_seen_at;

      let requests = 0;
      let limited = false;
      let wait_ms: number | undefined;
      /** Whether there is no point in asking for anything else now: the vendor's limit is reached, or Recued may not ask. */
      let barred = false;
      const ask = async (what: { part: ListPart; changed_since?: number }): Promise<CanonicalPollOutcome> => {
        const got = await runPoll(pollDeps, { vendor, entity, connection_name: name, ...what });
        if (got.ok || got.kind === 'error') requests += (got.ok && got.pages) || 1;
        if (!got.ok && got.recipe_code === 'API_RATE_LIMITED') { limited = true; wait_ms = got.wait_ms; }
        barred ||= limited || (!got.ok && got.kind !== 'error');
        return got;
      };
      const findings = async function* (records: ReadonlyMap<string, Record<string, unknown>>): AsyncGenerator<ListFinding> {
        let n = 0;
        for (const [nativeId, record] of records) {
          if (++n % RECORDS_AT_A_TIME === 0) await new Promise((done) => { setImmediate(done); });
          const id = `${prefix}${nativeId}`;
          const before = unnamed.get(name)?.get(id);
          unnamed.get(name)?.delete(id);
          if (before === hashCanonical(record)) continue;
          const at = changedAt(record);
          yield {
            record: { id, modified_at: at ?? now(), _record: record } as CanonicalCrmSlimRecord,
            old: first || (at !== undefined && at < upTo - VENDOR_LAG_MS),
          };
        }
      };

      // ── The whole list, if it is due or under way ──
      const rest = Math.min((whole.requests - 1) * REST_PER_REQUEST_MS, LONGEST_REST_MS);
      if (whole.from === '' || (whole.from === undefined && began - whole.started_at >= rest)) {
        whole = { started_at: began, requests: 0, from: '' };
        unnamed.set(name, new Map([...getPriorHashes(scope)].filter(([id]) => id.startsWith(prefix))));
      }
      const reading = whole.from !== undefined;
      let allNamed = false;
      while (whole.from !== undefined) {
        const got = await ask({ part: { from: whole.from, pages: PART_PAGES } });
        if (got.ok) {
          yield* findings(got.records);
          whole = { ...whole, requests: whole.requests + (got.pages ?? 1), from: got.next ?? undefined };
          allNamed = whole.from === undefined && got.complete;
          if (now() >= until) break;
        } else if (got.stuck && whole.from !== '') {
          // The vendor does not go on from here. A place can be too old, so the list is asked for from its beginning again,
          // once. Turned down once more, this is where it ends.
          whole = { ...whole, requests: whole.requests + 1, from: whole.again ? undefined : '', again: true };
        } else break;
      }
      const ended = reading && whole.from === undefined;
      if (ended) {
        first = false;
        upTo = Math.max(upTo, whole.started_at + (allNamed ? 0 : VENDOR_LAG_MS));
      }

      // ── What changed since the last cycle, unless this one has just read the whole list ──
      if (!first && !barred && !(ended && whole.started_at === began)) {
        const asked = now();
        const changed_since = upTo - VENDOR_LAG_MS;
        let got = await ask({ part: { from: '', pages: 1 }, changed_since });
        for (let page = 1; got.ok; page += 1) {
          yield* findings(got.records);
          if (typeof got.next !== 'string' || page === PART_PAGES) break;
          got = await ask({ part: { from: got.next, pages: 1 }, changed_since });
        }
        if (got.ok && typeof got.next !== 'string') upTo = Math.max(upTo, asked);
        else {
          // Too much changed to ask for it so: the whole list says the rest.
          if (got.ok && whole.from === undefined) whole = { ...whole, from: '' };
          // A record that moved in the list while it was being read shows among the changes. Without them all, it could look
          // removed. Where the CRM cannot say what changed, there is nothing better than the list.
          if (got.ok || got.kind !== 'config') allNamed = false;
        }
      }

      if (allNamed) for (const id of unnamed.get(name)?.keys() ?? []) yield { gone: id };
      if (whole.from === undefined) unnamed.delete(name);
      const more = limited ? 'vendor_budget_suspended' as const : whole.from !== undefined ? 'budget_exhausted' as const : undefined;
      return { cursor: { ...listPosition(upTo, first), whole }, requests, ...(more === undefined ? {} : { more }), ...(wait_ms === undefined ? {} : { wait_ms }) };
    },
    hashOf(record: CanonicalCrmSlimRecord): string {
      return hashCanonical(record._record);
    },
    toMeta(record: CanonicalCrmSlimRecord): EnrichmentMeta {
      // The canonical projected record IS the meta — the poll already ran the
      // same `maps_to` projection the read side uses, so the mirror `meta` is
      // vendor-neutral by construction. Drop the identity key (the mirror's
      // `target_id` already carries it) and stamp the two reconciler fields LAST —
      // so a pack CRM that projects a canonical field named `snapshot_at` /
      // `snapshot_hash` (non-canonical `maps_to` is an install warning, not a
      // block) can NEVER shadow the reconciler's computed values, which the
      // self-filter + the harness skip-on-match both depend on.
      return {
        ...canonicalFields(record._record),
        snapshot_at: now(),
        snapshot_hash: hashCanonical(record._record),
      };
    },
  };
};
