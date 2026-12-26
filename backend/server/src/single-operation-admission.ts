/** The real simple-operation admission primitive, shared by dispatch and
 * read-only future-execution preparation. Required child calls are probed
 * independently; this primitive never flattens their ask into a denial. */
import {
  CONNECTION_NOT_ADMITTED_DETAIL, RpcError, deriveDispatchScope, executionSourceHasContract, grantRefusalSentence,
  isCatalogForm, isOwnersOwnCall, kernelOpForBackingSlug, readOwnerOperationOverride,
  type AdmissionDecision, type ContractSnapshot, type ExecutionSource, type IngredientManifest,
} from '@recued/contracts';
import { evaluatePreflightAdmission } from '@recued/gateway';
import type { ExecuteHandlerDeps } from './execute-handler.js';
import { remoteFileConnectionNamesIn } from './collections/file/remote-file-byte-resolver.js';
import { SERVER_PAUSED_DETAIL } from './pause-approval.js';

/** The refusal's words live in contracts, shared with the engine's catalog gateway,
 *  which checks the same contract list before an approval is asked for. */
export { CONNECTION_NOT_ADMITTED_DETAIL };

/** The connection a catalog operation's dispatch signs in through. On the dispatch
 *  path the probe receives the wire input the engine built for the connection
 *  adapter, and the connection the engine resolved for the step rides there as
 *  `connection`, beside `connection_kind` (`buildApiDispatchInput` and its GraphQL /
 *  MCP twins; every continuation page copies both). A pre-dispatch description
 *  (preapproval) passes the step's own input, which carries no `connection_kind`;
 *  its caller checks the connection it resolved itself. */
const catalogDispatchConnection = (
  manifest: IngredientManifest, input: Record<string, unknown>,
): string | undefined =>
  isCatalogForm(manifest) && typeof input.connection_kind === 'string'
    && typeof input.connection === 'string' && input.connection.length > 0
    ? input.connection : undefined;

export interface SingleOperationAdmissionDeps {
  source: ExecutionSource;
  manifest(slug: string): IngredientManifest | null | undefined;
  contract_snapshot?: ContractSnapshot;
  contractScan?: ExecuteHandlerDeps['contractScan'];
  opAdmissionGate?: ExecuteHandlerDeps['opAdmissionGate'];
  contractOverlay?: ExecuteHandlerDeps['contractOverlay'];
  granted_recipe_steps: boolean;
  recipeCoversOp(opId: string | undefined): boolean;
  /** Dispatch-only audit projection. Preparation supplies no activity sink. */
  onRecipeCoverage?(opId: string | undefined): void;
  /** D-402 slice C — a trial run of a draft: every write asks, as an owner's "always ask" action
   *  does, which no ceiling relaxes and nothing stands in for. A change in a web page is asked about
   *  at its step instead (`bridges/browser-trials.ts`), where the page can be seen. */
  trial?: true;
}

export const createSingleOperationAdmission = (deps: SingleOperationAdmissionDeps) => (
  slug: string, input: Record<string, unknown>, operationId?: string,
  /** D-409 — the dispatch is a write an AI step decided, in a run the owner started by hand. */
  options?: { readonly ai_decided?: boolean; readonly owner_only?: boolean },
): AdmissionDecision | null => {
  const manifest = deps.manifest(slug);
  if (!manifest) return null;
  const opId = operationId !== undefined
    ? manifest.operations?.[operationId]?.operation_id ?? operationId : kernelOpForBackingSlug(slug);
  const scope = deriveDispatchScope({ kind: manifest.kind, slug }, input);
  const owned = !isCatalogForm(manifest)
    ? readOwnerOperationOverride({ scan: deps.contractScan, ingredient_id: slug, operation_id: slug }) : undefined;
  // A browser sequence's changes ask at their steps, on the live page; a single click or write is held
  // here and described before it, as any held browser action is. Opening a page is a read (2026-11-23).
  const override = deps.trial === true && !isCatalogForm(manifest) && manifest.risk_tier !== undefined
    && manifest.risk_tier !== 'read' && slug !== 'dom-act' ? { ...owned, approval: 'always' as const } : owned;
  const decision = evaluatePreflightAdmission({
    source: deps.source, tool: { slug, kind: manifest.kind, risk_tier: manifest.risk_tier },
    ...(executionSourceHasContract(deps.source) && deps.contract_snapshot !== undefined
      ? { contract_snapshot: deps.contract_snapshot } : {}),
    ...(deps.granted_recipe_steps ? { granted_recipe_steps: true } : {}),
    ...(scope !== null ? { scope_path: scope } : {}),
    ...(override !== undefined ? { owner_override: override } : {}),
    ...(options?.ai_decided === true ? { ai_decided: true } : {}),
    ...(options?.owner_only === true ? { owner_only: true } : {}),
  });
  if (decision.verdict !== 'deny' && deps.opAdmissionGate?.isFrozenByPause(deps.source)) {
    return Object.freeze({ verdict: 'deny', code: 'server_paused',
      detail: SERVER_PAUSED_DETAIL });
  }
  const covered = deps.granted_recipe_steps && deps.recipeCoversOp(opId);
  const granted = deps.opAdmissionGate?.isOpGranted(deps.source, opId, 'within') ?? true;
  if (covered && !granted) deps.onRecipeCoverage?.(opId);
  if (decision.verdict !== 'deny' && !granted && !covered) {
    // Plain words naming where it is turned on (`grant-refusal-copy.ts`); it said "is not
    // granted to this dispatch's governing contract (revoked)" for one never granted.
    return Object.freeze({ verdict: 'deny', code: 'op_not_granted',
      detail: grantRefusalSentence(`'${String(opId)}'`, isOwnersOwnCall(deps.source), 'Ops') });
  }
  if (decision.verdict !== 'deny' && deps.contractOverlay) {
    for (const connection of remoteFileConnectionNamesIn(input)) {
      if (!deps.contractOverlay.admitsConnection(deps.source, connection)) {
        return Object.freeze({ verdict: 'deny', code: 'connection_not_in_scope',
          detail: `this dispatch reads a file from connection '${connection}', which this dispatch's governing contract does not admit` });
      }
    }
    // D-320 audit — the connection the call itself signs in through. The 2026-08-30
    // ruling left it unfenced because a door could not choose it ("one catalog per
    // connection, resolved at install"); since D-320 a connection serves several
    // catalogs (2a) and a run names its own (2d, or a value under the slot's
    // setting), so a caller held to one account could run on another. Checked here,
    // before the provider is reached, whichever way the run chose it.
    const connection = catalogDispatchConnection(manifest, input);
    if (connection !== undefined && !deps.contractOverlay.admitsConnection(deps.source, connection)) {
      return Object.freeze({ verdict: 'deny', code: 'connection_not_in_scope', detail: CONNECTION_NOT_ADMITTED_DETAIL });
    }
  }
  if (opId === 'core.preapproval.request' && decision.verdict === 'ask') {
    throw new RpcError('preapproval_request_policy_conflict',
      'The request operation itself requires approval. Open the manual review surface or change that rule before requesting a future approval.', 409);
  }
  return decision;
};
