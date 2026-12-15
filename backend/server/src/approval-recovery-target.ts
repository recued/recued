import { createHash } from 'node:crypto';
import {
  canonicalJSONStringify,
  operationTermsOf,
  readOwnerOperationOverride,
  resolveCatalogOperationPolicy,
  type ExecutionSource,
  type PreflightApprovedTarget,
} from '@recued/contracts';
import { applyCatalogOverrideTightening } from '@recued/engine';
import { connectionIdentity, connectionRevision } from './connection-revision.js';
import type { ExecuteHandlerDeps } from './execute-handler.js';

export const isOwnerRecipeSource = (source: ExecutionSource | undefined | null): boolean =>
  source?.channel === 'user' && source.actor === 'user_self' && source.contract_id === undefined;

/** Only single, declared REST operations on a known API account are recoverable.
 * Resolve the same profile and owner policy that the catalog gate reads. */
export const approvalRecoveryTarget = (
  deps: Pick<ExecuteHandlerDeps, 'connectionStore' | 'connectionOperationProfiles' | 'executorConfig' | 'contractScan'>,
  target: PreflightApprovedTarget | undefined,
): { fingerprint: string; connection: string; revision: string } | undefined => {
  const { ingredient_slug: slug, operation_id: operationId, connection_name: connection } = target ?? {};
  if (!slug || !operationId || !connection) return undefined;
  const manifest = deps.executorConfig.manifests.get(slug);
  const operations = manifest?.operations;
  const api = manifest?.surfaces?.api;
  if (!manifest || !operations || !api) return undefined;
  const matches = Object.entries(operations).filter(([, operation]) => operation.operation_id === operationId);
  if (matches.length !== 1) return undefined;
  const [key, operation] = matches[0]!;
  const { executes, ...surface } = api;
  const binding = executes[key];
  if (binding?.kind !== 'rest') return undefined;

  const account = deps.connectionStore?.get('api', connection);
  const revision = connectionRevision(connectionIdentity(
    account, deps.connectionStore?.getAuthSourceId?.('api', connection),
  ));
  if (!revision) return undefined;
  const scan = deps.contractScan;
  const override = readOwnerOperationOverride({
    ...(scan ? { scan } : {}),
    ingredient_id: slug,
    operation_id: operation.operation_id,
  });
  // D-410 slice 8 — the op's terms as the gate reads them, so a payout Recued declared asks here as it does there.
  const operationTerms = operationTermsOf(manifest, key);
  const resolution = applyCatalogOverrideTightening(
    { ...(scan ? { contractScan: scan } : {}), actor: 'user_self' },
    resolveCatalogOperationPolicy({
      operations,
      operation_id: key,
      profile: deps.connectionOperationProfiles?.get(connection),
      catalog_slug: slug,
      ...(manifest.default_policy ? { default_policy: manifest.default_policy } : {}),
      ...(override ? { owner_override: override } : {}),
      ...(operationTerms !== undefined ? { operation_terms: operationTerms } : {}),
    }),
    slug,
  );
  if (resolution.verdict === 'deny') return undefined;
  const fingerprint = createHash('sha256').update(canonicalJSONStringify([
    slug, key, connection, manifest.version ?? null, operation, surface, binding, revision, resolution,
  ])).digest('hex');
  return { fingerprint, connection, revision };
};
