/** Poll-manager / G6 — the canonical poll fetch (the CRM caller of the
 *  `source-mirror` fetch core since D-192 P1.5).
 *
 *  One watch tick = ONE gated + audited connection-agnostic
 *  `<entity>.search` (full canonical projection, walk-all pagination)
 *  against the watch key's connection, projected to canonical records
 *  keyed by canonical `id`. Runs the SAME pipeline the R1 install
 *  resolver lowers into recipes — `vendorEntityResponseRows` →
 *  `deriveVendorSearchArgs` (match-all) → catalog gateway →
 *  `buildProjectionTemplate` applied via the `map` transform — so poll
 *  records are byte-identical to what a resolved recipe's projection
 *  step would see (one semantics source).
 *
 *  This module is the CRM-SPECIFIC resolution stage (Codex H4 — the
 *  residue that never generalizes): the `${entity}.search` op-key
 *  convention, the vendor-registry projection derivation, and the
 *  search-arg dialect. The neutral half — gateway invocation with a
 *  scoped ctx + audit capture, envelope extraction, projection
 *  evaluation, id-keying, truncated/complete — lives in
 *  `../source-mirror/fetch.js` (`runSourceMirrorFetch`), shared with
 *  future declared-Source sync runners (D-192 P3). */

import type {
  ConnectionOperationProfile,
  ConnectionVendorEntity,
  ExecutionSource,
  ListPart,
  RecipeDefinition,
} from '@recued/contracts';
import { CONNECTION_VENDOR_ENTITIES, entityFieldsFromRegistry, profileCatalogSlugs } from '@recued/contracts';
import { readsInParts } from '@recued/engine';
import {
  buildProjectionTemplate,
  deriveVendorSearchArgs,
  vendorEntityResponseRows,
} from '@recued/recipes';
import type { IngredientManifest } from '@recued/contracts';
import {
  runSourceMirrorFetch,
  type SourceMirrorFetchDeps,
  type SourceMirrorFetchOutcome,
} from '../source-mirror/fetch.js';

export interface CanonicalPollDeps extends SourceMirrorFetchDeps {
  /** Vendor → projection registry. Defaults to the kernel
   *  `CONNECTION_VENDOR_ENTITIES`; the seam exists for D-170
   *  third-party per-install registries (slice 4.5) to plug into. */
  resolveVendorRegistry?: (vendor: string) => ReadonlyArray<ConnectionVendorEntity>;
}

export type CanonicalPollOutcome = SourceMirrorFetchOutcome;

/** Minimal, fully-typed recipe identity for the scoped gateway ctx —
 *  audit rows attribute poll calls to `watch-poll`. Never installed,
 *  never executed as a recipe. */
const WATCH_POLL_RECIPE: RecipeDefinition = {
  recipe_id: 'watch-poll',
  version: 1,
  ttl: 0,
  metadata: {
    name: 'Watch poll',
    description:
      'Synthetic identity for poll-manager gateway calls (G6). Not an installable recipe.',
    author: 'recued',
    supported_platforms: [],
  },
  variables: {},
  prefetch_steps: [],
  steps: [],
  output: { render: [] },
};

/** The catalog that lists `entity` on a connection. A connection can serve several packs, and not each lists every kind
 *  (of Zoho's, only Sales has deals); one that names no search dialect is taken only when no other is there. */
export const catalogListing = (
  profile: ConnectionOperationProfile,
  entity: string,
  manifests: { get(slug: string): IngredientManifest | null },
): string | undefined => {
  const served = profileCatalogSlugs(profile);
  const lists = served.filter((slug) => manifests.get(slug)?.operations?.[`${entity}.search`] !== undefined);
  return lists.find((slug) => manifests.get(slug)?.surfaces?.api?.search_style !== undefined) ?? lists[0] ?? served[0];
};

/** Run one canonical watch poll for `(vendor, entity, connection)`.
 *
 *  `origin` (D-192 CRM escalation parity) — the dispatching caller's
 *  source + honest trigger origin + correlation id when the poll is
 *  CALLER-TRIGGERED (the chat/mcp S3 live escalation), threaded
 *  verbatim onto the gated invoke so the audit carries the real
 *  `(channel × actor × contract_id)` and the catalog gateway's
 *  per-actor `contract.override` tightening applies. Absent (the
 *  reconciler / watch-manager cycles) → the background `system` /
 *  `reactive` posture stands byte-identical.
 *
 *  `part` (D-437) — this part of the list only, where its pack says how it goes on; `next` is then where, or `null`. A
 *  list whose pack does not say comes as it always did, without `next`.
 *
 *  `changed_since` — only what changed from that moment on: asked for where the vendor can be asked, else the list by
 *  its last change, up to the first one before that moment. Refused (`config`) where the vendor can do neither. */
