/** D-196 R2 — fresh authority at the approval-resume effect boundary.
 *
 * A preflight checkpoint and its run anchor are durable evidence of what was
 * approved. They are not live authority: a bearer, Seller customer, tier,
 * contract, grant, route, or collection fence can change while the ask is
 * outstanding. This resolver re-reads those sources immediately before the
 * approved action is allowed to dispatch and returns a newly-built contract
 * snapshot. Any missing or unresolvable authority fails closed.
 */

import {
  STDIO_MCP_TOKEN_ID,
  contractPermitsDoorType,
  isContractActive,
  executionSourceContractId,
  goalWakeOf,
  isMcpInboundTokenActive,
  isMcpInboundTokenToolAuthorized,
  type ContractSnapshot,
  type ExecutionSource,
  type McpInboundTokenRecord,
} from '@recued/contracts';

import { buildVersionedContractSnapshot } from './contract-snapshot-version.js';
import { keyIngredients, mcpKeyTools, type McpKeyToolsDeps } from './mcp-key-tools.js';
import type { RecipeStore } from './recipe-store.js';
import { grantedRecipeTools } from './recipe-tools.js';
import type { ContractDefinitionStore } from './storage/contract-definition-store.js';
import { buildWebhookContractSnapshot } from './webhook-contract-snapshot.js';
import { allowedToolsFor, buildReceptionContractSnapshot, grantedOperationsFor } from './reception-contract-snapshot.js';
import type { ClientTokenStore } from './pairing/client-tokens.js';
import type { OpAdmissionGate } from './op-admission-gate.js';
import type { ContractOverlayResolver } from './policy-contract-overlay.js';
import {
  evaluateSellerCustomerAccessAdmission,
  type SellerCustomerAccessAdmissionStore,
} from './seller/customer-access-admission.js';
import { resolveSellerCustomerUsagePolicy } from './seller/customer-usage-policy.js';
import type { ServerExecutorConfig } from './server-executor.js';
import type { ChatInboundTokenStore } from './storage/chat-inbound-token-store.js';
import { GOAL_OVER, GOAL_UNREAD } from './approved-call-words.js';

export type ApprovalResumeAuthorityDenyReason =
  | 'bearer_missing'
  | 'bearer_inactive'
  | 'bearer_kind_invalid'
  | 'bearer_binding_changed'
  | 'bearer_grant_revoked'
  | 'contract_grant_revoked'
  | 'contract_read_scope_changed'
  | 'contract_unavailable'
  | 'door_type_denied'
  | 'seller_access_denied'
  | 'seller_usage_policy_invalid'
  | 'route_unavailable'
  | 'unsupported_source'
  | 'authority_resolution_failed';

export interface ApprovalResumeAuthorityInput {
  readonly execution_source: ExecutionSource;
  /** Final local write check for an authenticated owner's in-flight action. */
  readonly require_live_owner_credential?: boolean;
  /** One-of grant names that must still authorize the approved top-level call.
   * Raw-op resume passes exactly `recued_op_<op-id>`; recipe resume passes the
   * surface's current recipe grant name(s). Omission or an empty list denies
   * for a store-backed inbound bearer; owner stdio/CLI paths do not use it.
   * A Seller customer raw op uses `required_raw_op_id` + the live contract op
   * gate instead, matching the fresh MCP transport's authority split. */
  readonly required_bearer_tool_names?: ReadonlyArray<string>;
  /** The id a raw op's pack declares for it (`declaredOpId`), which its switch in the contract is kept under: not the
   * tool's, which no marketplace pack's switch is found by. Present only for a recipe-less raw-op resume;
   * customer-instance authority is keyed here. */
  readonly required_raw_op_id?: string;
  /** D-261 — leave out of the contract handed back every recipe the key was granted, and the Records
   * tools they use. A plan approved ahead of time carries only the one recipe the owner read, whose
   * grant it checks for itself: with the rest, an app granted one Records recipe could prepare a run
   * of another it was never given. ⛔ Never for a run that started without it: its writes are checked
   * against what it started with. */
  readonly without_granted_recipes?: boolean;
}

export type ApprovalResumeAuthorityResult =
  | {
      readonly admitted: true;
      readonly execution_source: ExecutionSource;
      readonly contract_snapshot?: ContractSnapshot;
    }
  | {
      readonly admitted: false;
      readonly reason: ApprovalResumeAuthorityDenyReason;
      readonly detail: string;
    };

