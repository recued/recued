/** Pre-fetch resolver for `shared.*` + `data.shared.*` refs and
 *  annotation / link per-record refs.
 *
 *  The synchronous `resolveRef` / `resolveValue` pipeline in contracts
 *  operates on in-memory `NamespaceStores`. Durable shared storage
 *  requires async I/O. Rather than turn the entire resolver async
 *  (invasive — every caller of `resolveRef` would become async), we
 *  keep the resolver sync and pre-populate the stores BEFORE the step
 *  runs. For each step, we static-analyze its inputs for refs under
 *  the two shared namespaces, fetch the matching keys concurrently
 *  via the registered resolvers, and splice the results into
 *  `stores.shared` / `stores.data.shared`.
 *
 *  Best-effort longest-key-match: for a ref `{{data.shared.deal.123.stage}}`,
 *  try the flat key `deal.123.stage` first; if miss, `deal.123`; then
 *  `deal`. The matched value lands at the matched path in the tree, and
 *  `walkPath` in contracts handles the remaining traversal. This
 *  supports both flat-leaf storage (write `deal.123.stage` → string
 *  "closed_won") and blob storage (write `deal.123` → whole record)
 *  transparently.
 *
 *  D-119 Phase 13: per-record annotation + link refs. The grammar is
 *  `{{data.<col>.<id>.annotations.<key>}}` (latest annotation per key)
 *  and `{{data.<col>.<id>.links.<role>}}` (outbound link array, by role).
 *  Inbound links live at `{{data.<col>.<id>.inbound_links.<role>}}`.
 *  When the prefetcher sees one of these, it calls
 *  `annotationsForRecord` / `linksForRecord` and seeds the matched
 *  position so `walkPath` finishes the traversal in the resolver. */

import type {
  Annotation,
  Link,
  PrefetchStep,
  RecipeStep,
} from '@recued/contracts';
import {
  collectRefs,
  parseAnnotationLinkRef,
  type AnnotationLinkTag,
  type NamespaceStores,
} from '@recued/contracts';
import { isPrototypeSensitiveKey } from './store-safety.js';

/** Caller-provided async lookup: return the stored value for an EXACT
 *  key, or null when no such key exists. Longest-key-match is handled
 *  by the engine — resolvers need only answer exact lookups. */
export interface SharedKeyResolver {
  lookup(key: string): Promise<unknown | null>;
}

/** Per-record annotation + link resolver. The host wires these to
 *  the warehouse's annotation / link lookups for a record.
 *  Both return-shapes are `[]` when the record has no annotations /
 *  links — the prefetcher distinguishes "no data yet" from "no
 *  resolver wired" by seeding an empty group either way. */
export interface AnnotationLinkResolvers {
  annotationsForRecord?(
    collection: string,
    id: string,
  ): Promise<Annotation[]>;
  linksForRecord?(
    collection: string,
    id: string,
    direction: 'outbound' | 'inbound',
  ): Promise<Link[]>;
  /** D-226 — every installed pack's declared projection onto this identity.
   *  Returns `[]` when nothing declares onto it, so a recipe distinguishes
   *  "no pack has anything to say" from "no resolver wired" the same way the
   *  annotation and link groups do. */
  rollupsForRecord?(
    collection: string,
    id: string,
  ): Promise<RootRollup[]>;
}

/** One pack's answer about one identity. Mirrors the server's
 *  `RecordsRootProjectionResult` without importing it — the engine is
 *  portable and must not reach into server storage types. */
export interface RootRollup {
  publisher: string;
  pack_slug: string;
  label?: string;
  /** The projection's declared `name`. A pack with several projections names
   *  each one, and recipes read it under that name. */
  name?: string;
  /** A grouped projection's answer (`group_by`): one rollup per group, each
   *  carrying the field and its value here — `null` for the empty bucket. */
  group?: { by: string; key: unknown };
  value: Record<string, unknown>;
  complete: boolean;
  incomplete_reason?: string;
}

export interface SharedResolvers extends AnnotationLinkResolvers {
  /** Resolves keys in the `shared.*` cache tier. Omit when no cache
   *  is wired. */
  shared?: SharedKeyResolver;
  /** Resolves keys in the `data.shared.*` durable tier. Omit when no
   *  `data.shared` resolver is wired — refs fall through to undefined. */
  dataShared?: SharedKeyResolver;
  /** D-231 — resolves `data.memory.<memory_id>` against the OWNER'S CURATED
   *  KNOWLEDGE (`user_memory`), the store behind the Data → Memory lens.
   *
   *  ⛔ NOT the audit log. `data.audit.*` is the run-provenance trail and is a
   *  separate namespace over a separate store; D-120's alias that collapsed
   *  one onto the other is gone. Omit and `data.memory.*` falls through to
   *  undefined, exactly as `dataShared` does. */
  dataMemory?: SharedKeyResolver;
}