export const runCanonicalWatchPoll = async (
  deps: CanonicalPollDeps,
  input: {
    vendor: string;
    entity: string;
    connection_name: string;
    part?: ListPart;
    changed_since?: number;
    origin?: {
      execution_source?: ExecutionSource;
      trigger_source: string;
      correlation_id?: string;
    };
  },
): Promise<CanonicalPollOutcome> => {
  const { vendor, entity, connection_name, origin, changed_since } = input;

  const profile = deps.profiles.get(connection_name);
  if (profile === null) {
    return {
      ok: false,
      kind: 'config',
      reason: `connection '${connection_name}' has no operation profile (not enrolled?)`,
    };
  }
  const catalogSlug = catalogListing(profile, entity, deps.executorConfig.manifests);
  if (catalogSlug === undefined || catalogSlug.length === 0) {
    return {
      ok: false,
      kind: 'config',
      reason: `connection '${connection_name}' carries no catalog binding — cannot resolve a search surface`,
    };
  }
  const manifest: IngredientManifest | null =
    deps.executorConfig.manifests.get(catalogSlug) ?? null;
  if (manifest === null) {
    return {
      ok: false,
      kind: 'config',
      reason: `catalog manifest '${catalogSlug}' is not installed`,
    };
  }
  const operationKey = `${entity}.search`;
  const opRow = manifest.operations?.[operationKey];
  if (opRow === undefined) {
    return {
      ok: false,
      kind: 'config',
      reason: `catalog '${catalogSlug}' declares no '${operationKey}' operation — entity not watchable on this connection`,
    };
  }

  const registry = deps.resolveVendorRegistry?.(vendor) ?? CONNECTION_VENDOR_ENTITIES;
  const rows = vendorEntityResponseRows(entityFieldsFromRegistry(vendor, registry), entity);
  if (rows.length === 0) {
    return {
      ok: false,
      kind: 'config',
      reason: `no projectable canonical fields registered for '${vendor}.${entity}' — cannot snapshot`,
    };
  }

  const search = (args: Record<string, unknown>): ReturnType<typeof deriveVendorSearchArgs> =>
    deriveVendorSearchArgs(manifest.surfaces?.api?.search_style, entity, rows, args);
  let derived = search(changed_since === undefined
    ? {} : { filter: { field: 'updated_at', operator: 'greater_or_equal', value: changed_since } });
  const newestFirst = !derived.ok && changed_since !== undefined;
  if (newestFirst) derived = search({ sort: { field: 'updated_at', direction: 'desc' } });
  if (!derived.ok) {
    return { ok: false, kind: 'config', reason: derived.reason };
  }

  const resultPath = opRow.result_path ?? manifest.surfaces?.api?.result_path;
  if (resultPath === undefined || resultPath.length === 0) {
    return {
      ok: false,
      kind: 'config',
      reason: `catalog '${catalogSlug}' declares no result_path for '${operationKey}' — cannot locate the record envelope`,
    };
  }

  const outcome = await runSourceMirrorFetch(deps, {
    connection_name,
    manifest,
    catalogSlug,
    operationKey,
    args: derived.args,
    resultPath,
    projectionTemplate: buildProjectionTemplate(rows),
    auditRecipe: WATCH_POLL_RECIPE,
    stepId: 'watch_poll',
    ...(origin?.execution_source !== undefined
      ? { execution_source: origin.execution_source }
      : {}),
    ...(origin !== undefined ? { trigger_source: origin.trigger_source } : {}),
    ...(origin?.correlation_id !== undefined
      ? { correlation_id: origin.correlation_id }
      : {}),
    ...(input.part !== undefined && readsInParts(manifest, operationKey) ? { part: input.part } : {}),
  });
  if (!outcome.ok || !newestFirst) return outcome;
  const records = new Map([...outcome.records].filter(([, record]) => (changedAt(record) ?? changed_since) >= changed_since));
  return records.size === outcome.records.size ? outcome : { ...outcome, records, next: null };
};

/** When a record was last changed, by its CRM's clock. */
export const changedAt = (record: Record<string, unknown>): number | undefined => {
  const at = typeof record.updated_at === 'string' ? Date.parse(record.updated_at) : record.updated_at;
  return typeof at === 'number' && Number.isFinite(at) ? at : undefined;
};