export interface ApprovalResumeAuthorityResolver {
  resolve(input: ApprovalResumeAuthorityInput): ApprovalResumeAuthorityResult;
}

export interface ApprovalResumeAuthorityResolverDeps {
  readonly manifests: ServerExecutorConfig['manifests'];
  readonly inboundTokenStore?: Pick<ChatInboundTokenStore, 'getTokenById'>;
  readonly clientTokens?: Pick<ClientTokenStore, 'get'>;
  readonly contractOverlay?: Pick<
    ContractOverlayResolver,
    | 'isContractLive'
    | 'permitsDoorType'
    | 'resolveBoundContractKind'
    | 'resolveContractScopeRestrictions'
    | 'resolveContractReadSpheres'
  >;
  readonly sellerStore?: SellerCustomerAccessAdmissionStore;
  readonly opAdmissionGate?: Pick<OpAdmissionGate, 'isOpGranted'>;
  readonly cliReachableSlugsForPrincipal?: (
    principal: string,
  ) => ReadonlyArray<string>;
  /** The stores the MCP door names a key's recipes and their Records tools from (`mcpKeyTools`). Without
   *  them a run that started with either is refused at its next write: its contract is not found again. */
  readonly recipeStore?: Pick<RecipeStore, 'get' | 'getStored'>;
  readonly recordsStore?: McpKeyToolsDeps['recordsStore'];
  /** Live Settings -> LLM route probe. Required for an llm_gateway source. */
  readonly isLlmGatewayRouteReady?: () => boolean;
  /** D-341 slice B2 — a webhook run's door, read live (D-209 #1 W3). Absent ⇒ a webhook run's
   *  approved local write is refused, as before. */
  readonly webhookDoors?: { readonly definitionStore: Pick<ContractDefinitionStore, 'get'> };
  /** D-341 slice B4 — a reception form's door, read live as its runner reads it. Absent ⇒ a form's
   *  approved local write is refused, as before. */
  readonly receptionDoors?: { readonly definitionStore: ContractDefinitionStore };
  /** D-419 slice 3 — whether Recued still works on a goal: not on one that ended, was deleted or only watches. Undefined
   *  while nobody can say, as before the server has its goals. */
  readonly goalWorks?: (goal_id: string) => boolean | undefined;
  readonly now?: () => number;
}

const deny = (
  reason: ApprovalResumeAuthorityDenyReason,
  detail: string,
): ApprovalResumeAuthorityResult => ({ admitted: false, reason, detail });

export const llmGatewayTokenId = (source: ExecutionSource): string | null => {
  if (source.channel !== 'chat' || source.actor !== 'contracted_user') return null;
  const prefix = 'llm_gateway:';
  if (!source.chat_session_id.startsWith(prefix)) return null;
  const rest = source.chat_session_id.slice(prefix.length);
  const separator = rest.indexOf(':');
  const tokenId = separator < 0 ? rest : rest.slice(0, separator);
  return tokenId.length > 0 ? tokenId : null;
};

/** What the key reaches now, by the lists its runs start with: a run at the MCP door, `mcpKeyTools`; one
 *  at the AI gateway's, which names no recipe, its ingredients alone (`listContractAllowedToolSlugs`). */
const currentAllowedTools = (
  deps: ApprovalResumeAuthorityResolverDeps,
  input: ApprovalResumeAuthorityInput,
  token: McpInboundTokenRecord,
  doorType: 'mcp' | 'llm_gateway',
  customer: boolean,
  now: number,
): ReadonlyArray<string> => {
  const hasTool = (tool_name: string): boolean => isMcpInboundTokenToolAuthorized(token, tool_name, now);
  const { recipeStore } = deps;
  return doorType === 'mcp' && input.without_granted_recipes !== true
    ? mcpKeyTools({ ...deps, recipeTools: () => (recipeStore === undefined ? [] : grantedRecipeTools(recipeStore, token.grants, { customer })) },
      input.execution_source, hasTool)
    : keyIngredients(deps, input.execution_source, hasTool);
};

