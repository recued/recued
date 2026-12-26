/** Which stored records a recipe can NAME in its text, as in `{{data.shared.deal.7.stage}}`.
 *
 *  A named record is read just before its step runs, and only these kinds are: a `data.shared` record, a `data.memory`
 *  entry, and what hangs on a record (its annotations, links and rollups). The engine loads by this grammar
 *  (`shared-prefetch.ts`) and the recipe check warns by it (`validate/named-records.ts`). Everything else that looks like a
 *  record, a contact's name, an email, a prepared fact, reads as nothing, and no error says so (found 2026-12-24).
 *  ⛔ A kind the engine learns to load is added HERE, or the check goes on warning of it. */

import { RECORDS_ROOT_KINDS } from './records-root-projection.js';
import { PROTOTYPE_SENSITIVE_KEYS } from './resolve.js';

/** Set of `data.<collection>.*` collection names where annotation /
 *  link prefetch applies. Only the closed canonical-collection set is
 *  eligible — this excludes `data.shared.*` (handled by its own
 *  longest-match resolver above).
 *
 *  D-172 P2 — added `contact` + the work-entity collections (`task` /
 *  `note` / `commitment` / `project`). The original D-119 set predates
 *  D-121's `data.contact` and D-145's work-entities, so they were
 *  absent only because they did not exist yet — NOT a deliberate
 *  security exclusion (every member is a first-class
 *  `CanonicalCollectionName`, and the store's link/annotation reads are
 *  collection-agnostic). These are exactly the N.3 attachment targets.
 *
 *  Dotted ids such as canonical contact emails are parsed by anchoring
 *  the grammar at the trailing annotation/link tag, not by assuming the
 *  second path segment is the entire record id. */
const ANNOTATABLE_COLLECTIONS = new Set([
  'mail',
  'calendar',
  'file',
  'webhook',
  'contact',
  'task',
  'note',
  'commitment',
  'project',
]);
const ANNOTATION_LINK_TAGS = new Set([
  'annotations',
  'links',
  'inbound_links',
  // D-226 — declared reverse reads. What every installed pack has to say about
  // this identity, computed from the pack's live rows at read time.
  'rollups',
] as const);
export type AnnotationLinkTag = 'annotations' | 'links' | 'inbound_links' | 'rollups';

/** ⚠ `rollups` takes a DEEPER tail than the other tags. An annotation ref names
 *  one key and a link ref one role, so the tag sits at the last or
 *  second-to-last segment. A rollup names a PACK and then an output
 *  (`…rollups.billable-hours.unbilled_minutes`), so it needs one more — and a
 *  GROUPED projection's rollup one more again, its group between the two
 *  (`…rollups.<pack>.<group>.<output>`, 2026-10-09). A pack with several
 *  projections names each, and the name sits after the pack
 *  (`…rollups.invoice-book.pays.worst_days_late`), one more again when that
 *  one is grouped (`…rollups.invoice-book.owed.GBP.outstanding`). The
 *  shallower position is tried first, so every ref that parsed before parses
 *  the same. The relaxation is scoped to this tag alone — widening it for the
 *  others would start matching refs the resolver never serves. */
const ROLLUPS_TAILS = [2, 3, 4] as const;

const hasPrototypeSensitiveSegment = (segments: readonly string[]): boolean =>
  segments.some((seg) => PROTOTYPE_SENSITIVE_KEYS.has(seg));

const isAnnotationLinkTag = (segment: string): segment is AnnotationLinkTag =>
  ANNOTATION_LINK_TAGS.has(segment as AnnotationLinkTag);

/** Result of `parseAnnotationLinkRef` — the per-record annotation /
 *  link request a `data.*` ref path encodes. `rest` carries the
 *  segments AFTER the tag (`['<key>']` for an exact annotation-key ref,
 *  `[]` for a bare `.annotations` / `.links` group read) — the grammar
 *  this prefetch resolves places the tag at the last or second-to-last
 *  segment, so `rest` is at most one segment by construction. */
export interface AnnotationLinkRef {
  kind: 'annotation' | 'outbound-link' | 'inbound-link' | 'rollup';
  collection: string;
  id: string;
  rest: string[];
}

/** Inspect a `data.*` ref's path and extract the per-record
 *  annotation / link request, if any. Returns `null` for refs that
 *  don't fit the per-record shape (e.g. `data.shared.*`,
 *  `data.mail.<id>` without a trailing `annotations` / `links` segment).
 *
 *  Shared (D-177 N.11 rule 1) so the server's stored-row origin
 *  resolver parses the SAME grammar the engine's prefetch loads by — the
 *  cleanliness gate must never classify a ref the resolver wouldn't
 *  actually serve. */
export const parseAnnotationLinkRef = (
  path: string,
): AnnotationLinkRef | null => {
  // path looks like `<col>.<id>.annotations[.<key>]` or
  // `<col>.<id>.links[.<role>]` or `<col>.<id>.inbound_links[.<role>]`.
  // The tag is right-anchored so dotted ids (for example contact
  // emails) stay intact.
  const segments = path.split('.');
  if (hasPrototypeSensitiveSegment(segments)) return null;
  if (segments.length < 3) return null;
  const collection = segments[0];
  if (!ANNOTATABLE_COLLECTIONS.has(collection)) return null;
  const last = segments.length - 1;
  let tag: AnnotationLinkTag | null = null;
  let tagIndex = -1;
  const lastSegment = segments[last];
  const previousSegment = segments[last - 1];
  if (lastSegment && isAnnotationLinkTag(lastSegment)) {
    tag = lastSegment;
    tagIndex = last;
  } else if (previousSegment && isAnnotationLinkTag(previousSegment)) {
    tag = previousSegment;
    tagIndex = last - 1;
  } else {
    // `rollups` only — deeper, for `<pack_slug>.<output>` and, on a grouped
    // projection, `<pack_slug>.<group>.<output>`.
    for (const tail of ROLLUPS_TAILS) {
      const rollupIndex = last - tail;
      if (rollupIndex > 1 && segments[rollupIndex] === 'rollups') {
        tag = 'rollups';
        tagIndex = rollupIndex;
        break;
      }
    }
  }
  if (!tag || tagIndex <= 1) return null;
  const id = segments.slice(1, tagIndex).join('.');
  if (!id) return null;
  const rest = segments.slice(tagIndex + 1);
  if (tag === 'annotations') {
    return { kind: 'annotation', collection, id, rest };
  }
  if (tag === 'links') {
    return { kind: 'outbound-link', collection, id, rest };
  }
  if (tag === 'inbound_links') {
    return { kind: 'inbound-link', collection, id, rest };
  }
  if (tag === 'rollups') {
    return { kind: 'rollup', collection, id, rest };
  }
  return null;
};

/** The kind of stored record `{{<ns>.<path>}}` names, or null: then the reference is always empty. `ns` and `path` as
 *  `parseRef` gives them, a vendor's or the CRM alias already rewritten. */
export const namedRecordKind = (ns: string, path: string): 'shared' | 'memory' | AnnotationLinkRef['kind'] | null => {
  if (ns !== 'data' || hasPrototypeSensitiveSegment(path.split('.'))) return null;
  if (path.startsWith('shared.')) return 'shared';
  if (path.startsWith('memory.')) return 'memory';
  const parsed = parseAnnotationLinkRef(path);
  if (parsed === null) return null;
  // The packs' totals hang on a declared root only; on any other record the group is empty.
  return parsed.kind === 'rollup' && !RECORDS_ROOT_KINDS.some((root) => root === parsed.collection) ? null : parsed.kind;
};