const annotationLinkSeedSegments = (
  collection: string,
  id: string,
  tag: AnnotationLinkTag,
): string[] => [collection, ...id.split('.'), tag];

/** Iterate progressively-shorter prefixes of `path`, returning the
 *  first exact-hit `{ key, value }` or null on no match. */
const longestMatch = async (
  resolver: SharedKeyResolver,
  path: string,
): Promise<{ key: string; value: unknown } | null> => {
  const parts = path.split('.');
  for (let i = parts.length; i > 0; i--) {
    const key = parts.slice(0, i).join('.');
    const value = await resolver.lookup(key);
    if (value !== null && value !== undefined) return { key, value };
  }
  return null;
};

/** Walk `segments` into `root`, creating intermediate objects as needed,
 *  and assign `value` at the terminal. Used to seed stores.shared /
 *  stores.data.shared with fetched blobs so walkPath can traverse. */
const setPath = (
  root: Record<string, unknown>,
  segments: readonly string[],
  value: unknown,
): void => {
  if (segments.length === 0) return;
  if (segments.some(isPrototypeSensitiveKey)) return;
  let cursor = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const existing = Object.prototype.hasOwnProperty.call(cursor, seg)
      ? cursor[seg]
      : undefined;
    if (existing !== null && typeof existing === 'object' && !Array.isArray(existing)) {
      cursor = existing as Record<string, unknown>;
    } else {
      const next: Record<string, unknown> = Object.create(null);
      cursor[seg] = next;
      cursor = next;
    }
  }
  cursor[segments[segments.length - 1]] = value;
};

/** Take what stands at `segments` out of `root`. Each level on the way is copied first: an earlier step's
 *  output may be the very object that was loaded here. */
const dropPath = (root: unknown, segments: readonly string[]): void => {
  let cursor = root;
  for (const [i, seg] of segments.entries()) {
    if (cursor === null || typeof cursor !== 'object' || !Object.prototype.hasOwnProperty.call(cursor, seg)) return;
    const level = cursor as Record<string, unknown>;
    if (i === segments.length - 1) {
      delete level[seg];
      return;
    }
    const next = level[seg];
    if (next === null || typeof next !== 'object') return;
    level[seg] = Object.assign(Object.create(null), next);
    cursor = level[seg];
  }
};

/** For a step, analyse its templated inputs, issue async lookups for
 *  every `{{shared.*}}` + `{{data.shared.*}}` ref, and populate the
 *  matching positions of `stores.shared` / `stores.data.shared`.
 *
 *  What an earlier step of the run read under the same name is taken out first, in the same tick for every ref, before any
 *  answer comes in: a record deleted since then, or one that cannot be read now, is not there. Until 2026-12-24 it was read
 *  on as it had been. */