const snapshot = (
  deps: ApprovalResumeAuthorityResolverDeps,
  source: ExecutionSource,
  allowedTools: ReadonlyArray<string>,
  now: number,
): ContractSnapshot => {
  const contractId = executionSourceContractId(source);
  if (contractId === undefined) {
    throw new Error('cannot build a contract snapshot for a contract-free source');
  }
  const scopeRestrictions =
    deps.contractOverlay?.resolveContractScopeRestrictions?.(source) ?? [];
  return buildVersionedContractSnapshot({
    contract_id: contractId,
    allowed_tools: allowedTools,
    approval_required: [],
    scope_restrictions: scopeRestrictions,
    ...(deps.contractOverlay?.resolveContractReadSpheres ? { read_spheres: deps.contractOverlay.resolveContractReadSpheres(source) } : {}),
    resolved_at: now,
  });
};

const requiredGrantAdmitted = (
  token: McpInboundTokenRecord,
  names: ReadonlyArray<string> | undefined,
  now: number,
): boolean => {
  return names !== undefined
    && names.length > 0
    && names.some((name) => isMcpInboundTokenToolAuthorized(token, name, now));
};

const admitBoundInboundToken = (
  deps: ApprovalResumeAuthorityResolverDeps,
  input: ApprovalResumeAuthorityInput,
  token: McpInboundTokenRecord,
  doorType: 'mcp' | 'llm_gateway',
  now: number,
): ApprovalResumeAuthorityResult => {
  const source = input.execution_source;
  const sourceContractId = executionSourceContractId(source);
  const contractId = token.contract_id;
  let boundContractKind: 'standing' | 'customer_instance' | undefined;
  const expectedContractId = contractId ?? token.token_id;
  if (sourceContractId !== expectedContractId) {
    return deny(
      'bearer_binding_changed',
      `bearer '${token.token_id}' now binds '${expectedContractId}', not the approved '${sourceContractId ?? '<none>'}'`,
    );
  }
  if (contractId !== undefined) {
    const overlay = deps.contractOverlay;
    if (!overlay || overlay.isContractLive(contractId) !== true) {
      return deny(
        'contract_unavailable',
        `bound contract '${contractId}' is missing, inactive, expired, exhausted, or unreadable`,
      );
    }
    if ((overlay.permitsDoorType?.(contractId, doorType) ?? true) !== true) {
      return deny(
        'door_type_denied',
        `bound contract '${contractId}' no longer permits the '${doorType}' door`,
      );
    }
    const kind = overlay.resolveBoundContractKind
      ? overlay.resolveBoundContractKind(contractId) ?? null
      : null;
    if (kind !== null) boundContractKind = kind;
    const sellerAdmission = evaluateSellerCustomerAccessAdmission({
      ...(deps.sellerStore ? { sellerStore: deps.sellerStore } : {}),
      token,
      now,
      contractKind: kind,
    });
    if (sellerAdmission.applies && !sellerAdmission.admitted) {
      return deny(
        'seller_access_denied',
        `Seller customer access denied (${sellerAdmission.reason})`,
      );
    }
    if (sellerAdmission.applies && sellerAdmission.admitted) {
      const usagePolicy = resolveSellerCustomerUsagePolicy(
        sellerAdmission.tier,
        'tool_call',
      );
      if (!usagePolicy.ok) {
        return deny(
          'seller_usage_policy_invalid',
          `Seller tool_call usage policy is invalid (${usagePolicy.message})`,
        );
      }
    }
  }

  // Fresh MCP dispatch deliberately has two raw-op grant authorities:
  // customer instances use their self-contained contract op matrix, while
  // ordinary/unbound doors use the inbound-token checklist. Reproduce that
  // split exactly. The raw dispatcher still applies its declared-operation
  // gate later, so both the Tier-P wire op and backing catalog op stay live.
  // § 234.4p.16e — a RAW OP re-presents against the CONTRACT at every door, not
  // only a D-196 customer instance.
  //
  // ⛔⛔ THIS WAS THE FOURTH ENFORCEMENT POINT AND ONLY A DRIVE FOUND IT. The
  // enumeration and both dispatch gates were widened in `mcp-server.ts`; reading
  // their call sites found three. This one lives in another file under another
  // predicate, so an ordinary door's resume still fell to
  // `requiredGrantAdmitted` — the per-token CHECKLIST, which can never contain a
  // `recued_op_*` name because `chat.inbound_token.issue` refuses to write one.
  // The visible effect was a held call the owner APPROVED and that then failed
  // terminal with "bearer no longer grants the approved top-level tool": a
  // denial phrased as revocation for a grant that was never expressible.
  // ⇒ Count enforcement points by driving PAST an approval, never by reading.
  //
  // ⚠ The owner is unaffected: `isOpGranted` returns true when no governing
  // contract gates the op, so a contract-free / unbound resume still admits.
  if (input.required_raw_op_id !== undefined) {
    if (
      input.required_raw_op_id.length === 0
      || deps.opAdmissionGate?.isOpGranted(source, input.required_raw_op_id) !== true
    ) {
      return deny(
        'contract_grant_revoked',
        boundContractKind === 'customer_instance'
          ? `customer contract '${contractId}' no longer grants raw op '${input.required_raw_op_id}'`
          : `contract '${contractId}' no longer grants raw op '${input.required_raw_op_id}'`,
      );
    }
  } else if (!requiredGrantAdmitted(token, input.required_bearer_tool_names, now)) {
    return deny(
      'bearer_grant_revoked',
      `bearer '${token.token_id}' no longer grants the approved top-level tool`,
    );
  }

  if (
    doorType === 'llm_gateway'
    && (() => {
      try {
        return deps.isLlmGatewayRouteReady?.() === true;
      } catch {
        return false;
      }
    })() !== true
  ) {
    return deny(
      'route_unavailable',
      'the current Settings -> LLM gateway route is missing or unavailable',
    );
  }

  return {
    admitted: true,
    execution_source: source,
    contract_snapshot: snapshot(
      deps,
      source,
      currentAllowedTools(deps, input, token, doorType, boundContractKind === 'customer_instance', now),
      now,
    ),
  };
};