export const prefetchSharedRefs = async (
  step: RecipeStep | PrefetchStep,
  stores: NamespaceStores,
  resolvers: SharedResolvers,
): Promise<void> => {
  if (
    !resolvers.shared
    && !resolvers.dataShared
    && !resolvers.dataMemory
    && !resolvers.annotationsForRecord
    && !resolvers.linksForRecord
    && !resolvers.rollupsForRecord
  ) {
    return;
  }

  const refs = collectRefs(step);
  const tasks: Promise<void>[] = [];
  // Dedupe per-record annotation/link prefetches across multiple refs
  // pointing at the same record (e.g. `summary` + `risk_score` on
  // `data.mail.m1.annotations.*` should fire one rpc, not two).
  const annotationFetches = new Set<string>();
  const linkFetches = new Set<string>();
  const rollupFetches = new Set<string>();

  for (const ref of refs) {
    if (ref.path.split('.').some(isPrototypeSensitiveKey)) continue;
    if (ref.ns === 'shared' && resolvers.shared) {
      dropPath(stores.shared, ref.path.split('.'));
      tasks.push(
        (async () => {
          const match = await longestMatch(resolvers.shared!, ref.path);
          if (!match) return;
          if (!stores.shared) stores.shared = Object.create(null) as Record<string, unknown>;
          setPath(stores.shared as Record<string, unknown>, match.key.split('.'), match.value);
        })(),
      );
      continue;
    }
    // D-231 — `data.memory.<memory_id>[.field]`. Same longest-match shape as
    // `data.shared.*`: the resolver is asked for progressively shorter key
    // prefixes, so a ref into a field of a memory resolves the memory and then
    // walks into it.
    if (
      ref.ns === 'data'
      && ref.path.startsWith('memory.')
      && resolvers.dataMemory
    ) {
      const innerPath = ref.path.slice('memory.'.length);
      dropPath(stores.data, ref.path.split('.'));
      tasks.push(
        (async () => {
          const match = await longestMatch(resolvers.dataMemory!, innerPath);
          if (!match) return;
          if (!stores.data) stores.data = Object.create(null) as Record<string, unknown>;
          const dataStore = stores.data as Record<string, unknown>;
          if (!dataStore.memory || typeof dataStore.memory !== 'object') {
            dataStore.memory = Object.create(null);
          }
          setPath(
            dataStore.memory as Record<string, unknown>,
            match.key.split('.'),
            match.value,
          );
        })(),
      );
      continue;
    }
    if (
      ref.ns === 'data' &&
      ref.path.startsWith('shared.') &&
      resolvers.dataShared
    ) {
      const innerPath = ref.path.slice('shared.'.length);
      dropPath(stores.data, ref.path.split('.'));
      tasks.push(
        (async () => {
          const match = await longestMatch(resolvers.dataShared!, innerPath);
          if (!match) return;
          if (!stores.data) stores.data = Object.create(null) as Record<string, unknown>;
          const dataStore = stores.data as Record<string, unknown>;
          if (!dataStore.shared || typeof dataStore.shared !== 'object') {
            dataStore.shared = Object.create(null);
          }
          setPath(
            dataStore.shared as Record<string, unknown>,
            match.key.split('.'),
            match.value,
          );
        })(),
      );
      continue;
    }

    // D-119 Phase 13 — per-record annotation / link refs.
    if (ref.ns === 'data') {
      const parsed = parseAnnotationLinkRef(ref.path);
      if (!parsed) continue;
      if (parsed.kind === 'rollup' && resolvers.rollupsForRecord) {
        const dedupe = `${parsed.collection}.${parsed.id}`;
        if (rollupFetches.has(dedupe)) continue;
        rollupFetches.add(dedupe);
        const { collection, id } = parsed;
        dropPath(stores.data, annotationLinkSeedSegments(collection, id, 'rollups'));
        tasks.push(
          (async () => {
            const rollups = await resolvers.rollupsForRecord!(collection, id);
            // Keyed on PACK SLUG for readability in a recipe. Two publishers
            // CAN ship the same slug, and silently letting one win would put
            // the wrong numbers under a name that looks right — so a collision
            // becomes an obviously-broken marker instead, and both publishers
            // are named so it can be diagnosed.
            //
            // 2026-10-09 — a GROUPED projection answers with one rollup per
            // group, all from one publisher. Those fold one level deeper,
            // `rollups.<pack>.<group key>.<output>` (the empty bucket is
            // `_none`), rather than reading as a collision: before grouping, a
            // second answer under one slug could only mean a clash.
            //
            // A pack with several projections names each one, and each folds
            // under its name: `rollups.<pack>.<name>.<output>`, or
            // `.<name>.<group>.<output>` when grouped. A pack's lone unnamed
            // projection keeps the shorter path.
            const folded: Record<string, unknown> = Object.create(null);
            const bySlug = new Map<string, RootRollup[]>();
            for (const rollup of rollups) {
              if (isPrototypeSensitiveKey(rollup.pack_slug)) continue;
              const answers = bySlug.get(rollup.pack_slug) ?? [];
              answers.push(rollup);
              bySlug.set(rollup.pack_slug, answers);
            }
            const flat = (rollup: RootRollup): Record<string, unknown> => ({
              ...rollup.value,
              _complete: rollup.complete,
              ...(rollup.label === undefined ? {} : { _label: rollup.label }),
              ...(rollup.incomplete_reason === undefined
                ? {}
                : { _incomplete_reason: rollup.incomplete_reason }),
            });
            /** One projection's answers: one ungrouped rollup reads flat, a
             *  grouped one by group key. Anything else under one projection is
             *  not a shape a declaration produces, so null — read as a clash. */
            const foldOne = (answers: RootRollup[]): Record<string, unknown> | null => {
              const by = answers[0]!.group?.by;
              if (answers.length === 1 && by === undefined) return flat(answers[0]!);
              const groupKeys = answers.map((a) => (a.group?.key ?? null) === null ? '_none' : String(a.group!.key));
              if (by === undefined || !answers.every((a) => a.group?.by === by)
                || new Set(groupKeys).size !== groupKeys.length) return null;
              const groups: Record<string, unknown> = Object.create(null);
              answers.forEach((a, index) => {
                if (!isPrototypeSensitiveKey(groupKeys[index]!)) groups[groupKeys[index]!] = flat(a);
              });
              groups._group_by = by;
              groups._complete = answers.every((a) => a.complete);
              return groups;
            };
            for (const [slug, answers] of bySlug) {
              const clash = { error: 'ambiguous_pack_slug', publishers: answers.map((a) => a.publisher) };
              const onePublisher = answers.every((a) => a.publisher === answers[0]!.publisher);
              const named = answers.filter((a) => a.name !== undefined).length;
              if (!onePublisher || (named > 0 && named < answers.length)) {
                folded[slug] = clash;
              } else if (named === 0) {
                folded[slug] = foldOne(answers) ?? clash;
              } else {
                const byName = new Map<string, RootRollup[]>();
                for (const a of answers) byName.set(a.name!, [...(byName.get(a.name!) ?? []), a]);
                const pack: Record<string, unknown> = Object.create(null);
                let whole = true;
                for (const [name, mine] of byName) {
                  const one = foldOne(mine);
                  if (one === null) whole = false;
                  else if (!isPrototypeSensitiveKey(name)) pack[name] = one;
                }
                folded[slug] = whole ? pack : clash;
              }
            }
            seedDataNamespace(
              stores,
              annotationLinkSeedSegments(collection, id, 'rollups'),
              folded,
            );
          })(),
        );
        continue;
      }
      if (parsed.kind === 'annotation' && resolvers.annotationsForRecord) {
        const dedupe = `${parsed.collection}.${parsed.id}`;
        if (annotationFetches.has(dedupe)) continue;
        annotationFetches.add(dedupe);
        const { collection, id } = parsed;
        dropPath(stores.data, annotationLinkSeedSegments(collection, id, 'annotations'));
        tasks.push(
          (async () => {
            const annotations = await resolvers.annotationsForRecord!(collection, id);
            // Fold the latest row per key into a flat object so
            // `{{data.<col>.<id>.annotations.<key>}}` resolves to the
            // value directly. Multiple rows for the same key already
            // collapsed to the latest by the store.
            const folded: Record<string, unknown> = Object.create(null);
            for (const a of annotations) {
              if (isPrototypeSensitiveKey(a.key)) continue;
              folded[a.key] = a.value;
            }
            seedDataNamespace(
              stores,
              annotationLinkSeedSegments(collection, id, 'annotations'),
              folded,
            );
          })(),
        );
        continue;
      }
      if (
        (parsed.kind === 'outbound-link' || parsed.kind === 'inbound-link')
        && resolvers.linksForRecord
      ) {
        const direction =
          parsed.kind === 'outbound-link' ? 'outbound' : 'inbound';
        const dedupe = `${parsed.collection}.${parsed.id}.${direction}`;
        if (linkFetches.has(dedupe)) continue;
        linkFetches.add(dedupe);
        const { collection, id } = parsed;
        const tag = direction === 'outbound' ? 'links' : 'inbound_links';
        dropPath(stores.data, annotationLinkSeedSegments(collection, id, tag));
        tasks.push(
          (async () => {
            const links = await resolvers.linksForRecord!(
              collection,
              id,
              direction,
            );
            // Group by role — `{{data.<col>.<id>.links.<role>}}`
            // resolves to the array of links under that role.
            const grouped: Record<string, Link[]> = Object.create(null);
            for (const l of links) {
              if (isPrototypeSensitiveKey(l.role)) continue;
              const arr = grouped[l.role] ?? (grouped[l.role] = []);
              arr.push(l);
            }
            seedDataNamespace(
              stores,
              annotationLinkSeedSegments(collection, id, tag),
              grouped,
            );
          })(),
        );
        continue;
      }
    }
  }

  // Every one of them, a failed one included: the caller goes on with what was read, and an answer that came in later would
  // change the stores under the step.
  const failed = (await Promise.allSettled(tasks)).find((one) => one.status === 'rejected');
  if (failed !== undefined) throw (failed as PromiseRejectedResult).reason;
};

/** Seed `stores.data.<segments>` with `value`. Creates intermediate
 *  objects as needed; idempotent if a sibling key was already
 *  populated. */
const seedDataNamespace = (
  stores: NamespaceStores,
  segments: readonly string[],
  value: unknown,
): void => {
  if (!stores.data) stores.data = Object.create(null) as Record<string, unknown>;
  setPath(stores.data as Record<string, unknown>, segments, value);
};