/** Build the production resume resolver. Store and overlay reads are sync today;
 * the outer catch deliberately converts every unexpected read/shape failure to
 * a denial so an approval can never turn an authority outage into a dispatch. */
export const createApprovalResumeAuthorityResolver = (
  deps: ApprovalResumeAuthorityResolverDeps,
): ApprovalResumeAuthorityResolver => ({
  resolve(input) {
    try {
      const source = input.execution_source;
      const now = (deps.now ?? Date.now)();

      if (source.channel === 'mcp') {
        if (source.mcp_token_id === STDIO_MCP_TOKEN_ID) {
          return {
            admitted: true,
            execution_source: source,
            contract_snapshot: snapshot(deps, source, deps.manifests.slugs(), now),
          };
        }

        const inbound = deps.inboundTokenStore?.getTokenById(source.mcp_token_id) ?? null;
        if (inbound) {
          if (!isMcpInboundTokenActive(inbound, now)) {
            return deny(
              'bearer_inactive',
              `inbound bearer '${source.mcp_token_id}' is revoked or expired`,
            );
          }
          return admitBoundInboundToken(deps, input, inbound, 'mcp', now);
        }

        const client = deps.clientTokens?.get(source.mcp_token_id) ?? null;
        if (!client) {
          return deny(
            'bearer_missing',
            `bearer '${source.mcp_token_id}' no longer exists`,
          );
        }
        if (client.revoked_at !== null) {
          return deny(
            'bearer_inactive',
            `client bearer '${source.mcp_token_id}' is revoked`,
          );
        }
        if (client.client_kind !== 'cli') {
          return deny(
            'bearer_kind_invalid',
            `client bearer '${source.mcp_token_id}' is '${client.client_kind}', not 'cli'`,
          );
        }
        if (source.contract_id !== client.token_id) {
          return deny(
            'bearer_binding_changed',
            `CLI bearer '${client.token_id}' does not match approved contract '${source.contract_id}'`,
          );
        }
        return {
          admitted: true,
          execution_source: source,
          contract_snapshot: snapshot(deps, source, deps.manifests.slugs(), now),
        };
      }

      const llmTokenId = llmGatewayTokenId(source);
      if (llmTokenId !== null) {
        const inbound = deps.inboundTokenStore?.getTokenById(llmTokenId) ?? null;
        if (!inbound) {
          return deny('bearer_missing', `llm_gateway bearer '${llmTokenId}' no longer exists`);
        }
        if (!isMcpInboundTokenActive(inbound, now)) {
          return deny(
            'bearer_inactive',
            `llm_gateway bearer '${llmTokenId}' is revoked or expired`,
          );
        }
        if (inbound.contract_id === undefined) {
          return deny(
            'bearer_binding_changed',
            `llm_gateway bearer '${llmTokenId}' is no longer contract-bound`,
          );
        }
        return admitBoundInboundToken(deps, input, inbound, 'llm_gateway', now);
      }

      if (source.channel === 'user' && input.require_live_owner_credential) {
        const client = deps.clientTokens?.get(source.client_token_id) ?? null;
        if (!client) return deny('bearer_missing', 'The original owner credential no longer exists.');
        if (client.revoked_at !== null) return deny('bearer_inactive', 'The original owner credential is revoked.');
      }

      // D-419 slice 3 — and a goal's own turn, which only the host starts, the same way, while Recued works on that goal.
      // What it had asked is taken back as its owner ends it (`withdraw`): a yes that comes in between finds it over here.
      const goal = goalWakeOf(source);
      if (goal !== undefined) {
        const works = deps.goalWorks?.(goal.goal_id);
        if (works === undefined) return deny('authority_resolution_failed', GOAL_UNREAD);
        if (!works) return deny('contract_unavailable', GOAL_OVER);
      }
      if ((source.channel === 'schedule' && source.prompt_schedule !== undefined
        && source.contract_id === undefined) || goal !== undefined) {
        // The scheduler is host-authored. Current grants still gate the resumed
        // call; the saved occurrence is provenance, never a permission snapshot.
        if (!deps.opAdmissionGate) return deny('authority_resolution_failed', 'Current tool grants are unavailable.');
        if (input.required_raw_op_id && !deps.opAdmissionGate.isOpGranted(source, input.required_raw_op_id)) {
          return deny('contract_grant_revoked', 'This operation is no longer granted.');
        }
        return { admitted: true, execution_source: source };
      }

      // D-341 slice B2 — a webhook run's live authority is its door, the contract its trigger row
      // stamps on the run (D-209 #1 W3). Re-read as the runner reads it before every (re-)entry:
      // live and a webhook door, its snapshot built fresh, by the `'recipe'` route, which borrows
      // none of the door's authored ceiling. A door replaced while the run waited is revoked, so it
      // refuses here; `webhook-resume-door.ts` gives the engine its successor. Without this, the
      // owner's approval of a webhook run's held Records write was refused at the write, every time
      // (D-339 slice 2, live): D-201 5B2A had designed that run to resume.
      if (source.channel === 'webhook' && source.actor === 'anonymous' && deps.webhookDoors !== undefined) {
        const doorId = source.contract_id;
        if (doorId === undefined) return deny('contract_unavailable', 'the webhook run has no door');
        const door = deps.webhookDoors.definitionStore.get(doorId);
        if (door === null || !isContractActive(door, now)) {
          return deny('contract_unavailable', `webhook door '${doorId}' is revoked, expired or gone`);
        }
        if (!contractPermitsDoorType(door, 'webhook')) {
          return deny('door_type_denied', `contract '${doorId}' is not a webhook door`);
        }
        return {
          admitted: true,
          execution_source: source,
          contract_snapshot: buildWebhookContractSnapshot(source,
            { definitionStore: deps.webhookDoors.definitionStore, now: () => now }, 'recipe'),
        };
      }

      // D-341 slice B4 — a reception form's run, the same way: its live authority is the form's door
      // (the source's `contract_id`), re-read as the runner reads it, its snapshot built by the
      // runner's own builder and projections (`reception-contract-snapshot.ts`), so it equals the
      // run's field for field unless the door changed. Before this, approving a form's held Records
      // write was refused at the write (`unsupported_source`).
      if (source.channel === 'reception' && source.actor === 'anonymous' && deps.receptionDoors !== undefined) {
        const doorId = source.contract_id;
        if (doorId === undefined) return deny('contract_unavailable', 'the form run has no door');
        const { definitionStore } = deps.receptionDoors;
        const door = definitionStore.get(doorId);
        if (door === null || !isContractActive(door, now)) {
          return deny('contract_unavailable', `reception door '${doorId}' is revoked, expired or gone`);
        }
        if (!contractPermitsDoorType(door, 'reception')) {
          return deny('door_type_denied', `contract '${doorId}' is not a reception door`);
        }
        return {
          admitted: true,
          execution_source: source,
          contract_snapshot: buildReceptionContractSnapshot(source, {
            definitionStore,
            allowedTools: allowedToolsFor(definitionStore),
            grantedOperations: grantedOperationsFor(definitionStore),
            now: () => now,
          }),
        };
      }

      if (executionSourceContractId(source) !== undefined) {
        return deny(
          'unsupported_source',
          `no live bearer resolver exists for approval source '${source.channel}/${source.actor}'`,
        );
      }
      return { admitted: true, execution_source: source };
    } catch (error) {
      return deny(
        'authority_resolution_failed',
        error instanceof Error ? error.message : String(error),
      );
    }
  },
});
